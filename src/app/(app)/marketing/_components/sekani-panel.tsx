"use client";

import { PanelRightClose, Paperclip } from "lucide-react";
import { useCallback, useEffect, useId, useRef, useState, useSyncExternalStore, type FormEvent } from "react";
import { SekaniMark } from "@/components/agents/sekani-mark";
import { ToolCallList } from "@/components/agents/tool-call-list";
import type { AgentsResponse, RunResult, ToolCall } from "@/components/agents/types";
import { Alert } from "@/components/forms";
import { Button } from "@/components/ui/button";
import { Sheet, SheetContent, SheetDescription, SheetTitle } from "@/components/ui/sheet";
import { Textarea } from "@/components/ui/textarea";
import { api } from "@/lib/client/api";
import { ATTACHMENTS_CONNECTED, DEFAULT_AGENT_KEY, MARKETING_AGENTS } from "../_data/connections";
import { ASK_EVENT, type AskDetail } from "./sekani-ask";

const STORE = "notify.marketing.sekani";
const WIDE = "(min-width: 80rem)";

function useWide() {
  return useSyncExternalStore(
    (notify) => { const query = window.matchMedia(WIDE); query.addEventListener("change", notify); return () => query.removeEventListener("change", notify); },
    () => window.matchMedia(WIDE).matches,
    () => true,
  );
}

type Turn = { key: string; you: boolean; text: string; agentName?: string; calls?: ToolCall[] };

export function SekaniPanel({ campaignName }: { campaignName: string | null }) {
  const wide = useWide();
  const [docked, setDocked] = useState(true);
  const [overlay, setOverlay] = useState(false);
  const [data, setData] = useState<AgentsResponse | null>(null);
  const [sendTo, setSendTo] = useState("");
  const [message, setMessage] = useState("");
  const [turns, setTurns] = useState<Turn[]>([]);
  const [conversationId, setConversationId] = useState<string | undefined>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const box = useRef<HTMLTextAreaElement>(null);
  const id = useId();

  useEffect(() => {
    try { setDocked(window.localStorage.getItem(STORE) !== "closed"); } catch { /* storage can be blocked */ }
    api<AgentsResponse>("/api/v1/agents").then(setData).catch((err) => setError(err instanceof Error ? err.message : "The agents could not be loaded"));
  }, []);

  const remember = useCallback((open: boolean) => {
    setDocked(open);
    try { window.localStorage.setItem(STORE, open ? "open" : "closed"); } catch { /* storage can be blocked */ }
  }, []);

  const available = useCallback((key: string) => Boolean(data?.agents.some((agent) => agent.key === key && agent.enabled)), [data]);

  useEffect(() => {
    function onAsk(event: Event) {
      const { message: text, agentKey } = (event as CustomEvent<AskDetail>).detail;
      const specialist = MARKETING_AGENTS.find((agent) => agent.key === agentKey);
      const ready = specialist && available(specialist.key);
      setSendTo(ready ? specialist.key : "");
      setNote(specialist && !ready ? `${specialist.name} is not connected yet, so the Marketing agent will take this.` : null);
      setMessage(text);
      if (window.matchMedia(WIDE).matches) remember(true); else setOverlay(true);
      setTimeout(() => box.current?.focus(), 50);
    }
    window.addEventListener(ASK_EVENT, onAsk);
    return () => window.removeEventListener(ASK_EVENT, onAsk);
  }, [available, remember]);

  const connected = Boolean(data?.openAiConfigured) && available(sendTo || DEFAULT_AGENT_KEY);

  async function send(event?: FormEvent) {
    event?.preventDefault();
    const text = message.trim();
    if (!text || busy || !connected) return;
    setBusy(true);
    setError(null);
    setNote(null);
    setMessage("");
    setTurns((current) => [...current, { key: `you-${current.length}`, you: true, text }]);
    try {
      const run = await api<RunResult>(`/api/v1/agents/${sendTo || DEFAULT_AGENT_KEY}/runs`, { method: "POST", body: { message: text, conversationId, page: window.location.pathname } });
      setConversationId(run.conversationId);
      setTurns((current) => [...current, { key: run.id, you: false, agentName: run.agent.name, text: run.output ?? run.error ?? "", calls: run.toolCalls }]);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Something went wrong");
      setMessage(text);
    } finally {
      setBusy(false);
    }
  }

  const body = (
    <div className="flex h-full min-h-0 flex-col bg-background">
      <div className="flex items-center gap-3 border-b bg-card p-4">
        <SekaniMark className="size-9" />
        <div className="min-w-0 flex-1">
          <h2 className="text-sm font-semibold">Sekani</h2>
          <p className="text-xs text-muted-foreground">Your marketing agents</p>
        </div>
        <Button variant="ghost" size="icon" aria-label="Minimise Sekani" onClick={() => (wide ? remember(false) : setOverlay(false))}><PanelRightClose className="size-4" /></Button>
      </div>
      {campaignName && <p className="border-b bg-card px-4 py-2 text-xs text-muted-foreground">Working on <span className="font-semibold text-foreground">{campaignName}</span></p>}

      <div className="min-h-0 flex-1 space-y-4 overflow-y-auto p-4 text-sm" aria-live="polite">
        {data && !data.openAiConfigured && <Alert tone="info">Agents are not connected yet. Add an OpenAI key in Admin, Integrations.</Alert>}
        {turns.length === 0 && <p className="text-muted-foreground">Describe a job, or pick a task on the page.</p>}
        {turns.map((turn) => turn.you
          ? <p key={turn.key} className="ml-6 rounded-xl rounded-br-sm bg-primary px-3.5 py-2 whitespace-pre-wrap text-primary-foreground">{turn.text}</p>
          : (
            <div key={turn.key}>
              <p className="mb-1 text-xs font-semibold text-link">{turn.agentName}</p>
              <p className="whitespace-pre-wrap">{turn.text}</p>
              {turn.calls && <ToolCallList calls={turn.calls} onChanged={(callId, status, callError) => setTurns((current) => current.map((item) => item.key === turn.key ? { ...item, calls: item.calls?.map((call) => call.id === callId ? { ...call, status, error: callError } : call) } : item))} />}
            </div>
          ))}
        {busy && <p role="status" className="text-muted-foreground">Working on it...</p>}
      </div>

      <form onSubmit={send} className="space-y-2 border-t bg-card p-4">
        {error && <Alert>{error}</Alert>}
        {note && <p className="text-xs text-muted-foreground">{note}</p>}
        <div className="flex items-center gap-2">
          <label htmlFor={`${id}-to`} className="shrink-0 text-xs text-muted-foreground">Send to</label>
          <select id={`${id}-to`} value={sendTo} onChange={(event) => { setSendTo(event.target.value); setConversationId(undefined); setNote(null); }} className="h-9 w-full rounded-md border border-input bg-card px-2 text-sm">
            <option value="">Sekani picks the agent</option>
            {MARKETING_AGENTS.map((agent) => <option key={agent.key} value={agent.key} disabled={!available(agent.key)}>{agent.name}{available(agent.key) ? "" : " (not connected yet)"}</option>)}
          </select>
        </div>
        <Textarea ref={box} aria-label="Message to Sekani" value={message} maxLength={4000} rows={3} placeholder="Describe the job, or paste a Drive link to a video" onChange={(event) => setMessage(event.target.value)} />
        <div className="flex items-center justify-between">
          <Button type="button" variant="outline" disabled={!ATTACHMENTS_CONNECTED} title="Attachments are not connected yet" className="gap-1.5"><Paperclip className="size-4" /> Attach file</Button>
          <Button type="submit" className="bg-link text-primary-foreground hover:bg-link/90" disabled={busy || !message.trim() || !connected}>Send</Button>
        </div>
        <p className="text-xs text-muted-foreground">{ATTACHMENTS_CONNECTED ? "" : "Attachments are not connected yet. "}Anything an agent wants to send or spend waits for a person.</p>
      </form>
    </div>
  );

  const opener = (
    <button type="button" onClick={() => (wide ? remember(true) : setOverlay(true))} aria-label="Open Sekani" className="flex flex-col items-center gap-1 rounded-full text-xs focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none">
      <SekaniMark className="size-11" />
      <span>Sekani</span>
    </button>
  );

  if (!wide) {
    return (
      <div data-print-hide>
        <div className="fixed right-4 bottom-20 z-30">{opener}</div>
        <Sheet open={overlay} onOpenChange={setOverlay}>
          <SheetContent className="w-[340px] max-w-full gap-0 p-0 [&>button]:hidden">
            <SheetTitle className="sr-only">Sekani</SheetTitle>
            <SheetDescription className="sr-only">Your marketing agents</SheetDescription>
            {body}
          </SheetContent>
        </Sheet>
      </div>
    );
  }
  return (
    <aside data-print-hide data-sekani={docked ? "open" : "closed"} aria-label="Sekani" className={docked ? "fixed inset-y-0 right-0 z-30 w-[340px] border-l" : "fixed inset-y-0 right-0 z-30 flex w-16 justify-center border-l bg-background pt-2"}>
      {docked ? body : <div>{opener}</div>}
    </aside>
  );
}
