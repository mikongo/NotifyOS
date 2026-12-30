"use client";

import Link from "next/link";
import { useCallback, useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import { ArrowUp, Loader2, Mic, Pause, Play, Square, Volume2, VolumeX } from "@/components/icons";
import { ToolCallList } from "@/components/agents/tool-call-list";
import { api } from "@/lib/client/api";
import { holdDisplay } from "@/lib/client/busy";
import { cn } from "@/lib/utils";
import { AddressChoice } from "./address-choice";
import { CheckTimes } from "./check-times";
import { Frequency } from "./frequency";
import { Globe } from "./globe";
import { PAUSED, SOUND, useSwitch, WAKE } from "./preferences";
import { Radar, STATUS_COLOR } from "./radar";
import { playTone } from "./sounds";
import type { Person, Pulse, SekaniMessage } from "./types";
import { useSekaniVoice, type Phase } from "./use-sekani-voice";
import { recognitionClass, WAKE_BLOCKED_EVENT, WAKE_EVENT, WAKE_PENDING } from "./wake-listener";

const REFRESH_MS = 60_000;
const PHASE_TEXT: Record<Phase, string> = {
  idle: "On watch", requesting: "One moment, connecting...", listening: "I'm listening",
  transcribing: "Writing down what you said...", thinking: "Thinking...", speaking: "Speaking",
};

const quiet = "inline-flex items-center justify-center gap-2 rounded-full border border-(--hud-line) px-3.5 py-2 text-sm text-(--hud-text) transition-colors hover:bg-(--hud-line)/60 focus-visible:ring-2 focus-visible:ring-(--hud-glow) focus-visible:outline-none disabled:opacity-45";
const small = cn(quiet, "px-3 py-1.5 text-xs");
const time = (value: string | Date) => new Date(value).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit", timeZone: "Africa/Nairobi" });
const weekday = (day: string) => new Date(`${day}T00:00:00Z`).toLocaleDateString("en-GB", { weekday: "short", timeZone: "UTC" });

function Panel({ title, children, className, end }: { title: string; children: ReactNode; className?: string; end?: ReactNode }) {
  return (
    <section aria-label={title} className={className}>
      <div className="mb-2.5 flex items-center justify-between gap-2"><h2 className="text-sm font-medium text-(--hud-muted)">{title}</h2>{end}</div>
      {children}
    </section>
  );
}

function Clock() {
  const [now, setNow] = useState<string | null>(null);
  useEffect(() => {
    const tick = () => setNow(new Date().toLocaleTimeString("en-GB", { timeZone: "Africa/Nairobi" }));
    tick();
    const timer = setInterval(tick, 1000);
    return () => clearInterval(timer);
  }, []);
  return <span aria-hidden className="font-heading text-xl tabular-nums">{now ?? "--:--:--"}</span>;
}

/** Someone whose role has no agents still comes here to hear a message, so `canTalk` off leaves only that. */
export function SekaniConsole({ canTalk, serverVoice }: { canTalk: boolean; /** Speech needs the OpenAI key. */ serverVoice: boolean }) {
  const [paused, setPaused] = useSwitch(PAUSED, false);
  const [sound, setSound] = useSwitch(SOUND, true);
  const [wake, setWake] = useSwitch(WAKE, false);
  const [canWake, setCanWake] = useState(false);
  const [pulse, setPulse] = useState<Pulse | null>(null);
  const [messages, setMessages] = useState<SekaniMessage[]>([]);
  const [problem, setProblem] = useState<string | null>(null);
  const [typed, setTyped] = useState("");
  const [sending, setSending] = useState<string | null>(null);
  const known = useRef<Set<string> | null>(null);
  const transcript = useRef<HTMLDivElement>(null);
  const voice = useSekaniVoice({ page: "/ai", spoken: sound, speakTyped: true, browserVoice: true });
  const { phase, talking, listen, stop, say } = voice;
  const busy = phase === "requesting" || phase === "transcribing" || phase === "thinking";

  const load = useCallback(async () => {
    try {
      const [nextPulse, nextMessages] = await Promise.all([canTalk ? api<Pulse>("/api/v1/sekani/pulse") : null, api<SekaniMessage[]>("/api/v1/sekani/messages")]);
      setPulse(nextPulse);
      setMessages(nextMessages);
      const fresh = known.current && nextMessages.some((message) => !message.readAt && !known.current!.has(message.id));
      known.current = new Set(nextMessages.map((message) => message.id));
      if (fresh && sound) void playTone("message");
      setProblem(null);
    } catch {
      setProblem("I could not refresh. What you see may be out of date.");
    }
  }, [canTalk, sound]);

  useEffect(() => {
    // Pausing stops the refreshing too, but the first load still happens so messages are never hidden.
    if (paused && known.current) return;
    void load();
    if (paused) return;
    const timer = setInterval(() => { if (!document.hidden) void load(); }, REFRESH_MS);
    return () => clearInterval(timer);
  }, [load, paused]);
  useEffect(() => (paused ? undefined : holdDisplay()), [paused]);
  useEffect(() => setCanWake(Boolean(recognitionClass())), []);
  useEffect(() => { transcript.current?.scrollTo({ top: transcript.current.scrollHeight }); }, [voice.turns.length]);

  const talk = useCallback((greet: boolean) => {
    if (sound) void playTone("wake");
    void listen({ greet });
  }, [listen, sound]);

  // "Hi Sekani", said here or on the page they came from.
  useEffect(() => {
    if (!canTalk || !serverVoice || paused) return;
    const blocked = () => setProblem("The browser blocked the microphone, so I cannot listen for my name. Allow it in the site settings.");
    const called = () => talk(true);
    window.addEventListener(WAKE_EVENT, called);
    window.addEventListener(WAKE_BLOCKED_EVENT, blocked);
    // After a moment, so Strict Mode's first pass does not use it up.
    const timer = setTimeout(() => {
      try {
        const woken = Number(window.sessionStorage.getItem(WAKE_PENDING));
        window.sessionStorage.removeItem(WAKE_PENDING);
        if (woken && Date.now() - woken < 15_000) talk(true);
      } catch { /* storage can be blocked */ }
    }, 50);
    return () => { clearTimeout(timer); window.removeEventListener(WAKE_EVENT, called); window.removeEventListener(WAKE_BLOCKED_EVENT, blocked); };
  }, [canTalk, serverVoice, paused, talk]);

  function togglePause() {
    if (!paused) { stop(); if (sound) void playTone("pause"); }
    setPaused(!paused);
  }

  async function open(message: SekaniMessage, aloud: boolean) {
    setMessages((current) => current.map((item) => (item.id === message.id ? { ...item, readAt: new Date().toISOString() } : item)));
    void say(message.body, { serverVoice: canTalk && serverVoice, aloud });
    await api("/api/v1/sekani/messages/read", { method: "POST", body: { ids: [message.id] } }).catch(() => setProblem("I could not mark that message as read."));
  }

  async function nudge(person: Person) {
    setSending(person.id);
    try {
      await api("/api/v1/sekani/nudges", { method: "POST", body: { userId: person.id } });
      void say(`Done. I have messaged ${person.name} about their overdue work.`, { serverVoice, aloud: false });
      await load();
    } catch (error) {
      setProblem(error instanceof Error ? error.message : "Something went wrong");
    } finally {
      setSending(null);
    }
  }

  function submit(event: FormEvent) {
    event.preventDefault();
    const text = typed.trim();
    if (!text || busy) return;
    setTyped("");
    void voice.send(text);
  }

  const unread = messages.filter((message) => !message.readAt);
  const attention = pulse?.areas.filter((area) => area.status === "behind" || area.status === "watch").sort((a, b) => Number(b.status === "behind") - Number(a.status === "behind")) ?? [];
  const behind = pulse?.people?.filter((person) => person.overdue > 0) ?? [];

  return (
    <div className="sekani-console overflow-hidden rounded-panel" data-testid="sekani-console" data-paused={paused}>
      <header className="flex flex-wrap items-center gap-x-4 gap-y-3 px-5 pt-5 sm:px-6">
        <div className="mr-auto">
          <h1 className="text-2xl font-semibold">Sekani</h1>
          <p className="text-sm text-(--hud-muted)">{paused ? "Paused on this screen. The scheduled checks still run." : canTalk ? "Watching the business, the team and the agents." : "Messages for you."}</p>
        </div>
        <Clock />
        <div className="flex gap-2">
          <button type="button" className={cn(quiet, "size-10 p-0")} aria-pressed={sound} aria-label={sound ? "Turn sound off" : "Turn sound on"} onClick={() => { if (sound && !talking) stop(); setSound(!sound); }}>
            {sound ? <Volume2 className="size-4" /> : <VolumeX className="size-4" />}
          </button>
          <button type="button" className={cn(quiet, paused && "bg-(--hud-glow) text-(--hud-bg) hover:bg-(--hud-glow)/85")} onClick={togglePause}>
            {paused ? <Play className="size-4" /> : <Pause className="size-4" />} {paused ? "Resume" : "Pause"}
          </button>
        </div>
      </header>

      {(problem || voice.error) && <p role="alert" className="mx-5 mt-4 rounded-xl border border-(--hud-behind) px-3.5 py-2.5 text-sm sm:mx-6">{problem ?? voice.error}</p>}

      <div className={cn("grid grid-cols-1 gap-x-6 gap-y-8 p-5 sm:p-6", canTalk ? "lg:grid-cols-2 xl:grid-cols-[minmax(0,17rem)_minmax(0,1fr)_minmax(0,18rem)]" : "lg:grid-cols-[minmax(0,1fr)_minmax(0,20rem)]")}>
        <div className={cn("flex flex-col items-center", canTalk ? "lg:col-span-2 xl:col-span-1 xl:col-start-2 xl:row-start-1" : "")}>
          <div className="w-full max-w-[min(30rem,58dvh)]"><Globe phase={phase} meter={voice.meter} paused={paused} /></div>
          <p role="status" data-testid="sekani-status" className="mb-4 min-h-6 text-center text-base">{paused ? "Paused" : phase === "idle" && unread.length > 0 ? `I have ${unread.length === 1 ? "a message" : `${unread.length} messages`} for you` : PHASE_TEXT[phase]}</p>
          <div className="flex flex-wrap items-center justify-center gap-2.5">
            {canTalk && (talking
              ? <button type="button" className={cn(quiet, "bg-(--hud-behind) px-5 font-medium text-(--hud-bg) hover:bg-(--hud-behind)/85")} onClick={stop}><Mic className="size-4" /> Turn off</button>
              : <button type="button" className={cn(quiet, "bg-(--hud-glow) px-5 font-medium text-(--hud-bg) hover:bg-(--hud-glow)/85")} disabled={busy || paused || !serverVoice} onClick={() => talk(false)}>{busy ? <Loader2 className="size-4 motion-safe:animate-spin" /> : <Mic className="size-4" />} Talk</button>)}
            {canTalk && voice.recorded && phase === "listening" && <button type="button" className={quiet} onClick={voice.finishListening}><ArrowUp className="size-4" /> Send now</button>}
            {canTalk && <button type="button" className={quiet} disabled={!pulse || busy || paused} onClick={() => pulse && void say(pulse.briefing, { serverVoice })}>Brief me</button>}
            {phase !== "requesting" && (busy || phase === "speaking") && <button type="button" className={quiet} onClick={voice.interrupt}><Square className="size-4" /> {talking ? "Skip" : "Stop"}</button>}
          </div>
          {talking && <p className="mt-3 max-w-sm text-center text-xs text-(--hud-muted)">Talk stays on until you turn it off. {voice.recorded ? "Pause when you finish a thought." : "Speak any time, even over me."}</p>}
          {canTalk && !serverVoice && <p className="mt-3 max-w-sm text-center text-xs text-(--hud-muted)">Talking needs the OpenAI key, which is not set. An admin can add it in Integrations. Briefings still work.</p>}
          {canTalk && (
            <form onSubmit={submit} className="mt-4 flex w-full max-w-md items-center gap-2 rounded-full border border-(--hud-line) bg-(--hud-panel) p-1 pl-4 focus-within:ring-2 focus-within:ring-(--hud-glow)">
              <input aria-label="Ask Sekani" placeholder="Or type a question" value={typed} maxLength={4000} disabled={paused || !serverVoice} onChange={(event) => setTyped(event.target.value)} className="h-9 min-w-0 flex-1 bg-transparent text-base outline-none placeholder:text-(--hud-muted) disabled:opacity-50 md:text-sm" />
              <button type="submit" aria-label="Send" disabled={busy || paused || !typed.trim()} className="flex size-9 shrink-0 items-center justify-center rounded-full bg-(--hud-core) text-white disabled:opacity-45"><ArrowUp className="size-4" /></button>
            </form>
          )}
          {canTalk && serverVoice && canWake && (
            <label className="mt-4 flex max-w-md items-start gap-2.5 text-sm">
              <input type="checkbox" className="mt-0.5 size-4 accent-(--hud-core)" checked={wake} onChange={(event) => setWake(event.target.checked)} />
              <span>Answer to &ldquo;Hi Sekani&rdquo;<span className="block text-xs text-(--hud-muted)">Keeps the microphone open on every page while this tab is in front. Your browser&apos;s speech service, which may be online, does the listening.</span></span>
            </label>
          )}
        </div>

        <div className={cn("space-y-7", canTalk && "xl:col-start-1 xl:row-start-1")}>
          {unread.length > 0 && (
            <Panel title="For you">
              <ul className="space-y-2.5">
                {unread.map((message) => (
                  <li key={message.id} data-testid="sekani-message" className="sekani-rise rounded-2xl bg-(--hud-panel) p-3.5">
                    <p className="text-sm font-medium">{message.title}</p>
                    <p className="text-xs text-(--hud-muted)">{new Date(message.createdAt).toLocaleString("en-GB", { weekday: "short", hour: "2-digit", minute: "2-digit", timeZone: "Africa/Nairobi" })}</p>
                    <div className="mt-2.5 flex gap-2">
                      <button type="button" className={small} disabled={busy || !sound || paused} onClick={() => void open(message, true)}><Play className="size-3.5" /> Hear it</button>
                      <button type="button" className={small} disabled={busy} onClick={() => void open(message, false)}>Read it</button>
                    </div>
                  </li>
                ))}
              </ul>
            </Panel>
          )}
          {!canTalk && unread.length === 0 && known.current && <p className="text-sm text-(--hud-muted)">Nothing new. When I have something for you, it will be here and in your notifications.</p>}
          {pulse?.ready && pulse.addressAs === null && <AddressChoice onSaved={load} />}
          {canTalk && (
            <Panel title="Needs attention">
              {!pulse && <p role="status" className="text-sm text-(--hud-muted)">Checking...</p>}
              {pulse && attention.length === 0 && <p className="text-sm">{pulse.judged > 0 ? "Everything I can judge is on track." : "Nothing is recorded yet for me to judge."}</p>}
              <ul className="space-y-1">
                {attention.map((area) => (
                  <li key={area.key} data-testid={`sekani-area-${area.key}`} data-status={area.status}>
                    <Link href={area.href} className="-mx-2 flex gap-3 rounded-xl px-2 py-2 hover:bg-(--hud-panel) focus-visible:ring-2 focus-visible:ring-(--hud-glow) focus-visible:outline-none">
                      <span aria-hidden className="mt-1.5 size-2 shrink-0 rounded-full" style={{ background: STATUS_COLOR[area.status] }} />
                      <span className="min-w-0"><span className="block text-sm font-medium">{area.label}{area.status === "behind" ? " is behind" : ""}</span><span className="block text-xs text-(--hud-muted)">{area.detail}</span></span>
                    </Link>
                  </li>
                ))}
              </ul>
            </Panel>
          )}
          {pulse?.people && (
            <Panel title="Falling behind">
              {behind.length === 0 && <p className="text-sm">Nobody has an overdue task.</p>}
              <ul className="space-y-3">
                {behind.slice(0, 6).map((person) => (
                  <li key={person.id} data-testid="sekani-person" className="flex items-center justify-between gap-3">
                    <span className="min-w-0"><span className="block truncate text-sm font-medium">{person.name}</span><span className="block text-xs text-(--hud-muted)">{person.overdue} overdue, oldest {person.oldestDays} {person.oldestDays === 1 ? "day" : "days"}. {person.doneThisWeek} done this week</span></span>
                    {pulse.ready && <NudgeButton person={person} busy={sending !== null} onNudge={() => void nudge(person)} />}
                  </li>
                ))}
              </ul>
              {behind.length > 6 && <p className="mt-2 text-xs text-(--hud-muted)">And {behind.length - 6} more.</p>}
            </Panel>
          )}
        </div>

        <div className={cn("space-y-6", canTalk && "xl:col-start-3 xl:row-start-1")}>
          {pulse && (
            <Panel title="Scanner" end={<span className="text-sm" data-testid="sekani-on-track">{pulse.onTrack} of {pulse.judged} on track</span>}>
              <Radar areas={pulse.areas} />
              <ul className="mt-4 grid grid-cols-2 gap-x-3 gap-y-1.5 text-xs">
                {pulse.areas.map((area) => <li key={area.key} title={area.detail} className="flex items-center gap-2"><span aria-hidden className="size-2 shrink-0 rounded-full" style={{ background: STATUS_COLOR[area.status] }} />{area.label}<span className="sr-only">: {area.detail}</span></li>)}
              </ul>
              <div className="mt-3 flex items-center justify-between gap-2 text-xs text-(--hud-muted)">
                <span>{!pulse.monitor.enabled ? "Scheduled checks are off for everyone" : pulse.monitor.next && `Next check ${weekday(pulse.monitor.next.day)} ${pulse.monitor.next.time}, ${pulse.monitor.next.label.toLowerCase()}`}</span>
                {pulse.monitor.canManage && <CheckTimes monitor={pulse.monitor} onSaved={load} className={small} />}
              </div>
            </Panel>
          )}
          <Panel title="Voice"><Frequency meter={voice.meter} active={!paused && (phase === "speaking" || phase === "listening")} /></Panel>
          <Panel title="Transcript">
            <div ref={transcript} tabIndex={0} role="log" aria-label="Transcript" data-testid="sekani-transcript" className="max-h-72 space-y-3.5 overflow-y-auto pr-1 text-sm focus-visible:ring-2 focus-visible:ring-(--hud-glow) focus-visible:outline-none">
              {voice.turns.length === 0 && <p className="text-(--hud-muted)">What we say appears here.</p>}
              {voice.turns.map((turn) => (
                <div key={turn.key} className="sekani-rise" data-role={turn.role}>
                  <p className="text-xs text-(--hud-muted)">{turn.role === "you" ? "You" : "Sekani"}, {time(turn.at)}</p>
                  <p className={cn("break-words whitespace-pre-wrap", turn.role === "you" && "text-(--hud-muted)")}>{turn.text}</p>
                  {turn.calls.length > 0 && <div className="text-card-foreground [&_li]:bg-card"><ToolCallList calls={turn.calls} onChanged={voice.updateCall} /></div>}
                </div>
              ))}
            </div>
          </Panel>
        </div>
      </div>
    </div>
  );
}

/** Two presses, because it goes to someone else. */
function NudgeButton({ person, busy, onNudge }: { person: Person; busy: boolean; onNudge: () => void }) {
  const [sure, setSure] = useState(false);
  useEffect(() => {
    if (!sure) return;
    const timer = setTimeout(() => setSure(false), 5000);
    return () => clearTimeout(timer);
  }, [sure]);
  if (person.messagedToday) return <span className="shrink-0 text-xs text-(--hud-muted)">Messaged today</span>;
  return (
    <button type="button" className={cn(small, "shrink-0", sure && "bg-(--hud-glow) text-(--hud-bg) hover:bg-(--hud-glow)/85")} disabled={busy} aria-label={sure ? `Send ${person.name} the message` : `Call out ${person.name}`} onClick={() => { if (sure) onNudge(); setSure(!sure); }}>
      {sure ? "Send it" : "Call out"}
    </button>
  );
}
