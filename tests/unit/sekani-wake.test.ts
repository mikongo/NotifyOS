import { describe, expect, it } from "vitest";
import { heardWakePhrase } from "../../src/components/sekani/wake-phrase";

describe("the wake phrase", () => {
  it.each(["Hi Sekani", "hey sekani what is overdue", "Hello, Sakani.", "ok seh connie", "hi secani", "hi Sikani", "hey zekani", "high sekani", "hi second e", "hey Sir Connie", "Habari Sekani", "well hi Sekani", "hi C Connie", "hi sekhani", "hello say Connie", "hi Zucchini", "hi secondy"])("hears %s", (text) => expect(heardWakePhrase(text)).toBe(true));
  it.each(["Sekani finished the report", "hi Sarah", "hi second floor", "they sent the invoice", "hi, can he come", "hi seconds later", "hey son", "hello China", "hi Susan", "hey can you", "hi Kenny", "hi Simon and Connie", "ok since any of you", "hi Cynthia", "okay so can he", "okay so can i get that", "ok second a moment", "hey sicken"])("ignores %s", (text) => expect(heardWakePhrase(text)).toBe(false));
  it("takes the name alone only as a whole, finished sentence", () => {
    expect(heardWakePhrase("Sekani")).toBe(false);
    expect(heardWakePhrase("Sekani", true)).toBe(true);
    expect(heardWakePhrase("Sekani finished it", true)).toBe(false);
    expect(heardWakePhrase("second", true)).toBe(false);
  });
});
