/**
 * Telling whether a payment's other side is you: by your name, however a bank writes it, or by one of your own
 * account numbers. Banks print names in Greek or Latin letters, surname first or last, and cut them off at a fixed
 * width ("ΠΑΠΑΔΟΠΟΥΛΟΥ ΜΑΡ"), so names are compared by their sound's consonants, and a cut-off word matches the start of
 * a whole one.
 */

// Greek to Latin as Greeks write their names in Latin letters. Digraphs first.
const DIGRAPHS: [RegExp, string][] = [[/ΟΥ/g, "OU"], [/ΑΥ/g, "AV"], [/ΕΥ/g, "EV"]];
const GREEK: Record<string, string> = {
  Α: "A", Β: "V", Γ: "G", Δ: "D", Ε: "E", Ζ: "Z", Η: "I", Θ: "TH", Ι: "I", Κ: "K", Λ: "L", Μ: "M", Ν: "N", Ξ: "X",
  Ο: "O", Π: "P", Ρ: "R", Σ: "S", Τ: "T", Υ: "Y", Φ: "F", Χ: "CH", Ψ: "PS", Ω: "O",
};

/** A word's consonants as they sound, the same whichever letters it's written in: ΠΑΠΑΔΟΠΟΥΛΟΥ and PAPADOPOULOU are PDPL. */
export function skeleton(word: string): string {
  let w = word.normalize("NFD").replace(/\p{M}/gu, "").toUpperCase();
  for (const [from, to] of DIGRAPHS) w = w.replace(from, to);
  w = [...w].map((c) => GREEK[c] ?? c).join("");
  w = w.replace(/[^A-Z]/g, "")
    .replace(/MP|MB/g, "B").replace(/NT|ND/g, "D")  // Greek writes b and d as ΜΠ and ΝΤ; Latin spellings go either way
    .replace(/TH/g, "8").replace(/CH|KH/g, "X").replace(/PH/g, "F").replace(/PS/g, "Ψ").replace(/KS/g, "X")
    .replace(/B/g, "V").replace(/C/g, "K").replace(/[AEIOUYHW]/g, "");
  return w.replace(/(.)\1+/g, "$1");
}

const words = (text: string) => text.split(/[^\p{L}\p{N}]+/u).filter(Boolean);

/** Whether text names you: every word of one of your names (at least two) is among its words, in any order; a word
 * the bank cut off counts if it's the start of yours and still says enough. A one-word name has to match whole. */
export function namesYou(text: string, ownerNames: string[]): boolean {
  const theirs = words(text).map(skeleton).filter((s) => s.length >= 2);
  if (!theirs.length) return false;
  return ownerNames.some((name) => {
    const mine = words(name).map(skeleton).filter(Boolean);
    if (!mine.length) return false;
    if (mine.length === 1) return theirs.includes(mine[0]);
    return mine.every((m) => theirs.some((t) => t === m || (t.length >= 3 && m.startsWith(t))));
  });
}

/** The account numbers in a text or an IBAN, as their last ten digits: how a bank's text points at an account
 * ("ΑWΒ 123004567890123") and how it ends its IBAN agree there. */
export function accountNumbers(text: string): string[] {
  return (text.match(/\d{10,}/g) ?? []).map((d) => d.slice(-10));
}

/** You, as far as payments can tell: your names, and your own accounts' numbers. */
export type Own = { names: string[]; numbers: Set<string> };
export const NOBODY: Own = { names: [], numbers: new Set() };
