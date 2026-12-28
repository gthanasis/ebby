/**
 * Turns raw bank rows into a merchant name and a spending category.
 *
 * Alpha Bank card rows carry no merchant name, only a merchant category code (MCC) and "Αγορά"; debit card rows
 * on current accounts carry the merchant name, often typed with Greek capitals that look like Latin ones
 * ("WΟLΤ"). Transfers between your own accounts and credit card repayments are kept out of spending so nothing
 * counts twice.
 */

// Bumped whenever the rules below change, so everyone's stored history is sorted again (jobs/sync).
export const VERSION = 3;

/** id: [label, mdi icon, counts as spending] */
export const CATEGORIES: Record<string, [string, string, boolean]> = {
  groceries: ["Groceries", "mdi:cart-outline", true],
  eating_out: ["Eating out", "mdi:silverware-fork-knife", true],
  delivery: ["Delivery", "mdi:moped-outline", true],
  coffee_bars: ["Coffee & bars", "mdi:coffee-outline", true],
  car: ["Car & transport", "mdi:car-outline", true],
  subscriptions: ["Subscriptions & tech", "mdi:laptop", true],
  shopping: ["Shopping", "mdi:shopping-outline", true],
  bills: ["Utilities & phone", "mdi:file-document-outline", true],
  housing: ["Rent & home", "mdi:home-outline", true],
  loans: ["Loans & mortgage", "mdi:bank-transfer-out", true],
  insurance: ["Insurance", "mdi:shield-check-outline", true],
  health: ["Health & fitness", "mdi:heart-pulse", true],
  personal_care: ["Personal care", "mdi:content-cut", true],
  travel: ["Travel", "mdi:airplane", true],
  leisure: ["Leisure", "mdi:ticket-outline", true],
  pets: ["Pets", "mdi:paw-outline", true],
  kids: ["Kids", "mdi:baby-face-outline", true],
  education: ["Education", "mdi:school-outline", true],
  gifts: ["Gifts & donations", "mdi:gift-outline", true],
  people: ["Sent to people", "mdi:account-arrow-right-outline", true],
  cash: ["Cash", "mdi:cash", true],
  fees: ["Fees & taxes", "mdi:bank-outline", true],
  other: ["Other", "mdi:dots-horizontal", true],
  income: ["Income", "mdi:arrow-down-circle-outline", false],
  transfer: ["Own transfers", "mdi:swap-horizontal", false],
  investments: ["Investments", "mdi:chart-line", false],
  card_payment: ["Card repayments", "mdi:credit-card-check-outline", false],
};
/** Card codes for putting money into a wallet or another account rather than buying something: financial
 * institutions (6012), quasi-cash and e-money (6051), money transfers (4829) and stored-value loads (6540). A debit
 * card's copy of one pairs with an account row that reads as an own transfer (see dedupe). */
export const TOP_UP_MCC = new Set(["6012", "6051", "4829", "6540"]);

export const SPENDING = new Set(Object.entries(CATEGORIES).filter(([, [, , spend]]) => spend).map(([k]) => k));

const LOOKALIKE: Record<string, string> = Object.fromEntries([..."ΑΒΕΖΗΙΚΜΝΟΡΤΥΧ"].map((c, i) => [c, "ABEZHIKMNOPTYX"[i]]));
const GREEK_ONLY = new Set("ΓΔΘΛΞΠΣΦΨΩ");

const translate = (s: string) => [...s].map((c) => LOOKALIKE[c] ?? c).join("");
/** Python's " ".join(s.split()). */
export const squash = (s: string) => s.split(/\s+/u).filter(Boolean).join(" ");
// Accents dropped: banks write the same words with and without them ("Πληρωμή Κάρτας", "ΠΛΗΡΩΜΗ ΚΑΡΤΑΣ").
const key = (text: string) => translate(squash(text.normalize("NFD").replace(/\p{M}/gu, "").toUpperCase()));

/** A keyword matches where a word starts; one written with a trailing space ("AB ") only as a whole word, so a short
 * shop name doesn't match inside another word ("AB" in ΠΑΡΑΒΟΛΟ). Letters, digits and "_" are word characters, so
 * "*GITHUB" and "WWW.AMAZON" still match, as Python's re would. */
type Keyword = RegExp;
const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const keys = (...words: string[]): Keyword[] => words.map((w) =>
  new RegExp(`(?<![\\p{L}\\p{N}_])${escape(key(w))}${/\s$/.test(w) ? "(?![\\p{L}\\p{N}_])" : ""}`, "u"));

const isCased = (c: string) => c.toUpperCase() !== c.toLowerCase();
/** Python's str.title(): a letter after anything that isn't a letter starts a word. */
export function pyTitle(s: string): string {
  let out = "", prevCased = false;
  for (const c of s) {
    out += prevCased ? c.toLowerCase() : c.toUpperCase();
    prevCased = isCased(c);
  }
  return out;
}

/** Readable merchant: Latin text written in Greek look-alikes becomes Latin, title-cased. */
export function merchantName(description: string): string {
  let text = squash(description);
  if (!text) return "";
  if (![...text.toUpperCase()].some((c) => GREEK_ONLY.has(c))) {
    text = translate(text);
    text = text.replace(/^PAYPAL \*/, "");
    text = text.replace(/\*+[\d*]*$/u, "").replace(/^[ *]+|[ *]+$/g, "");
    text = pyTitle(text.replaceAll("_", " "));
  }
  return text;
}

// Every country's words at once: a payment's text says which country's bank wrote it well enough.
const compile = (rules: KeywordRule[]): [Keyword[], string][] =>
  rules.map((r) => [keys(...(r.everywhere ?? []), ...(r.GR ?? [])), r.category]);
const DESCRIPTION_RULES = compile(BANK_WORDING);
const MERCHANT_RULES = compile(SHOPS);



export function mccCategory(mcc: number): string | null {
  for (const [lo, hi, category] of MCC_RANGES) if (lo <= mcc && mcc <= hi) return category;
  return null;
}

import { MCC_RANGES } from "./reference/mcc.js";
import { BANK_WORDING, type KeywordRule, SHOPS } from "./reference/keywords.js";
import { accountNumbers, namesYou, NOBODY, type Own } from "./names.js";

/** The other side is you: your name, or the number of one of your own accounts. */
function isYou(text: string, own: Own): boolean {
  return namesYou(text, own.names) || accountNumbers(text).some((n) => own.numbers.has(n));
}

// Revolut pockets and currency exchanges. Word ends as Python sees them: Greek letters are word characters too.
const CURRENCY = /^(TO|EXCHANGED TO) [A-Z]{3}(?![\p{L}\p{N}_])/u;
const PERSON = /^(SENT FROM REVOLUT TO|TO|FROM) (.+)$/su;

function revolut(k: string, outgoing: boolean, own: Own): string | null {
  if (k.startsWith("TO INVESTMENT")) return "investments";
  if (CURRENCY.test(k) || k.includes("TOP-UP") || k.includes("TOP UP")) return "transfer";
  const m = PERSON.exec(k);
  if (m) {
    const who = m[2];
    if (namesYou(who, own.names)) return "transfer";
    return outgoing ? "people" : "income";
  }
  return null;
}

/** Python's int(s) for an MCC: digits, maybe signed, maybe surrounded by spaces; anything else is no code. */
function parseCode(mcc: string | null | undefined): number {
  if (mcc == null || mcc === "") return -1;
  return /^\s*[+-]?\d+\s*$/.test(String(mcc)) ? parseInt(String(mcc), 10) : -1;
}

/** own: your names (Settings) and account numbers, so money moved between your own accounts, or from yours at a bank
 * ebby doesn't read, isn't spending or pay. party: what the bank says of the other side (its name and account). */
export function categorize(description: string, mcc: string | null | undefined, outgoing: boolean, isCard: boolean,
                           own: Own = NOBODY, party = ""): string {
  const k = key(description);
  const fromRevolut = revolut(k, outgoing, own);
  if (fromRevolut) return fromRevolut;
  if (!isCard && isYou(`${description} ${party}`, own)) return "transfer";
  for (const [words, category] of DESCRIPTION_RULES) {
    if (words.some((w) => w.test(k))) return category;
  }
  // A transfer by phone number (IRIS) or from Alpha's web banking (AWB) that isn't to or from you is with a person.
  if (k.startsWith(key("IRIS")) || k.startsWith(key("ΑWΒ"))) return outgoing ? "people" : "income";
  // Only card payments carry a category code, so money into an account with one is a card refund: it goes back where
  // the purchase went.
  const code = parseCode(mcc);
  if (!outgoing && !isCard && code <= 0) return "income";
  for (const [words, category] of MERCHANT_RULES) {
    if (words.some((w) => w.test(k))) return category;
  }
  const byCode = code > 0 ? mccCategory(code) : null;
  return byCode || "other";
}
