/**
 * The sorting agent: after a bank sync, it goes through the payees the rules left in Other and either sorts them
 * (when the clues settle it) or asks the person, with its guesses as the answers.
 *
 * Its memory is what the person told the assistant (memory.ts) and its own decisions (sorting_decisions): what it
 * sorted, asked or left for later, and what the person said back. A payee is looked at once; one left for later
 * again after a week; one the person told it something new about, afresh. Corrections (an undo, an answer it
 * didn't guess) go into every later run, so it learns this person's ways.
 *
 * It runs its own short tool loop rather than the chat's: no conversation is kept, and nothing it does waits for a
 * button. What it sorts is shown with the reason and can be undone (undoSorted).
 */

import type Anthropic from "@anthropic-ai/sdk";

import * as clock from "../../shared/clock.js";
import * as db from "../../shared/db.js";
import type { Conn, Row } from "../../shared/db.js";
import * as transactionsRepo from "../../shared/ledger/transactions.js";
import { fmt2, isoUtc, parseIso, pyDumps } from "../../shared/utils/python.js";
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
import { categoryList, describe, facts } from "./sorter.js";

const BATCH = 12;         // payees a run looks at
const MAX_ROUNDS = 6;     // model calls a run makes at most
const LATER_DAYS = 7;     // a payee left undecided is looked at again after this
const CORRECTIONS = 20;   // the person's latest corrections, read on every run
const SEARCH_ROWS = 15;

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

const TOOLS = [
  tool("search_payments", "This person's payments from the last 18 months whose payee or bank text contains the words, newest first, with the category each is in. To see how they sorted similar payees.",
    { text: { type: "string", description: "A word or two of a payee's name" } }),
  tool("sort_payee", "Move every payment to this payee, now and later, to a category. Only when the clues settle it.",
    { payee: PAYEE, category: CATEGORY, reason: REASON }),
  tool("ask_person", "Ask the person where this payee goes, offering your guesses as the answers.",
    { payee: PAYEE, guesses: { type: "array", items: CATEGORY, description: "One to three categories, likeliest first" }, reason: REASON }),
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
  for (const q of await questions(conn, 50)) {
    if (out.length >= limit) break;
    if (!due(decisions.get(q.service), now) || await hasRule(conn, q.service)) continue;
    const item = await describe(conn, q, null);
    if (item) out.push(item);
  }
  return out;
}

/** What the person said back to earlier decisions, newest first, as the agent reads it. */
function corrections(decisions: Decision[]): string[] {
  const name = (c: string | null) => (c && CATEGORIES[c]?.[0]) || c;
  return decisions.filter((d) => d.answer && d.answer !== d.category).slice(0, CORRECTIONS).map((d) =>
    d.answer === "undone" ? `You sorted "${d.service}" as ${name(d.category)}; they undid it.`
      : d.answer === "none" ? `You asked about "${d.service}" (${JSON.parse(d.guesses).map(name).join(", ")}); none of those was right.`
      : `You ${d.action === "sorted" ? "sorted" : "guessed"} "${d.service}" as ${name(d.category)}; they put it in ${name(d.answer)}.`);
}

async function briefing(conn: Conn, batch: SortItem[]): Promise<string> {
  const parts = [`Today is ${localToday().isoformat()}.`];
  const remembered = (await memory.list(conn)).map((m) => `- ${m.text}${m.service ? ` (said about ${m.service})` : ""}`);
  if (remembered.length) parts.push(`What the person told you to remember:\n${remembered.join("\n")}`);
  const fixed = corrections(await decisionsRepo.all(conn));
  if (fixed.length) parts.push(`How they corrected you before:\n${fixed.map((l) => `- ${l}`).join("\n")}`);
  parts.push(`Payees waiting in Other (${batch.length}):\n\n${batch.map(facts).join("\n\n")}`);
  return parts.join("\n\n");
}

async function searchPayments(text: string): Promise<string> {
  const words = text.toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return "Give a word to look for.";
  const from = localToday().addDays(-548).isoformat();
  const rows = await db.connect((conn) => transactionsRepo.search(conn, { from }));
  const out = [];
  for (const r of rows) {
    const payee = serviceName(r.merchant, r.description, Boolean(r.is_card), r.mcc);
    const hay = `${payee} ${r.merchant || ""} ${r.description || ""}`.toLowerCase();
    if (!words.every((w) => hay.includes(w))) continue;
    out.push(`${r.date} | ${fmt2(r.amount)} | ${payee} | ${r.category}`);
    if (out.length >= SEARCH_ROWS) break;
  }
  return out.length ? out.join("\n") : "No payments match.";
}

type Outcome = { action: "sorted" | "asked"; category: string; guesses: string[]; reason: string };

/** Runs one tool call, recording a decision in outcomes. Returns what the model is told. */
async function call(use: Anthropic.Beta.BetaToolUseBlock, batch: Map<string, SortItem>, outcomes: Map<string, Outcome>): Promise<[string, boolean]> {
  const args = use.input as Row;
  if (use.name === "search_payments") return [await searchPayments(String(args.text ?? "")), false];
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
    const guesses = [...new Set<string>((args.guesses ?? []).filter((g: string) => g in CATEGORIES && g !== "other"))].slice(0, 3);
    if (!guesses.length) return ["Give at least one category to offer.", true];
    outcomes.set(payee, { action: "asked", category: guesses[0], guesses, reason });
    return ["Asked.", false];
  }
  return [`No tool named ${use.name}.`, true];
}

/** Claude, on the person's allowance, with the model picked in Settings. */
async function claudeModel(): Promise<Model> {
  const claude = await ai.client("sorting");
  const model = await db.connect((conn) => ai.assistantModel(conn));
  return async (system, tools, messages) => {
    const response = await claude.client.beta.messages.create({
      model, max_tokens: 8000, system: [{ type: "text", text: system, cache_control: { type: "ephemeral" } }], tools: tools as any, messages,
      output_config: { effort: "low" }, ...ai.fallback(model),
    } as any) as Anthropic.Beta.BetaMessage;
    await ai.record(claude, model, response.usage);
    return response;
  };
}

/** One run for the current person. Returns how many payees it sorted and asked about; nothing when there was nothing
 * to look at, or no Claude to ask (no key, or the allowance is spent). */
export async function run(model: Model | null = null): Promise<{ sorted: number; asked: number } | null> {
  const items = await db.connect((conn) => waiting(conn));
  if (!items.length) return null;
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
  const system = SORTING_AGENT.replace("{categories}", categoryList());
  const messages: Message[] = [{ role: "user", content: await db.connect((conn) => briefing(conn, items)) }];
  const outcomes = new Map<string, Outcome>();
  let failed = false;
  for (let round = 0; round < MAX_ROUNDS && outcomes.size < batch.size; round++) {
    let reply: Reply;
    try {
      reply = await model(system, TOOLS, messages);
    } catch (e) {
      if (!aiUsage.isAllowanceError(e)) console.warn(`sorting agent stopped for user ${db.currentUser()}: ${(e as Error).message}`);
      failed = true;  // what it decided so far still counts; the rest are looked at on the next run
      break;
    }
    messages.push({ role: "assistant", content: reply.content as any });
    const uses = reply.content.filter((b): b is Anthropic.Beta.BetaToolUseBlock => b.type === "tool_use");
    if (!uses.length) break;
    const results = [];
    for (const u of uses) {
      const [content, isError] = await call(u, batch, outcomes);
      results.push({ type: "tool_result" as const, tool_use_id: u.id, content, ...(isError ? { is_error: true } : {}) });
    }
    const left = [...batch.keys()].filter((p) => !outcomes.has(p));
    if (left.length && round < MAX_ROUNDS - 1) results.push({ type: "text", text: `Still to decide: ${left.map((p) => `"${p}"`).join(", ")}.` } as any);
    messages.push({ role: "user", content: results });
  }
  return db.connect((conn) => save(conn, failed ? items.filter((i) => outcomes.has(i.service)) : items, outcomes));
}

/** Applies a run's decisions: the payees it sorted move (the history sorted again once), the rest are kept as asked
 * or for later. */
async function save(conn: Conn, items: SortItem[], outcomes: Map<string, Outcome>): Promise<{ sorted: number; asked: number }> {
  const at = isoUtc(clock.now(), "seconds");
  const moves = [];
  for (const item of items) {
    const o = outcomes.get(item.service);
    // The person may have placed it while the agent was thinking: theirs wins.
    if (o?.action === "sorted" && await hasRule(conn, item.service)) continue;
    await decisionsRepo.put(conn, {
      service: item.service, tx_id: item.tx_id, action: o?.action ?? "later", category: o?.category ?? null,
      guesses: pyDumps(o?.guesses ?? []), reason: o?.reason ?? "", created_at: at,
    });
    if (o?.action === "sorted") moves.push({ name: item.service, category: o.category });
  }
  await setServiceCategories(conn, moves);
  return { sorted: moves.length, asked: [...outcomes.values()].filter((o) => o.action === "asked").length };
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
  for (const q of await questions(conn, 50)) {
    const d = asked.get(q.service);
    if (d) out.push({ ...d, guessed: JSON.parse(d.guesses) as string[], amount: q.amount, date: q.date });
  }
  return out;
}

/** The person placed a payee (from a question, the sorter or anywhere a payee is moved): the agent's decision about
 * it is answered, so it learns from it and doesn't ask again. */
export async function answered(conn: Conn, service: string, category: string) {
  await decisionsRepo.answer(conn, service, category, isoUtc(clock.now(), "seconds"));
}

/** "None of these": the payee stays in Other for the person to sort, and the agent doesn't ask again. */
export async function noneOfThese(conn: Conn, service: string) {
  await decisionsRepo.answer(conn, service, "none", isoUtc(clock.now(), "seconds"));
}

/** Takes back what the agent sorted: the payee's payments go back to Other, and it won't sort that payee again. */
export async function undoSorted(conn: Conn, service: string): Promise<number> {
  const d = await decisionsRepo.of(conn, service);
  if (!d || d.action !== "sorted" || d.answer != null) return 0;
  await decisionsRepo.answer(conn, service, "undone", isoUtc(clock.now(), "seconds"));
  return clearServiceCategory(conn, service);
}
