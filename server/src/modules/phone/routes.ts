/** The iPhone app's reads, one per screen, and its writes: answering a question, budgets and keep, and what counts as
 * pay in a month. */

import type { Hono } from "hono";
import { z } from "zod";

import * as db from "../../shared/db.js";
import { CATEGORIES } from "../../shared/categories.js";
import { body, fail, int } from "../../shared/http.js";
import { thisMonth } from "../../shared/months.js";
import { toPhoneCategories } from "./converters.js";
import { setBudget, setKeep } from "../plan/service.js";
import { answer, openQuestions } from "./questions.js";
import { billsOf, categoryOf, keptOf, month, payOf, search, setLeftOut, setPay, spendingOf, statementOf } from "./service.js";

const MONTH = /^\d{4}-\d{2}$/;

/** A pay month from the query: today's when left out. */
function monthParam(raw: string | undefined): string {
  if (!raw) return thisMonth();
  if (!MONTH.test(raw)) fail(400, "month is YYYY-MM");
  return raw > thisMonth() ? thisMonth() : raw;
}

const questionsOut = (items: Awaited<ReturnType<typeof openQuestions>>) =>
  ({ items: items.map(({ name: _, commitment: __, payment: ___, chosen: ____, payee, date, choices, ...q }) =>
    ({ ...q, payee: payee ?? null, date: date ?? null, choices: choices.map((c) => ({ ...c, hint: c.hint ?? null })) })) });

export function routes(app: Hono) {
  app.get("/api/phone/month", async (c) => c.json(await db.connect((conn) => month(conn))));

  app.get("/api/phone/bills", async (c) => {
    const key = monthParam(c.req.query("month"));
    return c.json(await db.connect((conn) => billsOf(conn, key)));
  });

  app.get("/api/phone/spending", async (c) => {
    const key = monthParam(c.req.query("month"));
    return c.json(await db.connect((conn) => spendingOf(conn, key)));
  });

  app.get("/api/phone/category", async (c) => {
    const category = c.req.query("category") ?? "";
    if (!(category in CATEGORIES)) fail(400, "Unknown category");
    const key = monthParam(c.req.query("month"));
    return c.json(await db.connect((conn) => categoryOf(conn, category, key)));
  });

  // One category's monthly budget, set by hand; null gives it back to the automatic split.
  app.put("/api/phone/budget", async (c) => {
    const b = await body(c, z.object({ category: z.string(), amount: z.number().positive().nullable() }));
    if (!CATEGORIES[b.category]?.[2]) fail(400, "Only a spending category has a budget");
    return c.json(await db.connect(async (conn) => {
      await setBudget(conn, b.category, b.amount);
      return categoryOf(conn, b.category, thisMonth());
    }));
  });

  // The one goal on top: what to keep each month. Budgets follow it unless set by hand.
  app.put("/api/phone/keep", async (c) => {
    const b = await body(c, z.object({ keep: z.number().min(0) }));
    return c.json(await db.connect(async (conn) => {
      await setKeep(conn, b.keep);
      return month(conn);
    }));
  });

  app.get("/api/phone/kept", async (c) => {
    const months = int(c.req.query("months"), "months", 6);
    if (months < 0 || months > 24) fail(400, "months is from 0 to 24");
    return c.json(await db.connect((conn) => keptOf(conn, months)));
  });

  app.get("/api/phone/statement", async (c) => {
    const key = monthParam(c.req.query("month"));
    return c.json(await db.connect((conn) => statementOf(conn, key)));
  });

  app.get("/api/phone/pay", async (c) => {
    const key = monthParam(c.req.query("month"));
    return c.json(await db.connect((conn) => payOf(conn, key)));
  });

  app.put("/api/phone/pay", async (c) => {
    const b = await body(c, z.object({ month: z.string().regex(MONTH), id: z.string(), counted: z.boolean() }));
    return c.json(await db.connect((conn) => setPay(conn, monthParam(b.month), b.id, b.counted)));
  });

  app.put("/api/phone/left-out", async (c) => {
    const b = await body(c, z.object({ month: z.string().regex(MONTH), left_out: z.boolean() }));
    return c.json(await db.connect((conn) => setLeftOut(conn, monthParam(b.month), b.left_out)));
  });

  app.get("/api/phone/questions", async (c) => c.json(questionsOut(await db.connect((conn) => openQuestions(conn)))));

  app.post("/api/phone/answer", async (c) => {
    const b = await body(c, z.object({ id: z.string(), choice: z.string() }));
    return c.json(questionsOut(await db.connect(async (conn) => {
      await answer(conn, b.id, b.choice);
      return openQuestions(conn);
    })));
  });

  app.get("/api/phone/search", async (c) => {
    const q = (c.req.query("q") ?? "").trim();
    if (q.length < 2) fail(400, "Search for at least two letters");
    return c.json(await db.connect((conn) => search(conn, q)));
  });

  app.get("/api/phone/categories", (c) => c.json(toPhoneCategories()));
}
