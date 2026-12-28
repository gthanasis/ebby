/** What the plan's routes return, and the plan-built views other features serve (pace, today, a category, the year). */

import { z } from "zod";

import { FixedMonth } from "../commitments/schemas.js";

export const ExtraPay = z.strictObject({ name: z.string(), amount: z.number(), date: z.string(), when: z.string() });

/** Plans from before the split was kept may lack split and limits. */
export const Plan = z.strictObject({
  take_home: z.number(), keep: z.number(), split: z.enum(["auto", "custom"]).optional(),
  budgets: z.record(z.string(), z.number()), limits: z.record(z.string(), z.number()).optional(),
});

/** The settings document with its defaults: account's, declared here for now. */
export const Settings = z.strictObject({
  alerts: z.boolean(), weekly_read: z.boolean(), assistant_model: z.enum(["haiku", "sonnet", "opus"]),
  work_hours: z.number().optional(), payday: z.union([z.number(), z.literal("last")]).optional(),
  payday_dismissed: z.boolean().optional(), autofill_dismissed: z.boolean().optional(), autofilled: z.boolean().optional(),
  extra_pay: z.boolean().optional(), owner_names: z.array(z.string()).optional(),
  month_start: z.enum(["payday", "pay"]).optional(), pay_wait_days: z.number().optional(),
});

/** When pay seems to arrive, read from the deposits. */
export const PaydayGuess = z.strictObject({ day: z.number(), amount: z.number(), last: z.string(), months: z.number() });

export const PlanView = z.strictObject({
  plan: Plan.nullable(), averages: z.record(z.string(), z.number()), total: z.number().optional(), committed: z.number(),
  settings: Settings, devices: z.number(), ai: z.boolean(), payday_detected: PaydayGuess.nullable(), extra_pay: z.array(ExtraPay),
});

export const PlanSuggestion = z.strictObject({
  budgets: z.record(z.string(), z.number()), averages: z.record(z.string(), z.number()), committed: z.number(),
});

export const PaceCategory = z.strictObject({
  category: z.string(), spent: z.number(), count: z.number(), budget: z.number().nullable(),
  status: z.enum(["over", "ahead", "fine", "none"]), habit: z.string(),
});

export const Pace = z.strictObject({
  month: z.string(), start: z.string(), end: z.string(), elapsed: z.number(), days: z.number(), total: z.number(),
  planned: z.number().nullable(), expected_to_date: z.number().nullable(), projected: z.number(), take_home: z.number().nullable(),
  categories: z.array(PaceCategory),
});

export const Ideal = z.strictObject({
  income: z.number(), savings: z.number(), fixed: z.number(),
  goals: z.array(z.strictObject({ name: z.string(), price: z.number(), target_date: z.string(), monthly: z.number() })),
  // budget: what's to spend this month; planned: what the plan alone gives, before a limit set for the month.
  budget: z.number(), planned: z.number(), day: z.number(), targets: z.record(z.string(), z.number()),
});

/** This pay month so far. days covers the whole month; spent is null for days still to come. */
/** One payment, as Spending lists it. */
const MonthPayment = z.strictObject({ id: z.string(), date: z.string(), amount: z.number(), category: z.string(), name: z.string() });

export const TodayMonth = z.strictObject({
  month: z.string(), start: z.string(), end: z.string(), today: z.string(), length: z.number(), elapsed: z.number(), spent: z.number(),
  // fixed: what went to fixed costs that day, kept out of spent.
  days: z.array(z.strictObject({ date: z.string(), spent: z.number().nullable(), fixed: z.number() })),
  average: z.number(), projected: z.number(),
  categories: z.array(z.strictObject({ category: z.string(), spent: z.number(), count: z.number() })),
  ideal: Ideal.nullable(), fixed: FixedMonth,
  // The limit already set for next month (after taking an overspend from it), the goal coming up first that
  // isn't reached yet, and the categories furthest over their usual by this point in the month.
  next_limit: z.number().nullable(),
  goal: z.strictObject({ id: z.number(), name: z.string(), price: z.number(), saved: z.number(), target_date: z.string() }).nullable(),
  watch: z.array(z.strictObject({ category: z.string(), spent: z.number(), usual: z.number(), count: z.number() })),
  // One-offs, kept out of spent: paid from savings, or from this month's pay. And payments that look paid from
  // savings (a move out of savings that day or the day before, for about as much: account and moved) and haven't
  // been said either way.
  one_offs: z.array(MonthPayment.extend({ one_off: z.enum(["savings", "pay"]) })),
  savings_suggest: z.array(MonthPayment.extend({ account: z.string(), moved: z.number() })),
});

/** Pay that's late and holding the month open (until: the day the month starts anyway), and pay that just arrived. */
export const PayWait = z.strictObject({ expected: z.string(), until: z.string(), amount: z.number(), payer: z.string() });
export const PayArrival = z.strictObject({ date: z.string(), amount: z.number(), payer: z.string() });

export const Home = z.strictObject({
  month: TodayMonth, fresh_at: z.string().nullable(), payday_hint: PaydayGuess.nullable(),
  pay_waiting: PayWait.nullable(), pay_arrived: PayArrival.nullable(),
});

export const CategoryDetail = z.strictObject({
  category: z.string(), month: z.string(), budget: z.number().nullable(),
  history: z.array(z.strictObject({ month: z.string(), spent: z.number() })),
  spent: z.number(),
  services: z.array(z.strictObject({ name: z.string(), amount: z.number(), count: z.number(), accounts: z.array(z.string()) })),
});

const MonthSpent = z.strictObject({ month: z.string(), spent: z.number() });

export const Year = z.strictObject({
  year: z.number(), total: z.number(), months: z.array(MonthSpent),
  categories: z.array(z.strictObject({ category: z.string(), spent: z.number(), count: z.number() })),
  monthly_average: z.number(), monthly_plan: z.number().nullable(), peak: MonthSpent.nullable(),
  peak_category: z.strictObject({ category: z.string(), spent: z.number() }).nullable(), under_plan: z.array(z.string()),
  committed: z.number(), years: z.array(z.string()),
});

/** One pay month's money in and out. fixed: monthly costs as paid, costs paid every few months at their monthly share.
 * kept: income − spending − fixed. projected: for the month still running, where kept ends at the pace so far. */
export const KeptMonth = z.strictObject({
  month: z.string(), start: z.string(), end: z.string(), partial: z.boolean(),
  income: z.number(), spending: z.number(), fixed: z.number(), kept: z.number(), projected: z.number().nullable(),
  left_out: z.boolean(),  // left out of the average by hand: the month's history is missing something
});

/** What the pay months kept against the plan's goal (keep). average: over the finished months with income. on_track:
 * that average reaches the goal; null without a plan or a finished month. */
export const Kept = z.strictObject({
  goal: z.number().nullable(), months: z.array(KeptMonth), average: z.number().nullable(), on_track: z.boolean().nullable(),
});

export const schemas = {
  ExtraPay, Plan, Settings, PaydayGuess, PlanView, PlanSuggestion, PaceCategory, Pace, Ideal, TodayMonth, PayWait, PayArrival, Home, KeptMonth, Kept, CategoryDetail, Year,
};

export const responses = {
  "GET /api/plan": PlanView,
  "POST /api/plan/suggest": PlanSuggestion,
  "PUT /api/plan": Plan,
  "PUT /api/plan/limit": Plan,
  "PUT /api/settings": Settings,
  "GET /api/kept": Kept,
};
