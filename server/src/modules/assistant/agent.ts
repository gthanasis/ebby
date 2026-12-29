/**
 * The sorting agent: after a bank sync it goes through what the rules couldn't settle, and does what it's sure of.
 *
 * - Payees left in Other: it sorts the ones the clues settle, and asks about the rest in things to check, its guesses
 *   as the answers.
 * - Payments that look misfiled (one ΔΕΗ in Shopping when the rest are Utilities): it drafts the move, which waits in
 *   things to check for a yes.
 * - Anything else it notices with the chat's tools (a regular payee that is plainly an empty fixed cost, say): a draft
 *   in things to check, too. Only sorting a payee happens without a tap, and that can be undone.
 *
 * Then it tells the person in the chat: a short post with what it moved and what it asks.
 *
 * Its memory: what the person told the assistant and what it learned from them (memory.ts; every undo and every answer
 * it didn't guess becomes a line there, which the person can read and forget), and its own decisions
 * (sorting_decisions), so it never asks twice: a payee is looked at once, one left for later again after a week, one
 * the person said something new about afresh, and a payment it reviewed never again.
 */

import type Anthropic from "@anthropic-ai/sdk";

import * as clock from "../../shared/clock.js";
import * as db from "../../shared/db.js";
import type { Conn, Row } from "../../shared/db.js";
import * as transactionsRepo from "../../shared/ledger/transactions.js";
import * as rulesRepo from "../../shared/ledger/rules.js";
import { dayMonth, fmt2, fmt2c, isoUtc, parseIso, PyDate, pyDumps, sorted } from "../../shared/utils/python.js";
import { CATEGORIES } from "../../shared/categories.js";
import { localToday } from "../../shared/months.js";
import { clearServiceCategory, hasRule, setServiceCategories } from "../banks/ingest.js";
import { serviceName } from "../spending/services.js";
import { questions } from "../spending/questions.js";
import * as ai from "./ai.js";
import * as aiUsage from "./ai_usage.js";
import type { SortItem } from "./converters.js";
import * as decisionsRepo from "./decisions_repo.js";
import type { Decision } from "./decisions_repo.js";
import * as memory from "./memory.js";
import { SORTING_AGENT } from "./prompts/sorting_agent.js";
import { APP_MAP } from "./prompts/app_map.js";
import * as chat from "./service.js";
import { categoryList, describe, facts } from "./sorter.js";

const BATCH = 12;          // payees a run looks at
const REVIEW = 8;          // payments that look misfiled, a run
const REVIEW_MIN = 10;     // € : a smaller payment in the wrong place isn't worth a question
const ASK_MOST = 5;        // its questions waiting in things to check at once; it asks more only as they're answered
const MAX_ROUNDS = 10;     // model calls a run makes at most
const LATER_DAYS = 7;      // a payee left undecided is looked at again after this
const REVIEW_DAYS = 365;   // how far back it looks, at payees left in Other and at misfiled payments

type Message = Anthropic.Beta.BetaMessageParam;
type Reply = { content: Anthropic.Beta.BetaContentBlock[]; stop_reason: string | null };
/** One model call. The default talks to Claude; tests pass a script. */
export type Model = (system: string, tools: unknown[], messages: Message[]) => Promise<Reply>;

const tool = (name: string, description: string, properties: Record<string, unknown>) => ({
  name, description, strict: true,
  input_schema: { type: "object", properties, required: Object.keys(properties), additionalProperties: false },
});
const PAYEE = { type: "string", description: "The payee exactly as listed" };
const REASON = { type: "string", description: "One short sentence for the person, naming the clue" };
const CATEGORY = { type: "string", enum: Object.keys(CATEGORIES) };

const CHAT_TOOLS = new Set(["read_app", "describe_change", "propose_change", "find_payments", "totals",
  "propose_set_payment_category", "propose_set_category", "propose_commitment"]);

const TOOLS = [
  tool("sort_payee", "Move every payment to a listed payee, now and later, to a category. Only when the clues settle it.",
    { payee: PAYEE, category: CATEGORY, reason: REASON }),
  tool("ask_person", "Ask the person where a listed payee goes, in things to check, offering your guesses as the answers.",
    { payee: PAYEE, guesses: { type: "array", items: CATEGORY, description: "One to three categories, likeliest first" }, reason: REASON }),
  // The chat's, for what sorting needs: reading anything the app shows, and drafts, which wait in things to check
  // for a yes. Not all of them: a request takes only so many strict tools.
  ...chat.TOOLS.filter((t) => CHAT_TOOLS.has(t.name)),
];

/** Whether a payee is due a look: never looked at, or left for later over a week ago. */
function due(d: Decision | undefined, now: Date): boolean {
  if (!d) return true;
  return d.action === "later" && now.getTime() - parseIso(d.created_at).getTime() > LATER_DAYS * 86400_000;
}

/** The payees due a look, biggest first, with their facts. Ones the person already placed (a rule of theirs, even to
 * Other) are theirs, and left alone. */
export async function waiting(conn: Conn, limit = BATCH): Promise<SortItem[]> {
  const decisions = new Map((await decisionsRepo.all(conn)).map((d) => [d.service, d]));
  const now = clock.now();
  const out: SortItem[] = [];
  for (const q of await questions(conn, 50, REVIEW_DAYS)) {
    if (out.length >= limit) break;
    if (!due(decisions.get(q.service), now) || await hasRule(conn, q.service)) continue;
    const item = await describe(conn, q, null);
    if (item) out.push(item);
  }
  return out;
}

export interface Suspect { id: string; payee: string; date: string; amount: number; category: string; usual: string; others: number }

/** Spending payments filed apart from the rest of their payee's: at least two thirds of its payments in one category,
 * this one in another. Never one the person filed by hand, nor one already reviewed. Biggest first. */
export async function suspects(conn: Conn, limit = REVIEW): Promise<Suspect[]> {
  const today = localToday();
  const rows = await transactionsRepo.spendRows(conn, today.addDays(-REVIEW_DAYS).isoformat(), today.isoformat());
  const rules = await rulesRepo.all(conn);
  const seen = new Set((await decisionsRepo.all(conn)).map((d) => d.service));
  const byPayee = new Map<string, typeof rows>();
  for (const r of rows) {
    const name = serviceName(r.merchant, r.description, Boolean(r.is_card), r.mcc);
    byPayee.set(name, [...(byPayee.get(name) ?? []), r]);
  }
  const out: Suspect[] = [];
  for (const [payee, rs] of byPayee) {
    if (rs.length < 3) continue;
    const counts = new Map<string, number>();
    for (const r of rs) counts.set(r.category, (counts.get(r.category) ?? 0) + 1);
    const [usual, n] = sorted(counts.entries(), ([c, k]) => [-k, c])[0];
    if (n * 3 < rs.length * 2) continue;
    for (const r of rs) {
      if (r.amount < REVIEW_MIN || r.category === usual || r.category === "other" || `tx:${r.id}` in rules || seen.has(`tx:${r.id}`)) continue;
      out.push({ id: r.id, payee, date: r.date, amount: r.amount, category: r.category, usual, others: n });
    }
  }
  return sorted(out, (s) => [-s.amount, s.id]).slice(0, limit);
}

const label = (c: string | null) => (c && CATEGORIES[c]?.[0]) || c || "";

async function briefing(conn: Conn, batch: SortItem[], review: Suspect[], room: number): Promise<string> {
  const parts = [`Today is ${localToday().isoformat()}.`];
  const lines = await memory.promptLines(conn);
  if (lines.text) parts.push(`What the person told you, and what you learned from their answers (id, then the line):\n${lines.text}`);
  if (batch.length) {
    parts.push(`Payees waiting in Other (${batch.length}), biggest first. Ask about at most ${room} this run; any others you `
      + `can't sort, leave without a call, and they come back next time:\n\n${batch.map(facts).join("\n\n")}`);
  }
  if (review.length) {
    parts.push(`Payments that may be in the wrong place (${review.length}): draft a move with propose_set_payment_category when it's `
      + `plainly misfiled; leave it when it could be right.\n`
      + review.map((s) => `- id ${chat.ref(s.id)}: ${s.payee}, €${fmt2(s.amount)} on ${s.date}, in ${label(s.category)}; `
        + `${s.others} other payments to ${s.payee} are in ${label(s.usual)}.`).join("\n"));
  }
  return parts.join("\n\n");
}

type Outcome = { action: "sorted" | "asked"; category: string; guesses: string[]; reason: string };

/** Runs one tool call. Sorting and asking are recorded in outcomes; drafts are stored at once, waiting in things to
 * check, and their ids kept in drafts. Returns what the model is told. */
async function call(use: Anthropic.Beta.BetaToolUseBlock, batch: Map<string, SortItem>, outcomes: Map<string, Outcome>, drafts: number[], room: number): Promise<[string, boolean]> {
  const args = { ...(use.input as Row) };
  if (chat.readOf(use.name)) return [pyDumps(await db.connect((conn) => chat.runRead(conn, use.name, args)), { ensureAscii: false }), false];
  if (use.name.startsWith("propose_")) {
    if (asked(outcomes) + drafts.length >= room) return ["That's all the questions for this run: draft nothing more.", true];
    const out = await db.connect((conn) => chat.propose(conn, chat.AGENT_CONVERSATION, use.name, args));
    if (out.error) return [String(out.error), true];
    drafts.push(out.action_id);
    return ["Added to things to check.", false];
  }
  // The name as listed; a model may change its case or spacing.
  const key = (n: string) => n.toLowerCase().replace(/\s+/g, " ").trim();
  const payee = [...batch.keys()].find((p) => key(p) === key(String(args.payee ?? "")));
  if (!payee) return [`"${args.payee}" isn't one of the payees listed.`, true];
  const reason = String(args.reason ?? "").trim().replace(/\s+/g, " ").slice(0, 300);
  if (!reason) return ["Give the reason the person will read.", true];
  if (use.name === "sort_payee") {
    if (!(args.category in CATEGORIES) || args.category === "other") return ["Pick a category other than Other, or ask instead.", true];
    outcomes.set(payee, { action: "sorted", category: args.category, guesses: [args.category], reason });
    return ["Done.", false];
  }
  if (use.name === "ask_person") {
    if (asked(outcomes) + drafts.length >= room) {
      return ["That's all the questions for this run: leave the rest without a call, they come back next time.", true];
    }
    const guesses = [...new Set<string>((args.guesses ?? []).filter((g: string) => g in CATEGORIES && g !== "other"))].slice(0, 3);
    if (!guesses.length) return ["Give at least one category to offer.", true];
    outcomes.set(payee, { action: "asked", category: guesses[0], guesses, reason });
    return ["Added to things to check.", false];
  }
  return [`No tool named ${use.name}.`, true];
}

const asked = (outcomes: Map<string, Outcome>) => [...outcomes.values()].filter((o) => o.action === "asked").length;

/** Its questions still waiting for the person: payees it asked about, and drafts. */
async function waitingOnPerson(conn: Conn): Promise<number> {
  return (await openAsks(conn)).length + (await chat.agentDrafts(conn)).length;
}

/** Claude, on the person's allowance, with the model picked in Settings. */
async function claudeModel(): Promise<Model> {
  const claude = await ai.client("sorting");
  const model = await db.connect((conn) => ai.assistantModel(conn));
  return async (system, tools, messages) => {
    const response = await claude.client.beta.messages.create({
      model, max_tokens: 8000, system: [{ type: "text", text: system, cache_control: { type: "ephemeral" } }], tools: tools as any, messages,
      output_config: { effort: "low" }, cache_control: { type: "ephemeral" }, ...ai.fallback(model),
    } as any) as Anthropic.Beta.BetaMessage;
    await ai.record(claude, model, response.usage);
    return response;
  };
}

export type RunResult = { sorted: number; asked: number; drafted: number };

/** One run for the current person. Returns what it did; null when there was nothing to look at, no room for a
 * question (ASK_MOST still unanswered: it waits for the person, rather than asking more every round), or no Claude to
 * ask (no key, or the allowance is spent). */
export async function run(model: Model | null = null): Promise<RunResult | null> {
  const [items, review, room] = await db.connect(async (conn) =>
    [await waiting(conn), await suspects(conn), ASK_MOST - await waitingOnPerson(conn)] as const);
  if ((!items.length && !review.length) || room <= 0) return null;
  if (!model) {
    if (!(await ai.available())) return null;
    try {
      model = await claudeModel();
    } catch (e) {
      if (aiUsage.isAllowanceError(e) || e instanceof aiUsage.NoAPIKey) { console.info(`sorting skipped for user ${db.currentUser()}: ${(e as Error).message}`); return null; }
      throw e;
    }
  }
  const batch = new Map(items.map((i) => [i.service, i]));
  const system = SORTING_AGENT.replace("{categories}", categoryList()).replace("{app}", APP_MAP);
  const messages: Message[] = [{ role: "user", content: await db.connect((conn) => briefing(conn, items, review, room)) }];
  const outcomes = new Map<string, Outcome>();
  const drafts: number[] = [];
  let note = "";
  let failed = false;
  for (let round = 0; round < MAX_ROUNDS; round++) {
    let reply: Reply;
    try {
      reply = await model(system, TOOLS, messages);
    } catch (e) {
      if (!aiUsage.isAllowanceError(e)) console.warn(`sorting agent stopped for user ${db.currentUser()}: ${(e as Error).message}`);
      failed = true;  // what it decided so far still counts; the rest are looked at on the next run
      break;
    }
    messages.push({ role: "assistant", content: reply.content as any });
    note = reply.content.filter((b) => b.type === "text").map((b) => (b as Anthropic.Beta.BetaTextBlock).text).join("\n").trim() || note;
    const uses = reply.content.filter((b): b is Anthropic.Beta.BetaToolUseBlock => b.type === "tool_use");
    if (!uses.length) break;
    const results = [];
    for (const u of uses) {
      const [content, isError] = await call(u, batch, outcomes, drafts, room);
      results.push({ type: "tool_result" as const, tool_use_id: u.id, content, ...(isError ? { is_error: true } : {}) });
    }
    const left = [...batch.keys()].filter((p) => !outcomes.has(p));
    const asksLeft = room - asked(outcomes) - drafts.length;
    const nudge = left.length && asksLeft > 0
      ? `Still to decide: ${left.map((p) => `"${p}"`).join(", ")}. ${asksLeft} more ${asksLeft === 1 ? "question" : "questions"} at most.`
      : "Done with the payees. Write the note for the person.";
    if (round < MAX_ROUNDS - 1) results.push({ type: "text", text: nudge } as any);
    messages.push({ role: "user", content: results });
  }
  // A run cut short keeps what it decided; the rest, payments to review too, are looked at next time. So are the
  // payees it had no question left for: they aren't "later", only not yet.
  const full = asked(outcomes) + drafts.length >= room;
  const kept = failed || full ? items.filter((i) => outcomes.has(i.service)) : items;
  return db.connect((conn) => save(conn, kept, failed || full ? [] : review, outcomes, drafts, note));
}

/** A note as the post shows it: its first line, when short, is the headline. */
function split(note: string, fallback: string): { headline: string; text: string } {
  const lines = note.split("\n").map((l) => l.replace(/^[#*\s]+|\*+$/g, "").trim()).filter(Boolean);
  if (lines.length && lines[0].length <= 64) return { headline: lines[0], text: lines.slice(1).join(" ") };
  return { headline: fallback, text: lines.join(" ") };
}

/** Applies a run's decisions: the payees it sorted move (the history sorted again once), the rest are kept as asked or
 * for later, the payments it reviewed are marked so, and it posts what it did in the chat. */
async function save(conn: Conn, items: SortItem[], review: Suspect[], outcomes: Map<string, Outcome>, drafts: number[], note: string): Promise<RunResult> {
  const at = isoUtc(clock.now(), "seconds");
  const moves = [];
  const checks: { title: string; detail: string | null }[] = [];
  for (const item of items) {
    const o = outcomes.get(item.service);
    // The person may have placed it while the agent was thinking: theirs wins.
    if (o?.action === "sorted" && await hasRule(conn, item.service)) continue;
    await decisionsRepo.put(conn, {
      service: item.service, tx_id: item.tx_id, action: o?.action ?? "later", category: o?.category ?? null,
      guesses: pyDumps(o?.guesses ?? []), reason: o?.reason ?? "", created_at: at,
    });
    if (o?.action === "sorted") moves.push({ name: item.service, category: o.category });
    if (o?.action === "asked") checks.push({ title: `What was ${item.service}?`, detail: `€${fmt2c(item.amount)} · ${dayMonth(PyDate.fromisoformat(item.date.slice(0, 10)), true)}` });
  }
  for (const s of review) {
    await decisionsRepo.put(conn, { service: `tx:${s.id}`, tx_id: s.id, action: "reviewed", category: null, guesses: "[]", reason: "", created_at: at });
  }
  await setServiceCategories(conn, moves);
  for (const d of await chat.agentDrafts(conn)) if (drafts.includes(d.id)) checks.push({ title: d.summary, detail: d.detail });
  const result = { sorted: moves.length, asked: [...outcomes.values()].filter((o) => o.action === "asked").length, drafted: drafts.length };
  if (moves.length || checks.length) {
    const fallback = moves.length ? `Sorted ${moves.length} ${moves.length === 1 ? "payee" : "payees"}` : `${checks.length} ${checks.length === 1 ? "thing" : "things"} to check`;
    await chat.post(conn, {
      ...split(note, fallback), checks,
      sorted: moves.map((m) => ({ service: m.name, category: m.category, label: label(m.category), undone: false })),
    });
  }
  return result;
}

// ---------- what the person sees and says ----------

/** Payees the agent sorted in the last 30 days that the person hasn't undone, newest first. */
export async function recentlySorted(conn: Conn): Promise<{ service: string; category: string; reason: string; at: string }[]> {
  const since = clock.now().getTime() - 30 * 86400_000;
  return (await decisionsRepo.all(conn))
    .filter((d) => d.action === "sorted" && d.answer == null && d.category && parseIso(d.created_at).getTime() >= since)
    .map((d) => ({ service: d.service, category: d.category!, reason: d.reason, at: d.created_at }));
}

/** Payees the agent asked about that are still waiting in Other, with their guesses, biggest first. */
export async function openAsks(conn: Conn): Promise<(Decision & { guessed: string[]; amount: number; date: string })[]> {
  const asked = new Map((await decisionsRepo.all(conn)).filter((d) => d.action === "asked" && d.answer == null).map((d) => [d.service, d]));
  const out = [];
  for (const q of await questions(conn, 50, REVIEW_DAYS)) {
    const d = asked.get(q.service);
    if (d) out.push({ ...d, guessed: JSON.parse(d.guesses) as string[], amount: q.amount, date: q.date });
  }
  return out;
}

const now = () => isoUtc(clock.now(), "seconds");

/** The person placed a payee (from a question, the sorter or anywhere a payee is moved): the agent's decision about it
 * is answered. When that isn't what the agent sorted or guessed first, it learns the line. */
export async function answered(conn: Conn, service: string, category: string) {
  const d = await decisionsRepo.of(conn, service);
  if (!d || d.answer != null || (d.action !== "sorted" && d.action !== "asked")) return;
  await decisionsRepo.answer(conn, service, category, now());
  if (category !== d.category) await memory.learn(conn, service, `${service} goes in ${label(category)}.`);
}

/** "None of these": the payee stays in Other for the person to sort, and the agent doesn't ask again. */
export async function noneOfThese(conn: Conn, service: string) {
  const d = await decisionsRepo.of(conn, service);
  await decisionsRepo.answer(conn, service, "none", now());
  if (d) await memory.learn(conn, service, `${service} isn't ${(JSON.parse(d.guesses) as string[]).map(label).join(" or ")}.`);
}

/** Takes back what the agent sorted: the payee's payments go back to Other, it won't sort that payee again, and it
 * learns not to sort it so. */
export async function undoSorted(conn: Conn, service: string): Promise<number> {
  const d = await decisionsRepo.of(conn, service);
  if (!d || d.action !== "sorted" || d.answer != null) return 0;
  await decisionsRepo.answer(conn, service, "undone", now());
  await memory.learn(conn, service, `Don't sort ${service} as ${label(d.category)}.`);
  return clearServiceCategory(conn, service);
}
