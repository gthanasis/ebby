// The sorting agent: what it sorts moves and can be undone, what it asks becomes a question, and it learns from answers.
import { beforeAll, describe, expect, it } from "vitest";

import * as db from "../src/shared/db.js";
import { ensureUser } from "../src/modules/account/repo.js";
import * as agent from "../src/modules/assistant/agent.js";
import * as sorter from "../src/modules/assistant/sorter.js";
import * as ingest from "../src/modules/banks/ingest.js";
import { answer, openQuestions } from "../src/modules/phone/questions.js";
import { withPayCalendar } from "../src/shared/months.js";
import { pyDumps } from "../src/shared/utils/python.js";
import { users } from "./fixtures.js";

beforeAll(users);

type Use = { name: string; input: Record<string, unknown> };
/** A stand-in for Claude: each call answers with the next round's tool calls, and keeps what it was sent. */
function scripted(rounds: Use[][]) {
  const seen: string[] = [];
  let n = 0;
  const model: agent.Model = async (_system, _tools, messages) => {
    seen.push(JSON.stringify(messages));
    const uses = rounds[n++] ?? [];
    return { stop_reason: uses.length ? "tool_use" : "end_turn",
      content: uses.map((u, i) => ({ type: "tool_use", id: `t${n}-${i}`, name: u.name, input: u.input })) as any };
  };
  return { model, seen, calls: () => n };
}

const at = <T>(now: string, fn: () => Promise<T>) => {
  process.env.EBBY_NOW = now;
  return fn().finally(() => { delete process.env.EBBY_NOW; });
};

describe("sorting agent", () => {
  it("sorts what it's sure of, asks about the rest, and learns from what the person says", async () => {
    const me = await ensureUser("sorting-agent@example.com");
    const inMe = <T>(fn: (conn: db.Conn) => Promise<T>) => db.asUser(me, () => withPayCalendar(() => db.connect(fn)));
    const categoryOf = (text: string) => inMe(async (conn) =>
      (await conn.execute("SELECT DISTINCT category FROM transactions WHERE description = ?", [text])).rows.map((r) => r.category));
    await inMe(async (conn) => {
      await conn.execute("INSERT INTO accounts(id, uid, name, is_card, bank) VALUES('acc-S', 'uid-S', 'Main', 0, 'Alpha Bank')");
      const add = (id: string, date: string, amount: number, text: string) => conn.execute(`INSERT INTO transactions(id, account, date,
        amount, currency, status, description, merchant, category, raw) VALUES(?, 'acc-S', ?, ?, 'EUR', 'BOOK', ?, '', 'other', ?)`,
        [id, date, amount, text, pyDumps({ remittance_information: [text], credit_debit_indicator: "DBIT", transaction_amount: { amount: String(-amount), currency: "EUR" } })]);
      await add("acc-S:1", "2026-12-01", -24.5, "ZORBAS HERBAL SUPPLY");
      await add("acc-S:2", "2026-12-10", -12, "ZORBAS HERBAL SUPPLY");
      await add("acc-S:3", "2026-12-05", -300, "ΔΗΜΟΥ ΕΛΕΝΗ");
      await add("acc-S:4", "2026-12-07", -9, "QWERTY 42");
      await ingest.recategorize(conn);
    });

    const first = scripted([
      [{ name: "search_payments", input: { text: "zorbas" } },
        { name: "sort_payee", input: { payee: "ZORBAS HERBAL SUPPLY", category: "health", reason: "A herbal shop." } },
        { name: "ask_person", input: { payee: "ΔΗΜΟΥ ΕΛΕΝΗ", guesses: ["people", "housing", "other"], reason: "A payment to a person." } },
        { name: "sort_payee", input: { payee: "NOT LISTED", category: "car", reason: "?" } }],
      [],  // stops without deciding QWERTY 42: left for later
    ]);
    const done = await db.asUser(me, () => withPayCalendar(() => at("2026-12-28T12:00:00Z", () => agent.run(first.model))));
    expect(done).toEqual({ sorted: 1, asked: 1 });
    expect(first.seen[1]).toContain("isn't one of the payees listed");
    expect(first.seen[1]).toContain('Still to decide: \\"Qwerty\\"');
    expect(await categoryOf("ZORBAS HERBAL SUPPLY")).toEqual(["health"]);

    // The question it asked, on the phone and in the sorter; what it sorted, with why.
    const seen = await inMe((conn) => at("2026-12-28T12:00:00Z", async () => ({
      questions: (await openQuestions(conn)).filter((q) => q.kind === "category"),
      guess: (await sorter.items(conn)).find((i) => i.service === "ΔΗΜΟΥ ΕΛΕΝΗ")?.guess,
      sorted: await agent.recentlySorted(conn),
    })));
    expect(seen.questions.map((q) => [q.title, q.detail, q.amount, q.choices.map((c) => [c.id, c.primary])])).toEqual([
      ["What was this?", "A payment to a person.", 300, [["people", true], ["housing", false], ["none", false]]]]);
    expect(seen.guess).toMatchObject({ category: "people", reason: "A payment to a person." });
    expect(seen.sorted).toEqual([{ service: "Zorbas Herbal Supply", category: "health", reason: "A herbal shop.", at: "2026-12-28T12:00:00+00:00" }]);

    // Nothing new to look at: no call to Claude at all.
    const idle = scripted([]);
    expect(await db.asUser(me, () => withPayCalendar(() => at("2026-12-28T12:05:00Z", () => agent.run(idle.model))))).toBeNull();
    expect(idle.calls()).toBe(0);

    // The person undoes the herbal shop and answers the question with something it didn't guess first.
    await inMe((conn) => at("2026-12-29T09:00:00Z", async () => {
      expect(await agent.undoSorted(conn, "Zorbas Herbal Supply")).toBe(2);
      await answer(conn, "category:ΔΗΜΟΥ ΕΛΕΝΗ", "housing");
    }));
    expect(await categoryOf("ZORBAS HERBAL SUPPLY")).toEqual(["other"]);
    expect(await categoryOf("ΔΗΜΟΥ ΕΛΕΝΗ")).toEqual(["housing"]);

    // A week on, it looks at what it left for later, never at the payee it was told off for, and reads its corrections.
    const later = scripted([[{ name: "ask_person", input: { payee: "Qwerty", guesses: ["shopping"], reason: "The bank says nothing more." } }]]);
    const again = await db.asUser(me, () => withPayCalendar(() => at("2027-01-05T12:00:00Z", () => agent.run(later.model))));
    expect(again).toEqual({ sorted: 0, asked: 1 });
    expect(later.seen[0]).toContain('Payee \\"Qwerty');
    expect(later.seen[0]).not.toContain('Payee \\"Zorbas');
    expect(later.seen[0]).toContain("they undid it");
    expect(later.seen[0]).toContain("they put it in Rent & home");
  });

  it("leaves alone a payee the person placed, even in Other", async () => {
    const me = await ensureUser("sorting-agent-rule@example.com");
    await db.asUser(me, () => withPayCalendar(() => db.connect(async (conn) => {
      await conn.execute("INSERT INTO accounts(id, uid, name, is_card, bank) VALUES('acc-T', 'uid-T', 'Main', 0, 'Alpha Bank')");
      await conn.execute(`INSERT INTO transactions(id, account, date, amount, currency, status, description, merchant, category, raw)
        VALUES('acc-T:1', 'acc-T', '2026-12-01', -20, 'EUR', 'BOOK', 'MYSTERY CO', '', 'other', '{}')`);
      await conn.execute("INSERT INTO rules(merchant, category) VALUES('tx:acc-T:1', 'other')");
    })));
    const model = scripted([]);
    expect(await db.asUser(me, () => withPayCalendar(() => at("2026-12-28T12:00:00Z", () => agent.run(model.model))))).toBeNull();
  });
});
