/** One payment as its sheet shows it, linking it to a fixed cost by hand, and saying it was paid from savings. */

import type { Conn } from "../../shared/db.js";
import { fail } from "../../shared/http.js";
import * as payeeNamesRepo from "../../shared/ledger/payee_names.js";
import * as tx from "../../shared/ledger/transactions.js";
import { sorted } from "../../shared/utils/python.js";
import * as commitmentsRepo from "../commitments/repo.js";
import { assignCommitments } from "../commitments/service.js";
import { bankPayee } from "../banks/ingest.js";
import { serviceName } from "../spending/services.js";
import { SAVINGS_MIN, savingsAccountIds } from "../plan/savings.js";
import { type Payment, toPayment } from "./converters.js";

export async function payment(conn: Conn, id: string): Promise<Payment> {
  const row = await tx.detail(conn, id);
  if (!row) fail(404, "No such payment");
  const r = row!;
  const costs = sorted((await commitmentsRepo.all(conn)).map((c) => ({ id: c.id, name: c.name })), (c) => [c.name, c.id]);
  // Whether you've named its payee, so the sheet keeps offering to change (or drop) that name.
  const raw = await tx.rawOf(conn, id);
  const payee = raw ? bankPayee(Boolean(raw.is_card), JSON.parse(raw.raw)) : "";
  const named = Boolean(payee && (await payeeNamesRepo.all(conn))[payee]);
  const move = r.from_savings == null && r.amount < 0
    ? (await tx.looksFromSavings(conn, await savingsAccountIds(conn), r.date, r.date, SAVINGS_MIN)).find((m) => m.id === id) ?? null
    : null;
  return toPayment(r, serviceName(r.merchant, r.description, Boolean(r.is_card), r.mcc), costs, named, move);
}

/** Says a payment was paid from savings (a bike bought with money moved out of the savings account), or that it
 * wasn't. Either way it stays spending in its category; paid from savings, the month's budget, pace and alerts leave
 * it out. Saying no stops it being suggested. */
export async function paidFromSavings(conn: Conn, id: string, fromSavings: boolean): Promise<Payment> {
  if (!(await tx.setFromSavings(conn, id, fromSavings))) fail(404, "No such payment");
  return payment(conn, id);
}

/** Links a payment to a fixed cost whatever its payee (a transfer to a landlord, a nameless card charge), or with
 * null marks it as spending even when its payee pays a fixed cost (a game bought where a subscription is paid). Spending and the fixed costs' months follow at once. */
export async function pin(conn: Conn, id: string, commitmentId: number | null): Promise<Payment> {
  if (commitmentId != null && !(await commitmentsRepo.exists(conn, commitmentId))) fail(404, "No such fixed cost");
  if (!(await tx.pinCommitment(conn, id, commitmentId))) fail(404, "No such payment");
  await assignCommitments(conn);
  return payment(conn, id);
}
