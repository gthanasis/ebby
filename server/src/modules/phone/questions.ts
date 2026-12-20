/**
 * Questions: what ebby can't tell on its own, asked once, its guess first.
 *
 * - bill: a payment that comes back most months at a steady amount. Is it a bill? Yes makes it one, so it leaves
 *   free spending; No is remembered and never asked again.
 * - same_bill: a bill with no payments yet, and a regular payee whose name looks like it (Gym, Gym Fitness Athletic).
 *   Yes links the payee to the bill.
 *
 * Biggest first, a handful at a time. Nothing waits on an answer: until then a payment counts where the rules put it.
 */

import * as clock from "../../shared/clock.js";
import * as db from "../../shared/db.js";
import type { Conn } from "../../shared/db.js";
import { fail } from "../../shared/http.js";
import { isoUtc, pyDumps, pyRound, sorted } from "../../shared/utils/python.js";
import * as commitmentsRepo from "../commitments/repo.js";
import { assignCommitments, servicesSeen } from "../commitments/service.js";
import { subscriptions } from "../spending/subscriptions.js";
import { resplit } from "../plan/service.js";

const MOST = 5;       // questions open at once
const SMALLEST = 10;  // € a month: below this a regular payment isn't worth a question
const STEADY = 5;     // of the last 6 months
const BILL_CATEGORIES = new Set(["housing", "loans", "insurance", "bills", "education", "kids"]);

export interface OpenQuestion {
  id: string; kind: "bill" | "same_bill"; name: string; amount: number; commitment: number | null;
  title: string; detail: string; choices: { id: string; label: string; primary: boolean }[];
}

const eur = (v: number) => `€${Number.isInteger(v) ? v : v.toFixed(2)}`;

/** Lower case, accents and punctuation gone, so "Γυμναστήριο" and "ΓΥΜΝΑΣΤΗΡΙΟ" or "Gym" and "GYM." are one word. */
const words = (s: string) => s.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().split(/[^\p{L}\p{N}]+/u).filter((w) => w.length >= 3);

/** Payments that look like bills: charged at a steady amount in at least 5 of the last 6 months (subscriptions,
 * power, the phone), or rent, loans and insurance paid as often. Already a bill's payee: left out. */
async function looksLikeBills(conn: Conn, taken: Set<string>): Promise<{ service: string; monthly: number }[]> {
  const out = new Map<string, number>();
  for (const s of (await subscriptions(conn)).items) {
    if (!s.stale && !s.varies && s.months >= STEADY) out.set(s.name, s.monthly);
  }
  for (const s of await servicesSeen(conn)) {
    if (s.months >= STEADY && BILL_CATEGORIES.has(s.category) && !out.has(s.service)) out.set(s.service, pyRound(s.monthly * 6 / s.months, 2));
  }
  return [...out.entries()].filter(([n, m]) => m >= SMALLEST && !taken.has(n) && !n.startsWith("Card · ")).map(([service, monthly]) => ({ service, monthly }));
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
        id, kind: "same_bill", name: s.service, amount: s.monthly, commitment: match.id,
        title: `Is ${s.service} your ${match.name}?`,
        detail: `About ${eur(s.monthly)} most months. Your ${match.name} bill has no payments linked to it yet.`,
        choices: [{ id: "yes", label: `Yes, it's ${match.name}`, primary: true }, { id: "no", label: "No", primary: false }],
      });
      continue;
    }
    const id = `bill:${s.service}`;
    if (declined.has(id)) continue;
    out.push({
      id, kind: "bill", name: s.service, amount: s.monthly, commitment: null,
      title: `Is ${s.service} a bill?`,
      detail: `About ${eur(s.monthly)} most months. Bills are taken out first, so they never count as spending.`,
      choices: [{ id: "yes", label: "Yes, a bill", primary: true }, { id: "no", label: "No, it's spending", primary: false }],
    });
  }
  return sorted(out, (q) => [-q.amount, q.id]).slice(0, MOST);
}

/** Answers one open question. Unknown or already-answered questions are a 404, so a double tap is harmless to show. */
export async function answer(conn: Conn, id: string, choice: string): Promise<void> {
  const q = (await openQuestions(conn)).find((x) => x.id === id) ?? fail(404, "That question was already answered.");
  if (!q.choices.some((c) => c.id === choice)) fail(400, "That isn't one of the answers.");
  if (choice === "no") {
    const declined = (await db.getMeta(conn, "declined_questions")) ?? [];
    await db.setMeta(conn, "declined_questions", [...declined, id]);
    return;
  }
  if (q.kind === "bill") {
    await commitmentsRepo.add(conn, {
      name: q.name, kind: "fixed", monthly_limit: pyRound(q.amount, 2), note: "", services: pyDumps([q.name]),
      off_bank: 0, every_months: 1, amount: null, next_date: null, created_at: isoUtc(clock.now()),
    });
  } else {
    const c = (await commitmentsRepo.all(conn)).find((x) => x.id === q.commitment)!;
    await commitmentsRepo.setServices(conn, c.id, pyDumps([...JSON.parse(c.services), q.name]));
  }
  await assignCommitments(conn);
  await resplit(conn);
}
