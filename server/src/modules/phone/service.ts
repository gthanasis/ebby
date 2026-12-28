/**
 * The iPhone app's screens, each worked out in one read: the phone shows what comes back and adds nothing up.
 *
 * Built from what the other features already know (the plan, kept, fixed costs, spending), so the phone and the web
 * agree to the cent. Spending here is always free spending: bills, own transfers and savings are never in it.
 */

import * as db from "../../shared/db.js";
import type { Conn } from "../../shared/db.js";
import * as accountsRepo from "../../shared/ledger/accounts.js";
import * as transactionsRepo from "../../shared/ledger/transactions.js";
import { CATEGORIES } from "../../shared/categories.js";
import { CASH_ACCOUNT } from "../../shared/constants.js";
import { fail } from "../../shared/http.js";
import { localToday, monthBounds, shift, thisMonth } from "../../shared/months.js";
import { PyDate, pyRound, sorted, sum } from "../../shared/utils/python.js";
import type { Commitment } from "../commitments/converters.js";
import { commitmentsView, fixedMonth } from "../commitments/service.js";
import { kept as keptMonths } from "../plan/kept.js";
import { budgetsFor, getPlan } from "../plan/service.js";
import { todayView } from "../plan/today.js";
import * as spending from "../spending/service.js";
import { sn } from "../spending/services.js";
import { toBill, toCategoryTotal, toPay, toPhoneCategory, toSetAside, toStatement } from "./converters.js";
import { openQuestions } from "./questions.js";

const ym = (month: string) => { const [y, m] = month.split("-").map(Number); return y * 12 + m; };

/** How many pay months back from this one: 0 for this month, -1 for the one before. Months ahead are refused. */
export function offsetOf(month: string): number {
  return Math.min(0, ym(month) - ym(thisMonth()));
}

/** The Month screen: what's left to spend until payday, and one line each for bills, kept and questions. */
export async function month(conn: Conn) {
  const t = await todayView(conn);
  const today = PyDate.fromisoformat(t.today);
  const daysLeft = Math.max(1, PyDate.fromisoformat(t.end).diffDays(today));
  const left = t.ideal ? {
    amount: pyRound(t.ideal.budget - t.spent, 2),
    per_day: pyRound(Math.max(0, t.ideal.budget - t.spent) / daysLeft, 2),
    budget: t.ideal.budget, spent: t.spent, projected: t.projected,
  } : null;
  const bills = await billsOf(conn, t.month);
  const [current] = (await keptMonths(conn, 0)).months;
  const synced = (await db.connections(conn)).filter((x) => x.session_id && x.last_sync).map((x) => x.last_sync!).sort();
  return {
    month: t.month, start: t.start, end: t.end, today: t.today, days_left: daysLeft, left, spent: t.spent,
    bills: { left: bills.left, paid_count: bills.paid_count, to_come_count: bills.to_come_count }, subscriptions: bills.subscriptions,
    kept: { so_far: current.kept, heading_for: current.projected, goal: (await getPlan(conn))?.keep ?? null },
    questions: (await openQuestions(conn)).length,
    watch: t.watch.map((w) => toCategoryTotal(w)),
    one_offs: t.one_offs.map((p) => ({ id: p.id, date: p.date, name: p.name, amount: p.amount, category: toPhoneCategory(p.category), paid_from: p.one_off })),
    updated_at: synced[0] ?? null,
    accounts: (await accountsRepo.withCounts(conn)).filter((a) => a.id !== CASH_ACCOUNT).length,
  };
}

/** Every bill in a pay month: still to come and late first, then paid, then those paid every few months. */
export async function billsOf(conn: Conn, key: string) {
  const today = localToday().isoformat();
  const fixed = await fixedMonth(conn, key);
  const costs = (await commitmentsView(conn, thisMonth())).items as Commitment[];
  const inMonth = new Set(fixed.items.map((i) => i.id));
  const items = [
    ...fixed.items.map((i) => toBill(i, today)),
    ...sorted(costs.filter((c) => c.every_months > 1 && !inMonth.has(c.id)), (c) => [c.next_date ?? "", c.name]).map(toSetAside),
  ];
  const order = { late: 0, to_come: 1, paid: 2, set_aside: 3 };
  const ordered = sorted(items, (i) => [order[i.status], i.status === "paid" ? "" : i.due_on ?? "9999"]);
  const questions = await openQuestions(conn);
  const suggested = questions.filter((q) => q.kind === "bill").map((q) => ({ name: q.name, monthly: q.amount, chosen: q.chosen, question: q.id }));
  const summary = (chosen: boolean) => {
    const mine = ordered.filter((i) => i.chosen === chosen);
    const due = mine.filter((i) => i.status === "to_come" || i.status === "late");
    return { left: pyRound(sum(due.map((i) => i.amount)), 2), paid_count: mine.filter((i) => i.status === "paid").length, to_come_count: due.length };
  };
  return { month: key, ...summary(false), subscriptions: summary(true), items: ordered, suggested };
}

/** A pay month's free spending by category, against a usual month by the same day. */
export async function spendingOf(conn: Conn, key: string) {
  const off = offsetOf(key);
  const v = await spending.view(conn, "month", off);
  const [start, end] = monthBounds(v.key);
  const bills = await fixedMonth(conn, v.key);
  return {
    month: v.key, start, end, partial: v.partial, total: v.total, count: v.count, usual: v.usual ?? 0,
    bills: bills.paid,
    categories: v.categories.map(toCategoryTotal),
    prev_month: v.can_prev ? shift(v.key, -1) : null, next_month: v.can_next ? shift(v.key, 1) : null,
  };
}

/** One category in a pay month: who it went to and every payment, newest first. */
export async function categoryOf(conn: Conn, category: string, key: string) {
  const off = offsetOf(key);
  const c = await spending.category(conn, category, "month", off);
  const [a, b] = spending.bounds("month", off);
  const today = localToday();
  const rows = a.n <= today.n ? (await spending.rows(conn, a, b.n < today.n ? b : today)).filter((r) => r.category === category) : [];
  const plan = await getPlan(conn);
  const budget = plan && CATEGORIES[category]?.[2] ? budgetsFor(plan, c.key)[category] ?? null : null;
  return {
    month: c.key, category: toPhoneCategory(category), total: c.total, count: c.count, usual: c.usual_month,
    budget, budget_set: plan?.set?.[category] != null, can_budget: plan != null && Boolean(CATEGORIES[category]?.[2]),
    payees: c.services.map((s) => ({ name: s.name, amount: s.spent, count: s.count })),
    payments: sorted(rows, (r) => [r.date, r.id], true).map((r) => ({
      id: r.id, date: r.date, name: r.name, amount: r.amount, category: toPhoneCategory(r.category),
    })),
  };
}

/** What each of the last pay months kept, oldest first, from the first month pay was seen: before it the history
 * holds only the tail of some spending, which would read as a loss. */
export async function keptOf(conn: Conn, count: number) {
  const k = await keptMonths(conn, count);
  const first = k.months.findIndex((m) => m.income > 0);
  k.months = first === -1 ? k.months.slice(-1) : k.months.slice(first);
  const finished = k.months.filter((m) => !m.partial && m.income > 0 && !m.left_out);
  return {
    goal: k.goal, total: pyRound(sum(finished.map((m) => m.kept)), 2), average: k.average, finished: finished.length,
    months: k.months.map((m) => ({ month: m.month, start: m.start, end: m.end, partial: m.partial, kept: m.kept, projected: m.projected, left_out: m.left_out })),
  };
}

/** One pay month's bottom line. */
export async function statementOf(conn: Conn, key: string) {
  const k = await keptMonths(conn, -offsetOf(key));
  const m = k.months[0];
  const fromSavings = (await transactionsRepo.oneOffs(conn, m.start, PyDate.fromisoformat(m.end).addDays(-1).isoformat()))
    .filter((p) => p.one_off === "savings");
  return toStatement(m, k.goal, pyRound(sum(fromSavings.map((p) => p.amount)), 2));
}

/** Everything that came in during a pay month, and whether each counts as pay: pay that reached a bank that isn't
 * connected comes in as a transfer, and switching it on gives the month its pay. */
export async function payOf(conn: Conn, key: string) {
  const [start, end] = monthBounds(key);
  const rows = await transactionsRepo.moneyIn(conn, start, end);
  return toPay(key, start, end, rows.map((r) => ({ ...r, name: sn(r), account: r.account_name })));
}

/** Says whether one payment that came in during the month counts as pay. */
export async function setPay(conn: Conn, key: string, id: string, counted: boolean) {
  if (!(await transactionsRepo.setAsPay(conn, id, counted))) fail(404, "No such money in");
  return payOf(conn, key);
}

/** Leaves a pay month out of what Kept adds up, or puts it back. */
export async function setLeftOut(conn: Conn, key: string, out: boolean) {
  const months = new Set((await db.getMeta(conn, "kept_left_out")) ?? []);
  if (out) months.add(key); else months.delete(key);
  await db.setMeta(conn, "kept_left_out", sorted([...months], (m) => m));
  return statementOf(conn, key);
}

/** Payments whose payee or description holds the words, newest first, across every month. */
export async function search(conn: Conn, q: string, limit = 50) {
  const { rows, total } = await transactionsRepo.list(conn, { search: q }, limit, 0);
  return {
    q, more: total > rows.length,
    items: rows.map((r) => ({ id: r.id, date: r.date, name: sn(r), amount: -r.amount, category: toPhoneCategory(r.category) })),
  };
}
