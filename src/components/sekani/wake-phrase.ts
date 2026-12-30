/**
 * Speech services have never met the name, so they write what they think they heard: "Sekani", "Sakani", "Seh Connie",
 * "second e", "Zucchini". This compares how it sounds instead of how it is spelled.
 */
const GREETING = /^(?:hi+|hey+|hay|high|hello|hallo|helo|ok|okay|yo|habari|sasa|mambo)$/;
/** S or Z, a K sound, an N, and an "ee" on the end. */
const NAME = /^[szc]h?[aeiou]*[hry]?(?:c?k+h?|c+h?|q|g|x)[aeiou]*w?[aeiou]*n+[dt]?(?:i+|y|ie|ee|ey|e|ea|a)$/;
/** Real words and names that sound close enough to be caught by mistake. */
const NOT_THE_NAME = /^(?:second|seconds|secondary|sicken|sickening|chicane|scene|china|chicana)$/;

/** "Okay, so can I..." sounds like the name when it is run together. */
const ORDINARY = new Set(["so", "can", "a", "i", "he", "any", "and"]);

const isName = (word: string) => NAME.test(word) && !NOT_THE_NAME.test(word);

const isWoken = (parts: string[]) => isName(parts.join("")) && !(parts.length > 1 && parts.some((part) => ORDINARY.has(part)));

export function heardWakePhrase(text: string, /** The person has finished speaking, so nothing more will follow. */ finished = false) {
  const words = text.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[^a-z\s]/g, " ").split(/\s+/).filter(Boolean);
  // The name can come back as one word or be broken into up to three.
  const nameAt = (at: number) => [1, 2, 3].some((length) => at + length <= words.length && isWoken(words.slice(at, at + length)));
  if (words.some((word, at) => GREETING.test(word) && nameAt(at + 1))) return true;
  // The name alone also counts, but only when it was all they said: "Sekani finished the report" is not a call.
  return finished && words.length <= 2 && [1, 2].some((length) => length === words.length && isWoken(words));
}
