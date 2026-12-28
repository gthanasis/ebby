/**
 * Sorting the payments the app couldn't place, one at a time.
 *
 * Banks send no time or place, so each payment comes with what can be told about it: when it was, the type of shop
 * the bank files it under, what else was paid that day, and earlier payments to the same payee. The sorting agent
 * (agent.ts) reads the same and leaves its guess and reason, which the sorter shows. Answering moves every payment
 * to that payee, now and later.
 */

import type { Conn, Row } from "../../shared/db.js";
import * as transactionsRepo from "../../shared/ledger/transactions.js";
import { fmt2, PyDate } from "../../shared/utils/python.js";
import * as ai from "./ai.js";
import { type SortItem, toSortItem } from "./converters.js";
import * as decisionsRepo from "./decisions_repo.js";
import type { Decision } from "./decisions_repo.js";
import { CATEGORIES } from "../../shared/categories.js";
import * as spending from "../spending/service.js";
import { localToday } from "../../shared/months.js";
import { questions } from "../spending/questions.js";
import type { SorterGuess } from "../../types/entities.js";

/** The agent's open question about a payee, as the sorter shows it: its first guess and why. */
export function guessOf(d: Decision | undefined): SorterGuess | null {
  return d && d.action === "asked" && d.answer == null && d.category ? { category: d.category, reason: d.reason, at: d.created_at } : null;
}

/** Every payee waiting in Other, each with what can be told about its latest payment. */
export async function items(conn: Conn, limit = 50): Promise<SortItem[]> {
  const decisions = new Map((await decisionsRepo.all(conn)).map((d) => [d.service, d]));
  const out: SortItem[] = [];
  for (const q of await questions(conn, limit)) {
    const item = await describe(conn, q, guessOf(decisions.get(q.service)));
    if (item) out.push(item);
  }
  return out;
}

/** One payee left in Other (a row of questions()), with its latest payment's facts. */
export async function describe(conn: Conn, q: Row, guess: SorterGuess | null): Promise<SortItem | null> {
  const t = await transactionsRepo.withAccount(conn, q.tx_id);
  if (!t) return null;
  const d = PyDate.fromisoformat(t.date);
  const sameDay = await spending.rows(conn, d, d);
  const history = await transactionsRepo.earlierToPayee(conn, t.merchant, t.description, t.id);
  return toSortItem(q, t, localToday(), sameDay, history, guess);
}

/** What can be told about a payee, as the agent reads it. */
export function facts(item: SortItem): string {
  const lines = [`Payee "${item.service}": €${fmt2(item.amount)} on ${item.date}, ${item.days_ago} days ago, a ${ai.dayName(PyDate.fromisoformat(item.date))}, `
    + `by ${item.how}. Bank text: "${item.description}".`];
  if (item.count > 1) lines.push(`${item.count} such payments in the last 90 days, €${fmt2(item.total)} in all.`);
  lines.push(`Shop type from the bank: ${item.shop || "none given"}.`);
  lines.push("Other payments that day: " + (item.same_day.map((p) => `${p.name} €${fmt2(p.amount)} (${p.category})`).join("; ") || "none") + ".");
  lines.push("Earlier payments to this payee: " + (item.history.map((h) => `${h.date} €${fmt2(h.amount)}`).join("; ") || "none") + ".");
  return lines.join("\n");
}

/** "id: name" for every category, as the prompts list them. */
export const categoryList = () => Object.entries(CATEGORIES).map(([k, v]) => `${k}: ${v[0]}`).join("; ");
