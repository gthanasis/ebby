// What the app changes through the API, checked the way the app sees it: through the reads.
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { EMAIL } from "../../src/modules/demo/seed.js";
import { ensureUser } from "../../src/modules/account/repo.js";
import * as db from "../../src/shared/db.js";
import { contractApp } from "./contract.js";

let api: Awaited<ReturnType<typeof contractApp>>;
beforeAll(async () => { api = await contractApp("ebby_ts_api_writes"); });
afterAll(() => api.teardown());

const send = (method: string, path: string, data?: unknown) =>
  api.request(path, { method, ...(data === undefined ? {} : { body: JSON.stringify(data) }), headers: { Origin: "http://localhost" } });
const first = async (path: string) => (await api.json(path)).rows[0];
const spent = async (category: string) => (await api.json("/api/overview")).by_category.find((c: any) => c.category === category)?.amount ?? 0;
const categoriesOf = async (merchant: string) =>
  new Set((await api.json(`/api/transactions?q=${encodeURIComponent(merchant)}&limit=500`)).rows.filter((t: any) => t.merchant === merchant).map((t: any) => t.category));
const services = async (category: string) => new Set((await api.json(`/api/category/${category}`)).services.map((s: any) => s.name));

describe("writes", () => {
  it("moving a payment, then its payee", async () => {
    const tx = await first("/api/transactions?q=wolt");
    const before = await spent("delivery");
    const one = await (await send("PUT", `/api/transactions/${encodeURIComponent(tx.id)}/category`, { category: "eating_out" })).json();
    expect(one.rule).toBe(`tx:${tx.id}`);
    expect(one.others).toBeGreaterThan(0);
    expect(await spent("delivery")).toBeLessThan(before);  // only that one payment moved
    const all = await (await send("PUT", `/api/transactions/${encodeURIComponent(tx.id)}/category`, { category: "eating_out", all_from_merchant: true })).json();
    expect([all.rule, all.others]).toEqual([tx.merchant, 0]);
    expect(await categoriesOf(tx.merchant)).toEqual(new Set(["eating_out"]));
  });

  it("unknown categories and payments are refused", async () => {
    const tx = await first("/api/transactions");
    expect((await send("PUT", `/api/transactions/${encodeURIComponent(tx.id)}/category`, { category: "yachts" })).status).toBe(400);
    expect((await send("PUT", "/api/transactions/no-such-id/category", { category: "groceries" })).status).toBe(404);
  });

  it("naming a payee renames all its payments, keeps their category, and can be undone", async () => {
    const tx = await first("/api/transactions?q=spotify");
    const payments = (await api.json("/api/transactions?q=spotify&limit=500")).rows.length;
    const name = (n: string) => send("PUT", `/api/transactions/${encodeURIComponent(tx.id)}/payee`, { name: n });
    await send("PUT", `/api/transactions/${encodeURIComponent(tx.id)}/category`, { category: "subscriptions", all_from_merchant: true });
    expect(await (await name("  Phone   bill ")).json()).toEqual({ ok: true, payee: "Spotify", merchant: "Phone bill", payments });
    expect(await categoriesOf("Phone bill")).toEqual(new Set(["subscriptions"]));  // the rule made under the bank's name holds
    expect(await services("subscriptions")).toContain("Phone bill");
    await send("PUT", `/api/transactions/${encodeURIComponent(tx.id)}/category`, { category: "subscriptions" });  // re-sorting keeps the name
    expect((await api.json(`/api/transactions?q=spotify&limit=500`)).rows.every((t: any) => t.merchant === "Phone bill")).toBe(true);
    expect(await (await name("")).json()).toMatchObject({ payee: "Spotify", merchant: "Spotify", payments });
    expect(await categoriesOf("Spotify")).toEqual(new Set(["subscriptions"]));
  });

  it("naming a payee a fixed cost covers keeps its payments with the fixed cost", async () => {
    const tx = await first("/api/transactions?q=spotify");
    const outside = async () => (await api.json("/api/spending?range=year")).payments.filter((p: any) => p.name === "Spotify" || p.name === "Home internet").length;
    const before = await outside();
    await send("POST", "/api/commitments", { name: "Internet", kind: "fixed", monthly_limit: 50, services: ["Spotify"] });
    expect(await outside()).toBe(0);
    await send("PUT", `/api/transactions/${encodeURIComponent(tx.id)}/payee`, { name: "Home internet" });
    const cost = (await api.json("/api/commitments")).items.find((c: any) => c.name === "Internet");
    expect(cost.services).toEqual(["Home internet"]);
    expect(await outside()).toBe(0);  // still the fixed cost's, not spending
    expect((await api.json(`/api/payment?id=${encodeURIComponent(tx.id)}`))).toMatchObject({ commitment: "Internet", named: true });
    await send("PUT", `/api/transactions/${encodeURIComponent(tx.id)}/payee`, { name: "" });
    expect((await api.json("/api/commitments")).items.find((c: any) => c.name === "Internet").services).toEqual(["Spotify"]);
    expect((await api.json(`/api/payment?id=${encodeURIComponent(tx.id)}`))).toMatchObject({ commitment: "Internet", named: false });
    await send("DELETE", `/api/commitments/${cost.id}`);
    expect(await outside()).toBe(before);
  });

  it("a payment with no payee can't be named", async () => {
    const card = (await api.json("/api/transactions?limit=500")).rows.find((t: any) => t.is_card && !t.merchant);
    expect((await send("PUT", `/api/transactions/${encodeURIComponent(card.id)}/payee`, { name: "Someone" })).status).toBe(400);
    expect((await send("PUT", "/api/transactions/no-such-id/payee", { name: "Someone" })).status).toBe(404);
    expect((await send("PUT", `/api/transactions/${encodeURIComponent(card.id)}/payee`, { name: "x".repeat(61) })).status).toBe(422);
  });

  it("a payee answered in the sorter can be taken back", async () => {
    const service = [...await services("groceries")].sort()[0] as string;
    expect((await send("POST", "/api/assistant/answer", { service, category: "shopping" })).status).toBe(200);
    expect((await services("groceries")).has(service)).toBe(false);
    expect((await services("shopping")).has(service)).toBe(true);
    expect((await (await send("POST", "/api/sorter/undo", { service })).json()).moved).toBeGreaterThan(0);
    expect((await services("groceries")).has(service)).toBe(true);
  });

  it("goals are added, changed and removed", async () => {
    const count = (await api.json("/api/goals")).length;
    expect((await send("POST", "/api/goals", { name: "Bike", price: 600, target_date: "2026-09-01" })).status).toBe(400);  // past
    const goals = await (await send("POST", "/api/goals", { name: "Bike", price: 600, target_date: "2027-04-01", saved: 50 })).json();
    expect(goals.length).toBe(count + 1);
    const bike = goals.find((g: any) => g.name === "Bike");
    expect((await send("PATCH", `/api/goals/${bike.id}`, { add: 100 })).status).toBe(200);
    expect((await api.json("/api/goals")).find((g: any) => g.id === bike.id).saved).toBe(150);
    expect([200, 204]).toContain((await send("DELETE", `/api/goals/${bike.id}`)).status);
    expect((await api.json("/api/goals")).length).toBe(count);
  });

  it("a commitment takes its payments out of free spending", async () => {
    const tx = await first("/api/transactions?category=bills");
    const before = await spent("bills");
    expect((await send("POST", "/api/commitments", { name: "Phone and power", kind: "fixed", monthly_limit: 150, services: [tx.merchant] })).status).toBe(200);
    expect(await spent("bills")).toBeLessThan(before);
    const cid = (await api.json("/api/commitments")).items.find((c: any) => c.name === "Phone and power").id;
    expect((await send("POST", "/api/commitments", { name: "Insurance", monthly_limit: 0, every_months: 6, amount: 300 })).status).toBe(400);
    expect([200, 204]).toContain((await send("DELETE", `/api/commitments/${cid}`)).status);
    expect(await spent("bills")).toBe(before);
  });

  it("the plan, and a month's working limit that adds up to itself", async () => {
    const plan = (await api.json("/api/plan")).plan;
    expect((await send("PUT", "/api/plan", { take_home: 2600, keep: 300 })).status).toBe(200);
    expect((await api.json("/api/plan")).plan.take_home).toBe(2600);
    expect((await send("PUT", "/api/plan/limit", { month: "2026-10", limit: 1800 })).status).toBe(200);
    expect((await send("PUT", "/api/plan/limit", { month: "October", limit: 1800 })).status).toBe(422);
    expect((await api.json("/api/pace")).planned).toBe(1800);
    // Overview works from the month's own limit, and still knows what the plan alone gives.
    const ideal = (await api.json("/api/home")).month.ideal;
    expect(ideal.budget).toBe(1800);
    expect(ideal.planned).not.toBe(1800);
    await send("PUT", "/api/plan", { take_home: plan.take_home, keep: plan.keep });
  });

  it("payday decides where the pay month starts", async () => {
    expect((await api.json("/api/pace")).start).toBe("2026-09-25");  // the demo is paid on the 25th
    expect((await send("PUT", "/api/settings", { payday: 1 })).status).toBe(200);
    const pace = await api.json("/api/pace");
    expect([pace.start, pace.end]).toEqual(["2026-10-01", "2026-11-01"]);
    await send("PUT", "/api/settings", { payday: 25 });
    expect((await api.json("/api/pace")).start).toBe("2026-09-25");
  });

  it("habits, the wishlist and yearly costs", async () => {
    const rule = await send("POST", "/api/habits/rules", { type: "fewer", category: "eating_out", target: 2 });
    expect(rule.status).toBe(200);
    const hid = (await rule.json()).id;
    expect((await send("PATCH", `/api/habits/rules/${hid}`, { target: 3 })).status).toBe(200);
    expect((await api.json(`/api/habits/rules/${hid}`)).target).toBe(3);
    expect([200, 204]).toContain((await send("DELETE", `/api/habits/rules/${hid}`)).status);

    expect((await send("POST", "/api/wishlist", { name: "", price: 10 })).status).toBe(400);
    await send("POST", "/api/wishlist", { name: "Headphones", price: 180 });
    const wish = (await api.json("/api/habits")).wishlist.find((w: any) => w.name === "Headphones");
    expect(wish).toBeDefined();
    expect((await send("POST", `/api/wishlist/${wish.id}/decide`, { decision: "maybe" })).status).toBe(400);
    expect((await send("POST", `/api/wishlist/${wish.id}/decide`, { decision: "skipped" })).status).toBe(200);

    expect((await send("POST", "/api/yearly", { name: "Car tax", yearly_amount: 180, due_month: 13 })).status).toBe(400);
    expect((await send("POST", "/api/yearly", { name: "Car tax", yearly_amount: 180, due_month: 12 })).status).toBe(200);
    expect((await api.json("/api/habits")).yearly.items.some((y: any) => y.name === "Car tax")).toBe(true);
  });

  it("moving a whole service", async () => {
    const name = [...await services("groceries")].sort().at(-1) as string;
    expect((await send("POST", "/api/service/move", { category: "groceries", name, to: "shopping" })).status).toBe(200);
    expect((await services("groceries")).has(name)).toBe(false);
    expect((await services("shopping")).has(name)).toBe(true);
  });

  it("a payment linked to a fixed cost by hand leaves spending, and comes back when unlinked", async () => {
    const tx = (await api.json("/api/spending")).payments.find((p: any) => p.category === "groceries");
    const before = (await api.json("/api/spending")).total;
    const cost = await (await send("POST", "/api/commitments", { name: "Lodging", kind: "fixed", monthly_limit: 500, off_bank: 0, services: ["nobody"] })).json();
    const cid = cost.items.find((c: any) => c.name === "Lodging").id;
    const linked = await (await send("PUT", "/api/payment/commitment", { id: tx.id, commitment_id: cid })).json();
    expect([linked.commitment, linked.pinned]).toEqual(["Lodging", true]);
    const after = await api.json("/api/spending");
    expect(after.total).toBeCloseTo(before - tx.amount, 2);
    expect(after.fixed.map((p: any) => p.id)).toContain(tx.id);
    const lodging = (await api.json("/api/fixed")).items.find((c: any) => c.id === cid);
    expect([lodging.status, lodging.paid]).toEqual(["paid", tx.amount]);
    // Matching the payees again (any commitment saved) keeps the link.
    await send("POST", "/api/commitments", { name: "Gym two", kind: "chosen", monthly_limit: 10, services: ["nobody either"] });
    expect((await api.json(`/api/payment?id=${encodeURIComponent(tx.id)}`)).commitment).toBe("Lodging");
    expect((await (await send("PUT", "/api/payment/commitment", { id: tx.id, commitment_id: null })).json()).commitment).toBeNull();
    expect((await api.json("/api/spending")).total).toBeCloseTo(before, 2);
    expect((await send("PUT", "/api/payment/commitment", { id: tx.id, commitment_id: 999999 })).status).toBe(404);
    expect((await send("PUT", "/api/payment/commitment", { id: "no-such-id", commitment_id: null })).status).toBe(404);
    for (const c of (await api.json("/api/commitments")).items.filter((c: any) => ["Lodging", "Gym two"].includes(c.name))) await send("DELETE", `/api/commitments/${c.id}`);
  });

  it("a payment its payee links to a fixed cost can be marked as spending, and stays so", async () => {
    const service = (await api.json("/api/commitments/services"))[0].service;
    const saved = await (await send("POST", "/api/commitments", { name: "Store sub", kind: "fixed", monthly_limit: 10, services: [service] })).json();
    const cid = saved.items.find((c: any) => c.name === "Store sub").id;
    const tx = (await api.json(`/api/transactions?commitment=${cid}`)).rows[0];
    expect(tx).toBeDefined();
    const marked = await (await send("PUT", "/api/payment/commitment", { id: tx.id, commitment_id: null })).json();
    expect([marked.commitment_id, marked.pinned]).toEqual([null, true]);
    // Matching the payees again (any commitment saved) leaves it as spending.
    await send("POST", "/api/commitments", { name: "Gym three", kind: "chosen", monthly_limit: 10, services: ["nobody at all"] });
    expect((await api.json(`/api/payment?id=${encodeURIComponent(tx.id)}`)).commitment_id).toBeNull();
    expect((await api.json(`/api/transactions?commitment=${cid}`)).rows.map((r: any) => r.id)).not.toContain(tx.id);
    // Picking the cost again links it by hand.
    expect((await (await send("PUT", "/api/payment/commitment", { id: tx.id, commitment_id: cid })).json()).commitment_id).toBe(cid);
    for (const c of (await api.json("/api/commitments")).items.filter((c: any) => ["Store sub", "Gym three"].includes(c.name))) await send("DELETE", `/api/commitments/${c.id}`);
  });

  it("a one-off stays spending but leaves the month's budget, and kept when savings paid it", async () => {
    // €900 moved out of savings (the Revolut account, made savings) on the 15th, and an €880 bike bought from the
    // current account that day. A second €880 three days later and a €100 one that day don't look paid from savings.
    const user = await ensureUser(EMAIL);
    const add = (id: string, account: string, date: string, amount: number, merchant: string, category: string) =>
      db.asUser(user, () => db.connect((conn) => conn.execute(`INSERT INTO transactions(id, account, date, amount, currency, status, description, merchant, category, raw)
        VALUES(?, ?, ?, ?, 'EUR', 'BOOK', ?, ?, ?, '{}')`, [id, account, date, amount, merchant, merchant, category])));
    await add("test-move", "demo-revolut", "2026-10-15", -900, "To Alpha", "transfer");
    await add("test-bike", "demo-alpha-current", "2026-10-15", -880, "Moto Shop", "shopping");
    await add("test-late", "demo-alpha-current", "2026-10-18", -880, "Moto Shop", "shopping");
    await add("test-small", "demo-alpha-current", "2026-10-15", -100, "Helmet Shop", "shopping");
    await send("PUT", "/api/habits/savings-accounts", { ids: ["demo-revolut"] });
    const sheet = (id: string) => api.json(`/api/payment?id=${id}`);
    const before = { home: (await api.json("/api/home")).month, pace: (await api.json("/api/pace")).total, shopping: await spent("shopping"),
      spending: (await api.json("/api/spending?range=month")).total, kept: (await api.json("/api/phone/statement")).kept };

    expect(before.home.savings_suggest).toEqual([{ id: "test-bike", date: "2026-10-15", amount: 880, category: "shopping", name: "Moto Shop", account: "Revolut EUR", moved: 900 }]);
    expect((await sheet("test-bike")).savings_move).toEqual({ account: "Revolut EUR", amount: 900, date: "2026-10-15" });
    expect((await sheet("test-late")).savings_move).toBeNull();

    const mark = async (one_off: string) => (await send("PUT", "/api/payment/one-off", { id: "test-bike", one_off })).json();
    const marked = await mark("savings");
    expect([marked.one_off, marked.savings_move]).toEqual(["savings", null]);
    const home = (await api.json("/api/home")).month;
    expect(home.spent).toBeCloseTo(before.home.spent - 880, 2);
    expect(home.one_offs.map((p: any) => [p.id, p.amount, p.one_off])).toEqual([["test-bike", 880, "savings"]]);
    // Savings paid for it, so this month's pay kept that much more.
    expect((await api.json("/api/phone/statement")).kept).toBeCloseTo(before.kept + 880, 2);
    expect(home.savings_suggest).toEqual([]);
    expect((await api.json("/api/pace")).total).toBeCloseTo(before.pace - 880, 2);
    // Still spending: in its category and on the Spending screens.
    expect(await spent("shopping")).toBeCloseTo(before.shopping, 2);
    expect((await api.json("/api/spending?range=month")).total).toBeCloseTo(before.spending, 2);

    // A one-off from this month's pay: still out of the budget, but the month's pay paid it, so kept is as before.
    expect((await mark("pay")).one_off).toBe("pay");
    expect((await api.json("/api/home")).month.spent).toBeCloseTo(before.home.spent - 880, 2);
    expect((await api.json("/api/phone/statement")).kept).toBeCloseTo(before.kept, 2);

    // Saying it wasn't puts it back in the month, and stops the suggestion.
    expect((await mark("no")).one_off).toBe("no");
    const after = (await api.json("/api/home")).month;
    expect([after.spent, after.one_offs, after.savings_suggest]).toEqual([before.home.spent, [], []]);
    expect((await send("PUT", "/api/payment/one-off", { id: "no-such-id", one_off: "savings" })).status).toBe(404);
    expect((await send("PUT", "/api/payment/one-off", { id: "test-bike", one_off: "maybe" })).status).toBe(422);

    await db.asUser(user, () => db.connect(async (conn) => {
      await conn.execute("DELETE FROM transactions WHERE id LIKE 'test-%'");
      await conn.execute("DELETE FROM meta WHERE key = 'savings_accounts'");
    }));
  });

  it("what the assistant remembers is added, changed and forgotten", async () => {
    const added = await (await send("POST", "/api/assistant/memory", { text: "  Transfers to Maria are my half of the rent. ", service: null })).json();
    expect(added[0]).toMatchObject({ text: "Transfers to Maria are my half of the rent.", source: "you", used: 0 });
    const fromPayment = await (await send("POST", "/api/assistant/memory", { text: "Presents, mostly", service: "Kotsovolos" })).json();
    expect(fromPayment[0]).toMatchObject({ source: "payment", service: "Kotsovolos" });
    expect((await send("POST", "/api/assistant/memory", { text: "   " })).status).toBe(400);
    const changed = await (await send("PUT", `/api/assistant/memory/${added[0].id}`, { text: "Maria: rent" })).json();
    expect(changed.find((m: any) => m.id === added[0].id).text).toBe("Maria: rent");
    for (const m of await api.json("/api/assistant/memory")) await send("DELETE", `/api/assistant/memory/${m.id}`);
    expect(await api.json("/api/assistant/memory")).toEqual([]);
  });

  it("a month can wait for the pay to arrive", async () => {
    expect((await send("PUT", "/api/settings", { month_start: "pay", pay_wait_days: 30 })).status).toBe(400);
    expect((await send("PUT", "/api/settings", { month_start: "pay", pay_wait_days: 5 })).status).toBe(200);
    const pay = (await api.json("/api/transactions?category=income&limit=500")).rows.filter((t: any) => t.amount >= 1000).map((t: any) => t.date);
    const home = await api.json("/api/home");
    expect(pay).toContain(home.month.start);  // the month began the day pay landed
    await send("PUT", "/api/settings", { month_start: "payday" });
    expect((await api.json("/api/pace")).start).toBe("2026-09-25");
  });

  it("what a month kept counts a cost paid every few months at its monthly share, paid that month or not", async () => {
    const before = await api.json("/api/kept?months=3");
    expect(before.months).toHaveLength(4);
    for (const m of before.months) expect(m.kept).toBeCloseTo(m.income - m.spending - m.fixed, 2);
    expect(before.months.at(-1).partial).toBe(true);
    // €1,200 of rent every 6 months, next due well after these months: €200 comes off every one of them.
    await send("POST", "/api/commitments", { name: "Rent ahead", kind: "fixed", monthly_limit: 200, every_months: 6, amount: 1200, next_date: "2027-03-01" });
    const after = await api.json("/api/kept?months=3");
    after.months.forEach((m: any, i: number) => expect(m.fixed).toBeCloseTo(before.months[i].fixed + 200, 2));
    expect(after.goal).toBe((await api.json("/api/plan")).plan.keep);
    expect(after.on_track).toBe(after.average >= after.goal);
    expect((await send("GET", "/api/kept?months=99")).status).toBe(400);
    const rent = (await api.json("/api/commitments")).items.find((c: any) => c.name === "Rent ahead");
    await send("DELETE", `/api/commitments/${rent.id}`);
  });
});
