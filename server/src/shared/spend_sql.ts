/** The SQL that picks out spending, free spending and committed costs, shared until repositories replace it. */

import { sorted } from "./utils/python.js";
import { SPENDING } from "./categories.js";

// Debit-card copies (duplicate_of set) are left out: their current-account row is the one that counts.
// Spending: what the Spending screens and the year show. Committed rows are kept apart.
export const SPEND_ARGS = sorted(SPENDING);
export const SPEND_SQL = `duplicate_of IS NULL AND commitment_id IS NULL AND currency = 'EUR' AND category IN (${SPEND_ARGS.map(() => "?").join(",")})`;
// Free spending: what the plan's budgets, pace, alerts and cuts are about. Spending less the one-offs, which are still
// spending but too big and rare for one month's budget to carry.
export const FREE_SQL = `${SPEND_SQL} AND (one_off IS NULL OR one_off = 'no')`;
// What a month kept counts as spent: spending less what savings paid for, which this month's pay never covered.
export const KEPT_SQL = `${SPEND_SQL} AND one_off IS DISTINCT FROM 'savings'`;
export type OneOff = "savings" | "pay" | "no";
export const COMMITTED_SQL = "duplicate_of IS NULL AND commitment_id IS NOT NULL AND currency = 'EUR'";
