"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { RunResult, ToolCall } from "@/components/agents/types";
import { api, ApiError } from "@/lib/client/api";
import { holdIdle } from "@/lib/client/busy";
import { connectLive, type LiveSession } from "./live-session";
import { speechParts } from "./speech-parts";

export type Phase = "idle" | "requesting" | "listening" | "transcribing" | "thinking" | "speaking";
export type VoiceTurn = { key: string; role: "you" | "sekani"; text: string; at: Date; calls: ToolCall[] };
/** What the animations follow: the real loudness of whoever is talking, 0 to 1. */
export type Meter = { level: () => number; bars: (count: number) => number[] };

// Quiet room noise sits well under this; speech goes well over it. Measured as average distance from silence, 0 to 1.
const SPEECH_LEVEL = 0.03;
const SILENCE_TO_STOP_MS = 900;
const NOTHING_SAID_MS = 8000;
const MAX_RECORDING_MS = 30000;
const MAX_SPEECH_CHARS = 4000;
/** A live conversation that drops this soon was never working, so it is not tried again and again. */
const STEADY_MS = 30_000;
const MAX_RECONNECTS = 2;
/** Reasons that would stop the recorded way too. */
const NO_FALLBACK = new Set(["forbidden", "unauthenticated", "conflict", "not_configured", "rate_limited", "openai_rejected"]);

function recorderType() {
  return ["audio/webm;codecs=opus", "audio/webm", "audio/mp4", "audio/ogg"].find((type) => typeof MediaRecorder !== "undefined" && MediaRecorder.isTypeSupported(type)) ?? "";
}

type Options = {
  agentKey?: string;
  /** The page to tell Sekani about, so "this page" means something. */
  page?: string;
  spoken: boolean;
  /** Also reads out replies to typed questions. */
  speakTyped?: boolean;
  /** Uses the browser's own voice when the server's cannot be used. */
  browserVoice?: boolean;
};

/**
 * One spoken conversation. Talk stays on, listening again after every reply, until the person turns it off. It uses the
 * live voice; if that cannot connect it records each thing said, sends it, and reads out the reply, which is slower.
 */
export function useSekaniVoice({ agentKey = "guide", page, spoken, speakTyped = false, browserVoice = false }: Options) {
  const [phase, setPhase] = useState<Phase>("idle");
  const [turns, setTurns] = useState<VoiceTurn[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [clips, setClips] = useState<string[]>([]);
  const [talking, setTalking] = useState(false);
  /** True while the slower, recorded way is in use. */
  const [recorded, setRecorded] = useState(false);
  const live = useRef<LiveSession | null>(null);
  const liveMicrophone = useRef<MediaStream | null>(null);
  const liveAudio = useRef<{ context: AudioContext; mine: AnalyserNode; theirs: AnalyserNode } | null>(null);
  const phaseNow = useRef<Phase>("idle");
  phaseNow.current = phase;
  const endPlayback = useRef<(() => void) | null>(null);
  const conversation = useRef<string | undefined>(undefined);
  const finishRecording = useRef<((keep: boolean) => void) | null>(null);
  const player = useRef<HTMLAudioElement | null>(null);
  const audio = useRef<{ context: AudioContext; analyser: AnalyserNode } | null>(null);
  const microphone = useRef<AnalyserNode | null>(null);
  const pulse = useRef({ at: 0, on: false });
  const spokenNow = useRef(spoken);
  spokenNow.current = spoken;
  /** Goes up whenever the person stops or starts something, so late answers know they are no longer wanted. */
  const epoch = useRef(0);
  const count = useRef(0);

  const addTurn = useCallback((role: VoiceTurn["role"], text: string, calls: ToolCall[] = []) => {
    const key = `${role}-${count.current++}`;
    setTurns((current) => [...recent(current), { key, role, text, calls, at: new Date() }]);
  }, []);

  /** Adds a turn, or changes the words of one already shown. No words takes it away. */
  const putTurn = useCallback((key: string, role: VoiceTurn["role"], text: string | null, calls: ToolCall[] = []) => {
    setTurns((current) => {
      const at = current.findIndex((turn) => turn.key === key);
      if (at < 0) return text === "" ? current : [...recent(current), { key, role, text: text ?? "", calls, at: new Date() }];
      const next = { ...current[at], text: text ?? current[at].text, calls: [...current[at].calls, ...calls] };
      return next.text || next.calls.length ? current.with(at, next) : current.toSpliced(at, 1);
    });
  }, []);

  const silence = useCallback(() => {
    player.current?.pause();
    endPlayback.current?.();
    pulse.current.on = false;
    if (typeof speechSynthesis !== "undefined") speechSynthesis.cancel();
  }, []);

  /** Ends what is happening now. Recording is thrown away, and an answer still on its way will not be spoken. */
  const halt = useCallback(() => {
    epoch.current++;
    finishRecording.current?.(false);
    silence();
    setPhase("idle");
  }, [silence]);

  const endLive = useCallback(() => {
    live.current?.end();
    live.current = null;
    liveMicrophone.current?.getTracks().forEach((track) => track.stop());
    liveMicrophone.current = null;
    void liveAudio.current?.context.close();
    liveAudio.current = null;
  }, []);

  /** Turns Talk off and lets go of the microphone. */
  const stop = useCallback(() => {
    setTalking(false);
    setRecorded(false);
    endLive();
    halt();
  }, [endLive, halt]);

  /** Cuts Sekani short. If Talk is on, it goes straight back to listening. */
  const interrupt = useCallback(() => {
    if (live.current) { live.current.interrupt(); setPhase("listening"); } else halt();
  }, [halt]);

  // Strict Mode unmounts and remounts once; everything here can start again afterwards.
  useEffect(() => () => { epoch.current++; finishRecording.current?.(false); endLive(); silence(); setTalking(false); setPhase("idle"); }, [endLive, silence]);
  useEffect(() => () => { void audio.current?.context.close(); audio.current = null; player.current = null; }, []);
  useEffect(() => () => clips.forEach((clip) => URL.revokeObjectURL(clip)), [clips]);
  useEffect(() => live.current?.mute(!spoken), [spoken]);
  // The idle screen never covers a voice conversation.
  useEffect(() => (phase === "idle" ? undefined : holdIdle()), [phase]);

  /** Measures the reply as it plays. Skipped if the browser will not start audio, because routing it then would mute it. */
  const measure = useCallback(async (element: HTMLAudioElement) => {
    if (audio.current || typeof AudioContext === "undefined") return;
    const context = new AudioContext();
    if (context.state !== "running") await Promise.race([context.resume().catch(() => undefined), new Promise((resolve) => setTimeout(resolve, 300))]);
    if (context.state !== "running" || player.current !== element) return void context.close();
    const analyser = context.createAnalyser();
    analyser.fftSize = 512;
    context.createMediaElementSource(element).connect(analyser);
    analyser.connect(context.destination);
    audio.current = { context, analyser };
  }, []);

  /** Plays one clip to its end. False means the browser refused to start it. */
  const play = useCallback(async (url: string) => {
    const mine = epoch.current;
    const element = player.current ?? new Audio();
    player.current = element;
    element.src = url;
    setPhase("speaking");
    await measure(element);
    if (mine !== epoch.current) return true;
    const ended = new Promise<void>((resolve) => { endPlayback.current = resolve; element.onended = () => resolve(); element.onerror = () => resolve(); });
    try {
      await element.play();
    } catch {
      return mine !== epoch.current;
    }
    await ended;
    return true;
  }, [measure]);

  const speakInBrowser = useCallback((text: string) => {
    if (typeof speechSynthesis === "undefined" || speechSynthesis.getVoices().length === 0) return false;
    const mine = epoch.current;
    const words = new SpeechSynthesisUtterance(text);
    words.lang = "en-GB";
    words.pitch = 0.9;
    const done = () => {
      clearTimeout(limit);
      if (mine !== epoch.current) return;
      pulse.current.on = false;
      setPhase((current) => (current === "speaking" ? "idle" : current));
    };
    // Some browsers never report the end, and the screen must not stay on "speaking".
    const limit = setTimeout(done, 5000 + text.length * 120);
    words.onboundary = () => { pulse.current.at = performance.now(); };
    words.onend = done;
    words.onerror = done;
    speechSynthesis.cancel();
    pulse.current = { at: performance.now(), on: true };
    speechSynthesis.speak(words);
    setPhase("speaking");
    return true;
  }, []);

  const speak = useCallback(async (text: string, serverVoice = true) => {
    const mine = epoch.current;
    let problem = "The browser would not play the reply. Press play to hear it.";
    const parts = speechParts(text.slice(0, MAX_SPEECH_CHARS));
    let done = 0;
    if (serverVoice) {
      // All asked for at once, and played in order, so the first words are not held up by the last.
      const sounds = parts.map(async (part) => {
        const response = await fetch("/api/v1/voice/speak", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ text: part }) });
        if (!response.ok) {
          const json = await response.json().catch(() => null);
          throw new ApiError(json?.error?.code ?? "error", json?.error?.message ?? "Something went wrong");
        }
        return URL.createObjectURL(await response.blob());
      });
      sounds.forEach((sound) => sound.catch(() => undefined));
      const ready: string[] = [];
      try {
        for (const sound of sounds) {
          const url = await sound;
          ready.push(url);
          if (mine !== epoch.current || !await play(url)) break;
          done++;
        }
      } catch (err) {
        problem = `The reply is on screen, but could not be spoken: ${err instanceof Error ? err.message : "Something went wrong"}`;
      }
      if (mine !== epoch.current) return void Promise.allSettled(sounds).then((all) => all.forEach((sound) => sound.status === "fulfilled" && URL.revokeObjectURL(sound.value)));
      setClips(ready);
      if (done === parts.length) return setPhase("idle");
    }
    if (mine !== epoch.current) return;
    if (browserVoice && speakInBrowser(parts.slice(done).join(" "))) return;
    setPhase("idle");
    setError(browserVoice ? "It is on screen, but this browser has no voice to read it with." : problem);
  }, [browserVoice, play, speakInBrowser]);

  /** Something Sekani already has to say, such as a briefing. No agent is asked. */
  const say = useCallback(async (text: string, options: { serverVoice?: boolean; aloud?: boolean } = {}) => {
    const aloud = spokenNow.current && options.aloud !== false;
    setError(null);
    // A live conversation already has the voice, and its own transcript.
    if (aloud && live.current) return live.current.read(text);
    addTurn("sekani", text);
    if (live.current) return live.current.tell(`This was just shown to them on screen as your words: ${text}`);
    if (!aloud) return;
    halt();
    setClips([]);
    setPhase("thinking");
    await speak(text, options.serverVoice);
  }, [addTurn, halt, speak]);

  const ask = useCallback(async (text: string, source: "VOICE" | "CHAT") => {
    const mine = epoch.current;
    setPhase("thinking");
    setClips([]);
    addTurn("you", text);
    const run = await api<RunResult>(`/api/v1/agents/${agentKey}/runs`, { method: "POST", body: { message: text, conversationId: conversation.current, source, page } });
    conversation.current = run.conversationId;
    // Kept even if the person has stopped, because the agent may have acted.
    addTurn("sekani", run.output ?? "", run.toolCalls);
    if (mine !== epoch.current) return;
    if (spokenNow.current && (source === "VOICE" || speakTyped) && run.output) await speak(run.output);
    else setPhase("idle");
  }, [addTurn, agentKey, page, speak, speakTyped]);

  const failed = useCallback((mine: number, err: unknown) => {
    if (mine !== epoch.current) return;
    setError(err instanceof Error ? err.message : "Something went wrong");
    setPhase("idle");
  }, []);

  const send = useCallback(async (text: string) => {
    setError(null);
    if (live.current) { addTurn("you", text); return live.current.ask(text); }
    halt();
    const mine = epoch.current;
    try { await ask(text, "CHAT"); } catch (err) { failed(mine, err); }
  }, [addTurn, ask, failed, halt]);

  const handleRecording = useCallback(async (blob: Blob, mine: number) => {
    setPhase("transcribing");
    try {
      const form = new FormData();
      form.set("file", new File([blob], "speech", { type: blob.type }));
      const { text } = await api<{ text: string }>("/api/v1/voice/transcribe", { method: "POST", form });
      if (mine !== epoch.current) return;
      if (text) return await ask(text, "VOICE");
      setError("Nothing was heard. Try again, or type below.");
      setPhase("idle");
    } catch (err) {
      failed(mine, err);
    }
  }, [ask, failed]);

  /** Null means it could not be opened, or the person stopped or left while the browser was asking. */
  const openMicrophone = useCallback(async (mine: number) => {
    let problem = "This browser cannot record audio. Type below instead.";
    try {
      if (navigator.mediaDevices?.getUserMedia) {
        const stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true } });
        if (mine === epoch.current) return stream;
        stream.getTracks().forEach((track) => track.stop());
        return null;
      }
    } catch (err) {
      const denied = err instanceof DOMException && (err.name === "NotAllowedError" || err.name === "SecurityError");
      problem = denied ? "Microphone access is blocked. Allow it in your browser's site settings, or type below." : "No microphone could be opened. Type below instead.";
    }
    if (mine !== epoch.current) return null;
    stop();
    setError(problem);
    return null;
  }, [stop]);

  /** The slower way: records one thing said, then sends it. */
  const record = useCallback(async () => {
    const mine = ++epoch.current;
    if (typeof MediaRecorder === "undefined") { stop(); return setError("This browser cannot record audio. Type below instead."); }
    setPhase("requesting");
    const stream = await openMicrophone(mine);
    if (!stream) return;

    const type = recorderType();
    const recorder = new MediaRecorder(stream, type ? { mimeType: type } : undefined);
    const chunks: Blob[] = [];
    const context = new AudioContext();
    const analyser = context.createAnalyser();
    analyser.fftSize = 1024;
    context.createMediaStreamSource(stream).connect(analyser);
    microphone.current = analyser;
    const samples = new Uint8Array(analyser.fftSize);
    const startedAt = Date.now();
    let lastSpeech = 0;
    let frame = 0;
    let finished = false;
    let keep = true;

    const finish = (keepIt: boolean) => {
      if (finished) return;
      finished = true;
      keep = keepIt;
      cancelAnimationFrame(frame);
      clearInterval(fallback);
      if (recorder.state !== "inactive") recorder.stop();
      stream.getTracks().forEach((track) => track.stop());
      void context.close();
      microphone.current = null;
      finishRecording.current = null;
    };
    finishRecording.current = finish;

    // Voice activity detection: stop after a pause once someone has spoken, or if nobody speaks at all.
    const check = () => {
      if (finished) return;
      analyser.getByteTimeDomainData(samples);
      const now = Date.now();
      if (loudness(samples) > SPEECH_LEVEL) lastSpeech = now;
      if (lastSpeech && (now - lastSpeech > SILENCE_TO_STOP_MS || now - startedAt > MAX_RECORDING_MS)) finish(true);
      // Silence is thrown away, not sent, and listening starts afresh.
      else if (!lastSpeech && now - startedAt > NOTHING_SAID_MS) { finish(false); setPhase("idle"); }
    };
    const tick = () => { check(); if (!finished) frame = requestAnimationFrame(tick); };
    // Animation frames stop in a background tab, so this keeps the time limits true there.
    const fallback = setInterval(check, 500);
    frame = requestAnimationFrame(tick);

    recorder.ondataavailable = (event) => { if (event.data.size > 0) chunks.push(event.data); };
    recorder.onstop = () => {
      if (!keep || mine !== epoch.current) return;
      const blob = new Blob(chunks, { type: recorder.mimeType || type });
      if (blob.size === 0) return failed(mine, new Error("Nothing was recorded. Try again, or type below."));
      void handleRecording(blob, mine);
    };
    recorder.start();
    setPhase("listening");
  }, [failed, handleRecording, openMicrophone, stop]);

  /** Turns Talk on. It stays on until `stop`. */
  const listen = useCallback(async ({ greet = false }: { /** Says something first, for someone who called its name. */ greet?: boolean } = {}) => {
    stop();
    setError(null);
    setTalking(true);
    const mine = epoch.current;
    let reconnects = 0;
    const connect = async (hello: boolean): Promise<void> => {
      setPhase("requesting");
      const stream = await openMicrophone(mine);
      if (!stream) return;
      liveMicrophone.current = stream;
      const since = Date.now();
      try {
        const session = await connectLive({
          microphone: stream, page, conversationId: conversation.current, greet: hello, muted: !spokenNow.current,
          handlers: {
            onState: (state) => { if (mine === epoch.current) setPhase(state); },
            onTurn: ({ key, role, text }) => putTurn(key, role, text),
            onTools: (key, calls) => putTurn(key, "sekani", null, calls),
            onStopped: (reason) => { if (mine === epoch.current) { stop(); setError(reason); } },
            // Live sessions end after an hour, and networks drop. The conversation picks up where it was.
            onLost: () => {
              if (mine !== epoch.current) return;
              endLive();
              reconnects = Date.now() - since > STEADY_MS ? 1 : reconnects + 1;
              if (reconnects <= MAX_RECONNECTS) return void connect(false);
              stop();
              setError("The live voice keeps dropping. Check your connection, then press Talk again.");
            },
          },
        });
        if (mine !== epoch.current) { session.end(); return stream.getTracks().forEach((track) => track.stop()); }
        live.current = session;
        conversation.current = session.conversationId;
        session.mute(!spokenNow.current);
        const context = new AudioContext();
        const analyse = (source: MediaStream) => { const node = context.createAnalyser(); node.fftSize = 1024; if (source.getAudioTracks().length) context.createMediaStreamSource(source).connect(node); return node; };
        liveAudio.current = { context, mine: analyse(stream), theirs: analyse(session.sound) };
        setPhase((current) => (current === "requesting" ? "listening" : current));
      } catch (err) {
        stream.getTracks().forEach((track) => track.stop());
        if (mine !== epoch.current) return;
        endLive();
        if (err instanceof ApiError && NO_FALLBACK.has(err.code)) { stop(); return setError(err.message); }
        setError(`The live voice could not connect, so I will be a little slower to answer. (${err instanceof Error ? err.message : "No reason given"})`);
        setRecorded(true);
        void record();
      }
    };
    await connect(greet);
  }, [endLive, openMicrophone, page, putTurn, record, stop]);

  // The recorded way does one thing at a time, so this keeps Talk on between them.
  useEffect(() => {
    if (!talking || !recorded || phase !== "idle") return;
    const timer = setTimeout(() => void record(), 150);
    return () => clearTimeout(timer);
  }, [phase, record, recorded, talking]);

  // The end of Sekani's sound is judged by ear, in case the message saying so never comes.
  useEffect(() => {
    if (phase !== "speaking" || !live.current) return;
    let heardAt = performance.now();
    const samples = new Uint8Array(1024);
    const timer = setInterval(() => {
      liveAudio.current?.theirs.getByteTimeDomainData(samples);
      if (loudness(samples) > 0.004) heardAt = performance.now();
      if (performance.now() - heardAt > 2500) setPhase((current) => (current === "speaking" && live.current ? "listening" : current));
    }, 250);
    return () => clearInterval(timer);
  }, [phase]);

  const finishListening = useCallback(() => finishRecording.current?.(true), []);

  const [meter] = useState<Meter>(() => {
    const source = () => (liveAudio.current ? (phaseNow.current === "speaking" ? liveAudio.current.theirs : liveAudio.current.mine) : null) ?? microphone.current ?? (player.current && !player.current.paused ? audio.current?.analyser ?? null : null);
    // The browser's own voice cannot be measured, so its movement follows the words it reports.
    const word = () => (pulse.current.on ? 0.25 + 0.6 * Math.exp(-(performance.now() - pulse.current.at) / 180) : 0);
    return {
      level() {
        const analyser = source();
        if (!analyser) return word();
        const samples = new Uint8Array(analyser.fftSize);
        analyser.getByteTimeDomainData(samples);
        return Math.min(1, loudness(samples) * 6);
      },
      bars(length) {
        const analyser = source();
        if (!analyser) { const level = word(); return Array.from({ length }, (_, i) => level * (0.45 + 0.55 * Math.abs(Math.sin(i * 1.7 + performance.now() / 130)))); }
        const bins = new Uint8Array(analyser.frequencyBinCount);
        analyser.getByteFrequencyData(bins);
        // Speech sits in the lower half of the range.
        const step = Math.max(1, Math.floor(bins.length / 2 / length));
        return Array.from({ length }, (_, i) => bins[i * step] / 255);
      },
    };
  });

  const updateCall = useCallback((id: string, status: string, callError: string | null) => {
    live.current?.tell(`They answered on screen, and the action waiting for them is now ${status}${callError ? `: ${callError}` : ""}.`);
    setTurns((current) => current.map((turn) => ({ ...turn, calls: turn.calls.map((call) => (call.id === id ? { ...call, status, error: callError } : call)) })));
  }, []);
  const replay = useCallback(async () => {
    halt();
    const mine = epoch.current;
    for (const clip of clips) {
      if (!await play(clip) && mine === epoch.current) { setPhase("idle"); return setError("The browser would not play the reply. Press play to hear it."); }
      if (mine !== epoch.current) return;
    }
    setPhase("idle");
  }, [clips, halt, play]);

  return { phase, talking, recorded, turns, error, canReplay: clips.length > 0 && !talking, meter, listen, finishListening, interrupt, stop, say, send, replay, updateCall };
}

/** Keeps the page light, but never drops an action that is still waiting for a press. */
const recent = (turns: VoiceTurn[]) => turns.filter((turn, at) => at >= turns.length - 39 || turn.calls.some((call) => call.status === "AWAITING_CONFIRMATION"));

const loudness = (samples: Uint8Array) => samples.reduce((sum, sample) => sum + Math.abs(sample - 128), 0) / samples.length / 128;
