/** The transactions table, read on its own or with each payment's account. Spending sums use SPEND_SQL, so they
 * count what the rest of the app counts as spending; the plan's sums use FREE_SQL, which leaves out the one-offs,
 * and what a month kept uses KEPT_SQL, which leaves out what savings paid for. */

import { first, type Conn, type Row } from "../db.js";
import { COMMITTED_SQL, FREE_SQL, KEPT_SQL, PAY_SQL, SPEND_ARGS, SPEND_SQL, type OneOff } from "../spend_sql.js";

// SPEND_SQL for queries that join accounts.
let T = SPEND_SQL;
for (const col of ["duplicate_of", "commitment_id", "currency", "category IN"]) T = T.replace(col, `t.${col}`);

/** Spending in [start, end), as a positive sum. */
export async function spent(conn: Conn, start: string, end: string): Promise<number> {
  return first((await conn.execute(`SELECT -COALESCE(SUM(amount), 0) FROM transactions WHERE date >= ? AND date < ? AND ${SPEND_SQL}`,
    [start, end, ...SPEND_ARGS])).one());
}

export async function spentByCategory(conn: Conn, start: string, end: string): Promise<Row[]> {
  return (await conn.execute(`
    SELECT category, -SUM(amount) AS amount, COUNT(*) AS count FROM transactions
    WHERE date >= ? AND date < ? AND ${SPEND_SQL} GROUP BY category HAVING -SUM(amount) > 0 ORDER BY amount DESC
  `, [start, end, ...SPEND_ARGS])).rows;
}

export async function spentByDay(conn: Conn, start: string, end: string): Promise<Row[]> {
  return (await conn.execute(`
    SELECT date, -SUM(amount) AS amount FROM transactions
    WHERE date >= ? AND date < ? AND ${SPEND_SQL} GROUP BY date ORDER BY date
  `, [start, end, ...SPEND_ARGS])).rows;
}

/** What a month kept counts as spent in [start, end): spending less what savings paid for. */
export async function keptSpent(conn: Conn, start: string, end: string): Promise<number> {
  return first((await conn.execute(`SELECT -COALESCE(SUM(amount), 0) FROM transactions WHERE date >= ? AND date < ? AND ${KEPT_SQL}`,
    [start, end, ...SPEND_ARGS])).one());
}

/** Free spending in [start, end): spending less the one-offs. */
export async function freeSpent(conn: Conn, start: string, end: string): Promise<number> {
  return first((await conn.execute(`SELECT -COALESCE(SUM(amount), 0) FROM transactions WHERE date >= ? AND date < ? AND ${FREE_SQL}`,
    [start, end, ...SPEND_ARGS])).one());
}

/** Spending and euro income per day in [start, end). */
export async function spentAndIncomeByDay(conn: Conn, start: string, end: string): Promise<{ date: string; spent: number; income: number }[]> {
  return (await conn.execute<{ date: string; spent: number; income: number }>(`
    SELECT date,
      -SUM(CASE WHEN ${SPEND_SQL} THEN amount ELSE 0 END) AS spent,
      SUM(CASE WHEN ${PAY_SQL} THEN amount ELSE 0 END) AS income
    FROM transactions WHERE date >= ? AND date < ? GROUP BY date
  `, [...SPEND_ARGS, start, end])).rows;
}

export async function topMerchants(conn: Conn, start: string, end: string): Promise<Row[]> {
  return (await conn.execute(`
    SELECT merchant, MAX(category) AS category, -SUM(amount) AS amount, COUNT(*) AS count FROM transactions
    WHERE date >= ? AND date < ? AND merchant != '' AND ${SPEND_SQL}
    GROUP BY merchant HAVING -SUM(amount) > 0 ORDER BY amount DESC LIMIT 8
  `, [start, end, ...SPEND_ARGS])).rows;
}

export async function income(conn: Conn, start: string, end: string): Promise<number> {
  return first((await conn.execute(`SELECT COALESCE(SUM(amount), 0) FROM transactions WHERE date >= ? AND date < ? AND ${PAY_SQL}`,
    [start, end])).one());
}

export async function spendingCount(conn: Conn, start: string, end: string): Promise<number> {
  return first((await conn.execute(`SELECT COUNT(*) FROM transactions WHERE date >= ? AND date < ? AND ${SPEND_SQL} AND amount < 0`,
    [start, end, ...SPEND_ARGS])).one());
}

export async function oldestDay(conn: Conn): Promise<string | null> {
  return first((await conn.execute("SELECT MIN(date) FROM transactions")).one());
}

/** Filters for the transaction list; service is applied as the ids it covers. */
export interface ListFilter {
  start?: string; end?: string; category?: string; account?: string; commitment?: number | null; search?: string; ids?: string[];
}

function where(f: ListFilter): [string, unknown[]] {
  // Debit-card copies are hidden; the current-account row (with the merchant name) stands for both.
  const w = ["duplicate_of IS NULL", "status != 'OFFSET'"];
  const args: unknown[] = [];
  if (f.start != null) { w.push("date >= ? AND date < ?"); args.push(f.start, f.end); }
  if (f.category) { w.push("category = ?"); args.push(f.category); }
  if (f.account) { w.push("account = ?"); args.push(f.account); }
  if (f.commitment != null) { w.push("commitment_id = ?"); args.push(f.commitment); }
  if (f.search) { w.push("(merchant ILIKE ? OR description ILIKE ?)"); args.push(`%${f.search}%`, `%${f.search}%`); }
  if (f.ids) { w.push(f.ids.length ? `t.id IN (${f.ids.map(() => "?").join(",")})` : "false"); args.push(...f.ids); }
  return [`WHERE ${w.join(" AND ")}`, args];
}

/** A page of the list, newest first, with the total count and the spending across every page. */
export async function list(conn: Conn, f: ListFilter, limit: number, offset: number): Promise<{ rows: Row[]; total: number; spent: number }> {
  const [sqlWhere, args] = where(f);
  const rows = (await conn.execute(`
    SELECT t.id, t.date, t.amount, t.currency, t.status, t.description, t.merchant, t.mcc, t.category,
      t.commitment_id, a.name AS account_name, a.is_card, NULLIF(t.raw::json->>'booking_date', t.date) AS booked
    FROM transactions t JOIN accounts a ON a.id = t.account ${sqlWhere}
    ORDER BY t.date DESC, t.id LIMIT ? OFFSET ?
  `, [...args, limit, offset])).rows;
  const total = first((await conn.execute(`SELECT COUNT(*) FROM transactions t ${sqlWhere}`, args)).one());
  const spent = -first((await conn.execute(`SELECT COALESCE(SUM(amount), 0) FROM transactions t ${sqlWhere} AND amount < 0`, args)).one());
  return { rows, total, spent };
}

/** The payee of one payment: undefined when there's no such payment. */
export async function merchantOf(conn: Conn, id: string): Promise<{ merchant: string } | undefined> {
  return (await conn.execute<{ merchant: string }>("SELECT merchant FROM transactions WHERE id = ?", [id])).one();
}

/** What the bank sent for one payment, and whether its account is a card. */
export async function rawOf(conn: Conn, id: string): Promise<{ raw: string; is_card: number } | undefined> {
  return (await conn.execute<{ raw: string; is_card: number }>(`SELECT t.raw, a.is_card FROM transactions t
                                 JOIN accounts a ON a.id = t.account WHERE t.id = ?`, [id])).one();
}

/** How many payments show under a merchant, counted as the list counts them: no card copies, no cash offsets. */
export async function countByMerchant(conn: Conn, merchant: string): Promise<number> {
  return Number((await conn.execute<{ n: string }>(`SELECT COUNT(*) AS n FROM transactions
    WHERE merchant = ? AND duplicate_of IS NULL AND status != 'OFFSET'`, [merchant])).one()!.n);
}

export async function merchantsOf(conn: Conn, ids: string[]): Promise<{ id: string; merchant: string; mcc: string | null; is_card: number }[]> {
  if (!ids.length) return [];
  return (await conn.execute<{ id: string; merchant: string; mcc: string | null; is_card: number }>(`
    SELECT t.id, t.merchant, t.mcc, a.is_card FROM transactions t JOIN accounts a ON a.id = t.account
    WHERE t.id IN (${ids.map(() => "?").join(",")})`, ids)).rows;
}

/** Other payments to a payee still in a different category and without a rule of their own. */
export async function othersElsewhere(conn: Conn, merchant: string, exceptId: string, category: string): Promise<number> {
  return first((await conn.execute(`
    SELECT COUNT(*) FROM transactions WHERE merchant = ? AND id != ? AND category != ?
      AND duplicate_of IS NULL AND status != 'OFFSET'
      AND 'tx:' || id NOT IN (SELECT merchant FROM rules)
  `, [merchant, exceptId, category])).one());
}

/** Spending from first up to and including last, as a positive sum. */
export async function spentThrough(conn: Conn, firstDay: string, lastDay: string): Promise<number> {
  return first((await conn.execute(`SELECT -COALESCE(SUM(amount), 0) FROM transactions WHERE date >= ? AND date <= ? AND ${SPEND_SQL}`,
    [firstDay, lastDay, ...SPEND_ARGS])).one());
}

/** Spending per day in [start, end), unordered. */
export async function spentPerDay(conn: Conn, start: string, end: string): Promise<{ date: string; spent: number }[]> {
  return (await conn.execute<{ date: string; spent: number }>(
    `SELECT date, -SUM(amount) AS spent FROM transactions WHERE date >= ? AND date < ? AND ${SPEND_SQL} GROUP BY date`,
    [start, end, ...SPEND_ARGS])).rows;
}

/** Free spending per day from first up to and including last, unordered. */
export async function spentPerDayThrough(conn: Conn, firstDay: string, lastDay: string): Promise<{ date: string; spent: number }[]> {
  return (await conn.execute<{ date: string; spent: number }>(
    `SELECT date, -SUM(amount) AS spent FROM transactions WHERE date >= ? AND date <= ? AND ${FREE_SQL} GROUP BY date`,
    [firstDay, lastDay, ...SPEND_ARGS])).rows;
}

/** Free spending per category in [start, end), unordered. */
export async function spentPerCategory(conn: Conn, start: string, end: string): Promise<{ category: string; spent: number }[]> {
  return (await conn.execute<{ category: string; spent: number }>(`
    SELECT category, -SUM(amount) AS spent FROM transactions WHERE date >= ? AND date < ? AND ${FREE_SQL} GROUP BY category
  `, [start, end, ...SPEND_ARGS])).rows;
}

/** Free spending and payment count per category in [start, end), unordered. */
export async function spentAndCountByCategory(conn: Conn, start: string, end: string): Promise<{ category: string; spent: number; count: number }[]> {
  return (await conn.execute<{ category: string; spent: number; count: number }>(`
    SELECT category, -SUM(amount) AS spent, COUNT(*) FILTER (WHERE amount < 0) AS count FROM transactions
    WHERE date >= ? AND date < ? AND ${FREE_SQL} GROUP BY category
  `, [start, end, ...SPEND_ARGS])).rows;
}

/** Categories with spending in [start, end), biggest first, with every row counted. */
export async function categoriesBySpent(conn: Conn, start: string, end: string): Promise<{ category: string; spent: number; count: number }[]> {
  return (await conn.execute<{ category: string; spent: number; count: number }>(`
    SELECT category, -SUM(amount) AS spent, COUNT(*) AS count FROM transactions
    WHERE date >= ? AND date < ? AND ${SPEND_SQL} GROUP BY category HAVING -SUM(amount) > 0 ORDER BY spent DESC
  `, [start, end, ...SPEND_ARGS])).rows;
}

export async function topCategory(conn: Conn, start: string, end: string): Promise<{ category: string; spent: number } | undefined> {
  return (await conn.execute<{ category: string; spent: number }>(`
      SELECT category, -SUM(amount) AS spent FROM transactions WHERE date >= ? AND date < ? AND ${SPEND_SQL}
      GROUP BY category ORDER BY spent DESC LIMIT 1
    `, [start, end, ...SPEND_ARGS])).one();
}

/** Per category over three months in [start, end): free spending a month, payments a month, and the average payment. */
export async function threeMonthHabits(conn: Conn, start: string, end: string): Promise<{ category: string; monthly: number; per_month: number; avg: number }[]> {
  return (await conn.execute<{ category: string; monthly: number; per_month: number; avg: number }>(`
    SELECT category, -SUM(amount) / 3.0 AS monthly, COUNT(*) FILTER (WHERE amount < 0) / 3.0 AS per_month,
           -SUM(amount) / GREATEST(1, COUNT(*) FILTER (WHERE amount < 0)) AS avg FROM transactions
    WHERE date >= ? AND date < ? AND ${FREE_SQL} GROUP BY category
  `, [start, end, ...SPEND_ARGS])).rows;
}

/** Committed spending in [start, end), as a positive sum. */
export async function committed(conn: Conn, start: string, end: string): Promise<number> {
  return first((await conn.execute(`SELECT -COALESCE(SUM(amount), 0) FROM transactions WHERE date >= ? AND date < ? AND ${COMMITTED_SQL}`,
    [start, end])).one());
}

/** One commitment's spending in [start, end), as a positive sum. */
export async function committedTo(conn: Conn, commitmentId: number, start: string, end: string): Promise<number> {
  return first((await conn.execute(`SELECT -COALESCE(SUM(amount), 0) FROM transactions WHERE commitment_id = ? AND date >= ? AND date < ? AND ${COMMITTED_SQL}`,
    [commitmentId, start, end])).one());
}

/** One commitment's payments in [start, end). */
export async function committedCount(conn: Conn, commitmentId: number, start: string, end: string): Promise<number> {
  return first((await conn.execute(`SELECT COUNT(*) FROM transactions WHERE commitment_id = ? AND date >= ? AND date < ? AND amount < 0 AND ${COMMITTED_SQL}`,
    [commitmentId, start, end])).one());
}

/** The years with any payments, oldest first. */
export async function years(conn: Conn): Promise<string[]> {
  return (await conn.execute("SELECT DISTINCT substr(date, 1, 4) FROM transactions ORDER BY 1")).rows.map(first);
}

/** A category's free spending in [start, end), committed rows left out, as a positive sum. */
export async function categorySpent(conn: Conn, start: string, end: string, category: string): Promise<number> {
  return first((await conn.execute("SELECT -COALESCE(SUM(amount), 0) FROM transactions WHERE date >= ? AND date < ? AND category = ? AND currency = 'EUR' AND duplicate_of IS NULL AND commitment_id IS NULL",
    [start, end, category])).one());
}

/** A payment's payee fields, as serviceName reads them. */
export type PayeeFields = { merchant: string; description: string; mcc: string | null; is_card: number };

export async function categoryPayments(conn: Conn, start: string, end: string, category: string): Promise<(PayeeFields & { amount: number; account: string })[]> {
  return (await conn.execute<PayeeFields & { amount: number; account: string }>(`
    SELECT t.amount, t.merchant, t.description, t.mcc, a.name AS account, a.is_card FROM transactions t
    JOIN accounts a ON a.id = t.account WHERE t.date >= ? AND t.date < ? AND t.category = ? AND t.currency = 'EUR'
      AND t.duplicate_of IS NULL AND t.commitment_id IS NULL
  `, [start, end, category])).rows;
}

/** A category's free payments, between two days when given, for picking out one service's. */
export async function servicePayments(conn: Conn, category: string, start?: string | null, end?: string | null): Promise<(PayeeFields & { id: string; date: string; amount: number })[]> {
  const where = ["t.category = ?", "t.currency = 'EUR'", "t.duplicate_of IS NULL", "t.commitment_id IS NULL"];
  const args: unknown[] = [category];
  if (start) { where.push("t.date >= ?"); args.push(start); }
  if (end) { where.push("t.date < ?"); args.push(end); }
  return (await conn.execute<PayeeFields & { id: string; date: string; amount: number }>(`
    SELECT t.id, t.date, t.amount, t.merchant, t.description, t.mcc, a.is_card FROM transactions t
    JOIN accounts a ON a.id = t.account WHERE ${where.join(" AND ")}
  `, args)).rows;
}

/** Every payment but cash offsets, with its payee fields. */
export async function payees(conn: Conn): Promise<(PayeeFields & { id: string })[]> {
  return (await conn.execute<PayeeFields & { id: string }>(`SELECT t.id, t.merchant, t.description, t.mcc, a.is_card FROM transactions t
                                    JOIN accounts a ON a.id = t.account WHERE t.status != 'OFFSET'`)).rows;
}

/** Every non-zero payment with its payee fields, for tagging commitments. */
export async function nonZeroPayees(conn: Conn): Promise<(PayeeFields & { id: string })[]> {
  return (await conn.execute<PayeeFields & { id: string }>(`SELECT t.id, t.merchant, t.description, t.mcc, a.is_card FROM transactions t
                                       JOIN accounts a ON a.id = t.account WHERE t.amount < 0 OR t.amount > 0`)).rows;
}

export async function clearCommitments(conn: Conn) {
  await conn.execute("UPDATE transactions SET commitment_id = NULL WHERE commitment_id IS NOT NULL");
}

export async function setCommitment(conn: Conn, id: string, commitmentId: number) {
  await conn.execute("UPDATE transactions SET commitment_id = ? WHERE id = ?", [commitmentId, id]);
}

/** Euro payments out since a day, transfers, card payments and income left out unless transfers (big ones only). */
export async function outgoingSince(conn: Conn, since: string, transfers: boolean): Promise<(PayeeFields & { date: string; amount: number; category: string })[]> {
  return (await conn.execute<PayeeFields & { date: string; amount: number; category: string }>(`SELECT t.date, t.amount, t.merchant, t.description, t.mcc, t.category, a.is_card FROM transactions t
    JOIN accounts a ON a.id = t.account WHERE t.date >= ? AND t.amount < 0 AND t.duplicate_of IS NULL AND t.currency = 'EUR'
      AND (t.category NOT IN ('transfer', 'card_payment', 'income') OR (?::boolean AND t.category = 'transfer' AND t.amount <= -300))`,
    [since, transfers])).rows;
}

/** Euro payments out since a day in the categories subscriptions show up in. */
export async function subscriptionCandidates(conn: Conn, since: string): Promise<(PayeeFields & { date: string; amount: number; category: string })[]> {
  return (await conn.execute<PayeeFields & { date: string; amount: number; category: string }>(`
    SELECT t.date, t.amount, t.merchant, t.description, t.mcc, t.category, a.is_card FROM transactions t
    JOIN accounts a ON a.id = t.account
    WHERE t.date >= ? AND t.currency = 'EUR' AND t.amount < 0 AND t.duplicate_of IS NULL
      AND t.category IN ('subscriptions', 'bills', 'health', 'leisure', 'insurance', 'loans', 'education')
  `, [since])).rows;
}

/** Payments out left in Other since a day, biggest first. */
export async function leftInOther(conn: Conn, since: string): Promise<(PayeeFields & { id: string; date: string; amount: number; account: string })[]> {
  return (await conn.execute<PayeeFields & { id: string; date: string; amount: number; account: string }>(`SELECT t.id, t.date, t.amount, t.merchant, t.description, t.mcc, a.is_card, a.name AS account
    FROM transactions t JOIN accounts a ON a.id = t.account
    WHERE t.category = 'other' AND t.amount < 0 AND t.date >= ? AND t.duplicate_of IS NULL AND t.commitment_id IS NULL
      AND t.status != 'OFFSET' ORDER BY t.amount`, [since])).rows;
}

/** Spending between two days (both included), oldest first, with payee fields. */
export async function spendRows(conn: Conn, firstDay: string, lastDay: string): Promise<(PayeeFields & { id: string; date: string; amount: number; category: string })[]> {
  return (await conn.execute<PayeeFields & { id: string; date: string; amount: number; category: string }>(`SELECT t.id, t.date, -t.amount AS amount, t.category, t.merchant, t.description, t.mcc, a.is_card
      FROM transactions t JOIN accounts a ON a.id = t.account WHERE t.date >= ? AND t.date <= ? AND ${T}
      ORDER BY t.date, t.amount, t.id`, [firstDay, lastDay, ...SPEND_ARGS])).rows;
}

/** Payments to fixed costs from first up to and including last, each with its cost's name, oldest first. */
export async function fixedRows(conn: Conn, firstDay: string, lastDay: string): Promise<(PayeeFields & { id: string; date: string; amount: number; category: string; commitment_id: number; commitment: string })[]> {
  return (await conn.execute<PayeeFields & { id: string; date: string; amount: number; category: string; commitment_id: number; commitment: string }>(`
    SELECT t.id, t.date, -t.amount AS amount, t.category, t.merchant, t.description, t.mcc, a.is_card, t.commitment_id, c.name AS commitment
    FROM transactions t JOIN accounts a ON a.id = t.account JOIN commitments c ON c.id = t.commitment_id
    WHERE t.date >= ? AND t.date <= ? AND t.amount < 0 AND ${COMMITTED_SQL.replace(/\b(duplicate_of|commitment_id|currency)\b/g, "t.$1")}
    ORDER BY t.date, t.amount, t.id`, [firstDay, lastDay])).rows;
}

/** One payment as its sheet shows it: both days, the account, and the fixed cost it belongs to. */
export async function detail(conn: Conn, id: string): Promise<(PayeeFields & {
  id: string; date: string; amount: number; currency: string; category: string; status: string; booked: string | null;
  account_name: string; bank: string | null; last4: string | null; commitment_id: number | null; commitment: string | null; pinned: boolean;
  one_off: OneOff | null; as_pay: boolean | null; regular_pay: boolean | null;
}) | undefined> {
  return (await conn.execute<PayeeFields & {
    id: string; date: string; amount: number; currency: string; category: string; status: string; booked: string | null;
    account_name: string; bank: string | null; last4: string | null; commitment_id: number | null; commitment: string | null; pinned: boolean;
    one_off: OneOff | null; as_pay: boolean | null; regular_pay: boolean | null;
  }>(`SELECT t.id, t.date, t.amount, t.currency, t.category, t.status, t.merchant, t.description, t.mcc, a.is_card,
        NULLIF(t.raw::json->>'booking_date', t.date) AS booked, a.name AS account_name, a.bank, a.last4,
        t.commitment_id, c.name AS commitment, (t.commitment_pinned IS NOT NULL OR t.not_fixed) AS pinned,
        t.one_off, t.as_pay, t.regular_pay
      FROM transactions t JOIN accounts a ON a.id = t.account LEFT JOIN commitments c ON c.id = t.commitment_id WHERE t.id = ?`, [id])).one();
}

/** Income with who paid it, for telling pay from the rest. */
export async function incomeRows(conn: Conn): Promise<{ id: string; account: string; date: string; merchant: string; description: string }[]> {
  return (await conn.execute<{ id: string; account: string; date: string; merchant: string; description: string }>(`
    SELECT id, account, date, merchant, description FROM transactions
    WHERE category = 'income' AND amount > 0 AND currency = 'EUR' AND duplicate_of IS NULL ORDER BY date, id`)).rows;
}

/** Marks which income is pay (from a regular payer) and which isn't; everything else isn't income, so isn't either. */
export async function setRegularPay(conn: Conn, regular: string[], irregular: string[]) {
  await conn.execute("UPDATE transactions SET regular_pay = NULL WHERE regular_pay IS NOT NULL AND NOT (id = ANY(?) OR id = ANY(?))", [regular, irregular]);
  await conn.execute("UPDATE transactions SET regular_pay = true WHERE id = ANY(?) AND regular_pay IS DISTINCT FROM true", [regular]);
  await conn.execute("UPDATE transactions SET regular_pay = false WHERE id = ANY(?) AND regular_pay IS DISTINCT FROM false", [irregular]);
}

/** Says whether money that came in counts as pay; null goes back to its category deciding (income counts). */
export async function setAsPay(conn: Conn, id: string, asPay: boolean | null): Promise<number> {
  return (await conn.execute("UPDATE transactions SET as_pay = ? WHERE id = ? AND amount > 0", [asPay, id])).rowCount;
}

export type MoneyIn = PayeeFields & { id: string; date: string; amount: number; category: string; account_name: string; counted: boolean };

/** Everything that came in from first up to (not including) end, card copies left out, biggest first within a day. */
export async function moneyIn(conn: Conn, start: string, end: string): Promise<MoneyIn[]> {
  return (await conn.execute<MoneyIn>(`
    SELECT t.id, t.date, t.amount, t.category, t.merchant, t.description, t.mcc, a.is_card, a.name AS account_name,
      COALESCE(${PAY_SQL.replace(/\b(as_pay|regular_pay|category|currency)\b/g, "t.$1")}, false) AS counted
    FROM transactions t JOIN accounts a ON a.id = t.account
    WHERE t.date >= ? AND t.date < ? AND t.amount > 0 AND t.duplicate_of IS NULL AND t.currency = 'EUR'
    ORDER BY t.date, t.amount DESC, t.id`, [start, end])).rows;
}

/** Links one payment to a fixed cost by hand, or with null marks it as spending whatever its payee. */
export async function pinCommitment(conn: Conn, id: string, commitmentId: number | null): Promise<number> {
  return (await conn.execute("UPDATE transactions SET commitment_pinned = ?, not_fixed = ? WHERE id = ?",
    [commitmentId, commitmentId == null, id])).rowCount;
}

/** Says whether one payment was a one-off, and what paid for it: kept out of the pay month's budget when it was. */
export async function setOneOff(conn: Conn, id: string, oneOff: OneOff): Promise<number> {
  return (await conn.execute("UPDATE transactions SET one_off = ? WHERE id = ?", [oneOff, id])).rowCount;
}

type SavingsMove = PayeeFields & { id: string; date: string; amount: number; category: string; moved: number; moved_on: string; savings: string };

/** Spending between two days (both included) not yet said to be a one-off or not, each with the move out of
 * a savings account that looks like it paid for it: on the day or the day before, within 15% of it. The closest move
 * when there are several. Only payments of at least `min`: a coffee bought the day savings moved isn't news. */
export async function looksFromSavings(conn: Conn, savingsAccounts: string[], firstDay: string, lastDay: string, min: number): Promise<SavingsMove[]> {
  if (!savingsAccounts.length) return [];
  return (await conn.execute<SavingsMove>(`
    SELECT t.id, t.date, -t.amount AS amount, t.category, t.merchant, t.description, t.mcc, a.is_card, s.moved, s.date AS moved_on, sa.name AS savings
    FROM transactions t JOIN accounts a ON a.id = t.account
    JOIN LATERAL (
      SELECT -m.amount AS moved, m.date, m.account FROM transactions m
      WHERE m.account IN (${savingsAccounts.map(() => "?").join(",")}) AND m.amount < 0 AND m.category = 'transfer'
        AND m.duplicate_of IS NULL AND m.currency = 'EUR' AND m.account != t.account
        AND m.date IN (t.date, (t.date::date - 1)::text) AND ABS(m.amount - t.amount) <= -t.amount * 0.15
      ORDER BY ABS(m.amount - t.amount), m.date DESC, m.id LIMIT 1
    ) s ON true
    JOIN accounts sa ON sa.id = s.account
    WHERE t.date >= ? AND t.date <= ? AND ${T} AND t.one_off IS NULL AND -t.amount >= ?
    ORDER BY t.date, t.amount, t.id
  `, [...savingsAccounts, firstDay, lastDay, ...SPEND_ARGS, min])).rows;
}

type OneOffRow = PayeeFields & { id: string; date: string; amount: number; category: string; one_off: "savings" | "pay" };

/** Spending between two days (both included) said to be a one-off, oldest first. */
export async function oneOffs(conn: Conn, firstDay: string, lastDay: string): Promise<OneOffRow[]> {
  return (await conn.execute<OneOffRow>(`
    SELECT t.id, t.date, -t.amount AS amount, t.category, t.one_off, t.merchant, t.description, t.mcc, a.is_card
    FROM transactions t JOIN accounts a ON a.id = t.account
    WHERE t.date >= ? AND t.date <= ? AND ${T} AND t.one_off IN ('savings', 'pay')
    ORDER BY t.date, t.amount, t.id`, [firstDay, lastDay, ...SPEND_ARGS])).rows;
}

type BigPayment = PayeeFields & { id: string; date: string; amount: number; category: string; biggest: number };

/** Spending between two days (both included), not yet said to be a one-off or not, of at least `min` and at least
 * `times` the biggest other payment in its category in the half year before it: a laptop among the €60 shopping
 * trips. */
export async function looksOneOff(conn: Conn, firstDay: string, lastDay: string, min: number, times: number): Promise<BigPayment[]> {
  return (await conn.execute<BigPayment>(`
    SELECT t.id, t.date, -t.amount AS amount, t.category, t.merchant, t.description, t.mcc, a.is_card, b.biggest
    FROM transactions t JOIN accounts a ON a.id = t.account
    JOIN LATERAL (
      SELECT COALESCE(MAX(-o.amount), 0) AS biggest FROM transactions o
      WHERE o.category = t.category AND o.id != t.id AND o.duplicate_of IS NULL AND o.currency = 'EUR' AND o.amount < 0
        AND o.date >= (t.date::date - 183)::text AND o.date <= t.date
    ) b ON true
    WHERE t.date >= ? AND t.date <= ? AND ${T} AND t.one_off IS NULL AND -t.amount >= ? AND -t.amount >= b.biggest * ?
    ORDER BY t.date, t.amount, t.id
  `, [firstDay, lastDay, ...SPEND_ARGS, min, times])).rows;
}

/** After the payees have been matched: payments linked by hand go to their cost, and those marked as spending to
 * none, whatever their payee. */
export async function applyPinned(conn: Conn) {
  await conn.execute("UPDATE transactions SET commitment_id = commitment_pinned WHERE commitment_pinned IS NOT NULL");
  await conn.execute("UPDATE transactions SET commitment_id = NULL WHERE not_fixed AND commitment_id IS NOT NULL");
}

/** Euro income deposits of at least min since a day, oldest first. */
export async function payDeposits(conn: Conn, min: number, since: string): Promise<{ date: string; amount: number }[]> {
  return (await conn.execute<{ date: string; amount: number }>(`SELECT date, amount FROM transactions WHERE category = 'income' AND amount >= ? AND currency = 'EUR'
                                      AND duplicate_of IS NULL AND date >= ? ORDER BY date`, [min, since])).rows;
}

/** Euro income deposits of at least min since a day, with who paid them, oldest first. */
export async function payDepositsFrom(conn: Conn, min: number, since: string): Promise<{ date: string; amount: number; merchant: string; description: string }[]> {
  return (await conn.execute<{ date: string; amount: number; merchant: string; description: string }>(`SELECT date, amount, merchant, description FROM transactions
    WHERE category = 'income' AND amount >= ? AND currency = 'EUR' AND duplicate_of IS NULL AND date >= ? ORDER BY date, id`, [min, since])).rows;
}

/** The latest euro income deposit of at least min. */
export async function lastPay(conn: Conn, min: number): Promise<{ date: string; amount: number } | undefined> {
  return (await conn.execute<{ date: string; amount: number }>(`SELECT date, amount FROM transactions WHERE category = 'income' AND amount >= ? AND currency = 'EUR'
                                 AND duplicate_of IS NULL ORDER BY date DESC LIMIT 1`, [min])).one();
}

/** Net euro movement in some accounts since a day. */
export async function netInto(conn: Conn, accounts: string[], since: string): Promise<number> {
  return first((await conn.execute(`SELECT COALESCE(SUM(amount), 0) FROM transactions WHERE account IN (${accounts.map(() => "?").join(",")})
                                        AND date >= ? AND duplicate_of IS NULL AND currency = 'EUR'`, [...accounts, since])).one());
}

/** Euros paid into some accounts in [start, end), money taken out not counted. */
export async function paidInto(conn: Conn, accounts: string[], start: string, end: string): Promise<number> {
  return first((await conn.execute(`SELECT COALESCE(SUM(amount), 0) FROM transactions WHERE account IN (${accounts.map(() => "?").join(",")})
                                   AND amount > 0 AND date >= ? AND date < ? AND duplicate_of IS NULL AND currency = 'EUR'`,
    [...accounts, start, end])).one());
}

/** Insurance and annual-fee charges over €30 since a day. */
export async function yearlyCharges(conn: Conn, since: string): Promise<{ date: string; amount: number; description: string; merchant: string }[]> {
  return (await conn.execute<{ date: string; amount: number; description: string; merchant: string }>(`SELECT date, amount, description, merchant FROM transactions
    WHERE date >= ? AND amount < -30 AND duplicate_of IS NULL AND currency = 'EUR' AND status != 'OFFSET'
      AND (description LIKE '%ΑΣΦΑΛ%' OR description LIKE '%ΑSFΑL%' OR description LIKE '%ΕΤΗΣΙΑ%' OR description LIKE '%INTERAMERICAN%'
           OR description LIKE '%ΙΝΤΕRΑΜΕRΙCΑΝ%' OR mcc LIKE '63%')`, [since])).rows;
}

/** Cash withdrawn from bank accounts (not the hand-kept cash account) in [start, end), as a negative sum. */
export async function cashWithdrawn(conn: Conn, start: string, end: string, cashAccount: string): Promise<number> {
  return first((await conn.execute(`SELECT COALESCE(SUM(amount), 0) FROM transactions WHERE date >= ? AND date < ?
    AND category = 'cash' AND account != ? AND amount < 0 AND duplicate_of IS NULL AND currency = 'EUR'`, [start, end, cashAccount])).one());
}

/** Cash spending logged by hand in [start, end), as a negative sum. */
export async function cashLogged(conn: Conn, start: string, end: string, cashAccount: string): Promise<number> {
  return first((await conn.execute(`SELECT COALESCE(SUM(amount), 0) FROM transactions WHERE date >= ? AND date < ?
    AND account = ? AND status = 'CASH' AND amount < 0`, [start, end, cashAccount])).one());
}

/** A cash payment logged by hand; merchant and description are the same text. */
export async function addCash(conn: Conn, id: string, account: string, day: string, amount: number, text: string, category: string, raw: string) {
  await conn.execute(`INSERT INTO transactions(id, account, date, amount, currency, status, description, merchant, mcc, category, raw)
                      VALUES(?, ?, ?, ?, 'EUR', 'CASH', ?, ?, NULL, ?, ?)`,
    [id, account, day, amount, text, text, category, raw]);
}

/** The credit in Cash that balances a logged cash payment; it never shows in lists (status OFFSET). */
export async function addCashOffset(conn: Conn, id: string, account: string, day: string, amount: number, description: string, raw: string) {
  await conn.execute(`INSERT INTO transactions(id, account, date, amount, currency, status, description, merchant, mcc, category, raw, duplicate_of)
                      VALUES(?, ?, ?, ?, 'EUR', 'OFFSET', ?, '', NULL, 'cash', ?, NULL)`,
    [id, account, day, amount, description, raw]);
}

/** Payments since a day with their account, oldest first, debit-card copies left out: what Claude reads. */
export async function forContext(conn: Conn, since: string): Promise<(PayeeFields & { date: string; amount: number; currency: string; category: string; commitment_id: number | null; one_off: OneOff | null; account: string })[]> {
  return (await conn.execute<PayeeFields & { date: string; amount: number; currency: string; category: string; commitment_id: number | null; one_off: OneOff | null; account: string }>(`
    SELECT t.date, t.amount, t.currency, t.category, t.merchant, t.description, t.mcc, t.commitment_id, t.one_off, a.name AS account, a.is_card
    FROM transactions t JOIN accounts a ON a.id = t.account WHERE t.date >= ? AND t.duplicate_of IS NULL ORDER BY t.date
  `, [since])).rows;
}

/** One payment with its account's name, bank and kind. */
export async function withAccount(conn: Conn, id: string): Promise<(PayeeFields & { id: string; date: string; amount: number; account_name: string; bank: string | null }) | undefined> {
  return (await conn.execute<PayeeFields & { id: string; date: string; amount: number; account_name: string; bank: string | null }>(`SELECT t.id, t.date, t.amount, t.merchant, t.description, t.mcc, a.name AS account_name, a.bank, a.is_card
                                   FROM transactions t JOIN accounts a ON a.id = t.account WHERE t.id = ?`, [id])).one();
}

/** The six latest other payments out with the same merchant or bank text, newest first. */
export async function earlierToPayee(conn: Conn, merchant: string, description: string, exceptId: string): Promise<{ date: string; amount: number }[]> {
  return (await conn.execute<{ date: string; amount: number }>(`SELECT date, amount FROM transactions WHERE (merchant = ? OR description = ?) AND amount < 0 AND duplicate_of IS NULL
                                         AND id != ? ORDER BY date DESC, id DESC LIMIT 6`, [merchant, description, exceptId])).rows;
}

/** Filters for the assistant's search: a pay month's bounds, or from/to days (both included). */
export interface SearchFilter { start?: string; end?: string; from?: string; to?: string; category?: string; amount?: number }

/** Payments the filters allow, newest first; amount matches within 10% (at least €1). */
export async function search(conn: Conn, f: SearchFilter): Promise<(PayeeFields & { id: string; date: string; amount: number; category: string })[]> {
  const where = ["t.duplicate_of IS NULL", "t.status != 'OFFSET'"];
  const params: unknown[] = [];
  if (f.start != null) {
    where.push("t.date >= ? AND t.date < ?"); params.push(f.start, f.end);
  } else {
    if (f.from) { where.push("t.date >= ?"); params.push(f.from); }
    if (f.to) { where.push("t.date <= ?"); params.push(f.to); }
  }
  if (f.category) { where.push("t.category = ?"); params.push(f.category); }
  if (f.amount) { where.push("ABS(ABS(t.amount) - ?) <= ?"); params.push(Math.abs(f.amount), Math.max(1.0, Math.abs(f.amount) * 0.1)); }
  return (await conn.execute<PayeeFields & { id: string; date: string; amount: number; category: string }>(`SELECT t.id, t.date, t.amount, t.merchant, t.description, t.mcc, t.category, a.is_card
    FROM transactions t JOIN accounts a ON a.id = t.account WHERE ${where.join(" AND ")} ORDER BY t.date DESC, t.id`, params)).rows;
}

export async function allIds(conn: Conn): Promise<string[]> {
  return (await conn.execute<{ id: string }>("SELECT id FROM transactions")).rows.map((x) => x.id);
}

export async function dateAndAmount(conn: Conn, id: string): Promise<{ date: string; amount: number } | undefined> {
  return (await conn.execute<{ date: string; amount: number }>("SELECT date, amount FROM transactions WHERE id = ?", [id])).one();
}

/** One payment's day, amount and payee fields. */
export async function payeeOf(conn: Conn, id: string): Promise<(PayeeFields & { date: string; amount: number }) | undefined> {
  return (await conn.execute<PayeeFields & { date: string; amount: number }>(`SELECT t.date, t.amount, t.merchant, t.description, t.mcc, a.is_card FROM transactions t
                                 JOIN accounts a ON a.id = t.account WHERE t.id = ?`, [id])).one();
}

// ---------- storing what the bank sent ----------

/** Pending rows get new ids once booked, so a fetched window replaces the ones it covers. */
export async function deletePending(conn: Conn, account: string, start: string, end: string) {
  await conn.execute("DELETE FROM transactions WHERE account = ? AND status = 'PDNG' AND date BETWEEN ? AND ?", [account, start, end]);
}

/** Stores a bank row [id, account, date, amount, currency, status, description, merchant, mcc, category, raw]; a row
 * already stored keeps its merchant and category, and its date while a card row is paired with it. Returns rows changed. */
export async function upsertBankRow(conn: Conn, row: unknown[]): Promise<number> {
  return (await conn.execute(`
    INSERT INTO transactions(id, account, date, amount, currency, status, description, merchant, mcc, category, raw)
    VALUES(?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(user_id, id) DO UPDATE SET amount = excluded.amount, status = excluded.status, description = excluded.description,
      date = CASE WHEN EXISTS (SELECT 1 FROM transactions c WHERE c.duplicate_of = transactions.id
                               AND c.user_id = transactions.user_id) THEN transactions.date ELSE excluded.date END,
      raw = excluded.raw
  `, row)).rowCount;
}

export async function allRaw(conn: Conn): Promise<{ id: string; account: string; raw: string; mcc: string | null }[]> {
  return (await conn.execute<{ id: string; account: string; raw: string; mcc: string | null }>("SELECT id, account, raw, mcc FROM transactions")).rows;
}

export async function datesAndRaw(conn: Conn): Promise<{ id: string; date: string; raw: string }[]> {
  return (await conn.execute<{ id: string; date: string; raw: string }>("SELECT id, date, raw FROM transactions ORDER BY id")).rows;
}

export async function setDate(conn: Conn, id: string, date: string): Promise<number> {
  return (await conn.execute("UPDATE transactions SET date = ? WHERE id = ?", [date, id])).rowCount;
}

export async function setSorted(conn: Conn, id: string, description: string, merchant: string, category: string) {
  await conn.execute("UPDATE transactions SET description = ?, merchant = ?, category = ? WHERE id = ?", [description, merchant, category, id]);
}

/** Your own accounts' IBANs, as banks show them on your side of a payment. */
export async function ownIbans(conn: Conn): Promise<string[]> {
  return (await conn.execute<{ iban: string }>(`
    SELECT DISTINCT CASE WHEN amount < 0 THEN raw::jsonb->'debtor_account'->>'iban' ELSE raw::jsonb->'creditor_account'->>'iban' END AS iban
    FROM transactions WHERE raw LIKE '%iban%' ORDER BY 1`)).rows.map((r) => r.iban).filter(Boolean);
}

/** The stored text of each of these rows that exists. */
export async function descriptionsOf(conn: Conn, ids: string[]): Promise<Map<string, string>> {
  if (!ids.length) return new Map();
  const rows = (await conn.execute<{ id: string; description: string }>(
    "SELECT id, description FROM transactions WHERE id = ANY(?)", [ids])).rows;
  return new Map(rows.map((r) => [r.id, r.description]));
}

// ---------- pairing debit-card rows with their account copies ----------

export async function clearOrphanDuplicates(conn: Conn) {
  await conn.execute(`UPDATE transactions SET duplicate_of = NULL WHERE duplicate_of IS NOT NULL
                      AND duplicate_of NOT IN (SELECT id FROM transactions)`);
}

type CardRow = { id: string; date: string; amount: number; mcc: string | null; duplicate_of: string | null };

export async function cardPurchases(conn: Conn, account: string): Promise<CardRow[]> {
  return (await conn.execute<CardRow>(
    "SELECT id, date, amount, mcc, duplicate_of FROM transactions WHERE account = ? AND amount < 0 ORDER BY date, id", [account])).rows;
}

/** Money back on a card: refunds, and on a credit card its repayments, which have no account copy to pair with. */
export async function cardRefunds(conn: Conn, account: string): Promise<CardRow[]> {
  return (await conn.execute<CardRow>(
    "SELECT id, date, amount, mcc, duplicate_of FROM transactions WHERE account = ? AND amount > 0 ORDER BY date, id", [account])).rows;
}

/** Account rows already paired with a card row. */
export async function paired(conn: Conn): Promise<Set<string>> {
  return new Set((await conn.execute<{ duplicate_of: string }>("SELECT duplicate_of FROM transactions WHERE duplicate_of IS NOT NULL")).rows.map((r) => r.duplicate_of));
}

/** Account rows at the same bank for the same amount, from a day before to six days after, nearest first.
 * topUp: a card top-up of a wallet (Revolut, PayPal) whose account copy reads as moving your own money, so a copy
 * sorted as an own transfer counts too; a purchase never pairs with one, so a same-day transfer can't hide it.
 * refund: money back, whose account copy reads as money in until it's paired. */
export async function accountCopies(conn: Conn, bank: string, amount: number, date: string,
                                    kind: "purchase" | "topUp" | "refund" = "purchase"): Promise<{ id: string }[]> {
  const excluded = ["investments", "card_payment", ...(kind === "topUp" ? [] : ["transfer"]), ...(kind === "refund" ? [] : ["income"])];
  return (await conn.execute<{ id: string }>(`
    SELECT t.id FROM transactions t JOIN accounts a ON a.id = t.account
    WHERE a.is_card = 0 AND a.bank = ? AND t.amount = ?
      AND t.category NOT IN (${excluded.map((c) => `'${c}'`).join(", ")})
      AND t.date::date - ?::date BETWEEN -1 AND 6
    ORDER BY abs(t.date::date - ?::date), t.id
  `, [bank, amount, date, date])).rows;
}

/** Marks a card row as the copy of an account row; 1 if it wasn't already paired. */
export async function markDuplicate(conn: Conn, cardRow: string, accountRow: string): Promise<number> {
  return (await conn.execute("UPDATE transactions SET duplicate_of = ? WHERE id = ? AND duplicate_of IS NULL", [accountRow, cardRow])).rowCount;
}

export async function fillMcc(conn: Conn, id: string, mcc: string) {
  await conn.execute("UPDATE transactions SET mcc = ? WHERE id = ? AND (mcc IS NULL OR mcc = '')", [mcc, id]);
}

/** Paired account rows take the card row's date: the day you paid. */
export async function datePairsByCard(conn: Conn) {
  await conn.execute(`UPDATE transactions t SET date = c.date FROM transactions c
                      WHERE c.duplicate_of = t.id AND c.user_id = t.user_id AND t.date <> c.date`);
}
