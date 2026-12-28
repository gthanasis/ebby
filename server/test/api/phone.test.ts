// The iPhone app's reads and its one write, checked the way the phone sees them.
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { EMAIL } from "../../src/modules/demo/seed.js";
import { ensureUser } from "../../src/modules/account/repo.js";
import { toBill } from "../../src/modules/phone/converters.js";
import * as db from "../../src/shared/db.js";
import { contractApp } from "./contract.js";

let api: Awaited<ReturnType<typeof contractApp>>;
beforeAll(async () => { api = await contractApp("ebby_ts_api_phone"); });
afterAll(() => api.teardown());

const answer = (id: string, choice: string) =>
  api.request("/api/phone/answer", { method: "POST", body: JSON.stringify({ id, choice }), headers: { Origin: "http://localhost" } });
const questions = async () => (await api.json("/api/phone/questions")).items as { id: string; kind: string }[];
const pyRoundish = (n: number) => Math.round(n * 100) / 100;
const category = async (id: string) => (await api.json("/api/phone/spending")).categories.find((c: any) => c.category.id === id)?.amount ?? 0;

describe("the phone", () => {
  it("left to spend is the month's budget less free spending, shared over the days to payday", async () => {
    const m = await api.json("/api/phone/month");
    expect(m.left.amount).toBeCloseTo(m.left.budget - m.left.spent, 2);
    expect(m.left.per_day).toBeCloseTo(Math.max(0, m.left.amount) / m.days_left, 2);
    expect(m.spent).toBe((await api.json("/api/phone/spending")).total);
  });

  it("the demo's rent, power and phone are bills, and none of them is spending", async () => {
    const bills = (await api.json("/api/phone/bills")).items.filter((b: any) => !b.chosen).map((b: any) => b.name);
    expect(bills).toEqual(expect.arrayContaining(["Rent", "Power", "Phone"]));
    expect(await category("housing")).toBe(0);
  });

  it("water answered as a bill leaves spending and joins the bills, and what's left to spend stays the same", async () => {
    const before = await api.json("/api/phone/month");
    const water = (await questions()).find((q) => q.id === "bill:Eydap")!;
    expect(water).toBeTruthy();
    const utilities = await category("bills");
    const res = await answer(water.id, "yes");
    expect(res.status).toBe(200);
    expect((await res.json()).items.map((q: any) => q.id)).not.toContain(water.id);
    expect(await category("bills")).toBeCloseTo(utilities - 19, 2);
    const bills = await api.json("/api/phone/bills");
    expect(bills.items.find((b: any) => b.name === "Eydap")).toMatchObject({ status: "paid", amount: 19, chosen: false });
    const after = await api.json("/api/phone/month");
    expect(after.spent).toBeCloseTo(before.spent - 19, 2);
    expect(after.left.amount).toBeCloseTo(before.left.amount, 2);
  });

  it("a payment that looks like a subscription is added as one, apart from the bills", async () => {
    const claude = (await questions()).find((q) => q.id === "bill:Claude (Anthropic)")!;
    await answer(claude.id, "yes");
    const b = await api.json("/api/phone/bills");
    expect(b.items.find((x: any) => x.name === "Claude (Anthropic)")).toMatchObject({ chosen: true, status: "paid" });
    expect(b.subscriptions.paid_count).toBeGreaterThanOrEqual(1);
  });

  it("a payee that looks like a bill with no payments is linked to it", async () => {
    const gym = (await questions()).find((q) => q.kind === "same_bill")!;
    expect(gym.id).toContain("Gym Fitness Athletic");
    await answer(gym.id, "yes");
    expect((await api.json("/api/phone/bills")).items.find((b: any) => b.name === "Gym")).toMatchObject({ status: "paid", amount: 45 });
  });

  it("No is remembered and changes nothing", async () => {
    const q = (await questions()).find((x) => x.id === "bill:Vodafone")!;
    const before = await category("bills");
    expect((await answer(q.id, "no")).status).toBe(200);
    expect((await questions()).map((x) => x.id)).not.toContain(q.id);
    expect(await category("bills")).toBe(before);
  });

  it("a big payment is asked about as a one-off, and the answer takes it out of the month's budget", async () => {
    // A €1,400 laptop among the shopping trips, and one €1,000 paid the day €1,000 came out of savings.
    const user = await ensureUser(EMAIL);
    const add = (id: string, account: string, amount: number, merchant: string, category: string) =>
      db.asUser(user, () => db.connect((conn) => conn.execute(`INSERT INTO transactions(id, account, date, amount, currency, status, description, merchant, category, raw)
        VALUES(?, ?, '2026-10-16', ?, 'EUR', 'BOOK', ?, ?, ?, '{}')`, [id, account, amount, merchant, merchant, category])));
    await add("test-laptop", "demo-alpha-current", -1400, "Laptop Store", "shopping");
    await add("test-move", "demo-revolut", -1000, "To Alpha", "transfer");
    await add("test-sofa", "demo-alpha-current", -1000, "Sofa Shop", "leisure");
    await api.request("/api/habits/savings-accounts", { method: "PUT", body: JSON.stringify({ ids: ["demo-revolut"] }), headers: { Origin: "http://localhost" } });
    const before = { month: await api.json("/api/phone/month"), statement: await api.json("/api/phone/statement") };
    const qs = (await api.json("/api/phone/questions")).items;
    const laptop = qs.find((q: any) => q.id === "one_off:test-laptop");
    const sofa = qs.find((q: any) => q.id === "one_off:test-sofa");
    expect(laptop.choices.find((c: any) => c.primary).id).toBe("pay");
    expect(sofa.choices.find((c: any) => c.primary).id).toBe("savings");
    // The card says which payment, and each answer says what it changes, so nobody has to know what "one-off" means.
    expect([sofa.payee, sofa.date, sofa.title]).toEqual([expect.any(String), expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/), "Did your savings pay for this?"]);
    expect(sofa.detail).toMatch(/^About the same amount left .+ (that day|the day before)\.$/);
    expect(Object.fromEntries(sofa.choices.map((c: any) => [c.id, c.hint]))).toEqual({
      savings: "Stays in Leisure, but not in this month's budget or in what it kept.",
      pay: "Stays in Leisure, but not in the budget. It still lowers what the month kept.",
      no: "Counts in Leisure and this month's budget, as usual.",
    });
    expect(laptop.title).toBe("Was this a one-off?");

    // From this month's pay: out of the budget, still in what the month kept.
    await answer(laptop.id, "pay");
    let m = await api.json("/api/phone/month");
    expect(m.left.amount).toBeCloseTo(before.month.left.amount + 1400, 2);
    expect(m.one_offs.map((p: any) => [p.id, p.paid_from])).toEqual([["test-laptop", "pay"]]);
    expect((await api.json("/api/phone/statement")).kept).toBeCloseTo(before.statement.kept, 2);

    // From savings: out of the budget and out of kept, said under the statement.
    await answer(sofa.id, "savings");
    m = await api.json("/api/phone/month");
    expect(m.left.amount).toBeCloseTo(before.month.left.amount + 2400, 2);
    const st = await api.json("/api/phone/statement");
    expect([st.kept, st.from_savings]).toEqual([pyRoundish(before.statement.kept + 1000), 1000]);
    expect((await api.json("/api/phone/questions")).items.map((q: any) => q.id)).not.toContain(sofa.id);
    // Still spending in its category.
    expect(await category("shopping")).toBeGreaterThanOrEqual(1400);

    await db.asUser(user, () => db.connect(async (conn) => {
      await conn.execute("DELETE FROM transactions WHERE id LIKE 'test-%'");
      await conn.execute("DELETE FROM meta WHERE key = 'savings_accounts'");
    }));
  });

  it("a budget set on a category stays, and the automatic split shares the rest", async () => {
    const put = (category: string, amount: number | null) =>
      api.request("/api/phone/budget", { method: "PUT", body: JSON.stringify({ category, amount }), headers: { Origin: "http://localhost" } });
    const before = await api.json("/api/phone/category?category=groceries");
    const plan = async () => (await api.json("/api/plan")).plan.budgets as Record<string, number>;
    const total = Object.values(await plan()).reduce((a, b) => a + b, 0);
    expect([before.budget_set, before.can_budget]).toEqual([false, true]);
    const set = await (await put("groceries", 500)).json();
    expect([set.budget, set.budget_set]).toEqual([500, true]);
    const after = await plan();
    expect(after.groceries).toBe(500);
    // The month's money to spend is the same; the other categories gave up what groceries took.
    expect(Object.values(after).reduce((a, b) => a + b, 0)).toBeCloseTo(total, 0);
    const back = await (await put("groceries", null)).json();
    expect(back.budget_set).toBe(false);
    expect((await put("income", 100)).status).toBe(400);
    expect((await put("groceries", 99999)).status).toBe(400);
  });

  it("what to keep each month is the goal on top, and moves what's left to spend", async () => {
    const put = (keep: number) => api.request("/api/phone/keep", { method: "PUT", body: JSON.stringify({ keep }), headers: { Origin: "http://localhost" } });
    const before = await api.json("/api/phone/month");
    const m = await (await put((before.kept.goal ?? 0) + 100)).json();
    expect(m.kept.goal).toBe((before.kept.goal ?? 0) + 100);
    expect(m.left.amount).toBeCloseTo(before.left.amount - 100, 0);
    expect((await put(99999)).status).toBe(400);
    await put(before.kept.goal ?? 0);
  });

  it("a transfer switched on as pay gives the month its pay, and a month left out leaves Kept's total", async () => {
    const put = (path: string, b: object) => api.request(path, { method: "PUT", body: JSON.stringify(b), headers: { Origin: "http://localhost" } });
    const user = await ensureUser(EMAIL);
    // Pay sent on from a bank that isn't connected arrives as a transfer, so ebby doesn't count it.
    await db.asUser(user, () => db.connect((conn) => conn.execute(`INSERT INTO transactions(id, account, date, amount, currency, status, description, merchant, category, raw)
      VALUES('test-pay', 'demo-alpha-current', '2026-09-10', 1000, 'EUR', 'BOOK', 'From my other bank', 'From my other bank', 'transfer', '{}')`)));
    const before = await api.json("/api/phone/statement?month=2026-09");
    const pay = await api.json("/api/phone/pay?month=2026-09");
    expect(pay.items.find((i: any) => i.id === "test-pay")).toMatchObject({ kind: "transfer", counted: false, amount: 1000 });
    expect(pay.total).toBe(before.pay);

    const after = await (await put("/api/phone/pay", { month: "2026-09", id: "test-pay", counted: true })).json();
    expect(after.total).toBeCloseTo(before.pay + 1000, 2);
    const st = await api.json("/api/phone/statement?month=2026-09");
    expect([st.pay, st.kept]).toEqual([pyRoundish(before.pay + 1000), pyRoundish(before.kept + 1000)]);
    // The payment's own sheet says so, and null hands it back to its category.
    expect((await api.json("/api/payment?id=test-pay")).counts_as_pay).toBe(true);
    expect((await (await put("/api/payment/as-pay", { id: "test-pay", as_pay: null })).json()).counts_as_pay).toBe(false);
    expect((await api.json("/api/phone/statement?month=2026-09")).pay).toBe(before.pay);

    // Left out: still listed, but not in the total or the average.
    const kept = await api.json("/api/phone/kept");
    const sept = kept.months.find((m: any) => m.month === "2026-09");
    expect((await (await put("/api/phone/left-out", { month: "2026-09", left_out: true })).json()).left_out).toBe(true);
    const out = await api.json("/api/phone/kept");
    expect(out.months.find((m: any) => m.month === "2026-09").left_out).toBe(true);
    expect([out.total, out.finished]).toEqual([pyRoundish(kept.total - sept.kept), kept.finished - 1]);
    await put("/api/phone/left-out", { month: "2026-09", left_out: false });
    expect((await api.json("/api/phone/kept")).total).toBe(kept.total);
    await db.asUser(user, () => db.connect((conn) => conn.execute("DELETE FROM transactions WHERE id = 'test-pay'")));
  });

  it("answers to no question, or not one of the choices, are refused", async () => {
    expect((await answer("bill:Vodafone", "yes")).status).toBe(404);  // answered already
    const open = (await questions())[0];
    expect((await answer(open.id, "maybe")).status).toBe(400);
  });

  it("a bill whose usual day has passed is late, never due on a day behind us", () => {
    const item = { id: 1, name: "Power", kind: "fixed" as const, expected: 61, paid: 0, status: "due" as const, paid_on: null, due_on: "2026-12-06", count: 0 };
    expect(toBill(item, "2026-12-20")).toMatchObject({ status: "late", due_on: null, usual_day: 6, amount: 61 });
    expect(toBill(item, "2026-12-01")).toMatchObject({ status: "to_come", due_on: "2026-12-06" });
  });
});
