import type { ToolCall } from "@/components/agents/types";
import { api } from "@/lib/client/api";

/** What the live voice tells the screen. A turn is sent again under the same key as its words arrive. */
export type LiveHandlers = {
  onState: (state: "listening" | "thinking" | "speaking") => void;
  onTurn: (turn: { key: string; role: "you" | "sekani"; text: string }) => void;
  onTools: (key: string, calls: ToolCall[]) => void;
  /** The connection ended without being asked to. */
  onLost: () => void;
};
export type LiveSession = {
  conversationId: string;
  /** Sekani's sound, for the animations. */
  sound: MediaStream;
  ask: (text: string) => void;
  /** Words Sekani already has, such as a briefing. */
  read: (text: string) => void;
  /** Something that happened on screen. It is known, not answered. */
  tell: (text: string) => void;
  interrupt: () => void;
  mute: (muted: boolean) => void;
  end: () => void;
};

type Details = { text_tokens?: number; audio_tokens?: number };
type Usage = { input_token_details?: Details & { cached_tokens_details?: Details }; output_token_details?: Details };
type OutputItem = { type: string; name?: string; call_id?: string; arguments?: string };
type ServerEvent = { type: string; item_id?: string; response_id?: string; transcript?: string; delta?: string; response?: { id?: string; status?: string; output?: OutputItem[]; usage?: Usage } };

const CONNECT_MS = 12_000;
const number = (value: number | undefined) => Math.max(0, Math.round(value ?? 0));

/** Cached tokens are counted inside the others, and cost far less, so they are taken out. */
export function liveUsage(usage: Usage | undefined) {
  const input = usage?.input_token_details;
  const cached = input?.cached_tokens_details;
  return {
    textIn: Math.max(0, number(input?.text_tokens) - number(cached?.text_tokens)), audioIn: Math.max(0, number(input?.audio_tokens) - number(cached?.audio_tokens)),
    cachedTextIn: number(cached?.text_tokens), cachedAudioIn: number(cached?.audio_tokens),
    textOut: number(usage?.output_token_details?.text_tokens), audioOut: number(usage?.output_token_details?.audio_tokens),
  };
}

/** Opens a spoken conversation. The caller keeps and releases the microphone. */
export async function connectLive({ microphone, page, conversationId, greet, muted, handlers }: { microphone: MediaStream; page?: string; conversationId?: string; /** Answers first, for someone who said its name. */ greet: boolean; muted: boolean; handlers: LiveHandlers }): Promise<LiveSession> {
  const peer = new RTCPeerConnection();
  const channel = peer.createDataChannel("oai-events");
  const speaker = new Audio();
  speaker.autoplay = true;
  speaker.muted = muted;
  const sound = new MediaStream();
  let over = false;
  let opened = false;
  let runId = "";
  /** One reply at a time: asking for another while one is under way is refused, so it waits. */
  let replying = false;
  let replyWanted = false;
  let lastReply = "";
  const partial = new Map<string, string>();
  const pending = { you: [] as string[], sekani: [] as string[] };
  let saving: Promise<unknown> = Promise.resolve();

  const send = (event: unknown) => { if (channel.readyState === "open") channel.send(JSON.stringify(event)); };
  const reply = () => {
    if (replying) { replyWanted = true; return; }
    replyWanted = false;
    replying = true;
    send({ type: "response.create" });
  };
  const add = (role: "user" | "system", text: string) => send({ type: "conversation.item.create", item: { type: "message", role, content: [{ type: "input_text", text }] } });
  const interrupt = () => {
    replyWanted = false;
    if (replying) send({ type: "response.cancel" });
    send({ type: "output_audio_buffer.clear" });
  };

  /** In order, one at a time. Losing a line of history must not end the conversation. */
  function save(usage?: ReturnType<typeof liveUsage>, ended = false) {
    const you = pending.you.splice(0).join(" ").slice(0, 8000);
    const sekani = pending.sekani.splice(0).join(" ").slice(0, 8000);
    if (!runId || (!you && !sekani && !usage && !ended)) return;
    const body = JSON.stringify({ ...(you && { you }), ...(sekani && { sekani }), ...(usage && { usage }), ...(ended && { ended }) });
    const post = () => fetch(`/api/v1/voice/live/${runId}/turn`, { method: "POST", headers: { "Content-Type": "application/json" }, body, keepalive: ended }).catch(() => undefined);
    // The page may be closing, so the last one cannot wait its turn.
    saving = ended ? post() : saving.then(post);
  }

  async function runTools(key: string, calls: OutputItem[]) {
    await Promise.all(calls.map(async (call) => {
      let output: string;
      try {
        const result = await api<{ output: string; toolCalls: ToolCall[] }>(`/api/v1/voice/live/${runId}/tool`, { method: "POST", body: { name: call.name, arguments: call.arguments || "{}" } });
        output = result.output;
        if (!over && result.toolCalls.length) handlers.onTools(key, result.toolCalls);
      } catch (error) {
        output = JSON.stringify({ status: "failed", error: error instanceof Error ? error.message : "That did not work" });
      }
      send({ type: "conversation.item.create", item: { type: "function_call_output", call_id: call.call_id, output } });
    }));
    if (!over) reply();
  }

  channel.onmessage = ({ data }) => {
    if (over) return;
    const event = JSON.parse(String(data)) as ServerEvent;
    switch (event.type) {
      case "input_audio_buffer.speech_started": return handlers.onState("listening");
      case "input_audio_buffer.speech_stopped": return handlers.onState("thinking");
      // Keeps its place in the transcript, because the words can arrive after the reply has begun.
      case "input_audio_buffer.committed": return void (event.item_id && handlers.onTurn({ key: event.item_id, role: "you", text: "..." }));
      case "conversation.item.input_audio_transcription.completed": {
        const text = event.transcript?.trim() ?? "";
        if (text) pending.you.push(text);
        return handlers.onTurn({ key: event.item_id!, role: "you", text });
      }
      case "conversation.item.input_audio_transcription.failed": return handlers.onTurn({ key: event.item_id!, role: "you", text: "(I heard you, but could not write it down)" });
      case "response.created":
        replying = true;
        lastReply = event.response?.id ?? `reply-${Date.now()}`;
        return handlers.onState("thinking");
      case "response.output_audio_transcript.delta": {
        const text = (partial.get(event.response_id!) ?? "") + (event.delta ?? "");
        partial.set(event.response_id!, text);
        handlers.onState("speaking");
        return handlers.onTurn({ key: event.response_id!, role: "sekani", text });
      }
      case "response.output_audio_transcript.done":
        if (event.transcript) { pending.sekani.push(event.transcript); handlers.onTurn({ key: event.response_id!, role: "sekani", text: event.transcript }); }
        return;
      case "output_audio_buffer.started": return handlers.onState("speaking");
      case "output_audio_buffer.stopped":
      case "output_audio_buffer.cleared": return void (!replying && handlers.onState("listening"));
      case "response.done": {
        replying = false;
        partial.delete(event.response?.id ?? "");
        save(liveUsage(event.response?.usage));
        if (event.response?.status === "cancelled" && !replyWanted) return handlers.onState("listening");
        const calls = event.response?.status === "completed" ? (event.response.output ?? []).filter((item) => item.type === "function_call") : [];
        if (calls.length) { handlers.onState("thinking"); return void runTools(event.response?.id ?? lastReply, calls); }
        if (replyWanted) return reply();
        // With nothing said, no sound will end to change this.
        if (!(event.response?.output ?? []).some((item) => item.type === "message")) handlers.onState("listening");
        return;
      }
      // Usually a request that crossed with another one. The conversation carries on.
      case "error": console.warn("Live voice reported a problem"); return;
    }
  };

  function close() {
    over = true;
    window.removeEventListener("pagehide", leave);
    channel.close();
    peer.close();
    speaker.srcObject = null;
  }
  function end() {
    if (over) return;
    save(undefined, true);
    close();
  }
  function leave() { save(undefined, true); }
  function lost() {
    if (over || !opened) return;
    end();
    handlers.onLost();
  }

  peer.ontrack = ({ track, streams }) => {
    sound.addTrack(track);
    speaker.srcObject = streams[0] ?? sound;
    void speaker.play().catch(() => undefined);
  };
  for (const track of microphone.getAudioTracks()) peer.addTrack(track, microphone);

  try {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const ready = new Promise<void>((resolve, reject) => {
      timer = setTimeout(() => reject(new Error("Live voice took too long to connect")), CONNECT_MS);
      channel.onopen = () => resolve();
      peer.onconnectionstatechange = () => {
        if (peer.connectionState !== "failed" && peer.connectionState !== "closed") return;
        reject(new Error("Live voice could not connect"));
        lost();
      };
    });
    // Its own failure is reported by the await below.
    ready.catch(() => undefined);
    await peer.setLocalDescription(await peer.createOffer());
    const started = await api<{ sdp: string; runId: string; conversationId: string }>("/api/v1/voice/live", { method: "POST", body: { sdp: peer.localDescription!.sdp, page, conversationId } });
    runId = started.runId;
    conversationId = started.conversationId;
    await peer.setRemoteDescription({ type: "answer", sdp: started.sdp });
    await ready.finally(() => clearTimeout(timer));
  } catch (error) {
    close();
    throw error;
  }
  opened = true;
  channel.onclose = lost;
  window.addEventListener("pagehide", leave);
  if (greet) {
    add("system", "They just called you by name. Answer at once in a few warm words, so they know you are listening. Do not brief them.");
    reply();
  }

  return {
    conversationId: conversationId!, sound, interrupt, end,
    ask(text) { interrupt(); pending.you.push(text); add("user", text); reply(); },
    read(text) { interrupt(); add("system", `Read this to them now, word for word, then wait for them:\n${text}`); reply(); },
    tell(text) { add("system", text); },
    mute(value) { speaker.muted = value; },
  };
}
