import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { liveUsage } from "../../src/components/sekani/live-session";
import { shownCalls } from "../../src/components/sekani/shown-calls";
import { speechParts } from "../../src/components/sekani/speech-parts";
import { LIVE_MODEL, liveCostOf, speakText, startLiveCall, wasRead, type SocketOpener } from "../../packages/services/src/openai";

const saved = { key: process.env.OPENAI_API_KEY, url: process.env.OPENAI_BASE_URL };
beforeEach(() => { process.env.OPENAI_API_KEY = "secret-key-value"; process.env.OPENAI_BASE_URL = "https://gateway.example/v1"; });
afterEach(() => { for (const [name, value] of [["OPENAI_API_KEY", saved.key], ["OPENAI_BASE_URL", saved.url]] as const) if (value === undefined) delete process.env[name]; else process.env[name] = value; });

/** Plays back what the live service would send once asked for a reply. */
function service(events: unknown[]) {
  const seen = { url: "", headers: {} as Record<string, string>, sent: [] as { type: string }[], closed: false };
  const open: SocketOpener = (url, headers) => {
    Object.assign(seen, { url, headers });
    const listeners: Record<string, ((event: never) => void)[]> = {};
    const emit = (type: string, event: unknown = {}) => listeners[type]?.forEach((listener) => listener(event as never));
    queueMicrotask(() => emit("open"));
    return {
      addEventListener: (type: string, listener: (event: never) => void) => { (listeners[type] ??= []).push(listener); },
      send: (data: string) => { const event = JSON.parse(data); seen.sent.push(event); if (event.type === "response.create") queueMicrotask(() => events.forEach((item) => emit("message", { data: JSON.stringify(item) }))); },
      close: () => { seen.closed = true; },
    } as unknown as ReturnType<SocketOpener>;
  };
  return { open, seen };
}
const read = (transcript: string) => [
  { type: "response.output_audio.delta", delta: Buffer.from([1, 2]).toString("base64") }, { type: "response.output_audio.delta", delta: Buffer.from([3, 4]).toString("base64") },
  { type: "response.output_audio_transcript.done", transcript }, { type: "response.done", response: { status: "completed" } },
];

describe("reading aloud", () => {
  it("returns playable sound, with the key only in the header", async () => {
    const { open, seen } = service(read("Good morning, sir. Two tasks are late."));
    const sound = Buffer.from(await speakText("Good morning, sir. 2 tasks are late.", open));
    expect(sound.subarray(0, 4).toString()).toBe("RIFF");
    expect(sound.readUInt32LE(40)).toBe(4);
    expect([...sound.subarray(44)]).toEqual([1, 2, 3, 4]);
    expect(seen.url).toBe("wss://gateway.example/v1/realtime?model=gpt-realtime-2.1-mini");
    expect(seen.headers.Authorization).toBe("Bearer secret-key-value");
    expect(seen.closed).toBe(true);
  });
  it("refuses sound that answers the words instead of reading them", async () => {
    await expect(speakText("Which invoices are overdue this week?", service(read("I am sorry, I cannot help with that.")).open)).rejects.toThrow("did not read the text");
    expect(wasRead("KES 1500.00", "one thousand five hundred shillings")).toBe(false);
    expect(wasRead("The total is 1500.00", "The total is fifteen hundred")).toBe(true);
  });
  it("never repeats the provider's words, and gives up in time", async () => {
    const failed = await speakText("Hello there", service([{ type: "error", error: { message: "SECRET ECHO" } }]).open).catch((error) => error as Error);
    expect((failed as Error).message).not.toContain("SECRET");
    await expect(speakText("Hello there", service([]).open, 20)).rejects.toThrow("took too long");
  });
});

describe("a live call", () => {
  it("sends the offer and the rules together, and only returns the answer", async () => {
    let sent: FormData | null = null;
    let headers: Record<string, string> = {};
    let url = "";
    const fetcher = (async (target: string, init: RequestInit) => { url = target; sent = init.body as FormData; headers = init.headers as Record<string, string>; return new Response("v=0 answer", { status: 201 }); }) as unknown as typeof fetch;
    expect(await startLiveCall({ sdp: "v=0 offer", instructions: "Be Sekani", tools: [], safetyId: "abc" }, fetcher)).toBe("v=0 answer");
    expect(url).toBe("https://gateway.example/v1/realtime/calls");
    expect(sent!.get("sdp")).toBe("v=0 offer");
    const session = JSON.parse(String(sent!.get("session")));
    expect(session).toMatchObject({ type: "realtime", model: LIVE_MODEL, instructions: "Be Sekani", output_modalities: ["audio"], audio: { input: { turn_detection: { type: "semantic_vad", interrupt_response: true } } } });
    expect(headers["OpenAI-Safety-Identifier"]).toBe("abc");
  });
  it("tries again with the essentials if a setting is refused, but not if the key is", async () => {
    const sessions: Record<string, unknown>[] = [];
    const answers = (...statuses: number[]) => (async (_url: string, init: RequestInit) => { sessions.push(JSON.parse(String((init.body as FormData).get("session")))); return new Response("v=0 answer", { status: statuses.shift() }); }) as unknown as typeof fetch;
    const input = { sdp: "v=0", instructions: "Be Sekani", tools: [], safetyId: "abc" };
    expect(await startLiveCall(input, answers(400, 201))).toBe("v=0 answer");
    expect(sessions[0].reasoning).toBeDefined();
    expect(sessions[1].reasoning).toBeUndefined();
    expect(sessions[1].instructions).toBe("Be Sekani");
    await expect(startLiveCall(input, answers(401, 201))).rejects.toMatchObject({ code: "openai_rejected" });
    expect(sessions).toHaveLength(3);
  });
  it("counts cached tokens once, at their own price", () => {
    const usage = liveUsage({ input_token_details: { text_tokens: 1000, audio_tokens: 500, cached_tokens_details: { text_tokens: 900, audio_tokens: 100 } }, output_token_details: { text_tokens: 50, audio_tokens: 200 } });
    expect(usage).toEqual({ textIn: 100, audioIn: 400, cachedTextIn: 900, cachedAudioIn: 100, textOut: 50, audioOut: 200 });
    // 100x4 + 400x32 + 900x0.4 + 100x0.4 + 50x24 + 200x64, per million.
    expect(liveCostOf(usage)).toBe("0.027600");
    expect(liveUsage(undefined)).toEqual({ textIn: 0, audioIn: 0, cachedTextIn: 0, cachedAudioIn: 0, textOut: 0, audioOut: 0 });
  });
});

it("keeps an action on screen until it is answered, however much is said after it", () => {
  const call = (id: string, status: string) => ({ id, tool: "create_task", level: 2, status, summary: null, error: null });
  const turns = (first: string) => [{ role: "you" as const, calls: [] }, { role: "sekani" as const, calls: [call("a", first)] }, { role: "you" as const, calls: [] }, { role: "sekani" as const, calls: [call("b", "EXECUTED")] }];
  expect(shownCalls(turns("AWAITING_CONFIRMATION")).map((item) => item.id)).toEqual(["a", "b"]);
  expect(shownCalls(turns("EXECUTED")).map((item) => item.id)).toEqual(["b"]);
});

it("splits a reply so the first sentence can be spoken early, losing nothing", () => {
  const text = "Good morning, sir. You have two late tasks. The invoice is KES 1,500.00 and it is due today. Shall we start there?";
  const parts = speechParts(text);
  expect(parts[0]).toBe("Good morning, sir. You have two late tasks.");
  expect(parts).toHaveLength(2);
  expect(parts.join(" ")).toBe(text);
  expect(speechParts("  ")).toEqual([]);
});
