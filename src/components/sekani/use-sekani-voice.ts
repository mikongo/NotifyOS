"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { RunResult, ToolCall } from "@/components/agents/types";
import { api, ApiError } from "@/lib/client/api";
import { holdIdle } from "@/lib/client/busy";

export type Phase = "idle" | "requesting" | "listening" | "transcribing" | "thinking" | "speaking";
export type VoiceTurn = { key: string; role: "you" | "sekani"; text: string; at: Date; calls: ToolCall[] };
/** What the animations follow: the real loudness of whoever is talking, 0 to 1. */
export type Meter = { level: () => number; bars: (count: number) => number[] };

// Quiet room noise sits well under this; speech goes well over it. Measured as average distance from silence, 0 to 1.
const SPEECH_LEVEL = 0.03;
const SILENCE_TO_STOP_MS = 1500;
const NOTHING_SAID_MS = 8000;
const MAX_RECORDING_MS = 30000;
const MAX_SPEECH_CHARS = 4000;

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

/** One spoken conversation. It records one thing at a time, only when asked, and releases the microphone after each. */
export function useSekaniVoice({ agentKey = "guide", page, spoken, speakTyped = false, browserVoice = false }: Options) {
  const [phase, setPhase] = useState<Phase>("idle");
  const [turns, setTurns] = useState<VoiceTurn[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [audioUrl, setAudioUrl] = useState<string | null>(null);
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
    setTurns((current) => [...current.slice(-39), { key, role, text, calls, at: new Date() }]);
  }, []);

  const silence = useCallback(() => {
    player.current?.pause();
    pulse.current.on = false;
    if (typeof speechSynthesis !== "undefined") speechSynthesis.cancel();
  }, []);

  /** Stops everything at once: recording is thrown away, and an answer still on its way will not be spoken. */
  const stop = useCallback(() => {
    epoch.current++;
    finishRecording.current?.(false);
    silence();
    setPhase("idle");
  }, [silence]);

  // Strict Mode unmounts and remounts once; everything here can start again afterwards.
  useEffect(() => () => { epoch.current++; finishRecording.current?.(false); silence(); }, [silence]);
  useEffect(() => () => { void audio.current?.context.close(); audio.current = null; player.current = null; }, []);
  useEffect(() => () => { if (audioUrl) URL.revokeObjectURL(audioUrl); }, [audioUrl]);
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

  const play = useCallback(async (url: string) => {
    const mine = epoch.current;
    const element = player.current ?? new Audio();
    player.current = element;
    element.src = url;
    element.onended = () => setPhase((current) => (current === "speaking" ? "idle" : current));
    setPhase("speaking");
    await measure(element);
    if (mine !== epoch.current) return true;
    try {
      await element.play();
      return true;
    } catch {
      if (mine !== epoch.current) return true;
      setPhase("idle");
      return false;
    }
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
    if (serverVoice) {
      try {
        const response = await fetch("/api/v1/voice/speak", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ text: text.slice(0, MAX_SPEECH_CHARS) }) });
        if (!response.ok) {
          const json = await response.json().catch(() => null);
          throw new ApiError(json?.error?.code ?? "error", json?.error?.message ?? "Something went wrong");
        }
        const url = URL.createObjectURL(await response.blob());
        if (mine !== epoch.current) return URL.revokeObjectURL(url);
        setAudioUrl(url);
        if (await play(url)) return;
      } catch (err) {
        problem = `The reply is on screen, but could not be spoken: ${err instanceof Error ? err.message : "Something went wrong"}`;
      }
    }
    if (mine !== epoch.current) return;
    if (browserVoice && speakInBrowser(text)) return;
    setPhase("idle");
    setError(browserVoice ? "It is on screen, but this browser has no voice to read it with." : problem);
  }, [browserVoice, play, speakInBrowser]);

  /** Something Sekani already has to say, such as a briefing. No agent is asked. */
  const say = useCallback(async (text: string, options: { serverVoice?: boolean; aloud?: boolean } = {}) => {
    stop();
    setError(null);
    setAudioUrl(null);
    addTurn("sekani", text);
    if (!spokenNow.current || options.aloud === false) return;
    setPhase("thinking");
    await speak(text, options.serverVoice);
  }, [addTurn, speak, stop]);

  const ask = useCallback(async (text: string, source: "VOICE" | "CHAT") => {
    const mine = epoch.current;
    setPhase("thinking");
    setAudioUrl(null);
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
    stop();
    setError(null);
    const mine = epoch.current;
    try { await ask(text, "CHAT"); } catch (err) { failed(mine, err); }
  }, [ask, failed, stop]);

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

  const listen = useCallback(async () => {
    stop();
    setError(null);
    const mine = epoch.current;
    if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === "undefined") return setError("This browser cannot record audio. Type below instead.");
    setPhase("requesting");
    let stream: MediaStream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } });
    } catch (err) {
      const denied = err instanceof DOMException && (err.name === "NotAllowedError" || err.name === "SecurityError");
      return failed(mine, new Error(denied ? "Microphone access is blocked. Allow it in your browser's site settings, or type below." : "No microphone could be opened. Type below instead."));
    }
    // The person stopped or left while the browser was asking.
    if (mine !== epoch.current) return stream.getTracks().forEach((track) => track.stop());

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
      if ((lastSpeech && now - lastSpeech > SILENCE_TO_STOP_MS) || (!lastSpeech && now - startedAt > NOTHING_SAID_MS) || now - startedAt > MAX_RECORDING_MS) finish(true);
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
  }, [failed, handleRecording, stop]);

  const finishListening = useCallback(() => finishRecording.current?.(true), []);

  const [meter] = useState<Meter>(() => {
    const source = () => microphone.current ?? (player.current && !player.current.paused ? audio.current?.analyser ?? null : null);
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

  const updateCall = useCallback((id: string, status: string, callError: string | null) => setTurns((current) => current.map((turn) => ({ ...turn, calls: turn.calls.map((call) => (call.id === id ? { ...call, status, error: callError } : call)) }))), []);
  const replay = useCallback(async () => { if (audioUrl && !await play(audioUrl)) setError("The browser would not play the reply. Press play to hear it."); }, [audioUrl, play]);

  return { phase, turns, error, audioUrl, meter, listen, finishListening, stop, say, send, replay, updateCall };
}

const loudness = (samples: Uint8Array) => samples.reduce((sum, sample) => sum + Math.abs(sample - 128), 0) / samples.length / 128;
