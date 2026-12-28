/** The sorting_decisions table: what the sorting agent decided about each payee, and what the person said to it. */

import type { Selectable } from "kysely";

import type { Conn } from "../../shared/db.js";
import type { SortingDecisions } from "../../types/db.js";

export type Decision = Selectable<SortingDecisions>;
export type Action = "sorted" | "asked" | "later" | "reviewed";

export const all = (conn: Conn): Promise<Decision[]> =>
  conn.db.selectFrom("sorting_decisions").selectAll().orderBy("id", "desc").execute();

export const of = (conn: Conn, service: string): Promise<Decision | undefined> =>
  conn.db.selectFrom("sorting_decisions").selectAll().where("service", "=", service).executeTakeFirst();

/** Keeps a payee's decision, replacing an earlier one (a payee left for later, or looked at again). */
export async function put(conn: Conn, d: { service: string; tx_id: string; action: Action; category: string | null; guesses: string; reason: string; created_at: string }) {
  await conn.db.insertInto("sorting_decisions").values({ ...d, answer: null, answered_at: null })
    .onConflict((oc) => oc.columns(["user_id", "service"]).doUpdateSet((eb) => ({
      tx_id: eb.ref("excluded.tx_id"), action: eb.ref("excluded.action"), category: eb.ref("excluded.category"),
      guesses: eb.ref("excluded.guesses"), reason: eb.ref("excluded.reason"), created_at: eb.ref("excluded.created_at"),
      answer: null, answered_at: null,
    })))
    .execute();
}

export async function answer(conn: Conn, service: string, answer: string, at: string) {
  await conn.db.updateTable("sorting_decisions").set({ answer, answered_at: at }).where("service", "=", service).execute();
}

/** Forgets a payee's decision, so the agent looks at it afresh (after the person told it something new). */
export async function forget(conn: Conn, service: string | null) {
  let q = conn.db.deleteFrom("sorting_decisions").where("answer", "is", null).where("action", "in", ["asked", "later"]);
  if (service) q = q.where("service", "=", service);
  await q.execute();
}
