// The categories people usually have and Greek banks print, and history sorted again when the rules change.
import { beforeAll, describe, expect, it } from "vitest";

import * as db from "../src/shared/db.js";
import { ensureUser } from "../src/modules/account/repo.js";
import { CATEGORIES, categorize, merchantName, SPENDING } from "../src/shared/categories.js";
import { pyDumps } from "../src/shared/utils/python.js";
import { users } from "./fixtures.js";
import * as ingest from "../src/modules/banks/ingest.js";
import * as transactionsRepo from "../src/shared/ledger/transactions.js";
import { PAY_SQL } from "../src/shared/spend_sql.js";

beforeAll(users);
const out = (description: string, mcc: string | null = null, card = false) => categorize(description, mcc, true, card);

describe("categories", () => {
  it("insurance has its own", () => {
    expect(out("ΑΣΦΑΛΙΣΤΡΑ ΑΥΤΟΚΙΝΗΤΟΥ")).toBe("insurance");
    expect(out("INTERAMERICAN ΑΣΦΑΛΙΣΗ")).toBe("insurance");
    expect(out("", "6300", true)).toBe("insurance");
  });
  it("loan instalments count as spending", () => {
    expect(out("ΔΟΣΗ ΣΤΕΓΑΣΤΙΚΟΥ 123456")).toBe("loans");
    expect(SPENDING.has("loans")).toBe(true);
  });
  it("investing is kept out of spending", () => {
    expect(out("TRADE REPUBLIC BANK")).toBe("investments");
    expect(out("To investment account")).toBe("investments");
    expect(out("", "6211", true)).toBe("investments");
    expect(SPENDING.has("investments")).toBe(false);
  });
  it("education, kids and gifts", () => {
    expect(out("UDEMY ONLINE COURSES")).toBe("education");
    expect(out("ΦΡΟΝΤΙΣΤΗΡΙΟ ΑΓΓΛΙΚΩΝ")).toBe("education");
    expect(out("", "8351", true)).toBe("kids");
    expect(out("UNICEF HELLAS")).toBe("gifts");
    expect(out("", "5992", true)).toBe("gifts");
  });
  it("the old rules still hold", () => {
    expect(out("WΟLΤ")).toBe("delivery");
    expect(out("ΔΕΗ ΛΟΓΑΡΙΑΣΜΟΣ")).toBe("bills");
    expect(out("Anytime Fitness")).toBe("health");
    expect(Object.keys(CATEGORIES)).toEqual(expect.arrayContaining(["insurance", "loans", "investments", "education", "kids", "gifts"]));
  });
  it("a short shop name matches only as a word of its own", () => {
    expect(out("Ε-ΠΑΡΑΒΟΛΟ-RF0000000")).toBe("other");       // "AB " not inside ΠΑΡΑΒΟΛΟ
    expect(out("AB VASILOPOULOS 123")).toBe("groceries");
    expect(out("SANDBOX GAMES")).toBe("other");                       // not "BOX " delivery
    expect(out("CITY BARBERSHOP")).toBe("personal_care");  // not "SHOP" inside a word
    expect(out("PAYPAL *GITHUB INC")).toBe("subscriptions");    // a word may start after punctuation
    expect(out("FARMAKEIO PAPADOPOULOU")).toBe("health");
  });
  it("accents don't matter", () => {
    expect(categorize("Πληρωμή Κάρτας", "6011", false, true)).toBe("card_payment");
    expect(out("Ανάληψη μετρητών")).toBe("cash");
  });
  it("transfers to yourself use your own names", () => {
    const own = (...names: string[]) => ({ names, numbers: new Set(["4567890123"]) });
    expect(categorize("To Maria Papadopoulou", null, true, false, own("Maria Papadopoulou"))).toBe("transfer");
    expect(categorize("To Maria Papadopoulou", null, true, false, own("Nikos K"))).toBe("people");
    // Any bank, Greek or Latin letters, surname first, cut off at the bank's width
    expect(categorize("ΠΑΠΑΔΟΠΟΥΛΟΥ ΜΑΡΙΑ Γ", null, false, false, own("Maria Papadopoulou"))).toBe("transfer");
    expect(categorize("ΙRΙS ΠΑΠΑΔΟΠΟΥΛΟΥ ΜΑΡ", null, false, false, own("Maria Papadopoulou"))).toBe("transfer");
    expect(categorize("ΑWΒ ΜΑΡΙΑ ΓΕΩΡΓΙΟΥ", null, false, false, own("Maria Papadopoulou"))).toBe("income");
    expect(categorize("ΕΛΕΝΗ ΚΟΝΤΟΥ", null, false, false, own("Eleni Kontou"))).toBe("transfer");
    // or one of your own account numbers in the text, or as the other side's account
    expect(categorize("ΑWΒ 123004567890123", null, true, false, own())).toBe("transfer");
    expect(categorize("ΑWΒ 123004500000000", null, true, false, own())).toBe("people");
    expect(categorize("Payment", null, true, false, own(), "GR96014012301234567890123")).toBe("transfer");
  });
  it("merchant names: Greek look-alikes read as Latin, references dropped", () => {
    expect(merchantName("WΟLΤ ΔΕΛΙΒΕΡΥ")).toBe("WΟLΤ ΔΕΛΙΒΕΡΥ");  // has Greek-only letters: left as it is
    expect(merchantName("WΟLΤ")).toBe("Wolt");
    expect(merchantName("PAYPAL *SPOTIFY 12**34")).toBe("Spotify 12");
  });

  it("re-sorting history follows new rules, and a person's own rule wins", async () => {
    const me = await ensureUser("recategorize@example.com");
    const tx = (text: string) => pyDumps({ remittance_information: [text], credit_debit_indicator: "DBIT", transaction_amount: { amount: "80", currency: "EUR" } });
    const cats = await db.asUser(me, () => db.connect(async (conn) => {
      await conn.execute("INSERT INTO accounts(id, uid, name, is_card, bank) VALUES('acc-R', 'uid-R', 'R', 0, 'Alpha Bank')");
      for (const [i, text] of ["ΑΣΦΑΛΙΣΤΡΑ ΣΠΙΤΙΟΥ", "INTERAMERICAN ΥΓΕΙΑΣ"].entries()) {
        await conn.execute(`INSERT INTO transactions(id, account, date, amount, currency, status, description, merchant, category, raw)
                            VALUES(?, 'acc-R', '2026-10-01', -80, 'EUR', 'BOOK', ?, ?, 'bills', ?)`, [`acc-R:${i}`, text, merchantName(text), tx(text)]);
      }
      await conn.execute("INSERT INTO rules(merchant, category) VALUES(?, 'health')", [merchantName("INTERAMERICAN ΥΓΕΙΑΣ")]);
      await ingest.recategorize(conn);
      return Object.fromEntries((await conn.execute("SELECT id, category FROM transactions")).rows.map((r) => [r.id, r.category]));
    }));
    expect(cats).toEqual({ "acc-R:0": "insurance", "acc-R:1": "health" });
  });

  it("pay is income from a payer who pays most months; a friend paying back or a one-off isn't, unless you say", async () => {
    const me = await ensureUser("regular-pay@example.com");
    process.env.EBBY_NOW = "2026-12-28T12:00:00Z";
    try {
      const pay = await db.asUser(me, () => db.connect(async (conn) => {
        await conn.execute("INSERT INTO accounts(id, uid, name, is_card, bank) VALUES('acc-P', 'uid-P', 'Payroll', 0, 'Alpha Bank')");
        const add = (id: string, date: string, amount: number, text: string) => conn.execute(`INSERT INTO transactions(id, account, date,
          amount, currency, status, description, merchant, category, raw) VALUES(?, 'acc-P', ?, ?, 'EUR', 'BOOK', ?, ?, 'income', '{}')`,
          [id, date, amount, text, text]);
        // A salary with a new reference each month, four months running (one missed); a friend twice; a one-off.
        for (const [i, month] of ["08", "09", "11", "12"].entries()) await add(`acc-P:s${i}`, `2026-${month}-25`, 2400, `ΕΝΤ.2026${month}25000000Ξ00${i}`);
        await add("acc-P:f1", "2026-10-11", 30, "ΔΗΜΟΥ ΕΛΕΝΗ");
        await add("acc-P:f2", "2026-12-11", 30, "ΔΗΜΟΥ ΕΛΕΝΗ");
        await add("acc-P:o1", "2026-12-13", 500, "ΑWΒ 999001234567890");
        await ingest.markRegularPay(conn);
        const counted = () => conn.execute(`SELECT id FROM transactions WHERE ${PAY_SQL} ORDER BY id`).then((r) => r.rows.map((x) => x.id));
        const before = await counted();
        await transactionsRepo.setAsPay(conn, "acc-P:o1", true);  // you said the one-off was pay
        return { before, after: await counted() };
      }));
      expect(pay.before).toEqual(["acc-P:s0", "acc-P:s1", "acc-P:s2", "acc-P:s3"]);
      expect(pay.after).toEqual(["acc-P:o1", "acc-P:s0", "acc-P:s1", "acc-P:s2", "acc-P:s3"]);
    } finally { delete process.env.EBBY_NOW; }
  });

  it("moving card payments that have no name saves one rule for their type of shop, which new ones follow", async () => {
    const me = await ensureUser("move-card@example.com");
    const card = (id: string, mcc: string) => [id, mcc, pyDumps({ remittance_information: ["Αγορά"], merchant_category_code: mcc,
      credit_debit_indicator: "DBIT", transaction_amount: { amount: "9", currency: "EUR" } })];
    const result = await db.asUser(me, () => db.connect(async (conn) => {
      await conn.execute("INSERT INTO accounts(id, uid, name, is_card, bank) VALUES('visa', 'uid-V', 'Visa', 1, 'Alpha Bank')");
      const add = (id: string, mcc: string) => conn.execute(`INSERT INTO transactions(id, account, date, amount, currency, status, description,
        merchant, mcc, category, raw) VALUES(?, 'visa', '2026-10-01', -9, 'EUR', 'BOOK', 'Αγορά', '', ?, 'shopping', ?)`, card(id, mcc));
      for (const id of ["visa:1", "visa:2", "visa:3"]) await add(id, "5995");
      await add("visa:4", "5411");
      expect(await ingest.moveService(conn, ["visa:1", "visa:2", "visa:3"], "gifts")).toBe(3);
      await add("visa:5", "5995");  // a later purchase at the same type of shop
      await ingest.recategorize(conn);
      return {
        rules: (await conn.execute("SELECT merchant, category FROM rules")).rows,
        cats: Object.fromEntries((await conn.execute("SELECT id, category FROM transactions ORDER BY id")).rows.map((r) => [r.id, r.category])),
      };
    }));
    expect(result.rules).toEqual([{ merchant: "card:5995", category: "gifts" }]);
    expect(result.cats).toEqual({ "visa:1": "gifts", "visa:2": "gifts", "visa:3": "gifts", "visa:4": "groceries", "visa:5": "gifts" });
  });
});
