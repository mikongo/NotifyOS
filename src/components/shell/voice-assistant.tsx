"use client";

import { ArrowUp, Loader2, Mic, Play, Square, Volume2, VolumeX, X } from "@/components/icons";
import { usePathname } from "next/navigation";
import { useState, type FormEvent } from "react";
import { SekaniMark } from "@/components/agents/sekani-mark";
import { ToolCallList } from "@/components/agents/tool-call-list";
import { Alert } from "@/components/forms";
import { useSekaniVoice, type Phase } from "@/components/sekani/use-sekani-voice";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";

const PHASE_TEXT: Record<Phase, string> = {
  idle: "Press the microphone and speak, or type below.",
  requesting: "Asking for your microphone...",
  listening: "Listening. It stops when you stop talking.",
  transcribing: "Turning your speech into text...",
  thinking: "Working on it...",
  speaking: "Speaking the reply...",
};

/** Records one thing at a time, only after a press. The microphone is released as soon as each recording ends. */
export function VoiceAssistant({ agentKey = "guide" }: { agentKey?: string }) {
  const pathname = usePathname();
  const [open, setOpen] = useState(false);
  const [typed, setTyped] = useState("");
  const [spoken, setSpoken] = useState(true);
  const { phase, turns, error, audioUrl, listen, finishListening, stop, send, replay, updateCall } = useSekaniVoice({ agentKey, spoken });
  const asked = turns.findLastIndex((turn) => turn.role === "you");
  const transcript = turns[asked]?.text ?? null;
  const reply = turns.slice(asked + 1).at(-1) ?? null;

  function submitTyped(event: FormEvent) {
    event.preventDefault();
    const text = typed.trim();
    if (!text) return;
    setTyped("");
    void send(text);
  }

  const busy = phase === "requesting" || phase === "transcribing" || phase === "thinking";

  // The Sekani page has its own microphone.
  if (pathname === "/ai") return null;

  return (
    <div className="pointer-events-none fixed right-[max(1rem,env(safe-area-inset-right))] bottom-[max(1rem,env(safe-area-inset-bottom))] z-30 flex flex-col items-end gap-2">
      {open && (
        <section aria-label="Sekani voice" data-testid="voice-panel" className="pointer-events-auto max-h-[75dvh] w-[calc(100vw-2rem)] max-w-sm space-y-4 overflow-y-auto rounded-3xl border bg-card p-4 shadow-xl">
          <div className="flex items-center gap-3">
            <SekaniMark className="size-9" />
            <div className="min-w-0 flex-1">
              <h2 className="text-sm font-semibold">Sekani</h2>
              <p className="text-xs text-muted-foreground">Voice</p>
            </div>
            <Button size="icon" variant="ghost" className="rounded-full" aria-label={spoken ? "Turn spoken replies off" : "Turn spoken replies on"} aria-pressed={spoken} onClick={() => { setSpoken(!spoken); if (spoken && phase === "speaking") stop(); }}>
              {spoken ? <Volume2 className="size-4" /> : <VolumeX className="size-4" />}
            </Button>
            <Button size="icon" variant="ghost" className="rounded-full" aria-label="Close Sekani" onClick={() => setOpen(false)}><X className="size-4" /></Button>
          </div>

          <div className="flex flex-col items-center gap-3 py-2">
            <div className="flex items-center gap-2">
              {phase === "listening"
                ? <Button size="icon" variant="destructive" aria-label="Stop recording" className="size-16 rounded-full ring-4 ring-destructive/25 motion-safe:animate-pulse" onClick={finishListening}><Square className="size-6" /></Button>
                : <Button size="icon" aria-label="Start talking" className="size-16 rounded-full" disabled={busy} onClick={() => void listen()}>{busy ? <Loader2 className="size-6 animate-spin" /> : <Mic className="size-6" />}</Button>}
              {phase === "speaking" && <Button variant="outline" className="gap-2 rounded-full" onClick={stop}><Square className="size-4" /> Stop</Button>}
              {phase !== "speaking" && audioUrl && <Button variant="outline" className="gap-2 rounded-full" onClick={() => void replay()}><Play className="size-4" /> Replay</Button>}
            </div>
            <p role="status" className="text-center text-xs text-muted-foreground" data-testid="voice-status">{PHASE_TEXT[phase]}</p>
          </div>

          {error && <Alert>{error}</Alert>}
          {transcript && (
            <div className="ml-8 flex justify-end">
              <p className="rounded-2xl rounded-br-md bg-primary px-3.5 py-2 text-sm text-primary-foreground" data-testid="voice-transcript">{transcript}</p>
            </div>
          )}
          {reply !== null && (
            <div className="mr-8 rounded-2xl rounded-tl-md bg-muted px-3.5 py-2 text-sm whitespace-pre-wrap" data-testid="voice-reply">{reply.text}</div>
          )}
          <ToolCallList calls={reply?.calls ?? []} onChanged={updateCall} />
          <form onSubmit={submitTyped} className="flex items-center gap-2 rounded-full border border-input bg-background p-1 pl-1.5 focus-within:ring-2 focus-within:ring-ring/50">
            <Input aria-label="Type instead of speaking" placeholder="Or type here" className="h-8 border-0 bg-transparent shadow-none focus-visible:ring-0 dark:bg-transparent" value={typed} maxLength={4000} onChange={(event) => setTyped(event.target.value)} />
            <Button type="submit" size="icon" aria-label="Send" className="size-8 shrink-0 rounded-full" disabled={busy || !typed.trim()}><ArrowUp className="size-4" /></Button>
          </form>
        </section>
      )}
      <Button size="icon" className="pointer-events-auto size-12 rounded-full shadow-lg" aria-label={open ? "Hide Sekani" : "Talk to Sekani"} aria-expanded={open} onClick={() => setOpen(!open)} data-testid="voice-toggle">
        <Mic className="size-5" />
      </Button>
    </div>
  );
}
