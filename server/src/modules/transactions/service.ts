/** One payment as its sheet shows it, linking it to a fixed cost by hand, and saying it was a one-off. */

import type { Conn } from "../../shared/db.js";
import { fail } from "../../shared/http.js";
import type { OneOff } from "../../shared/spend_sql.js";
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
  const move = r.one_off == null && r.amount < 0
    ? (await tx.looksFromSavings(conn, await savingsAccountIds(conn), r.date, r.date, SAVINGS_MIN)).find((m) => m.id === id) ?? null
    : null;
  return toPayment(r, serviceName(r.merchant, r.description, Boolean(r.is_card), r.mcc), costs, named, move);
}

/** Says a payment was a one-off paid from savings (a bike bought with money moved out of the savings account) or from
 * this month's pay, or that it was an ordinary payment. Either way it stays spending in its category; a one-off is
 * left out of the month's budget, pace and alerts, and one paid from savings out of what the month kept. Saying no
 * stops it being asked about. */
export async function oneOff(conn: Conn, id: string, value: OneOff): Promise<Payment> {
  if (!(await tx.setOneOff(conn, id, value))) fail(404, "No such payment");
  return payment(conn, id);
}

/** Says whether money that came in counts as pay: a transfer passing on pay from a bank that isn't connected does,
 * a friend paying back doesn't. null goes back to the category deciding. What each pay month kept follows. */
export async function asPay(conn: Conn, id: string, value: boolean | null): Promise<Payment> {
  if (!(await tx.setAsPay(conn, id, value))) fail(404, "No such money in");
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
