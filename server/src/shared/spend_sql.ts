/** The SQL that picks out spending, free spending and committed costs, shared until repositories replace it. */

import { sorted } from "./utils/python.js";
import { SPENDING } from "./categories.js";

// Debit-card copies (duplicate_of set) are left out: their current-account row is the one that counts.
// Spending: what the Spending screens and the year show. Committed rows are kept apart.
export const SPEND_ARGS = sorted(SPENDING);
export const SPEND_SQL = `duplicate_of IS NULL AND commitment_id IS NULL AND currency = 'EUR' AND category IN (${SPEND_ARGS.map(() => "?").join(",")})`;
// Free spending: what the plan's budgets, pace, alerts and cuts are about. Spending less what was paid from savings,
// which is still spending but came out of money already put aside rather than this month's pay.
export const FREE_SQL = `${SPEND_SQL} AND from_savings IS NOT TRUE`;
export const COMMITTED_SQL = "duplicate_of IS NULL AND commitment_id IS NOT NULL AND currency = 'EUR'";
