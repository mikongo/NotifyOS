import { useCallback, useEffect, useRef, useState } from "react";
import { api } from "@/lib/client/api";
import { holdIdle } from "@/lib/client/busy";

const LIMIT_SECONDS = 30;

/** Records after a press, turns it into text, and releases the microphone as soon as the recording ends. */
export function useDictation(onText: (text: string) => void, onProblem: (message: string) => void) {
  const [state, setState] = useState<"idle" | "recording" | "writing">("idle");
  const [seconds, setSeconds] = useState(0);
  const recorder = useRef<MediaRecorder | null>(null);
  const discard = useRef(false);

  const stop = useCallback((keep: boolean) => {
    discard.current = !keep;
    if (recorder.current && recorder.current.state !== "inactive") recorder.current.stop();
  }, []);
  useEffect(() => () => stop(false), [stop]);
  useEffect(() => (state === "idle" ? undefined : holdIdle()), [state]);
  useEffect(() => {
    if (state !== "recording") return;
    const timer = setInterval(() => setSeconds((current) => current + 1), 1000);
    return () => clearInterval(timer);
  }, [state]);
  useEffect(() => { if (seconds >= LIMIT_SECONDS) stop(true); }, [seconds, stop]);

  async function start() {
    if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === "undefined") return onProblem("This browser cannot record audio.");
    let stream: MediaStream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    } catch {
      return onProblem("The microphone could not be opened. Allow it in your browser's site settings.");
    }
    const active = new MediaRecorder(stream);
    const chunks: Blob[] = [];
    discard.current = false;
    active.ondataavailable = (event) => { if (event.data.size > 0) chunks.push(event.data); };
    active.onstop = async () => {
      stream.getTracks().forEach((track) => track.stop());
      recorder.current = null;
      const blob = new Blob(chunks, { type: active.mimeType });
      if (discard.current || blob.size === 0) return setState("idle");
      setState("writing");
      try {
        const form = new FormData();
        form.set("file", new File([blob], "speech", { type: blob.type }));
        const { text } = await api<{ text: string }>("/api/v1/voice/transcribe", { method: "POST", form });
        if (text) onText(text);
        else onProblem("Nothing was heard. Try again.");
      } catch (error) {
        onProblem(error instanceof Error ? error.message : "Something went wrong");
      } finally {
        setState("idle");
      }
    };
    recorder.current = active;
    active.start();
    setSeconds(0);
    setState("recording");
  }

  return { state, seconds, start, stop };
}
