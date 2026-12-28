/** Rows into the shapes the iPhone app draws: pure functions, no database. */

import { CATEGORIES } from "../../shared/categories.js";
import { PyDate, pyRound, sum } from "../../shared/utils/python.js";
import type { FixedItem } from "../commitments/converters.js";

/** An SF Symbol per category, for the phone. One missing falls back to a plain circle, never blank. */
const SYMBOLS: Record<string, string> = {
  groceries: "cart", eating_out: "fork.knife", delivery: "takeoutbag.and.cup.and.straw", coffee_bars: "cup.and.saucer",
  car: "car", subscriptions: "laptopcomputer", shopping: "bag", bills: "doc.text", housing: "house",
  loans: "building.columns", insurance: "checkmark.shield", health: "heart", personal_care: "scissors", travel: "airplane",
  leisure: "ticket", pets: "pawprint", kids: "figure.and.child.holdinghands", education: "graduationcap", gifts: "gift",
  people: "person.2", cash: "banknote", fees: "percent", other: "ellipsis.circle",
  income: "arrow.down.circle", transfer: "arrow.left.arrow.right", investments: "chart.line.uptrend.xyaxis", card_payment: "creditcard",
};

export function toPhoneCategory(id: string) {
  const label = (CATEGORIES[id] ?? [id])[0];
  return { id, label, symbol: SYMBOLS[id] ?? "circle" };
}

/** Every category a payment can be moved to, spending first, in the order the rules list them. */
export function toPhoneCategories() {
  return Object.entries(CATEGORIES).sort(([, a], [, b]) => Number(b[2]) - Number(a[2])).map(([id]) => toPhoneCategory(id));
}

export const toCategoryTotal = (c: { category: string; spent: number; count: number; usual: number }) =>
  ({ category: toPhoneCategory(c.category), amount: c.spent, count: c.count, usual: c.usual });

export interface CycleCost { id: number; name: string; kind: string; monthly_limit: number; every_months: number; set_aside?: number;
  amount: number | null; next_date: string | null }

/** A bill this month. A due date already behind today isn't a date to come: it's late, with the day it usually goes. */
export function toBill(item: FixedItem, today: string) {
  const late = item.status === "due" && item.due_on != null && item.due_on < today;
  return {
    id: item.id, name: item.name, status: item.status === "paid" ? "paid" as const : late ? "late" as const : "to_come" as const,
    amount: item.status === "paid" ? item.paid : pyRound(Math.max(0, item.expected - item.paid), 2),
    chosen: item.kind === "chosen",
    usual: item.expected, over_usual: item.status === "paid" && item.paid > item.expected * 1.1 + 1,
    paid_on: item.paid_on, due_on: late ? null : item.due_on, usual_day: late ? PyDate.fromisoformat(item.due_on!).day : null,
    every_months: 1, set_aside: null, next_amount: null, next_date: null,
  };
}

/** A cost paid every few months that isn't due this month: its monthly share, what's put aside by now, the next one. */
export function toSetAside(c: CycleCost) {
  return {
    id: c.id, name: c.name, status: "set_aside" as const, chosen: c.kind === "chosen", amount: c.monthly_limit, usual: c.monthly_limit, over_usual: false,
    paid_on: null, due_on: null, usual_day: null, every_months: c.every_months, set_aside: c.set_aside ?? 0,
    next_amount: c.amount ?? pyRound(c.monthly_limit * c.every_months, 2), next_date: c.next_date,
  };
}

/** pay − bills − spending = kept. */
export function toStatement(m: { month: string; start: string; end: string; partial: boolean; income: number; spending: number;
  fixed: number; kept: number; projected: number | null; left_out: boolean }, goal: number | null, fromSavings: number) {
  return {
    month: m.month, start: m.start, end: m.end, partial: m.partial, pay: m.income, bills: m.fixed, spending: m.spending,
    kept: m.kept, projected: m.projected, goal, from_savings: fromSavings, left_out: m.left_out,
  };
}

/** What came in during a pay month, each with the name Spending gives its payee; total: what counts as pay. */
export function toPay(month: string, start: string, end: string,
  rows: { id: string; date: string; name: string; account: string; amount: number; category: string; counted: boolean }[]) {
  const kind = (c: string) => (c === "income" ? "income" : c === "transfer" ? "transfer" : "other") as "income" | "transfer" | "other";
  return {
    month, start, end, total: pyRound(sum(rows.filter((r) => r.counted).map((r) => r.amount)), 2),
    items: rows.map((r) => ({ id: r.id, date: r.date, name: r.name, account: r.account, amount: pyRound(r.amount, 2), kind: kind(r.category), counted: r.counted })),
  };
}
