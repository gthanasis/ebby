/** What the iPhone app's reads return: one shape per screen, already worked out, so the phone only formats. */

import { z } from "zod";

/** A spending category as the phone draws it: the server picks the words and the SF Symbol, so a new category never
 * renders blank on an old build. */
export const PhoneCategory = z.strictObject({ id: z.string(), label: z.string(), symbol: z.string() });

/** A category in a month: what it came to, how many payments, and a usual month by this point. */
export const PhoneCategoryTotal = z.strictObject({
  category: PhoneCategory, amount: z.number(), count: z.number(), usual: z.number(),
});

/** What's left to spend until payday: free spending only. amount below zero means over. */
export const PhoneLeft = z.strictObject({
  amount: z.number(), per_day: z.number(), budget: z.number(), spent: z.number(), projected: z.number(),
});

/** The Month screen. left is null until there's a plan; days_left counts today. */
/** What's left to pay this month, and how many are paid and to come. */
const PhoneDue = z.strictObject({ left: z.number(), paid_count: z.number(), to_come_count: z.number() });

/** A big payment said to be a one-off: spending in its category, but not in the month's budget. */
export const PhoneOneOff = z.strictObject({
  id: z.string(), date: z.string(), name: z.string(), amount: z.number(), category: PhoneCategory,
  paid_from: z.enum(["savings", "pay"]),
});

export const PhoneMonth = z.strictObject({
  month: z.string(), start: z.string(), end: z.string(), today: z.string(), days_left: z.number(),
  left: PhoneLeft.nullable(), spent: z.number(),
  bills: PhoneDue, subscriptions: PhoneDue,
  kept: z.strictObject({ so_far: z.number(), heading_for: z.number().nullable(), goal: z.number().nullable() }),
  questions: z.number(),
  watch: z.array(PhoneCategoryTotal),
  one_offs: z.array(PhoneOneOff),
  updated_at: z.string().nullable(), accounts: z.number(),
});

/** A fixed cost in a pay month. chosen: a subscription or membership someone picked (the gym, streaming), not a bill
 * they must pay (rent, power, insurance). to_come: due later this month (around due_on); late: its usual day has
 * passed (usual_day); paid: paid_on; set_aside: paid every few months, with what should be put aside by now and the
 * next payment. */
export const PhoneBill = z.strictObject({
  id: z.number(), name: z.string(), status: z.enum(["paid", "to_come", "late", "set_aside"]), chosen: z.boolean(), amount: z.number(),
  usual: z.number(), over_usual: z.boolean(),
  paid_on: z.string().nullable(), due_on: z.string().nullable(), usual_day: z.number().nullable(),
  every_months: z.number(), set_aside: z.number().nullable(), next_amount: z.number().nullable(), next_date: z.string().nullable(),
});

/** A payment that comes back most months and isn't a bill yet; question answers the matching question. chosen: it
 * looks like a subscription rather than a bill. */
export const PhoneSuggestedBill = z.strictObject({ name: z.string(), monthly: z.number(), chosen: z.boolean(), question: z.string() });

/** Bills (must pay) and subscriptions & memberships (chosen), each summed apart. */
export const PhoneBills = z.strictObject({
  month: z.string(), left: z.number(), paid_count: z.number(), to_come_count: z.number(), subscriptions: PhoneDue,
  items: z.array(PhoneBill), suggested: z.array(PhoneSuggestedBill),
});

/** A pay month's free spending, categories biggest first. usual: a usual month by the same day. */
export const PhoneSpending = z.strictObject({
  month: z.string(), start: z.string(), end: z.string(), partial: z.boolean(),
  total: z.number(), count: z.number(), usual: z.number(), bills: z.number(),
  categories: z.array(PhoneCategoryTotal), prev_month: z.string().nullable(), next_month: z.string().nullable(),
});

/** One payment as a list row. */
export const PhonePayment = z.strictObject({
  id: z.string(), date: z.string(), name: z.string(), amount: z.number(), category: PhoneCategory,
});

/** A category in a pay month. budget: what the plan gives it this month, automatic unless budget_set (set by hand).
 * can_budget: a spending category with a plan to put it in. */
export const PhoneCategoryMonth = z.strictObject({
  month: z.string(), category: PhoneCategory, total: z.number(), count: z.number(), usual: z.number(),
  budget: z.number().nullable(), budget_set: z.boolean(), can_budget: z.boolean(),
  payees: z.array(z.strictObject({ name: z.string(), amount: z.number(), count: z.number() })),
  payments: z.array(PhonePayment),
});

/** A pay month's bottom line: pay − bills − spending = kept. projected: where a running month ends at its pace. */
export const PhoneStatement = z.strictObject({
  month: z.string(), start: z.string(), end: z.string(), partial: z.boolean(),
  pay: z.number(), bills: z.number(), spending: z.number(), kept: z.number(), projected: z.number().nullable(),
  goal: z.number().nullable(),
  // One-offs savings paid for: spending, but not in this statement, since this month's pay didn't cover them.
  from_savings: z.number(),
  left_out: z.boolean(),  // left out of Kept's total and average by hand
});

/** Everything that came in during a pay month, and whether each counts as pay. kind: income, a transfer, or anything
 * else (a refund). total: what counts. */
export const PhonePay = z.strictObject({
  month: z.string(), start: z.string(), end: z.string(), total: z.number(),
  items: z.array(z.strictObject({
    id: z.string(), date: z.string(), name: z.string(), account: z.string(), amount: z.number(),
    kind: z.enum(["income", "transfer", "other"]), counted: z.boolean(),
  })),
});

/** What the pay months kept. total and average are over the finished months that had pay. */
export const PhoneKept = z.strictObject({
  goal: z.number().nullable(), total: z.number(), average: z.number().nullable(), finished: z.number(),
  months: z.array(z.strictObject({
    month: z.string(), start: z.string(), end: z.string(), partial: z.boolean(), kept: z.number(), projected: z.number().nullable(),
    left_out: z.boolean(),
  })),
});

/** Something ebby can't tell on its own, with its guess as the primary choice. */
export const PhoneQuestion = z.strictObject({
  id: z.string(), kind: z.enum(["bill", "same_bill", "one_off", "category", "change"]), title: z.string(), detail: z.string(), amount: z.number(),
  /** A question about one payment says whom it went to and when; the others are about a payee over months. */
  payee: z.string().nullable(), date: z.string().nullable(),
  /** hint: what that answer changes, in a line under it. */
  choices: z.array(z.strictObject({ id: z.string(), label: z.string(), primary: z.boolean(), hint: z.string().nullable() })),
});

export const PhoneQuestions = z.strictObject({ items: z.array(PhoneQuestion) });

export const PhoneSearch = z.strictObject({ q: z.string(), items: z.array(PhonePayment), more: z.boolean() });

export const schemas = {
  PhoneCategory, PhoneCategoryTotal, PhoneLeft, PhoneOneOff, PhoneMonth, PhoneBill, PhoneSuggestedBill, PhoneBills, PhoneSpending,
  PhonePayment, PhoneCategoryMonth, PhoneStatement, PhonePay, PhoneKept, PhoneQuestion, PhoneQuestions, PhoneSearch,
};

export const responses = {
  "GET /api/phone/month": PhoneMonth,
  "GET /api/phone/bills": PhoneBills,
  "GET /api/phone/spending": PhoneSpending,
  "GET /api/phone/category": PhoneCategoryMonth,
  "GET /api/phone/kept": PhoneKept,
  "GET /api/phone/statement": PhoneStatement,
  "GET /api/phone/pay": PhonePay,
  "PUT /api/phone/pay": PhonePay,
  "PUT /api/phone/left-out": PhoneStatement,
  "GET /api/phone/questions": PhoneQuestions,
  "POST /api/phone/answer": PhoneQuestions,
  "PUT /api/phone/budget": PhoneCategoryMonth,
  "PUT /api/phone/keep": PhoneMonth,
  "GET /api/phone/search": PhoneSearch,
  "GET /api/phone/categories": z.array(PhoneCategory),
};
