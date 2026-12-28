/**
 * Questions: what ebby can't tell on its own, asked once, its guess first.
 *
 * - bill: a payment that comes back most months at a steady amount. Is it a bill (rent, power), or a subscription
 *   (streaming, the gym)? Yes makes it a fixed cost of that kind, so it leaves free spending; No is remembered and
 *   never asked again.
 * - same_bill: a bill with no payments yet, and a regular payee whose name looks like it (Gym, Gym Fitness Athletic).
 *   Yes links the payee to the bill.
 * - one_off: a big payment in this pay month or the last that looks like a one-off: about as much came out of a
 *   savings account that day or the day before, or it's far bigger than anything else in its category lately. Paid
 *   from savings, a one-off from this month's pay, or an ordinary payment: the answer is stored on the payment.
 * - category: a payee the rules left in Other that the sorting agent couldn't settle. Its guesses are the answers;
 *   one moves every payment to that payee, now and later. "None of these" leaves it for the sorter.
 * - change: something the sorting agent drafted (a payment it thinks is misfiled, a fixed cost it noticed). Yes makes
 *   the change, No drops it. These come first: ebby asks for them itself.
 *
 * Biggest first, a handful at a time. Nothing waits on an answer: until then a payment counts where the rules put it.
 */

import * as clock from "../../shared/clock.js";
import * as db from "../../shared/db.js";
import type { Conn } from "../../shared/db.js";
import { fail } from "../../shared/http.js";
import { isoUtc, pyDumps, pyRound, sorted } from "../../shared/utils/python.js";
import * as transactionsRepo from "../../shared/ledger/transactions.js";
import { monthBounds, localToday, shift, thisMonth } from "../../shared/months.js";
import * as commitmentsRepo from "../commitments/repo.js";
import { assignCommitments, servicesSeen } from "../commitments/service.js";
import { subscriptions } from "../spending/subscriptions.js";
import { resplit } from "../plan/service.js";
import { SAVINGS_MIN, savingsAccountIds } from "../plan/savings.js";
import { serviceName } from "../spending/services.js";
import { CATEGORIES } from "../../shared/categories.js";
import * as agent from "../assistant/agent.js";
import * as chat from "../assistant/service.js";
import { setServiceCategory } from "../banks/ingest.js";

const MOST = 5;       // questions open at once
const SMALLEST = 10;  // € a month: below this a regular payment isn't worth a question
const STEADY = 5;     // of the last 6 months
const BILL_CATEGORIES = new Set(["housing", "loans", "insurance", "bills", "education", "kids"]);
const ONE_OFF_MIN = 500;   // € : a payment smaller than this is never a one-off by size alone
const ONE_OFF_TIMES = 3;   // ... and it has to be this many times the biggest other in its category lately

export interface OpenQuestion {
  id: string; kind: "bill" | "same_bill" | "one_off" | "category" | "change"; name: string; amount: number; commitment: number | null; payment: string | null;
  chosen: boolean;
  title: string; detail: string; choices: { id: string; label: string; primary: boolean; hint?: string }[];
  /** For a question about one payment: whom it went to and when, shown above the amount. */
  payee?: string; date?: string;
}

/** Lower case, accents and punctuation gone, so "Γυμναστήριο" and "ΓΥΜΝΑΣΤΗΡΙΟ" or "Gym" and "GYM." are one word. */
const words = (s: string) => s.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().split(/[^\p{L}\p{N}]+/u).filter((w) => w.length >= 3);

/** Payments that look like bills: charged at a steady amount in at least 5 of the last 6 months (subscriptions,
 * power, the phone), or rent, loans and insurance paid as often. chosen when it's in a category people choose
 * (streaming, the gym) rather than one they must pay. Already a bill's payee: left out. */
async function looksLikeBills(conn: Conn, taken: Set<string>): Promise<{ service: string; monthly: number; chosen: boolean }[]> {
  const out = new Map<string, { monthly: number; chosen: boolean }>();
  const seen = await servicesSeen(conn);
  const categoryOf = new Map(seen.map((s) => [s.service, s.category]));
  for (const s of (await subscriptions(conn)).items) {
    if (!s.stale && !s.varies && s.months >= STEADY) out.set(s.name, { monthly: s.monthly, chosen: !BILL_CATEGORIES.has(categoryOf.get(s.name) ?? "bills") });
  }
  for (const s of seen) {
    if (s.months >= STEADY && BILL_CATEGORIES.has(s.category) && !out.has(s.service)) out.set(s.service, { monthly: pyRound(s.monthly * 6 / s.months, 2), chosen: false });
  }
  return [...out.entries()].filter(([n, v]) => v.monthly >= SMALLEST && !taken.has(n) && !n.startsWith("Card · ")).map(([service, v]) => ({ service, ...v }));
}

/** The questions still open, biggest first. */
export async function openQuestions(conn: Conn): Promise<OpenQuestion[]> {
  const declined = new Set((await db.getMeta(conn, "declined_questions")) ?? []);
  const bills = (await commitmentsRepo.all(conn)).map((c) => ({ ...c, services: JSON.parse(c.services) as string[] }));
  const empty = bills.filter((c) => !c.services.length && c.off_bank <= 0 && c.every_months === 1);
  const out: OpenQuestion[] = [];
  for (const s of await looksLikeBills(conn, new Set(bills.flatMap((c) => c.services)))) {
    const match = empty.find((c) => words(c.name).some((w) => words(s.service).includes(w)));
    if (match) {
      const id = `same_bill:${match.id}:${s.service}`;
      if (declined.has(id)) continue;
      out.push({
        id, kind: "same_bill", name: s.service, amount: s.monthly, commitment: match.id, payment: null, chosen: match.kind === "chosen",
        title: `Is ${s.service} your ${match.name}?`,
        detail: `Paid most months. Your ${match.name} ${match.kind === "chosen" ? "subscription" : "bill"} has no payments linked to it yet.`,
        choices: [{ id: "yes", label: `Yes, it's ${match.name}`, primary: true }, { id: "no", label: "No", primary: false }],
      });
      continue;
    }
    const id = `bill:${s.service}`;
    if (declined.has(id)) continue;
    out.push(s.chosen ? {
      id, kind: "bill", name: s.service, amount: s.monthly, commitment: null, payment: null, chosen: true,
      title: `Is ${s.service} a subscription you keep?`,
      detail: "Paid most months. Subscriptions and memberships are taken out first, so they never count as spending.",
      choices: [{ id: "yes", label: "Yes, a subscription", primary: true }, { id: "no", label: "No, it's spending", primary: false }],
    } : {
      id, kind: "bill", name: s.service, amount: s.monthly, commitment: null, payment: null, chosen: false,
      title: `Is ${s.service} a bill?`,
      detail: "Paid most months. Bills are taken out first, so they never count as spending.",
      choices: [{ id: "yes", label: "Yes, a bill", primary: true }, { id: "no", label: "No, it's spending", primary: false }],
    });
  }
  out.push(...await oneOffQuestions(conn));
  out.push(...await categoryQuestions(conn));
  return [...await drafts(conn), ...sorted(out, (q) => [-q.amount, q.id])].slice(0, MOST);
}

/** The sorting agent's drafts, oldest first. */
async function drafts(conn: Conn): Promise<OpenQuestion[]> {
  return (await chat.agentDrafts(conn)).map((d) => ({
    id: `change:${d.id}`, kind: "change", name: "", amount: 0, commitment: null, payment: null, chosen: false,
    title: d.summary, detail: d.detail ?? "Nothing changes until you say yes.",
    choices: [{ id: "yes", label: "Yes, do it", primary: true }, { id: "no", label: "No", primary: false }],
  }));
}

/** Big payments in this pay month or the last that look like one-offs and haven't been answered. Savings paying for
 * it is the guess when about as much came out of a savings account then; this month's pay otherwise. */
async function oneOffQuestions(conn: Conn): Promise<OpenQuestion[]> {
  const [from] = monthBounds(shift(thisMonth(), -1));
  const to = localToday().isoformat();
  const name = (r: transactionsRepo.PayeeFields) => serviceName(r.merchant, r.description, Boolean(r.is_card), r.mcc);
  const asked = new Map<string, OpenQuestion>();
  for (const r of await transactionsRepo.looksFromSavings(conn, await savingsAccountIds(conn), from, to, SAVINGS_MIN)) {
    asked.set(r.id, {
      id: `one_off:${r.id}`, kind: "one_off", name: name(r), amount: pyRound(r.amount, 2), commitment: null, payment: r.id, chosen: false,
      payee: name(r), date: r.date,
      title: "Did your savings pay for this?",
      detail: `About the same amount left ${r.savings} ${r.moved_on === r.date ? "that day" : "the day before"}.`,
      choices: [
        { id: "savings", label: "Yes, savings paid for it", primary: true, hint: oneOffHints(r.category).savings },
        { id: "pay", label: "No, my pay covered it, as a one-off", primary: false, hint: oneOffHints(r.category).pay },
        { id: "no", label: "No, it's a normal payment", primary: false, hint: oneOffHints(r.category).no },
      ],
    });
  }
  for (const r of await transactionsRepo.looksOneOff(conn, from, to, ONE_OFF_MIN, ONE_OFF_TIMES)) {
    if (asked.has(r.id)) continue;
    asked.set(r.id, {
      id: `one_off:${r.id}`, kind: "one_off", name: name(r), amount: pyRound(r.amount, 2), commitment: null, payment: r.id, chosen: false,
      payee: name(r), date: r.date,
      title: "Was this a one-off?",
      detail: `It's far bigger than anything else in ${label(r.category)} lately.`,
      choices: [
        { id: "pay", label: "Yes, a one-off from my pay", primary: true, hint: oneOffHints(r.category).pay },
        { id: "savings", label: "Yes, and savings paid for it", primary: false, hint: oneOffHints(r.category).savings },
        { id: "no", label: "No, it's a normal payment", primary: false, hint: oneOffHints(r.category).no },
      ],
    });
  }
  return [...asked.values()];
}

/** The sorting agent's open questions: its guesses first, likeliest filled. amount: what went to the payee in the
 * last 90 days. */
async function categoryQuestions(conn: Conn): Promise<OpenQuestion[]> {
  return (await agent.openAsks(conn)).map((d) => ({
    id: `category:${d.service}`, kind: "category", name: d.service, amount: d.amount, commitment: null, payment: d.tx_id, chosen: false,
    payee: d.service, date: d.date,
    title: "What was this?",
    detail: d.reason,
    choices: [
      ...d.guessed.map((c, i) => ({ id: c, label: label(c), primary: i === 0 })),
      { id: "none", label: "None of these", primary: false },
    ],
  }));
}

const label = (category: string) => (CATEGORIES[category] ?? [category])[0];

/** What each answer to a one-off question changes, said on its button, so a person picks by the effect. */
const oneOffHints = (category: string) => ({
  savings: `Stays in ${label(category)}, but not in this month's budget or in what it kept.`,
  pay: `Stays in ${label(category)}, but not in the budget. It still lowers what the month kept.`,
  no: `Counts in ${label(category)} and this month's budget, as usual.`,
});

/** Answers one open question. Unknown or already-answered questions are a 404, so a double tap is harmless to show. */
export async function answer(conn: Conn, id: string, choice: string): Promise<void> {
  const q = (await openQuestions(conn)).find((x) => x.id === id) ?? fail(404, "That question was already answered.");
  if (!q.choices.some((c) => c.id === choice)) fail(400, "That isn't one of the answers.");
  if (q.kind === "one_off") {
    await transactionsRepo.setOneOff(conn, q.payment!, choice as "savings" | "pay" | "no");
    return;
  }
  if (q.kind === "change") {
    const action = Number(q.id.slice("change:".length));
    if (choice === "yes") await chat.runActionIn(conn, action);
    else await chat.cancelActionIn(conn, action);
    return;
  }
  if (q.kind === "category") {
    if (choice === "none") return agent.noneOfThese(conn, q.name);
    await setServiceCategory(conn, q.name, choice);
    await agent.answered(conn, q.name, choice);
    return;
  }
  if (choice === "no") {
    const declined = (await db.getMeta(conn, "declined_questions")) ?? [];
    await db.setMeta(conn, "declined_questions", [...declined, id]);
    return;
  }
  if (q.kind === "bill") {
    await commitmentsRepo.add(conn, {
      name: q.name, kind: q.chosen ? "chosen" : "fixed", monthly_limit: pyRound(q.amount, 2), note: "", services: pyDumps([q.name]),
      off_bank: 0, every_months: 1, amount: null, next_date: null, created_at: isoUtc(clock.now()),
    });
  } else {
    const c = (await commitmentsRepo.all(conn)).find((x) => x.id === q.commitment)!;
    await commitmentsRepo.setServices(conn, c.id, pyDumps([...JSON.parse(c.services), q.name]));
  }
  await assignCommitments(conn);
  await resplit(conn);
}
