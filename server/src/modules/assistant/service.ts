/**
 * The Assistant tab: ask about your money, log cash, and change the app by talking.
 *
 * Claude reads through tools that query the same data the screens show. It never changes anything itself: every
 * change is a proposal stored in assistant_actions, and only the user's "Do it" runs it. The conversation is kept
 * server-side and replayed unchanged, so thinking blocks stay valid.
 */

import { createHash } from "node:crypto";

import Anthropic from "@anthropic-ai/sdk";

import * as clock from "../../shared/clock.js";
import * as db from "../../shared/db.js";
import { type Conn, type Row } from "../../shared/db.js";
import * as assistantRepo from "./repo.js";
import * as commitmentsRepo from "../commitments/repo.js";
import * as goalsRepo from "../goals/repo.js";
import * as rulesRepo from "../../shared/ledger/rules.js";
import * as transactionsRepo from "../../shared/ledger/transactions.js";
import { dayMonth, fmt0, fmt2, fmt2c, isoUtc, PyDate, pyDumps, pyRound, sorted, sum } from "../../shared/utils/python.js";
import * as ai from "./ai.js";
import { type ChatAction, type ChatItem, CONTEXT, type Conversation, POST, type Post, toChatAction, toChatItem } from "./converters.js";
import * as decisionsRepo from "./decisions_repo.js";
import * as aiUsage from "./ai_usage.js";
import { CATEGORIES, SPENDING } from "../../shared/categories.js";
import { ASSISTANT } from "./prompts/assistant.js";
import * as memory from "./memory.js";
import * as spending from "../spending/service.js";
import { assignCommitments, commitmentsView, committedTotal } from "../commitments/service.js";
import { cashView, logCash } from "../spending/cash.js";
import { extraPay } from "../plan/extra_pay.js";
import { getPlan, savePlan } from "../plan/service.js";
import { goalView } from "../goals/service.js";
import { localToday, monthBounds, monthOf, thisMonth } from "../../shared/months.js";
import { pace } from "../plan/pace.js";
import { kept } from "../plan/kept.js";
import { setServiceCategory } from "../banks/ingest.js";
import { serviceName } from "../spending/services.js";
import * as ingest from "../banks/ingest.js";
import * as habits from "../habits/service.js";
import * as api from "../../shared/api.js";
import { canChange, canRead } from "./app.js";
import { APP_MAP } from "./prompts/app_map.js";

const MAX_TOOL_ROUNDS = 6;
const CATEGORY_IDS = Object.keys(CATEGORIES);
const SPEND_IDS = sorted(SPENDING);



type Schema = Record<string, unknown>;
/** Drafts are strict, so a change is always well formed. Reads aren't: a request compiles only so much strict schema
 * (Haiku refuses the whole set), and a read with a bad filter just comes back with an error to correct. */
const tool = (name: string, description: string, props: Record<string, Schema>, required?: string[]) => ({
  name, description, strict: name.startsWith("propose_"),
  input_schema: { type: "object", properties: props, required: required ?? Object.keys(props), additionalProperties: false },
});
const opt = (kind: string, description?: string): Schema => ({ type: [kind, "null"], ...(description ? { description } : {}) });

const MONTH = opt("string", "Pay month YYYY-MM, or null for the current one");
const RANGE = {
  month: opt("string", "Pay month YYYY-MM, or null to use from/to (all time when all three are null)"),
  from: opt("string", "First day YYYY-MM-DD"), to: opt("string", "Last day YYYY-MM-DD"),
};
const CATEGORY = opt("string", "A category id");
const SUMMARY = { type: "string", description: "One sentence shown on the confirm button" };
const METHOD = { type: "string", enum: ["POST", "PUT", "PATCH", "DELETE"] };
const PATH = { type: "string", description: "The route's path with its ids filled in, e.g. /api/commitments/9" };
/** Every tool the chat has: reading anything the app shows, and drafting any change it can make. The sorting agent
 * uses them too. */
export const TOOLS = [
  tool("read_app", "GET any screen's data, exactly as the app shows it: a route from the app map with its query, "
    + "e.g. /api/fixed?month=2026-11. Returns the JSON.", { path: { type: "string" } }),
  tool("describe_change", "The JSON schema of the body a change route takes, before drafting it with propose_change.",
    { method: METHOD, path: PATH }),
  tool("propose_change", "Draft any change the app's screens can make, through its route from the app map; the "
    + "person confirms it with a button. The body is checked now, so a mistake comes back at once.",
  { method: METHOD, path: PATH, body_json: opt("string", "The JSON body, or null for DELETE"), summary: SUMMARY }),
  tool("find_payments", "Payments matching every filter given, newest first: up to 20 rows "
    + "(id | date | amount | payee | category; spending is negative) plus how many matched and their sum.",
  { text: opt("string", "Part of the payee or description, e.g. 'wolt'"), amount: opt("number", "About this many euros (within 10%), e.g. 44"),
    category: CATEGORY, ...RANGE }),
  tool("totals", "Spending summed by category, payee or month over a period, biggest first (up to 15 groups). "
    + "Counts spending categories only, not income or transfers.",
  { by: { type: "string", enum: ["category", "payee", "month"] }, text: opt("string", "Only payees or descriptions containing this"), category: CATEGORY, ...RANGE }),
  tool("get_overview", "A pay month against the plan: free spending, projection, each category against its budget, "
    + "committed costs, cash.", { month: MONTH }),
  tool("get_kept", "Money in, spending, fixed costs and what was kept, per pay month (the current one projected), "
    + "against the plan's savings goal, with the average kept and whether that's on track. Fixed costs paid every few "
    + "months count at their monthly share. Use it for 'am I saving', 'am I on track', 'do I spend more than I earn'.",
  { months: opt("integer", "How many finished pay months before the current one (default 6, up to 24)") }),
  tool("get_plan", "The plan: take-home, keep, committed limits, free to spend, budgets per category.", {}),
  tool("list_goals", "Savings goals with progress and what they need per week.", {}),
  tool("propose_set_payment_category", "Draft: move one payment to a category; the payee's other payments stay.",
    { transaction_id: { type: "string", description: "The id from find_payments" }, category: { type: "string", enum: CATEGORY_IDS }, summary: SUMMARY }),
  tool("propose_set_category", "Draft: move every payment to a payee to a category, now and later.",
    { service: { type: "string", description: "Payee as find_payments shows it" }, category: { type: "string", enum: CATEGORY_IDS }, summary: SUMMARY }),
  tool("propose_commitment", "Draft: a commitment (fixed bill or chosen cost) with a monthly limit.",
    { name: { type: "string" }, kind: { type: "string", enum: ["fixed", "chosen"] }, monthly_limit: { type: "number" },
      services: { type: "array", items: { type: "string" } },
      off_bank: { type: "number", description: "Monthly amount paid outside the bank, e.g. rent in cash; 0 if none" },
      note: { type: "string" }, summary: SUMMARY }),
  tool("propose_budget", "Draft: the monthly budget of one free-spending category.",
    { category: { type: "string", enum: SPEND_IDS }, amount: { type: "number" }, summary: SUMMARY }),
  tool("propose_plan", "Draft: change take-home pay and/or the amount kept each month.",
    { take_home: { type: "number" }, keep: { type: "number" }, summary: SUMMARY }),
  tool("propose_goal", "Draft: a new savings goal.",
    { name: { type: "string" }, price: { type: "number" }, target_date: { type: "string", description: "YYYY-MM-DD" }, summary: SUMMARY }),
  tool("propose_goal_saved", "Draft: money put aside for (or taken from) a goal.",
    { goal_id: { type: "integer" }, add: { type: "number", description: "Negative to take out" }, summary: SUMMARY }),
  tool("propose_wish", "Draft: put something on the 48-hour 'thinking about it' list.",
    { name: { type: "string" }, price: { type: "number" }, summary: SUMMARY }),
  tool("propose_remember", "Draft: something to remember for next time, e.g. how a payee or a kind of payment should be sorted.",
    { text: { type: "string", description: "One plain sentence in the person's own voice, e.g. 'Transfers to Maria are my half of the rent.'" },
      service: opt("string", "The payee it's about, as find_payments shows it, if any"), summary: SUMMARY }),
  tool("propose_log_cash", "Draft: log cash spending; it comes out of what was withdrawn.",
    { amount: { type: "number" }, category: { type: "string", enum: SPEND_IDS }, note: { type: "string", description: "Where or what, e.g. 'bakery'" },
      date: { type: "string", description: "YYYY-MM-DD" }, summary: SUMMARY }),
];

// ---------- read tools ----------

const month = (m: string | null | undefined) => m || thisMonth();

async function overview(conn: Conn, m: string): Promise<Row> {
  const p = await pace(conn, m);
  const com = await commitmentsView(conn, m);
  return {
    month: m, free_spent: p.total, free_plan: p.planned, projected: p.projected, day: p.elapsed, days: p.days,
    categories: p.categories.filter((c: Row) => c.spent || c.budget)
      .map((c: Row) => ({ category: c.category, spent: c.spent, budget: c.budget, status: c.status, count: c.count, habit: c.habit })),
    committed: com.items.map((c: Row) => ({ name: c.name, spent: c.spent, limit: c.monthly_limit, over: c.over })),
    cash: await cashView(conn, m),
  };
}

/** Every payment the filters allow, newest first, named the way the app shows payees. */
async function payments(conn: Conn, args: Row): Promise<Row[]> {
  const [start, end] = args.month ? monthBounds(args.month) : [];
  const rows = await transactionsRepo.search(conn, { start, end, from: args.from, to: args.to, category: args.category, amount: args.amount });
  const text = (args.text || "").trim().toLowerCase();
  const out = [];
  for (const r of rows) {
    const payee = serviceName(r.merchant, r.description, Boolean(r.is_card), r.mcc);
    if (text && !`${payee} ${r.merchant || ""} ${r.description || ""}`.toLowerCase().includes(text)) continue;
    out.push({ id: r.id, date: r.date, amount: r.amount, payee, category: r.category });
  }
  return out;
}

async function find(conn: Conn, args: Row): Promise<Row> {
  const rows = await payments(conn, args);
  return {
    matched: rows.length, sum: pyRound(sum(rows.map((r) => r.amount)), 2),
    rows: rows.slice(0, 20).map((r) => `${ref(r.id)} | ${r.date} | ${fmt2(r.amount)} | ${r.payee} | ${r.category}`),
  };
}

async function totals(conn: Conn, args: Row): Promise<Row> {
  const groups = new Map<string, [number, number]>();
  for (const r of await payments(conn, args)) {
    if (!SPENDING.has(r.category) || r.amount >= 0) continue;
    const key = args.by === "category" ? r.category : args.by === "payee" ? r.payee : monthOf(r.date);
    const g = groups.get(key) ?? [0.0, 0];
    g[0] -= r.amount; g[1] += 1;
    groups.set(key, g);
  }
  const ranked = sorted(groups.entries(), ([k, v]) => (args.by === "month" ? k : -v[0]));
  return {
    spent: pyRound(sum([...groups.values()].map((g) => g[0])), 2), groups: groups.size,
    rows: ranked.slice(0, 15).map(([k, v]) => `${k}: ${fmt2(v[0])} (${v[1]} payments)`),
  };
}

/** A short stand-in for a transaction id (the bank's ids run to 150 characters), stable across calls. */
export const ref = (txId: string) => createHash("sha1").update(txId).digest("hex").slice(0, 10);

async function txFromRef(conn: Conn, r: string): Promise<string | null> {
  const want = r.trim().toLowerCase();
  return (await transactionsRepo.allIds(conn)).find((id) => ref(id) === want) ?? null;
}

async function plan(conn: Conn): Promise<Row> {
  const p = await getPlan(conn);
  const committed = await committedTotal(conn);
  if (!p) return { plan: null, committed_limits: committed };
  return { ...p, committed_limits: committed, free_to_spend: pyRound(p.take_home - p.keep - committed, 2) };
}

async function goals(conn: Conn): Promise<Row[]> {
  const out = [];
  for (const r of await goalsRepo.all(conn)) {
    const g = await goalView(conn, r);
    out.push({ id: g.id, name: g.name, price: g.price, saved: g.saved, target_date: g.target_date, weekly: g.weekly, monthly: g.monthly });
  }
  return out;
}

interface Read {
  status: string;  // shown while it runs
  run: (conn: Conn, args: Row) => Promise<unknown>;
}

/** Long answers (a year of payments) are cut, with a note, rather than filling the conversation. */
const READ_LIMIT = 40_000;

async function readApp(_conn: Conn, args: Row): Promise<unknown> {
  const path = String(args.path ?? "");
  if (!canRead(path)) return { error: "That isn't a route you can read; use one from the app map." };
  const { status, data } = await api.call("GET", path);
  if (status >= 400) return { error: data };
  const text = JSON.stringify(data);
  return text.length > READ_LIMIT ? `${text.slice(0, READ_LIMIT)}… [cut at ${READ_LIMIT} characters; narrow it with the query]` : data;
}

async function describeChange(_conn: Conn, args: Row): Promise<unknown> {
  if (!canChange(args.method, args.path)) return { error: "That isn't a change you can make; use one from the app map." };
  if (args.method === "DELETE") return { body: "none" };
  const { data } = await api.call(args.method, args.path, undefined, "describe");
  return (data as Row)?.rehearsed?.schema ?? { error: data };
}

const READS: Record<string, Read> = {
  read_app: { status: "Looking at the app", run: readApp },
  describe_change: { status: "Checking how to change it", run: describeChange },
  find_payments: { status: "Searching your payments", run: find },
  totals: { status: "Adding it up", run: totals },
  get_overview: { status: "Looking at the month", run: (conn, args) => overview(conn, month(args.month)) },
  get_plan: { status: "Checking your plan", run: (conn) => plan(conn) },
  get_kept: { status: "Adding up what you kept", run: (conn, args) => kept(conn, Math.max(0, Math.min(24, Number(args.months ?? 6)))) },
  list_goals: { status: "Checking your goals", run: (conn) => goals(conn) },
};

export const readOf = (name: string): Read | undefined => (Object.hasOwn(READS, name) ? READS[name] : undefined);

export async function runRead(conn: Conn, name: string, args: Row): Promise<unknown> {
  const read = readOf(name);
  if (!read) throw new Error(name);
  return read.run(conn, args);
}

// ---------- actions (proposed by Claude, run only on the user's confirm) ----------

const now = () => isoUtc(clock.now(), "seconds");

interface Action {
  /** Checks the draft's arguments before it's stored, rewriting them in place. Returns the error Claude sees. */
  prepare?: (conn: Conn, args: Row) => Promise<string | null>;
  /** Makes the change. Returns a short result line for the chat. */
  run: (conn: Conn, p: Row) => Promise<string>;
  /** What the change card adds under the summary. */
  detail?: (conn: Conn, p: Row) => Promise<string | null>;
}

const ACTIONS: Record<string, Action> = {
  /** Anything a screen can change, through its route. */
  change: {
    async prepare(_conn, args) {
      if (!canChange(args.method, args.path)) return "That isn't a change you can make; use one from the app map.";
      let body: unknown = null;
      try { body = args.body_json ? JSON.parse(args.body_json) : null; } catch { return "body_json isn't valid JSON."; }
      delete args.body_json;
      args.body = body;
      if (args.method === "DELETE") return null;
      const { status, data } = await api.call(args.method, args.path, body, "check");
      return status === 200 && (data as Row)?.rehearsed ? null : `The app refused it: ${JSON.stringify((data as Row)?.detail ?? data)}`;
    },
    async run(_conn, p) {
      const { status, data } = await api.call(p.method, p.path, p.body ?? undefined);
      if (status >= 400) throw new Error(typeof (data as Row)?.detail === "string" ? (data as Row).detail : "The app refused that change.");
      return "Done.";
    },
  },
  set_category: {
    async run(conn, p) {
      const n = await setServiceCategory(conn, p.service, p.category);
      return `Moved ${n} ${p.service} payments to ${CATEGORIES[p.category][0]}.`;
    },
  },
  set_payment_category: {
    async prepare(conn, args) {
      const txId = await txFromRef(conn, args.transaction_id);
      if (!txId) return "No payment with that id; use an id from find_payments.";
      args.transaction_id = txId;
      return null;
    },
    async run(conn, p) {
      // The same rule the Spending list saves when one payment's category is changed.
      const tx = await transactionsRepo.dateAndAmount(conn, p.transaction_id);
      if (!tx) throw new Error("That payment is no longer there.");
      await rulesRepo.set(conn, `tx:${p.transaction_id}`, p.category);
      await ingest.recategorize(conn);
      return `Moved the €${fmt2c(Math.abs(tx.amount))} payment on ${dayMonth(PyDate.fromisoformat(tx.date.slice(0, 10)))} to ${CATEGORIES[p.category][0]}.`;
    },
    /** The payment it's about, so the card shows which one it is. */
    async detail(conn, p) {
      const r = await transactionsRepo.payeeOf(conn, p.transaction_id);
      if (!r) return null;
      const name = serviceName(r.merchant, r.description, Boolean(r.is_card), r.mcc);
      return `${name} · €${fmt2c(Math.abs(r.amount))} · ${dayMonth(PyDate.fromisoformat(r.date.slice(0, 10)), true)}`;
    },
  },
  commitment: {
    async run(conn, p) {
      await commitmentsRepo.add(conn, {
        name: p.name, kind: p.kind, monthly_limit: p.monthly_limit, note: p.note ?? "", services: pyDumps(p.services ?? []),
        off_bank: Math.max(0, p.off_bank ?? 0), created_at: now(),
      });
      await assignCommitments(conn);
      return `${p.name} is committed, limit €${fmt0(p.monthly_limit)} a month.`;
    },
  },
  budget: {
    async run(conn, p) {
      const current = await getPlan(conn);
      if (!current) throw new Error("Set up the plan first.");
      current.budgets[p.category] = Number(p.amount);
      await db.setMeta(conn, "plan", current);
      return `${CATEGORIES[p.category][0]} budget is now €${fmt0(p.amount)} a month.`;
    },
  },
  plan: {
    async run(conn, p) {
      const current = await getPlan(conn);
      await savePlan(conn, p.take_home, p.keep, current ? current.budgets : null);
      return `Plan updated: take-home €${fmt0(p.take_home)}, keep €${fmt0(p.keep)}.`;
    },
  },
  goal: {
    async run(conn, p) {
      if (PyDate.fromisoformat(p.target_date).n <= clock.serverToday().n) throw new Error("The goal date has to be in the future.");
      await goalsRepo.add(conn, { name: p.name, price: p.price, saved: 0, target_date: p.target_date, created_at: clock.serverToday().isoformat() });
      return `Added ${p.name}: €${fmt0(p.price)} by ${p.target_date}.`;
    },
  },
  goal_saved: {
    async run(conn, p) {
      await goalsRepo.addSaved(conn, p.goal_id, p.add);
      return "Goal updated.";
    },
  },
  wish: {
    async run(conn, p) {
      await habits.addWish(conn, p.name, p.price);
      return `${p.name} is on the thinking-about-it list. I'll ask again in two days.`;
    },
  },
  remember: {
    async run(conn, p) {
      await memory.remember(conn, p.text, "chat", p.service || null);
      return "I'll remember that. You can change or forget it in Settings, under Assistant.";
    },
    async detail(_conn, p) { return `“${p.text}”`; },
  },
  log_cash: {
    async run(conn, p) {
      await logCash(conn, p.amount, p.category, p.note ?? "", p.date || localToday().isoformat());
      const left = (await cashView(conn, p.date ? monthOf(p.date) : thisMonth())).unaccounted;
      return `Logged €${fmt2c(p.amount)} cash as ${CATEGORIES[p.category][0]}. €${fmt0(left)} of this month's cash is still unaccounted for.`;
    },
  },
};

const actionOf = (kind: string): Action | undefined => (Object.hasOwn(ACTIONS, kind) ? ACTIONS[kind] : undefined);

/** Stores a draft change for the person to confirm, or returns the error Claude sees. */
export async function propose(conn: Conn, conversation: number, name: string, args: Row): Promise<Row> {
  const kind = name.replace(/^propose_/, "");
  const summary = String(args.summary ?? "").trim() || kind.replaceAll("_", " ");
  delete args.summary;
  const error = await actionOf(kind)?.prepare?.(conn, args);
  if (error) return { error };
  return { status: "waiting for the user's confirmation", action_id: await assistantRepo.addAction(conn, conversation, kind, pyDumps(args), summary, now()) };
}

/** Drafts the sorting agent makes belong to no conversation: they wait in things to check, not in the chat. */
export const AGENT_CONVERSATION = 0;

/** Executes a confirmed proposal. Returns a short result line for the chat. */
export async function runAction(actionId: number): Promise<string> {
  return db.connect((conn) => runActionIn(conn, actionId));
}

export async function runActionIn(conn: Conn, actionId: number): Promise<string> {
  const row = await assistantRepo.action(conn, actionId);
  if (!row || row.status !== "pending") throw new Error("That change was already handled.");
  const p = JSON.parse(row.params);
  const kind: string = row.kind;
  const action = actionOf(kind);
  if (!action) throw new Error(`Unknown change: ${kind}`);
  const result = await action.run(conn, p);
  await assistantRepo.setActionStatus(conn, actionId, "done");
  await store(conn, await noteTo(conn, row.conversation), "user", [{ type: "text", text: `[I confirmed: ${row.summary}. Result: ${result}]` }]);
  return result;
}

export async function cancelAction(actionId: number) {
  await db.connect((conn) => cancelActionIn(conn, actionId));
}

export async function cancelActionIn(conn: Conn, actionId: number) {
  const row = await assistantRepo.pendingAction(conn, actionId);
  if (row) {
    await assistantRepo.setActionStatus(conn, actionId, "cancelled");
    await store(conn, await noteTo(conn, row.conversation), "user", [{ type: "text", text: `[I cancelled: ${row.summary}]` }]);
  }
}

/** Where the note of an answer goes: its own chat, or, for the agent's drafts, the chat as it is now, so the
 * assistant knows. */
const noteTo = async (conn: Conn, conversation: number) => conversation === AGENT_CONVERSATION ? currentConversation(conn) : conversation;

/** The sorting agent's drafts still waiting for an answer, with the line that says which payment each is about. */
export async function agentDrafts(conn: Conn): Promise<{ id: number; kind: string; summary: string; detail: string | null }[]> {
  const out = [];
  for (const r of await assistantRepo.actions(conn, AGENT_CONVERSATION)) {
    if (r.status === "pending") out.push({ id: r.id, kind: r.kind, summary: r.summary, detail: await detail(conn, r.kind, r.params) });
  }
  return out;
}

/** What the sorting agent tells the person after a run: a post in the chat, with what it moved and what it asks.
 * The model reads the first block; the second is only for the screen, and never sent. */
export async function post(conn: Conn, p: Omit<Post, "type" | "at">) {
  const conv = await currentConversation(conn);
  const facts = [`[ebby's own run: ${p.headline}. ${p.text}`,
    p.sorted.length ? `Sorted: ${p.sorted.map((s) => `${s.service} → ${s.label}`).join("; ")}.` : "",
    p.checks.length ? `Added to things to check: ${p.checks.map((c) => c.title).join("; ")}.` : ""].filter(Boolean).join(" ") + "]";
  await store(conn, conv, "user", [{ type: "text", text: facts }, { type: POST, at: now(), ...p }]);
}

// ---------- conversation ----------

async function store(conn: Conn, conversation: number, role: string, content: unknown[]) {
  await assistantRepo.addMessage(conn, conversation, role, pyDumps(content, { ensureAscii: false }), now());
}

export async function currentConversation(conn: Conn): Promise<number> {
  return (await db.getMeta(conn, "assistant_conversation")) || 1;
}

export async function newConversation() {
  await db.connect(async (conn) => db.setMeta(conn, "assistant_conversation", (await currentConversation(conn)) + 1));
}

/** API messages, merging consecutive same-role turns (confirm notes follow tool results). The agent's posts are
 * sent as their note only. */
async function history(conn: Conn, conversation: number): Promise<Anthropic.Beta.BetaMessageParam[]> {
  const msgs: any[] = [];
  for (const r of await assistantRepo.messages(conn, conversation)) {
    const content = JSON.parse(r.content).filter((b: Row) => b.type !== POST);
    if (!content.length) continue;
    if (msgs.length && msgs[msgs.length - 1].role === r.role) msgs[msgs.length - 1].content = [...msgs[msgs.length - 1].content, ...content];
    else msgs.push({ role: r.role, content });
  }
  return msgs;
}

async function detail(conn: Conn, kind: string, params: string): Promise<string | null> {
  const action = actionOf(kind);
  return action?.detail ? action.detail(conn, JSON.parse(params)) : null;
}

/** What the Assistant tab shows: your messages, Claude's text, and change cards. */
export async function display(conversation: number | null = null): Promise<Conversation> {
  return db.connect(async (conn) => {
    const conv = conversation || await currentConversation(conn);
    const actions = new Map<number, ChatAction>();
    for (const r of await assistantRepo.actions(conn, conv)) actions.set(r.id, toChatAction(r, await detail(conn, r.kind, r.params)));
    const undone = new Set((await decisionsRepo.all(conn)).filter((d) => d.answer === "undone").map((d) => d.service));
    const items: ChatItem[] = [];
    for (const r of await assistantRepo.messages(conn, conv)) {
      for (const block of JSON.parse(r.content)) {
        const item = toChatItem(r.role, block, actions, undone);
        if (item) items.push(item);
      }
    }
    return { conversation: conv, items };
  });
}

/** The little the assistant knows before any tool call, sent with each message. It goes into the message rather
 * than the system prompt so the conversation stays append-only and the prompt caches. */
async function context(conn: Conn): Promise<string> {
  const today = localToday();
  const v = await spending.view(conn, "month", 0);
  let line = `${CONTEXT}: today ${today.isoformat()} (${ai.dayName(today)}); pay month ${v.key} runs ${v.start} to ${v.end}, `
    + `day ${v.elapsed} of ${v.length}; free spending so far ${fmt0(v.total, false)}, usual by now ${fmt0(v.usual || 0, false)}`;
  const p = await plan(conn);
  if (p.free_to_spend != null) line += `; free to spend a month ${fmt0(p.free_to_spend, false)}`;
  const extra = await extraPay(conn);
  if (extra.length) line += `; next extra pay ${extra[0].name.toLowerCase()} about ${fmt0(extra[0].amount, false)} on ${extra[0].date} (not in the monthly budget)`;
  const cash = (await cashView(conn, thisMonth())).unaccounted;
  line += cash ? `; cash not yet accounted for ${fmt0(cash, false)}]` : "]";
  const remembered = (await memory.list(conn)).map((m) => `- ${m.text}`);
  return remembered.length ? `${line}\n[What they asked you to remember:\n${remembered.join("\n")}]` : line;
}

/** The whole answer at once (kept for callers that don't stream). */
export async function chat(text: string): Promise<Row> {
  let last: Row = {};
  for await (const event of chatEvents(text)) {
    if (event.type === "error") throw new Error(event.text);
    last = event;
  }
  const { type: _, ...rest } = last;
  return rest;
}

/** Drops empty fields, as the Python app stored content blocks (model_dump(exclude_none=True)). */
const withoutNulls = (block: Row) => Object.fromEntries(Object.entries(block).filter(([, v]) => v != null));

/** The answer as it's written: text pieces, a status while it looks something up, then the finished conversation.
 * Errors arrive as an event, so the stream always ends cleanly. */
export async function* chatEvents(text: string): AsyncGenerator<Row> {
  if (!(await ai.available())) {
    yield { type: "error", text: "The assistant needs an Anthropic key. Add your own in Settings." };
    return;
  }
  const [conv, model] = await db.connect(async (conn) => {
    const c = await currentConversation(conn);
    // A reply leaves earlier unconfirmed drafts behind; they stay visible but can't run anymore.
    await assistantRepo.expirePending(conn, c);
    await store(conn, c, "user", [{ type: "text", text: await context(conn) }, { type: "text", text }]);
    return [c, await ai.assistantModel(conn)] as const;
  });
  // Tools and instructions never change, so they cache; the conversation after them only grows.
  const system = [{ type: "text" as const, text: ASSISTANT.replace("{categories}", CATEGORY_IDS.join(", ")).replace("{app}", APP_MAP), cache_control: { type: "ephemeral" as const } }];

  for (let round = 0; round < MAX_TOOL_ROUNDS; round++) {
    const messages = await db.connect((conn) => history(conn, conv));
    let response: Anthropic.Beta.BetaMessage;
    try {
      response = yield* streamRound(model, system, messages);
    } catch (e) {
      const error = toErrorEvent(e);
      if (!error) throw e;
      yield error;
      return;
    }
    const content = response.content.map((b) => withoutNulls(b as Row));
    await db.connect((conn) => store(conn, conv, "assistant", content));
    if (response.stop_reason === "refusal") {
      await db.connect((conn) => store(conn, conv, "assistant", [{ type: "text", text: "I can't help with that one." }]));
      break;
    }
    const uses = response.content.filter((b): b is Anthropic.Beta.BetaToolUseBlock => b.type === "tool_use");
    if (response.stop_reason !== "tool_use" || !uses.length) break;
    for (const u of uses) {
      const read = readOf(u.name);
      if (read) yield { type: "status", text: `${read.status}…` };
    }
    await db.connect((conn) => runTools(conn, conv, uses));
  }
  yield { type: "done", ...(await display(conv)) };
}

/** One request: its text as it arrives, then the whole message, its cost recorded. */
async function* streamRound(model: string, system: Anthropic.Beta.BetaTextBlockParam[], messages: Anthropic.Beta.BetaMessageParam[]): AsyncGenerator<Row, Anthropic.Beta.BetaMessage> {
  const claude = await ai.client("assistant");
  const stream = claude.client.beta.messages.stream({
    model, max_tokens: 16000, system, tools: TOOLS as any, messages,
    output_config: { effort: "low" }, cache_control: { type: "ephemeral" }, ...ai.fallback(model),
  } as any);
  for await (const event of stream as AsyncIterable<any>) {
    if (event.type === "content_block_delta" && event.delta.type === "text_delta") yield { type: "text", text: event.delta.text };
  }
  const response = await stream.finalMessage();
  await ai.record(claude, model, response.usage);
  return response;
}

/** The error event for what may go wrong talking to Claude; null for anything else, which is a bug. */
function toErrorEvent(e: unknown): Row | null {
  if (aiUsage.isAllowanceError(e)) return { type: "error", text: e.message, code: "allowance" };  // the app shows the allowance screen
  if (e instanceof Anthropic.RateLimitError) return { type: "error", text: "The assistant is busy right now. Try again in a moment." };
  if (e instanceof Anthropic.APIConnectionError) return { type: "error", text: "Couldn't reach the assistant. Try again in a moment." };
  if (e instanceof Anthropic.APIError) {
    console.error(`assistant failed (${e.status}): ${e.message}`);
    return { type: "error", text: "The assistant couldn't answer right now. Try again in a moment." };
  }
  return null;
}

/** Runs the round's tool calls and stores their results; a failing tool is reported to Claude, which can explain or
 * retry. */
async function runTools(conn: Conn, conv: number, uses: Anthropic.Beta.BetaToolUseBlock[]) {
  const results = [];
  for (const u of uses) {
    try {
      const args = { ...(u.input as Row) };
      const out = u.name.startsWith("propose_") ? await propose(conn, conv, u.name, args) : await runRead(conn, u.name, args);
      results.push({ type: "tool_result", tool_use_id: u.id, content: pyDumps(out, { ensureAscii: false }) });
    } catch (e: any) {
      console.warn(`assistant tool ${u.name} failed: ${e?.message ?? e}`);
      results.push({ type: "tool_result", tool_use_id: u.id, content: `Error: ${e?.message ?? e}`, is_error: true });
    }
  }
  await store(conn, conv, "user", results);
}
