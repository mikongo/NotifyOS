import { describe, expect, it } from "vitest";
import { heardWakePhrase } from "../../src/components/sekani/wake-phrase";

describe("the wake phrase", () => {
  it.each(["Hi Sekani", "hey sekani what is overdue", "Hello, Sakani.", "ok seh connie", "hi secani"])("hears %s", (text) => expect(heardWakePhrase(text)).toBe(true));
  it.each(["Sekani finished the report", "hi Sarah", "hi second floor", "they sent the invoice", "hi, can he come"])("ignores %s", (text) => expect(heardWakePhrase(text)).toBe(false));
});
