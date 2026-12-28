/** Turning what a bank sends into stored rows: accounts, transactions with their payee and category, and debit-card
 * purchases paired with their current-account copies. */

import { type Conn, type Row } from "../../shared/db.js";
import * as accountsRepo from "../../shared/ledger/accounts.js";
import * as payeeNamesRepo from "../../shared/ledger/payee_names.js";
import * as rulesRepo from "../../shared/ledger/rules.js";
import * as transactionsRepo from "../../shared/ledger/transactions.js";
import { pyDumps } from "../../shared/utils/python.js";
import { readSettings } from "../../shared/settings.js";
import { categorize, merchantName, TOP_UP_MCC } from "../../shared/categories.js";
import { accountNumbers, NOBODY, type Own } from "../../shared/names.js";
import { assignCommitments, renameService } from "../commitments/service.js";
import { serviceIdsAnywhere, serviceName } from "../spending/services.js";
import * as clock from "../../shared/clock.js";

export async function upsertAccount(conn: Conn, acc: Row, bank: string) {
  const iban: string = acc.account_id?.iban || "";
  // Alpha cards come as OTHR/CARD; Revolut pockets are SVGS and behave like accounts.
  const isCard = !["CACC", "SVGS", "TRAN"].includes(acc.cash_account_type);
  // Alpha names accounts in `product`, Revolut pockets in `details`; Revolut's `name` is just the holder.
  const name: string = acc.product || acc.details || `${bank} ${acc.currency || ""}`.trim();
  await accountsRepo.upsert(conn, { id: acc.identification_hash, uid: acc.uid, name: name.trim(), is_card: isCard ? 1 : 0, last4: iban.slice(-4) || null, bank });
}

/** A bank row's id within its account. Without the bank's own reference, its date, amount and text: must match
 * what the Python app stored, byte for byte, or a sync would store the row a second time. */
export function txKey(tx: Row): string {
  return tx.entry_reference || pyDumps([tx.booking_date ?? null, tx.transaction_amount ?? null, tx.remittance_information ?? null], { sortKeys: true });
}

/** You, for telling your own money from anyone else's: your names from Settings, and every account number of yours a
 * bank has shown on your own side of a payment, stored or among `incoming` (rows about to be stored). */
export async function ownOf(conn: Conn, incoming: Row[] = []): Promise<Own> {
  const mine = (tx: Row) => (tx.credit_debit_indicator === "DBIT" ? tx.debtor_account : tx.creditor_account)?.iban;
  const ibans = [...await transactionsRepo.ownIbans(conn), ...incoming.map(mine).filter(Boolean)];
  return { names: (await readSettings(conn)).owner_names, numbers: new Set(ibans.flatMap(accountNumbers)) };
}

/** What the bank says of a payment's other side: its name and account. */
function party(tx: Row): string {
  const other = (tx.credit_debit_indicator === "DBIT" ? [tx.creditor, tx.creditor_account] : [tx.debtor, tx.debtor_account]);
  return [other[0]?.name, other[1]?.iban, other[1]?.other?.identification].filter(Boolean).join(" ");
}

export type TxRow = [string, string, string | null, number, string, string, string, string, string | null, string, string];

/** The payee as the bank's text gives it, before any name of yours: what payee_names is keyed by. */
export function bankPayee(isCard: boolean, tx: Row): string {
  const description = (tx.remittance_information || []).join(" ");
  const party = (tx.credit_debit_indicator === "DBIT" ? tx.creditor : tx.debtor) || {};
  const merchant = merchantName(party.name || description);
  return isCard && (merchant === "Αγορά" || merchant === "Επιστροφή") ? "" : merchant;  // card rows have only a category code
}

/** A bank row as stored: [id, account, date, amount, currency, status, description, merchant, mcc, category, raw].
 * names: your own names for payees, which stand in for the bank's as the merchant. */
export function txRow(account: string, isCard: boolean, tx: Row, rules: Record<string, string>,
                      mccHint: string | null = null, own: Own = NOBODY, names: Record<string, string> = {}): TxRow {
  const amount = tx.transaction_amount || {};
  const outgoing = tx.credit_debit_indicator === "DBIT";
  const value = parseFloat(amount.amount || 0) || 0;
  const description = (tx.remittance_information || []).join(" ");
  const payee = bankPayee(isCard, tx);
  const merchant = (payee && names[payee]) || payee;
  // Account rows of debit-card purchases carry no code; dedupe() copies the card row's onto them.
  const mcc = tx.merchant_category_code || mccHint;
  const txId = `${account}:${txKey(tx)}`;
  // Rules are keyed by merchant, by "card:<code>" for card rows with no merchant (all you know of them is the type of
  // shop), or by "tx:<id>" for a single row. A rule made before the payee was named is keyed by the bank's payee, so it
  // still holds.
  const category = rules[`tx:${txId}`] || (merchant && rules[merchant]) || (payee && rules[payee])
    || (!merchant && isCard && rules[`card:${mcc ?? ""}`])
    || categorize(description, mcc, outgoing, isCard, own, party(tx));
  return [txId, account, paidOn(tx), outgoing ? -value : value,
    amount.currency || "EUR", tx.status || "BOOK", description, merchant, mcc ?? null, category, pyDumps(tx, { ensureAscii: false })];
}

/** The day you paid. Alpha books an account payment days later and keeps the day you paid as its value date; a card
 * row it books on the day and values later. So: the bank's transaction date, else the earlier of the two. Pending rows
 * keep their booking date, which saveWindow() replaces them by. */
export function paidOn(tx: Row): string | null {
  if (tx.transaction_date) return tx.transaction_date;
  const booked: string | undefined = tx.booking_date, valued: string | undefined = tx.value_date;
  if (tx.status === "PDNG" || !booked || !valued) return booked || valued || null;
  return valued < booked ? valued : booked;
}

/** Stores one fetched date window. Pending rows in it are replaced: they get new ids once booked. A bank can also
 * change a booked row's text (Alpha books an instant transfer as "ΕΞΟΔΑ ΙΝSΤΑΝΤ…" and later as "ΕΝΤΟΛΗ ΙΝSΤΑΝΤ…"),
 * so when one does, everything is sorted again from the new text. */
export async function saveWindow(conn: Conn, account: string, isCard: boolean, start: string, end: string, transactions: Row[]): Promise<number> {
  const rules = await rulesRepo.all(conn);
  const own = await ownOf(conn, transactions);
  const names = await payeeNamesRepo.all(conn);
  await transactionsRepo.deletePending(conn, account, start, end);
  const rows = transactions.map((tx) => txRow(account, isCard, tx, rules, null, own, names)).filter((r) => r[2] != null);
  const before = await transactionsRepo.descriptionsOf(conn, rows.map((r) => r[0]));
  let changed = 0;
  for (const row of rows) changed += await transactionsRepo.upsertBankRow(conn, row);
  if (rows.some((r) => before.has(r[0]) && before.get(r[0]) !== r[6])) await recategorize(conn);
  return changed;
}

// Bump when the rule for a payment's day changes: each person's stored payments are dated again from what the bank
// sent, which is kept with every row (raw), so no sync is needed and history outside the sync window is fixed too.
export const DATES_VERSION = 1;

/** Dates every stored payment again from what the bank sent: the day you paid (paidOn). An account row paired with a
 * debit card's row then takes the card's day, as dedupe() leaves it. Returns rows that moved. */
export async function redate(conn: Conn): Promise<number> {
  let moved = 0;
  for (const r of await transactionsRepo.datesAndRaw(conn)) {
    const day = paidOn(JSON.parse(r.raw));  // rows logged by hand (cash) carry no bank dates: kept as they are
    if (day && day !== r.date) moved += await transactionsRepo.setDate(conn, r.id, day);
  }
  await transactionsRepo.datePairsByCard(conn);
  return moved;
}

/** Re-runs the rules over every stored row (after changing rules or categories). */
export async function recategorize(conn: Conn) {
  const rules = await rulesRepo.all(conn);
  const cards = await accountsRepo.cardFlags(conn);
  const own = await ownOf(conn);
  const names = await payeeNamesRepo.all(conn);
  for (const r of await transactionsRepo.allRaw(conn)) {
    const row = txRow(r.account, cards[r.account] ?? false, JSON.parse(r.raw), rules, r.mcc, own, names);
    await transactionsRepo.setSorted(conn, r.id, row[6], row[7], row[9]);
  }
  await markRegularPay(conn);
  await assignCommitments(conn);
}

// Pay comes from a payer who pays most months: in at least this many months, and in at least this share of the months
// since it first paid. A refund, a friend paying you back or a one-off transfer doesn't.
export const PAY_MONTHS = 3;
export const PAY_SHARE = 0.5;

/** Works out which income is pay. A payer is the account it went into and who paid, references left out (a salary's
 * text carries a new reference every month). */
export async function markRegularPay(conn: Conn) {
  const rows = await transactionsRepo.incomeRows(conn);
  const byPayer = new Map<string, typeof rows>();
  for (const r of rows) {
    const payer = `${r.account}\u0000${serviceName(r.merchant, r.description, false, null)}`;
    byPayer.set(payer, [...(byPayer.get(payer) ?? []), r]);
  }
  const month = (day: string) => Number(day.slice(0, 4)) * 12 + Number(day.slice(5, 7));
  const now = month(clock.today().isoformat());
  const regular: string[] = [], irregular: string[] = [];
  for (const paid of byPayer.values()) {
    const months = new Set(paid.map((r) => month(r.date)));
    const since = now - Math.min(...months) + 1;
    (months.size >= PAY_MONTHS && months.size >= since * PAY_SHARE ? regular : irregular).push(...paid.map((r) => r.id));
  }
  await transactionsRepo.setRegularPay(conn, regular, irregular);
}

// A debit card's purchase shows up twice: on the card (category code, no name) and a few days later on its
// current account (merchant name). Credit cards don't: their repayment is one transfer.
export const DEBIT_MATCH_SHARE = 0.6;

/** Pairs debit-card rows with their current-account copies and marks the card row as the duplicate. A card
 * counts as debit when most of its purchases have such a copy. Returns pairs made. */
export async function dedupe(conn: Conn): Promise<number> {
  await transactionsRepo.clearOrphanDuplicates(conn);
  let made = 0;
  for (const card of await accountsRepo.cards(conn)) {
    const rows = await transactionsRepo.cardPurchases(conn, card.id);
    if (!rows.length) continue;
    const taken = await transactionsRepo.paired(conn);
    const pairs: [(typeof rows)[number], string, boolean][] = [];
    // Purchases paired on an earlier sync keep their copy, and count towards telling a debit card from a credit one:
    // otherwise, once a card's history is paired, a sync's few new purchases never reach the share and stay counted twice.
    const unpaired = rows.filter((r) => !r.duplicate_of);
    for (const r of unpaired) {
      // A wallet top-up's account copy is sorted as moving your own money, so only a top-up may pair with one.
      const topUp = TOP_UP_MCC.has(String(r.mcc ?? "").padStart(4, "0"));
      const matches = await transactionsRepo.accountCopies(conn, card.bank, r.amount, r.date, topUp ? "topUp" : "purchase");
      const m = matches.find((x) => !taken.has(x.id));
      if (m) { taken.add(m.id); pairs.push([r, m.id, topUp]); }
    }
    const matched = rows.length - unpaired.length + pairs.length;
    if (matched < rows.length * DEBIT_MATCH_SHARE) continue;  // a credit card, or too few matches to be sure
    for (const [r, accountRow, topUp] of pairs) {
      made += await transactionsRepo.markDuplicate(conn, r.id, accountRow);
      // The code sorts a purchase's account copy; a top-up's copy is already an own transfer and stays one.
      if (r.mcc && !topUp) await transactionsRepo.fillMcc(conn, accountRow, r.mcc);
    }
    // A debit card's refund comes back twice too. Its account copy takes the card's code, which sorts it where the
    // purchase went (money back on groceries, not income).
    for (const r of (await transactionsRepo.cardRefunds(conn, card.id)).filter((x) => !x.duplicate_of)) {
      const m = (await transactionsRepo.accountCopies(conn, card.bank, r.amount, r.date, "refund")).find((x) => !taken.has(x.id));
      if (!m) continue;
      taken.add(m.id);
      made += await transactionsRepo.markDuplicate(conn, r.id, m.id);
      if (r.mcc) await transactionsRepo.fillMcc(conn, m.id, r.mcc);
    }
  }
  // The account books a purchase days after you made it; the card row has the day you paid.
  await transactionsRepo.datePairsByCard(conn);
  if (made) await recategorize(conn);
  return made;
}

/** The rule a payment follows when its whole service moves: its payee's, or for a card row with no payee, its type of
 * shop's. Only a payment with neither gets a rule of its own. */
export function serviceRuleKey(r: { id: string; merchant: string | null; mcc: string | null; is_card: number | boolean }): string {
  if (r.merchant) return r.merchant;
  return r.is_card ? `card:${r.mcc ?? ""}` : `tx:${r.id}`;
}

/** These payments go to category, now and in future, with every other payment to the same payees. */
export async function moveService(conn: Conn, ids: string[], category: string): Promise<number> {
  const rows = await transactionsRepo.merchantsOf(conn, ids);
  for (const key of new Set(rows.map(serviceRuleKey))) await rulesRepo.set(conn, key, category);
  await recategorize(conn);
  return rows.length;
}

/** All payments to a service go to category, now and in future (rules keyed by merchant). */
export async function setServiceCategory(conn: Conn, name: string, category: string): Promise<number> {
  return (await setServiceCategories(conn, [{ name, category }]))[0];
}

/** Several payees at once, sorting the history again only once. Returns how many payments each moved. */
export async function setServiceCategories(conn: Conn, moves: { name: string; category: string }[]): Promise<number[]> {
  const moved = [];
  for (const m of moves) {
    const rows = await serviceIdsAnywhere(conn, m.name);
    for (const key of new Set(rows.map(serviceRuleKey))) await rulesRepo.set(conn, key, m.category);
    moved.push(rows.length);
  }
  if (moves.length) await recategorize(conn);
  return moved;
}

/** Whether the person has already said where a payee goes: a rule of theirs covers any of its payments. */
export async function hasRule(conn: Conn, name: string): Promise<boolean> {
  const rules = await rulesRepo.all(conn);
  return (await serviceIdsAnywhere(conn, name)).some((r) => serviceRuleKey(r) in rules || `tx:${r.id}` in rules);
}

/** Gives the payee of payment txId your own name, for every payment to it now and in future; an empty name gives it
 * back the bank's. Returns the payee as the bank knows it, the name it shows under, and how many payments that is;
 * undefined when there's no such payment, null payee when the bank gave it none to name (a card's category code). */
export async function namePayee(conn: Conn, txId: string, name: string): Promise<{ payee: string | null; merchant: string; payments: number } | undefined> {
  const row = await transactionsRepo.rawOf(conn, txId);
  if (!row) return undefined;
  const payee = bankPayee(Boolean(row.is_card), JSON.parse(row.raw));
  if (!payee) return { payee: null, merchant: "", payments: 0 };
  const shown = (await transactionsRepo.payeeOf(conn, txId))!;
  const service = (merchant: string) => serviceName(merchant, shown.description, Boolean(shown.is_card), shown.mcc);
  if (name && name !== payee) await payeeNamesRepo.set(conn, payee, name);
  else await payeeNamesRepo.remove(conn, payee);
  const merchant = name || payee;
  // Fixed costs find their payments by the name they show under, so they follow it before the payments are re-sorted.
  await renameService(conn, service(shown.merchant), service(merchant));
  await recategorize(conn);
  return { payee, merchant, payments: await transactionsRepo.countByMerchant(conn, merchant) };
}

/** Undo setServiceCategory: drop the service's rules so its payments go back to being worked out. */
export async function clearServiceCategory(conn: Conn, name: string): Promise<number> {
  const rows = await serviceIdsAnywhere(conn, name);
  for (const r of rows) {
    await rulesRepo.remove(conn, serviceRuleKey(r));
    await rulesRepo.remove(conn, `tx:${r.id}`);  // made by moves before services had rules of their own
  }
  await recategorize(conn);
  return rows.length;
}
