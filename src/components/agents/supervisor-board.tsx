"use client";

import { Bot, CalendarCheck, FileText, Lightbulb, PenLine, Search, Target, type LucideIcon } from "lucide-react";
import Image from "next/image";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import type { Board, BoardAgent, BoardStatus } from "@services/team-board";
import { AskButton } from "@/components/agents/ask-button";
import { api } from "@/lib/client/api";
import { cn } from "@/lib/utils";

export type SupervisorAgent = { key: string; name: string; does: string; tasks: string[]; work: { title: string; note: string; href?: string }[] };

const ICONS: LucideIcon[] = [Search, Target, PenLine, Lightbulb, CalendarCheck];
const COLOURS = [1, 2, 3, 4, 5].map((n) => `var(--agent-${n})`);
const STATUS: Record<BoardStatus, { label: string; style: string }> = {
  working: { label: "Working", style: "bg-working text-working-foreground" },
  "needs-you": { label: "Needs you", style: "bg-waiting text-waiting-foreground" },
  ready: { label: "Ready", style: "bg-muted text-muted-foreground" },
  paused: { label: "Paused", style: "bg-waiting text-waiting-foreground" },
  off: { label: "Not connected", style: "bg-muted text-muted-foreground" },
};
const REFRESH_MS = 15_000;

export function SupervisorBoard({ title, subtitle, team, board, agents, about, inFlightLabel, canAsk, canPause }: {
  title: string; subtitle: string; team: "marketing" | "fundraising"; board: Board; agents: SupervisorAgent[];
  /** Added to a task so the agent knows what it is about. */
  about: string; inFlightLabel: string; canAsk: boolean; canPause: boolean;
}) {
  const router = useRouter();
  const [selected, setSelected] = useState(agents[0].key);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Keeps the board current while someone is looking at it.
  useEffect(() => {
    const timer = setInterval(() => { if (document.visibilityState === "visible") router.refresh(); }, REFRESH_MS);
    return () => clearInterval(timer);
  }, [router]);

  async function setMode(paused: boolean, autopilot?: boolean) {
    setBusy(true);
    setError(null);
    try {
      await api(`/api/v1/agent-teams/${team}`, { method: "PUT", body: { paused, autopilot } });
      router.refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Something went wrong");
    } finally {
      setBusy(false);
    }
  }

  const rows = agents.map((agent, index) => ({ ...agent, index, live: board.agents.find((a) => a.key === agent.key)! }));
  const split = Math.ceil(rows.length / 2);
  const columns = [rows.slice(0, split), rows.slice(split)];
  const active = rows.find((row) => row.key === selected)!;

  const card = (row: (typeof rows)[number]) => <AgentCard key={row.key} row={row} selected={selected === row.key} onSelect={() => setSelected(row.key)} />;
  const lines = (column: typeof rows, side: "left" | "right") => (
    <svg aria-hidden viewBox="0 0 100 100" preserveAspectRatio="none" className="hidden h-full w-full @4xl:block">
      {column.map((row, i) => {
        const y = ((i + 0.5) / column.length) * 100;
        const d = side === "left" ? `M0 ${y} C50 ${y} 50 50 100 50` : `M100 ${y} C50 ${y} 50 50 0 50`;
        return <path key={row.key} d={d} fill="none" stroke={COLOURS[row.index % COLOURS.length]} strokeWidth={selected === row.key ? 2 : 1.5} strokeDasharray={selected === row.key ? undefined : "2 5"} vectorEffect="non-scaling-stroke" />;
      })}
    </svg>
  );

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h1 className="text-2xl font-semibold">{title}</h1>
          <p className="text-sm text-muted-foreground">{subtitle}</p>
        </div>
        <div className="flex flex-col items-end gap-1">
          <div role="group" aria-label="How the team works" className="flex flex-wrap gap-1 rounded-full border bg-card p-1 text-xs font-semibold tracking-wide uppercase">
            <button type="button" aria-pressed={!board.paused && !!board.autopilot} disabled={busy || !canPause || board.autopilot === null}
              title={board.autopilot === null ? "This team has nothing that starts on its own yet" : "The Scout searches every week. Nothing is pursued or sent without you"}
              onClick={() => setMode(false, true)} className={cn("rounded-full px-3 py-1.5 uppercase", board.autopilot === null && "text-muted-foreground opacity-50", !board.paused && board.autopilot && "bg-supervisor text-supervisor-foreground")}>Autopilot</button>
            <button type="button" aria-pressed={!board.paused && !board.autopilot} disabled={busy || !canPause} onClick={() => setMode(false, board.autopilot === null ? undefined : false)} className={cn("rounded-full px-3 py-1.5 uppercase", !board.paused && !board.autopilot && "bg-supervisor text-supervisor-foreground")}>Ask before sending</button>
            <button type="button" aria-pressed={board.paused} disabled={busy || !canPause} onClick={() => !board.paused && setMode(true)} className={cn("rounded-full px-3 py-1.5 uppercase", board.paused && "bg-destructive text-primary-foreground")}>Pause all</button>
          </div>
          {error && <p role="alert" className="text-xs text-destructive">{error}</p>}
        </div>
      </div>

      {!board.connected && <p className="rounded-lg border bg-card px-4 py-2 text-sm text-muted-foreground">These agents run on Claude and are not connected yet. Add the Anthropic key in Admin → Integrations to set them working.</p>}

      {/* Sized by the room it has, not the window: the sidebar and the chat panel both take some. */}
      <div className="@container">
      <section aria-label="Agents" className="grid gap-3 @4xl:grid-cols-[minmax(0,1fr)_2rem_minmax(14rem,19rem)_2rem_minmax(0,1fr)] @4xl:gap-0">
        <div className="order-2 grid auto-rows-fr gap-3 @4xl:order-none">{columns[0].map(card)}</div>
        {lines(columns[0], "left")}
        <div className="order-1 flex flex-col items-center justify-center gap-3 self-center rounded-[18px] bg-supervisor p-5 text-center text-supervisor-foreground @4xl:order-none">
          <div className="flex w-full items-center justify-between gap-2">
            <h2 className="text-lg font-semibold">Supervisor</h2>
            <span className="rounded-full bg-supervisor-live px-2.5 py-0.5 text-xs font-bold text-supervisor-live-foreground">{board.paused ? "Paused" : board.connected ? "Live" : "Offline"}</span>
          </div>
          <div aria-hidden className="relative my-2 flex size-28 items-center justify-center rounded-full border-2 border-dotted border-supervisor-live">
            <span className={cn("flex size-16 items-center justify-center rounded-full bg-supervisor-live text-supervisor-live-foreground", board.stats.working > 0 && "motion-safe:animate-pulse")}><Image src="/brand/lion-head.png" alt="" width={48} height={48} /></span>
          </div>
          <p className="text-sm font-semibold">{board.stats.working} of {agents.length} agents working</p>
          <dl className="grid w-full grid-cols-3 gap-2">
            <Stat label="Saved this week" value={board.stats.saved} />
            <Stat label={inFlightLabel} value={board.stats.inFlight} />
            <Stat label="Need you" value={board.stats.needsYou} />
          </dl>
        </div>
        {lines(columns[1], "right")}
        <div className="order-3 grid auto-rows-fr gap-3 @4xl:order-none">{columns[1].map(card)}</div>
      </section>
      </div>

      <section aria-label={`${active.name} details`} className="grid gap-6 rounded-[18px] border bg-card p-5 md:grid-cols-2">
        <div>
          <h2 className="mb-2 text-sm font-semibold">{active.name}: work so far</h2>
          {active.work.length === 0 ? <p className="text-sm text-muted-foreground">Nothing saved yet.</p> : (
            <ul className="divide-y text-sm">
              {active.work.map((entry, index) => <li key={index} className="flex items-center justify-between gap-2 py-2"><span className="flex min-w-0 items-center gap-2"><FileText className="size-4 shrink-0" />{entry.href ? <Link href={entry.href} className="truncate underline">{entry.title}</Link> : <span className="truncate">{entry.title}</span>}</span><span className="shrink-0 text-xs text-muted-foreground">{entry.note}</span></li>)}
            </ul>
          )}
        </div>
        <div>
          <h2 className="mb-2 text-sm font-semibold">Give it a task</h2>
          {!canAsk ? <p className="text-sm text-muted-foreground">Your role cannot ask agents.</p> : (
            <div className="space-y-2">
              {active.tasks.map((task) => <AskButton key={task} agentKey={active.key} message={`${task}${about}.`} className="h-auto w-full justify-start py-2 text-left whitespace-normal">{task}</AskButton>)}
            </div>
          )}
        </div>
      </section>
    </div>
  );
}

function Stat({ label, value }: { label: string; value: number }) {
  return (
    <div className="flex flex-col-reverse rounded-xl bg-supervisor-foreground/10 px-1 py-2">
      <dt className="text-[11px] leading-tight opacity-80">{label}</dt>
      <dd className="text-2xl font-semibold">{value}</dd>
    </div>
  );
}

function AgentCard({ row, selected, onSelect }: { row: SupervisorAgent & { index: number; live: BoardAgent }; selected: boolean; onSelect: () => void }) {
  const Icon = ICONS[row.index % ICONS.length] ?? Bot;
  const { status, activity, queue, done } = row.live;
  const progress = done + queue === 0 ? 0 : Math.round((done / (done + queue)) * 100);
  return (
    <button type="button" aria-pressed={selected} onClick={onSelect} className={cn("flex flex-col gap-2 rounded-[18px] border bg-card p-4 text-left focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none", selected && "border-supervisor-live bg-supervisor-live/15")}>
      <span className="flex flex-wrap items-center justify-between gap-2">
        <span className="flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-semibold text-primary-foreground" style={{ background: COLOURS[row.index % COLOURS.length] }}><Icon className="size-3.5" />{row.name}</span>
        <span className={cn("rounded-full px-2 py-0.5 text-xs font-semibold", STATUS[status].style)}>{STATUS[status].label}</span>
      </span>
      <span className="line-clamp-2 min-h-10 text-sm">{activity}</span>
      <span className="block h-1.5 overflow-hidden rounded-full bg-muted"><span className="block h-full rounded-full" style={{ width: `${progress}%`, background: COLOURS[row.index % COLOURS.length] }} /></span>
      <span className="flex justify-between gap-2 text-xs text-muted-foreground"><span>{queue} in queue</span><span>{done} done today</span></span>
    </button>
  );
}
