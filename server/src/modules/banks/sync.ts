/** Getting each person's transactions from their banks: on connecting, on opening the app, and on a schedule. */

import { randomUUID } from "node:crypto";

import * as clock from "../../shared/clock.js";
import { config } from "../../config.js";
import * as credentials from "./credentials.js";
import * as db from "../../shared/db.js";
import type { Row } from "../../shared/db.js";
import * as accountsRepo from "../../shared/ledger/accounts.js";
import * as connectionsRepo from "./repo.js";
import * as banks from "./bank_list.js";
import { type Client, EnableBankingError, MAX_HISTORY_DAYS, type Psu } from "./enable_banking.js";
import { isoUtc } from "../../shared/utils/python.js";
import { assignCommitments } from "../commitments/service.js";
import { autofill } from "../plan/service.js";
import * as ingest from "./ingest.js";

export const nowIso = () => isoUtc(clock.now(), "seconds");

export const isSyncing = () => db.isLocked(db.LOCK_SYNC, db.currentUser()!);

/** Runs fn in the background, still acting for the current person; failures are logged, not thrown. */
export function background(fn: () => Promise<unknown>) {
  const user = db.currentUser();
  const run = user == null ? fn : () => db.asUser(user, fn);
  void Promise.resolve().then(run).catch((e) => console.error("background work failed:", e));
}

export async function startAuth(bank: string): Promise<string> {
  if (config.DEMO) throw new Error("This is the demo: banks can't be connected here.");
  const info = await banks.find(bank);
  if (!info) throw new Error(`${bank} isn't a bank Enable Banking connects in ${config.COUNTRY}.`);
  const state = randomUUID();
  const url = await (await credentials.client()).startAuth(bank, state, Math.min(config.CONSENT_DAYS, info.consent_days || config.CONSENT_DAYS));
  await db.connect((conn) => db.updateConnection(conn, bank, { auth_state: state }));
  return url;
}

/** Finishes authorisation from the address the bank redirected to. Returns [bank, account count]. */
export async function completeAuth(address: string): Promise<[string, number]> {
  let query: URLSearchParams;
  try { query = new URL(address.trim()).searchParams; } catch { query = new URLSearchParams(); }
  const state = query.get("state");
  const row = state ? await db.connect((conn) => connectionsRepo.byAuthState(conn, state)) : null;
  if (!row) throw new Error("That address isn't from the latest connection attempt. Start again.");
  if (!query.has("code")) throw new Error(`The bank didn't return a code (${query.get("error") ?? "no details"}).`);
  const bank = row.bank;
  const session = await (await credentials.client()).createSession(query.get("code")!);
  await db.connect(async (conn) => {
    for (const acc of session.accounts ?? []) await ingest.upsertAccount(conn, acc, bank);
    // Full history is usually only served in the first hour after authorising, so backfill now.
    await db.updateConnection(conn, bank, {
      session_id: session.session_id, valid_until: session.access?.valid_until ?? null, auth_state: null, last_error: null, backfill: 1,
    });
  });
  background(() => sync());
  return [bank, (session.accounts ?? []).length];
}

export const LIVE_LOOKBACK_DAYS = 7;

/** Syncs every connected bank that doesn't need reconnecting. True if all of them succeeded. psu: the user's own
 * request headers when they opened the app (a live sync); null for the schedule. */
export async function sync(psu: Psu = null): Promise<boolean> {
  // One sync at a time per person, across every pod; different people's banks sync independently.
  return db.advisoryLock(db.LOCK_SYNC, db.currentUser()!, (mine) => (mine ? syncAll(psu) : Promise.resolve(false)));
}

export async function syncAll(psu: Psu): Promise<boolean> {
  const todo = await db.connect(async (conn) => {
    await db.setMeta(conn, psu ? "last_live_sync" : "last_attempt", nowIso());
    return (await db.connections(conn)).filter((c) => c.session_id && !(c.last_error || {}).reconnect);
  });
  if (!todo.length) return true;
  const client = await credentials.client();
  const results = [];
  for (const c of todo) results.push(await syncBank(client, c, psu));
  return results.every(Boolean);
}

export async function syncBank(client: Client, connRow: Row, psu: Psu = null): Promise<boolean> {
  const bank = connRow.bank;
  try {
    const accounts = await db.connect((conn) => accountsRepo.syncable(conn, bank));
    const days = connRow.backfill || !connRow.last_sync ? MAX_HISTORY_DAYS : psu ? LIVE_LOOKBACK_DAYS : config.SYNC_LOOKBACK_DAYS;
    let changed = 0;
    for (const acc of accounts) {
      for await (const [start, end, rows] of client.transactions(acc.uid, days, psu)) {
        changed += await db.connect((conn) => ingest.saveWindow(conn, acc.id, Boolean(acc.is_card), start.isoformat(), end.isoformat(), rows));
      }
      const balance = pickBalance(await client.balances(acc.uid, psu));
      await db.connect((conn) => accountsRepo.setBalance(conn, acc.id, balance, nowIso(), nowIso()));
    }
    const pairs = await db.connect(async (conn) => {
      const made = await ingest.dedupe(conn);
      await ingest.markRegularPay(conn);  // new income from this sync
      await assignCommitments(conn);  // new rows from this sync
      await autofill(conn);  // first import: set the plan up from the transactions
      await db.updateConnection(conn, bank, { last_sync: nowIso(), last_error: null, backfill: 0 });
      return made;
    });
    if (pairs) console.info(`${bank}: ${pairs} debit-card purchases paired with their account rows`);
    console.info(`${bank}: sync done, ${changed} rows changed across ${accounts.length} accounts`);
    return true;
  } catch (e) {
    if (e instanceof EnableBankingError) console.warn(`${bank}: sync failed: ${e}`);
    else console.error(`${bank}: sync failed`, e);  // keep the scheduler alive on network hiccups
    const error = toConnectionError(e);
    await db.connect((conn) => db.updateConnection(conn, bank, { last_error: error }));
    return false;
  }
}

/** A failed sync as kept on the connection: reconnect is set when only signing in to the bank again will help. */
export function toConnectionError(e: unknown): Row {
  if (e instanceof EnableBankingError) return { at: nowIso(), code: e.code, message: e.message, reconnect: e.sessionExpired };
  const err = e as Error;
  return { at: nowIso(), code: err?.constructor?.name ?? "Error", message: String(err?.message ?? e), reconnect: false };
}

export function pickBalance(balances: Row[]): number | null {
  const order = ["ITAV", "CLAV", "ITBD", "CLBD", "XPCD", "OTHR"];
  const rank = (b: Row) => (order.includes(b.balance_type) ? order.indexOf(b.balance_type) : 99);
  for (const b of [...balances].sort((a, z) => rank(a) - rank(z))) {
    const amount = b.balance_amount?.amount;
    if (amount != null) return parseFloat(amount);
  }
  return null;
}
