import { createHmac } from "node:crypto";
import { readFileSync } from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { describe, expect, it } from "vitest";
import { googleFormSignature, readResponse } from "../../packages/services/src/google-form";
import { formResponse } from "../support/google-form";

const read = (person?: Parameters<typeof formResponse>[1]) => readResponse(formResponse("r1", person) as Parameters<typeof readResponse>[0]);

describe("reading a response", () => {
  it("takes the person, their interests and the call they asked for", () => {
    expect(read()).toMatchObject({ name: "Achieng Sample", email: "achieng@example.test", phone: "0712 345 678", interests: ["Learn AI", "Automation", "Wants an agent or AI solution built"] });
    expect(read().summary).toContain("Asked for 2027-01-05, 10:00 AM (Kenya time)");
    expect(read().text).toContain("Bookings 🌍");
    // Left blank, so it is not listed.
    expect(read().text).not.toContain("what you do");
  });

  it.each([
    ["AI Implementation: I want help introducing AI tools, agents or automation into existing operations.", "Automation"],
    ["AI Consultation: I need guidance to identify opportunities and develop an AI adoption plan.", "AI consultation"],
    ["I'm not sure yet. I'd like help figuring out what would work best.", "Not sure yet"],
    ["I’m not sure yet. I’d like help figuring out what would work best.", "Not sure yet"],
  ])("reads %s", (choice, label) => expect(read({ support: [choice], sparked: ["Something else"] }).interests).toEqual([label]));

  it("keeps odd answers without trusting them", () => {
    const odd = read({ name: "Eve\u202e\u0000\nSmith", email: "not an email", phone: "12", support: ["Something new"], sparked: ["Mine"], more: "x".repeat(9000) });
    expect(odd).toMatchObject({ name: "Eve Smith", email: null, phone: null, interests: [] });
    expect(odd.text).toContain("not an email");
    expect(odd.text).toContain("[shortened]");
    expect(read({ name: "", email: "" }).name).toBe("Name not given");
    expect(read({ name: "a".repeat(119) + "🌍" }).name).toBe("a".repeat(119));
  });

  it("still finds a question that was replaced, by its title", () => {
    const response = formResponse("r1") as Parameters<typeof readResponse>[0];
    response.answers[1].itemId = "999";
    expect(readResponse(response).email).toBe("achieng@example.test");
  });
});

/** Runs the real script against stand-ins for Google's services. */
function script(reply: (body: string, signature: string) => number, existing: string[] = []) {
  const properties = new Map<string, string>([["NOTIFY_OS_SECRET", "s".repeat(40)]]);
  const triggers = [{ name: "bookCall" }];
  const sent: { body: string; signature: string }[] = [];
  const response = (id: string) => ({
    getId: () => id, getTimestamp: () => new Date("2026-12-29T07:30:00Z"),
    getItemResponses: () => formResponse(id).answers.map((a) => ({ getItem: () => ({ getId: () => Number(a.itemId), getTitle: () => a.question }), getResponse: () => a.answer })),
  });
  const builder = (name: string) => { const self: Record<string, () => unknown> = {}; for (const step of ["forForm", "onFormSubmit", "timeBased", "everyHours"]) self[step] = () => self; self.create = () => triggers.push({ name }); return self; };
  const context = vm.createContext({
    console: { log: () => undefined },
    PropertiesService: { getScriptProperties: () => ({
      getProperty: (k: string) => properties.get(k) ?? null, setProperty: (k: string, v: string) => properties.set(k, v), deleteProperty: (k: string) => properties.delete(k),
      setProperties: (all: Record<string, string>) => Object.entries(all).forEach(([k, v]) => properties.set(k, v)), getKeys: () => [...properties.keys()],
    }) },
    Utilities: { Charset: { UTF_8: "utf8" }, sleep: () => undefined,
      // Google returns signed bytes.
      computeHmacSha256Signature: (value: string, key: string, charset: BufferEncoding) => [...new Int8Array(createHmac("sha256", key).update(value, charset).digest())] },
    UrlFetchApp: { fetch: (_url: string, options: { payload: string; headers: Record<string, string> }) => {
      const signature = options.headers["X-Notify-Signature"];
      sent.push({ body: options.payload, signature });
      const code = reply(options.payload, signature);
      return { getResponseCode: () => code };
    } },
    FormApp: { getActiveForm: () => ({ getResponses: () => existing.map(response), getResponse: (id: string) => (existing.includes(id) ? response(id) : null) }) },
    ScriptApp: { newTrigger: builder, getProjectTriggers: () => triggers.map((t) => ({ ...t, getHandlerFunction: () => t.name })), deleteTrigger: (t: { name: string }) => triggers.splice(triggers.findIndex((x) => x.name === t.name), 1) },
  });
  vm.runInContext(readFileSync(path.resolve(__dirname, "../../docs/google-form/notify-os.gs"), "utf8"), context);
  const waiting = () => [...properties.keys()].filter((k) => k.startsWith("NOTIFY_OS_WAITING_"));
  return { run: (name: string, arg?: unknown) => (context as Record<string, (arg?: unknown) => void>)[name](arg), response, sent, triggers, waiting };
}

describe("the script on the form", () => {
  it("signs exactly what the server checks, accents and emoji included", () => {
    const form = script(() => 200);
    form.run("notifyOsOnSubmit", { response: form.response("r1") });
    expect(form.sent[0].signature).toBe(googleFormSignature(form.sent[0].body, "s".repeat(40)));
    expect(JSON.parse(form.sent[0].body)).toEqual(formResponse("r1"));
    expect(form.waiting()).toEqual([]);
  });

  it("sets up twice without doubling, and leaves another automation alone", () => {
    const form = script(() => 200);
    form.run("notifyOsSetUp");
    form.run("notifyOsSetUp");
    expect(form.triggers.map((t) => t.name)).toEqual(["bookCall", "notifyOsOnSubmit", "notifyOsRetry"]);
    form.run("notifyOsTurnOff");
    expect(form.triggers.map((t) => t.name)).toEqual(["bookCall"]);
  });

  it("does not switch on with a wrong key", () => {
    const form = script(() => 401);
    expect(() => form.run("notifyOsSetUp")).toThrow("The key is wrong");
    expect(form.triggers).toHaveLength(1);
  });

  it("tries three times, keeps the response, and sends it on the hour", () => {
    let code = 500;
    const form = script(() => code, ["r1"]);
    expect(() => form.run("notifyOsOnSubmit", { response: form.response("r1") })).toThrow("will try again");
    expect(form.sent).toHaveLength(3);
    expect(form.waiting()).toHaveLength(1);
    code = 200;
    form.run("notifyOsRetry");
    expect(form.waiting()).toEqual([]);
  });

  it("sends earlier responses, and one refused response does not hold up the rest", () => {
    const form = script((body) => (body.includes('"r2"') ? 422 : 200), ["r1", "r2", "r3"]);
    expect(() => form.run("notifyOsSendEarlierResponses")).toThrow("still waiting");
    expect(form.sent).toHaveLength(3);
    expect(form.waiting()).toEqual(["NOTIFY_OS_WAITING_r2"]);
  });
});
