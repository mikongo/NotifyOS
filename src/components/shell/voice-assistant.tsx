"use client";

import { ArrowUp, Loader2, Mic, Play, Square, Volume2, VolumeX, X } from "@/components/icons";
import { usePathname } from "next/navigation";
import { useEffect, useState, type FormEvent } from "react";
import { SekaniMark } from "@/components/agents/sekani-mark";
import { ToolCallList } from "@/components/agents/tool-call-list";
import { Alert } from "@/components/forms";
import { shownCalls } from "@/components/sekani/shown-calls";
import { useSekaniVoice, type Phase } from "@/components/sekani/use-sekani-voice";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";

const PHASE_TEXT: Record<Phase, string> = {
  idle: "Press the microphone and talk, or type below.",
  requesting: "One moment, connecting...",
  listening: "Listening. It stays on until you turn it off.",
  transcribing: "Turning your speech into text...",
  thinking: "Thinking...",
  speaking: "Speaking the reply...",
};

/** Listens only after a press, then stays on, across pages too, until it is turned off or closed. */
export function VoiceAssistant({ agentKey = "guide" }: { agentKey?: string }) {
  const pathname = usePathname();
  const [open, setOpen] = useState(false);
  const [typed, setTyped] = useState("");
  const [spoken, setSpoken] = useState(true);
  const page = /^\/[A-Za-z0-9/_-]*$/.test(pathname) ? pathname : undefined;
  const { phase, talking, recorded, turns, error, canReplay, listen, finishListening, interrupt, stop, send, replay, updateCall } = useSekaniVoice({ agentKey, spoken, page });
  // The Sekani page has its own microphone, so this one must never stay on behind it.
  useEffect(() => { if (pathname === "/ai") { stop(); setOpen(false); } }, [pathname, stop]);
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
            <Button size="icon" variant="ghost" className="rounded-full" aria-label={spoken ? "Turn spoken replies off" : "Turn spoken replies on"} aria-pressed={spoken} onClick={() => { setSpoken(!spoken); if (spoken && phase === "speaking" && !talking) stop(); }}>
              {spoken ? <Volume2 className="size-4" /> : <VolumeX className="size-4" />}
            </Button>
            <Button size="icon" variant="ghost" className="rounded-full" aria-label="Close Sekani" onClick={() => { stop(); setOpen(false); }}><X className="size-4" /></Button>
          </div>

          <div className="flex flex-col items-center gap-3 py-2">
            <div className="flex items-center gap-2">
              {talking
                ? <Button size="icon" variant="destructive" aria-label="Turn off the microphone" className="size-16 rounded-full ring-4 ring-destructive/25 motion-safe:animate-pulse" onClick={stop}><Mic className="size-6" /></Button>
                : <Button size="icon" aria-label="Start talking" className="size-16 rounded-full" disabled={busy} onClick={() => void listen()}>{busy ? <Loader2 className="size-6 animate-spin" /> : <Mic className="size-6" />}</Button>}
              {recorded && phase === "listening" && <Button variant="outline" className="gap-2 rounded-full" onClick={finishListening}><ArrowUp className="size-4" /> Send now</Button>}
              {phase === "speaking" && <Button variant="outline" className="gap-2 rounded-full" onClick={interrupt}><Square className="size-4" /> {talking ? "Skip" : "Stop"}</Button>}
              {phase !== "speaking" && canReplay && <Button variant="outline" className="gap-2 rounded-full" onClick={() => void replay()}><Play className="size-4" /> Replay</Button>}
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
          <ToolCallList calls={shownCalls(turns)} onChanged={updateCall} />
          <form onSubmit={submitTyped} className="flex items-center gap-2 rounded-full border border-input bg-background p-1 pl-1.5 focus-within:ring-2 focus-within:ring-ring/50">
            <Input aria-label="Type instead of speaking" placeholder="Or type here" className="h-8 border-0 bg-transparent shadow-none focus-visible:ring-0 dark:bg-transparent" value={typed} maxLength={4000} onChange={(event) => setTyped(event.target.value)} />
            <Button type="submit" size="icon" aria-label="Send" className="size-8 shrink-0 rounded-full" disabled={busy || !typed.trim()}><ArrowUp className="size-4" /></Button>
          </form>
        </section>
      )}
      <Button size="icon" className="pointer-events-auto size-12 rounded-full shadow-lg" aria-label={open ? "Hide Sekani" : "Talk to Sekani"} aria-expanded={open} onClick={() => { if (open) stop(); setOpen(!open); }} data-testid="voice-toggle">
        <Mic className="size-5" />
      </Button>
    </div>
  );
}
