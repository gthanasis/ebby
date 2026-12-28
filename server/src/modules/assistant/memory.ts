/** What the assistant remembers: lines the person wrote or agreed to, and lines the sorting agent learned from their
 * answers and undos. Read when it sorts and when it chats; each can be read, changed and forgotten. Nothing goes in
 * that the person didn't say or do. */

import * as clock from "../../shared/clock.js";
import type { Conn } from "../../shared/db.js";
import { fail } from "../../shared/http.js";
import { isoUtc } from "../../shared/utils/python.js";
import { type MemoryLine, toMemoryLine } from "./converters.js";
import * as memoryRepo from "./memory_repo.js";
import * as decisionsRepo from "./decisions_repo.js";

export const list = async (conn: Conn): Promise<MemoryLine[]> => (await memoryRepo.all(conn)).map(toMemoryLine);

/** Keeps a line. The sorting agent's open questions and payees it left for later, about its payee (or all of them,
 * for a line about no payee), are forgotten, so its next run reads the line. */
export async function remember(conn: Conn, text: string, source: "you" | "payment" | "chat", service: string | null = null): Promise<MemoryLine[]> {
  const clean = text.trim().replace(/\s+/g, " ");
  if (!clean) fail(400, "Write what the assistant should remember");
  if (clean.length > 300) fail(400, "Keep it to a sentence or two");
  await memoryRepo.add(conn, { text: clean, source, service, created_at: isoUtc(clock.now(), "seconds") });
  await decisionsRepo.forget(conn, service);
  return list(conn);
}

/** A line the sorting agent learned from the person about a payee: it replaces what it learned about that payee
 * before, so one payee is one line. */
export async function learn(conn: Conn, service: string, text: string) {
  await memoryRepo.removeLearned(conn, service);
  await memoryRepo.add(conn, { text, source: "learned", service, created_at: isoUtc(clock.now(), "seconds") });
}

export async function edit(conn: Conn, id: number, text: string): Promise<MemoryLine[]> {
  const clean = text.trim().replace(/\s+/g, " ");
  if (!clean) fail(400, "Write what the assistant should remember, or forget the line");
  if (!(await memoryRepo.update(conn, id, clean))) fail(404, "No such line");
  return list(conn);
}

export async function forget(conn: Conn, id: number): Promise<MemoryLine[]> {
  await memoryRepo.remove(conn, id);
  return list(conn);
}

/** Lines a prompt reads at most: the newest, then the ones leaned on most. Older ones stay, and still show. */
const PROMPT_LINES = 120;

/** The lines as the prompts read them, numbered by id so a guess can say which it used. */
export async function promptLines(conn: Conn): Promise<{ text: string; ids: number[] }> {
  const rows = (await memoryRepo.all(conn)).slice(0, PROMPT_LINES);
  return { text: rows.map((r) => `[${r.id}] ${r.text}${r.service ? ` (said about ${r.service})` : ""}`).join("\n"), ids: rows.map((r) => r.id) };
}

export const markUsed = memoryRepo.markUsed;
