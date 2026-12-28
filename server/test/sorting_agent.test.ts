// The sorting agent: what it sorts moves and can be undone, what it asks becomes a question, what it drafts waits for a
// yes, it tells the person in the chat, and it learns from answers.
import { beforeAll, describe, expect, it } from "vitest";

import * as db from "../src/shared/db.js";
import { ensureUser } from "../src/modules/account/repo.js";
import * as agent from "../src/modules/assistant/agent.js";
import * as chat from "../src/modules/assistant/service.js";
import * as memory from "../src/modules/assistant/memory.js";
import * as sorter from "../src/modules/assistant/sorter.js";
import * as ingest from "../src/modules/banks/ingest.js";
import { answer, openQuestions } from "../src/modules/phone/questions.js";
import { withPayCalendar } from "../src/shared/months.js";
import { pyDumps } from "../src/shared/utils/python.js";
import { users } from "./fixtures.js";

beforeAll(users);

type Use = { name: string; input: Record<string, unknown> };
/** A stand-in for Claude: each call answers with the next round's tool calls, and keeps what it was sent. */
function scripted(rounds: Use[][], note = "") {
  const seen: string[] = [];
  let n = 0;
  const model: agent.Model = async (_system, _tools, messages) => {
    seen.push(JSON.stringify(messages));
    const uses = rounds[n++] ?? [];
    const text = uses.length || !note ? [] : [{ type: "text", text: note }];
    return { stop_reason: uses.length ? "tool_use" : "end_turn",
      content: [...text, ...uses.map((u, i) => ({ type: "tool_use", id: `t${n}-${i}`, name: u.name, input: u.input }))] as any };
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
      [{ name: "find_payments", input: { text: "zorbas", amount: null, category: null, month: null, from: null, to: null } },
        { name: "sort_payee", input: { payee: "ZORBAS HERBAL SUPPLY", category: "health", reason: "A herbal shop." } },
        { name: "ask_person", input: { payee: "ΔΗΜΟΥ ΕΛΕΝΗ", guesses: ["people", "housing", "other"], reason: "A payment to a person." } },
        { name: "sort_payee", input: { payee: "NOT LISTED", category: "car", reason: "?" } }],
      [],  // stops without deciding QWERTY 42: left for later
    ], "Sorted 1 payee, 1 to check\nThe herbal shop is in Health.");
    const done = await db.asUser(me, () => withPayCalendar(() => at("2026-12-28T12:00:00Z", () => agent.run(first.model))));
    expect(done).toEqual({ sorted: 1, asked: 1, drafted: 0 });
    expect(first.seen[1]).toContain(`\\"matched\\": 2`);  // the chat's own search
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

    // It told the person in the chat; the assistant reads the same note, never the card.
    const post = () => db.asUser(me, () => withPayCalendar(async () => (await chat.display()).items.find((i) => i.type === "post")));
    expect(await post()).toEqual({
      type: "post", at: "2026-12-28T12:00:00+00:00", headline: "Sorted 1 payee, 1 to check", text: "The herbal shop is in Health.",
      sorted: [{ service: "Zorbas Herbal Supply", category: "health", label: "Health & fitness", undone: false }],
      checks: [{ title: "What was ΔΗΜΟΥ ΕΛΕΝΗ?", detail: "€300.00 · 5 Dec 2026" }],
    });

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
    expect((await post())?.sorted[0].undone).toBe(true);
    // What it learned, as lines the person can read and forget: one per payee.
    const learned = () => inMe(async (conn) => (await memory.list(conn)).filter((l) => l.source === "learned").map((l) => l.text).sort());
    expect(await learned()).toEqual(["Don't sort Zorbas Herbal Supply as Health & fitness.", "ΔΗΜΟΥ ΕΛΕΝΗ goes in Rent & home."]);

    // A week on, it looks at what it left for later, never at the payee it was told off for, and reads its corrections.
    const later = scripted([[{ name: "ask_person", input: { payee: "Qwerty", guesses: ["shopping"], reason: "The bank says nothing more." } }]]);
    const again = await db.asUser(me, () => withPayCalendar(() => at("2027-01-05T12:00:00Z", () => agent.run(later.model))));
    expect(again).toEqual({ sorted: 0, asked: 1, drafted: 0 });
    expect(later.seen[0]).toContain('Payee \\"Qwerty');
    expect(later.seen[0]).not.toContain('Payee \\"Zorbas');
    expect(later.seen[0]).toContain("Don't sort Zorbas Herbal Supply as Health & fitness.");
    expect(later.seen[0]).toContain("ΔΗΜΟΥ ΕΛΕΝΗ goes in Rent & home.");
  });

  it("drafts a move for a payment filed apart from its payee's others, which waits for a yes", async () => {
    const me = await ensureUser("sorting-agent-review@example.com");
    const inMe = <T>(fn: (conn: db.Conn) => Promise<T>) => db.asUser(me, () => withPayCalendar(() => db.connect(fn)));
    await inMe(async (conn) => {
      await conn.execute("INSERT INTO accounts(id, uid, name, is_card, bank) VALUES('acc-R', 'uid-R', 'Main', 0, 'Alpha Bank')");
      for (const [i, [date, amount]] of ([["2026-09-03", 62], ["2026-10-03", 62], ["2026-11-03", 62], ["2026-12-03", 62], ["2026-08-03", 62], ["2026-08-20", 5]] as const).entries()) {
        await conn.execute(`INSERT INTO transactions(id, account, date, amount, currency, status, description, merchant, category, raw)
          VALUES(?, 'acc-R', ?, ?, 'EUR', 'BOOK', 'POWERCO ACCOUNT', '', 'other', ?)`, [`acc-R:${i}`, date, -amount, pyDumps({ remittance_information:
          ["POWERCO ACCOUNT"], credit_debit_indicator: "DBIT", transaction_amount: { amount: String(amount), currency: "EUR" } })]);
      }
      await conn.execute("INSERT INTO rules(merchant, category) VALUES('Powerco Account', 'bills')");
      await ingest.recategorize(conn);
      // The big one is worth a question; the 5 € one isn't.
      await conn.execute("UPDATE transactions SET category = 'shopping' WHERE id IN ('acc-R:3', 'acc-R:5')");
    });
    const suspects = await inMe((conn) => at("2026-12-28T12:00:00Z", () => agent.suspects(conn)));
    expect(suspects.map((s) => [s.id, s.category, s.usual, s.others])).toEqual([["acc-R:3", "shopping", "bills", 4]]);

    const model = scripted([[{ name: "propose_set_payment_category", input: {
      transaction_id: chat.ref("acc-R:3"), category: "bills", summary: "Move the 62 € Powerco payment to Bills" } }]], "1 thing to check\nA power bill was in Shopping.");
    const done = await db.asUser(me, () => withPayCalendar(() => at("2026-12-28T12:00:00Z", () => agent.run(model.model))));
    expect(done).toEqual({ sorted: 0, asked: 0, drafted: 1 });
    expect(model.seen[0]).toContain("in Shopping; 4 other payments to Powerco Account are in");

    // It waits in things to check; nothing moved yet. Yes moves it, and it isn't looked at again.
    // (Paid most months, it's also asked about as a bill; that question isn't this test's.)
    const drafts = (conn: db.Conn) => openQuestions(conn).then((qs) => qs.filter((x) => x.kind === "change"));
    const q = await inMe((conn) => at("2026-12-28T12:00:00Z", () => drafts(conn)));
    expect(q.map((x) => [x.kind, x.title, x.choices.map((c) => c.id)])).toEqual([["change", "Move the 62 € Powerco payment to Bills", ["yes", "no"]]]);
    await inMe((conn) => at("2026-12-28T12:10:00Z", () => answer(conn, q[0].id, "yes")));
    expect(await inMe(async (conn) => (await conn.execute("SELECT category FROM transactions WHERE id = 'acc-R:3'")).one()?.category)).toBe("bills");
    expect(await inMe((conn) => at("2026-12-28T12:10:00Z", () => drafts(conn)))).toEqual([]);
    const idle = scripted([]);
    expect(await db.asUser(me, () => withPayCalendar(() => at("2026-12-29T12:00:00Z", () => agent.run(idle.model))))).toBeNull();
  });

  it("keeps at most five questions waiting, and asks more only as they're answered", async () => {
    const me = await ensureUser("sorting-agent-cap@example.com");
    const inMe = <T>(fn: (conn: db.Conn) => Promise<T>) => db.asUser(me, () => withPayCalendar(() => db.connect(fn)));
    const names = ["ALFA ONE", "BRAVO TWO", "CHARLIE THREE", "DELTA FOUR", "ECHO FIVE", "FOXTROT SIX", "GOLF SEVEN"];
    await inMe(async (conn) => {
      await conn.execute("INSERT INTO accounts(id, uid, name, is_card, bank) VALUES('acc-C', 'uid-C', 'Main', 0, 'Alpha Bank')");
      for (const [i, text] of names.entries()) {
        await conn.execute(`INSERT INTO transactions(id, account, date, amount, currency, status, description, merchant, category, raw)
          VALUES(?, 'acc-C', '2026-12-10', ?, 'EUR', 'BOOK', ?, '', 'other', ?)`, [`acc-C:${i}`, -(100 - i), text, pyDumps({ remittance_information: [text],
          credit_debit_indicator: "DBIT", transaction_amount: { amount: String(100 - i), currency: "EUR" } })]);
      }
      await ingest.recategorize(conn);
    });
    const askAll = (payees: string[]) => scripted([payees.map((p) => ({ name: "ask_person", input: { payee: p, guesses: ["shopping"], reason: "No clue." } }))]);
    const run = (now: string, m: agent.Model) => db.asUser(me, () => withPayCalendar(() => at(now, () => agent.run(m))));

    const first = askAll(["Alfa One", "Bravo Two", "Charlie Three", "Delta Four", "Echo Five", "Foxtrot Six", "Golf Seven"]);
    expect(await run("2026-12-28T12:00:00Z", first.model)).toEqual({ sorted: 0, asked: 5, drafted: 0 });
    expect(first.seen[1]).toContain("all the questions for this run");

    // Five wait: the next rounds don't call Claude at all.
    const idle = scripted([]);
    expect(await run("2026-12-28T12:05:00Z", idle.model)).toBeNull();
    expect(idle.calls()).toBe(0);

    // One answered makes room for one more; the two it had no room for come back at once, not in a week.
    await inMe((conn) => at("2026-12-28T13:00:00Z", () => answer(conn, "category:Alfa One", "shopping")));
    const next = askAll(["Foxtrot Six", "Golf Seven"]);
    expect(await run("2026-12-28T13:05:00Z", next.model)).toEqual({ sorted: 0, asked: 1, drafted: 0 });
    expect(next.seen[0]).toContain('Payee \\"Foxtrot Six');
    expect(next.seen[0]).toContain("Ask about at most 1 this run");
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
