"use client";

import { ArrowLeft, Camera, Check, CheckCheck, FileText, Image as ImageIcon, Loader2, MessagesSquare, Mic, Paperclip, SendHorizontal, Smile, Trash2, X } from "lucide-react";
import { usePathname } from "next/navigation";
import { useEffect, useId, useRef, useState, type ChangeEvent, type FormEvent, type KeyboardEvent, type ReactNode } from "react";
import { Alert } from "@/components/forms";
import { Button } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Textarea } from "@/components/ui/textarea";
import { api } from "@/lib/client/api";
import { cn } from "@/lib/utils";
import { SekaniCheckIn } from "./sekani-check-in";
import { SekaniMark } from "./sekani-mark";
import { ToolCallList } from "./tool-call-list";
import type { AgentsResponse, RunResult, ToolCall } from "./types";
import { useDictation } from "./use-dictation";

type Turn = { key: string; role: "you" | "agent"; text: string; at: Date; file?: string; agentName?: string; calls?: ToolCall[] };

const LIMIT = 4000;
const EMOJI = ["😀", "😂", "😊", "😍", "🤔", "😎", "😢", "😅", "👍", "👏", "🙏", "💪", "🎉", "🔥", "✅", "❗", "📈", "💰", "📅", "📌", "📞", "📧", "🚀", "❤️"];
/** Shown so the menu is familiar, but agents take text only until the server can accept these. */
const NOT_CONNECTED = [{ icon: ImageIcon, label: "Photos and videos" }, { icon: Camera, label: "Camera" }, { icon: FileText, label: "Document" }];

const clock = (date: Date) => date.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" });
const bubble = "w-fit max-w-full rounded-2xl px-3 py-1.5 text-sm shadow-xs";
const round = "shrink-0 rounded-full text-muted-foreground";

export type RosterAgent = { key: string; name: string; description: string };
/** A message filled in by a button elsewhere on the page. The person still presses Send. */
export type Draft = { message: string; agentKey?: string };

type Props = {
  initialAgent?: string;
  /** Shows the list of chats beside the conversation on wide screens. */
  contacts?: boolean;
  headerEnd?: ReactNode;
  /** The agents to offer, when a page has its own set. Those the server has not enabled show as not connected. */
  roster?: RosterAgent[];
  banner?: ReactNode;
  intro?: ReactNode;
  draft?: Draft | null;
};

/** A conversation with one agent. Every reply comes from the server, so a failure shows as a failure and never as an answer. */
export function AgentChat({ initialAgent = "guide", contacts = false, headerEnd, roster, banner, intro, draft }: Props) {
  const id = useId();
  const pathname = usePathname();
  const [data, setData] = useState<AgentsResponse | null>(null);
  const [agentKey, setAgentKey] = useState(initialAgent);
  const [turns, setTurns] = useState<Turn[]>([]);
  const [conversationId, setConversationId] = useState<string | undefined>();
  const [message, setMessage] = useState("");
  const [file, setFile] = useState<{ name: string; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [picking, setPicking] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const box = useRef<HTMLTextAreaElement>(null);
  const [error, setError] = useState<string | null>(null);
  const end = useRef<HTMLDivElement>(null);
  const picker = useRef<HTMLInputElement>(null);
  const voice = useDictation((text) => setMessage((current) => [current, text].filter(Boolean).join(" ")), setError);

  useEffect(() => {
    let live = true;
    api<AgentsResponse>("/api/v1/agents").then((result) => {
      if (!live) return;
      setData(result);
      // Before the Guide is seeded, or if an admin turns it off, start on the first agent that is on. A page with its own set keeps its default.
      if (!roster) setAgentKey((current) => (result.agents.some((item) => item.key === current && item.enabled) ? current : result.agents.find((item) => item.enabled)?.key ?? current));
    }).catch((err) => { if (live) setError(err instanceof Error ? err.message : "The agents could not be loaded"); });
    return () => { live = false; };
  // The set of agents a page offers does not change while it is open.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  useEffect(() => { end.current?.scrollIntoView?.({ block: "nearest" }); }, [turns.length, busy]);

  const isOn = (key: string) => !!data?.agents.some((item) => item.key === key && item.enabled);
  const offered = (roster ?? data?.agents.filter((item) => item.enabled) ?? []).map((item) => ({ ...item, on: isOn(item.key) }));
  const agent = offered.find((item) => item.key === agentKey);
  // Each agent runs on one provider, and needs that provider's key.
  const onClaude = !!data?.agents.find((item) => item.key === agentKey)?.model.startsWith("claude-");
  const configured = !!data && (onClaude ? data.claudeConfigured : data.openAiConfigured);
  const off = data !== null && !configured;
  const ready = configured && isOn(agentKey);

  function choose(key: string) {
    setPicking(false);
    setNote(null);
    if (key === agentKey) return;
    setAgentKey(key);
    setConversationId(undefined);
    setTurns([]);
    setError(null);
  }

  // Waits for the agent list, so a draft for an agent that is not connected goes to the default one and says so.
  useEffect(() => {
    if (!draft || !data) return;
    const wanted = offered.find((item) => item.key === draft.agentKey);
    choose(wanted?.on ? wanted.key : initialAgent);
    if (wanted && !wanted.on) setNote(`${wanted.name} is not connected yet, so ${offered.find((item) => item.key === initialAgent)?.name ?? "Sekani"} will take this.`);
    setMessage(draft.message);
    setTimeout(() => box.current?.focus(), 50);
    // Only a new draft or the arriving agent list should run this.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [draft, data]);

  const list = (
    <ul className="min-h-0 flex-1 overflow-y-auto bg-card" aria-label="Agents">
      {offered.map((item) => (
        <li key={item.key}>
          <button type="button" aria-label={item.name} aria-pressed={item.key === agentKey} disabled={!item.on} onClick={() => choose(item.key)} className={cn("flex w-full items-center gap-3 px-3 py-2.5 text-left hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none focus-visible:ring-inset disabled:opacity-50", item.key === agentKey && "bg-muted")}>
            <SekaniMark className="size-11" />
            <span className="min-w-0 flex-1 border-b pb-2.5">
              <span className="block truncate text-sm font-medium">{item.name}</span>
              <span className="block truncate text-xs text-muted-foreground">{item.on ? item.description : "Not connected yet"}</span>
            </span>
          </button>
        </li>
      ))}
    </ul>
  );

  async function send(event?: FormEvent, override?: string) {
    event?.preventDefault();
    const text = (override ?? message).trim();
    const attached = override ? null : file;
    if ((!text && !attached) || busy) return;
    const full = attached ? `${text}\n\nAttached file "${attached.name}":\n${attached.text}`.trim() : text;
    if (full.length > LIMIT) return setError(`The message and file together can be ${LIMIT} characters at most.`);
    if (!ready) return;
    setBusy(true);
    setError(null);
    setNote(null);
    setMessage("");
    setFile(null);
    setTurns((current) => [...current, { key: `you-${current.length}`, role: "you", text, file: attached?.name, at: new Date() }]);
    try {
      const run = await api<RunResult>(`/api/v1/agents/${agentKey}/runs`, { method: "POST", body: { message: full, conversationId, page: pathname || undefined } });
      setConversationId(run.conversationId);
      setTurns((current) => [...current, { key: run.id, role: "agent", agentName: run.agent.name, text: run.output ?? run.error ?? "", calls: run.toolCalls, at: new Date() }]);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Something went wrong");
    } finally {
      setBusy(false);
    }
  }

  async function attach(event: ChangeEvent<HTMLInputElement>) {
    const chosen = event.target.files?.[0];
    event.target.value = "";
    if (!chosen) return;
    setError(null);
    if (chosen.size > LIMIT * 4) return setError(`That file is too long. Text files up to ${LIMIT} characters can be attached.`);
    const text = await chosen.text();
    if (text.length > LIMIT - 100) return setError(`That file is too long. Text files up to ${LIMIT} characters can be attached.`);
    setFile({ name: chosen.name, text });
  }

  function onKeyDown(event: KeyboardEvent<HTMLTextAreaElement>) {
    if (event.key === "Enter" && !event.shiftKey) {
      event.preventDefault();
      void send();
    }
  }

  const typing = !!message.trim() || !!file;

  return (
    <div className="flex min-h-0 flex-1" data-testid="agent-chat">
      {contacts && (
        <div className="hidden w-72 shrink-0 flex-col border-r bg-card md:flex">
          <h2 className="border-b bg-muted px-4 py-[1.1rem] text-base font-semibold">Chats</h2>
          {list}
        </div>
      )}

      <div className="flex min-h-0 min-w-0 flex-1 flex-col">
        <div className="flex items-center gap-3 border-b bg-muted px-3 py-2">
          <SekaniMark className="size-10" />
          <div className="min-w-0 flex-1">
            <p className="text-sm font-semibold">Sekani</p>
            <label htmlFor={`${id}-agent`} className="sr-only">Agent</label>
            <select id={`${id}-agent`} value={agentKey} title={agent?.description} onChange={(event) => choose(event.target.value)} className="-ml-1 max-w-full rounded bg-transparent text-xs text-muted-foreground">
              {offered.map((item) => <option key={item.key} value={item.key} disabled={!item.on}>{item.name}{item.on ? "" : " (not connected yet)"}</option>)}
              {offered.length === 0 && <option value={agentKey}>Loading...</option>}
            </select>
          </div>
          <Button type="button" variant="ghost" size="icon" className={cn("rounded-full", contacts && "md:hidden")} aria-label={picking ? "Back to the chat" : "Choose an agent"} aria-expanded={picking} onClick={() => setPicking(!picking)}>
            {picking ? <ArrowLeft className="size-5" /> : <MessagesSquare className="size-5" />}
          </Button>
          {headerEnd}
        </div>
        {banner}

        {picking ? list : (
        <>
        {off && <div className="p-3 pb-0"><Alert>{onClaude ? "ANTHROPIC_API_KEY is not set, so your marketing agents are off. Add it in Admin → Integrations." : "OPENAI_API_KEY is not set, so Sekani is off. Add it on the server to turn it on."}</Alert></div>}

        <div className="chat-wall min-h-32 flex-1 space-y-2 overflow-y-auto p-3 sm:px-5" aria-live="polite" data-testid="agent-turns">
          {turns.length === 0 && !busy && (intro ? <div className="mr-8"><div className={cn(bubble, "rounded-tl-sm bg-(--chat-in)")}>{intro}</div></div> : <SekaniCheckIn onSuggest={(text) => void send(undefined, text)} disabled={busy || !ready} />)}
          {turns.map((turn, index) => turn.role === "you" ? (
            <div key={turn.key} data-testid="turn-you" className="ml-10 flex justify-end">
              <div className={cn(bubble, "rounded-tr-sm bg-(--chat-out)")}>
                {turn.file && <p className="mb-1 flex items-center gap-2 rounded-lg bg-card/70 px-2 py-1.5 text-xs font-medium"><FileText className="size-4" /> {turn.file}</p>}
                {turn.text && <p className="whitespace-pre-wrap">{turn.text}</p>}
                <p className="flex items-center justify-end gap-1 text-[10px] text-muted-foreground">
                  {clock(turn.at)}
                  {index < turns.length - 1 ? <CheckCheck aria-label="Answered" className="size-3.5 text-(--chat-action)" /> : <Check aria-label="Sent" className="size-3.5" />}
                </p>
              </div>
            </div>
          ) : (
            <div key={turn.key} data-testid="turn-agent" className="mr-8">
              <div className={cn(bubble, "rounded-tl-sm bg-(--chat-in)")}>
                <p className="text-xs font-semibold text-(--chat-action)">{turn.agentName}</p>
                <p className="whitespace-pre-wrap">{turn.text}</p>
                <p className="text-right text-[10px] text-muted-foreground">{clock(turn.at)}</p>
              </div>
              {turn.calls && (
                <div className="max-w-md [&_li]:bg-card">
                  <ToolCallList
                    calls={turn.calls}
                    onChanged={(callId, status, callError) => setTurns((current) => current.map((item) => item.key === turn.key ? { ...item, calls: item.calls?.map((call) => call.id === callId ? { ...call, status, error: callError } : call) } : item))}
                  />
                </div>
              )}
            </div>
          ))}
          {busy && <p className={cn(bubble, "rounded-tl-sm bg-(--chat-in) text-muted-foreground")} role="status">Working on it...</p>}
          <div ref={end} />
        </div>

        <div className="space-y-2 bg-muted p-2">
          {error && <Alert>{error}</Alert>}
          {note && <p className="px-2 text-xs text-muted-foreground">{note}</p>}
          {file && (
            <div className="flex items-center gap-2 rounded-2xl bg-card px-3 py-2 text-sm">
              <FileText className="size-4 text-(--chat-action)" />
              <span className="min-w-0 flex-1 truncate">{file.name}</span>
              <Button type="button" size="icon" variant="ghost" className="size-7 rounded-full" aria-label="Remove attachment" onClick={() => setFile(null)}><X className="size-4" /></Button>
            </div>
          )}
          <form onSubmit={send} className="flex items-end gap-2">
            {voice.state === "recording" ? (
              <div className="flex h-11 flex-1 items-center gap-3 rounded-3xl bg-card px-2">
                <Button type="button" size="icon" variant="ghost" className="rounded-full text-destructive" aria-label="Cancel recording" onClick={() => voice.stop(false)}><Trash2 className="size-4" /></Button>
                <span aria-hidden className="size-2.5 rounded-full bg-destructive motion-safe:animate-pulse" />
                <span role="status" className="text-sm">Recording 0:{String(voice.seconds).padStart(2, "0")}</span>
              </div>
            ) : (
              <div className="flex min-w-0 flex-1 items-end gap-0.5 rounded-3xl bg-card px-1 py-1 focus-within:ring-2 focus-within:ring-ring/50">
                <Popover>
                  <PopoverTrigger asChild><Button type="button" size="icon" variant="ghost" className={round} aria-label="Add an emoji" disabled={off}><Smile className="size-5" /></Button></PopoverTrigger>
                  <PopoverContent side="top" align="start" className="grid w-64 grid-cols-6 gap-1 rounded-2xl p-2">
                    {EMOJI.map((emoji) => <button key={emoji} type="button" className="rounded-lg p-1 text-xl hover:bg-muted" onClick={() => setMessage((current) => current + emoji)}>{emoji}</button>)}
                  </PopoverContent>
                </Popover>
                <Textarea ref={box} aria-label="Message to Sekani" value={message} maxLength={LIMIT} rows={1} placeholder="Type a message" className="max-h-32 min-h-9 min-w-0 resize-none border-0 bg-transparent px-1 py-2 shadow-none focus-visible:ring-0 disabled:bg-transparent dark:bg-transparent" onChange={(event) => setMessage(event.target.value)} onKeyDown={onKeyDown} disabled={off} />
                <input ref={picker} type="file" accept=".txt,.md,.csv,text/plain,text/markdown,text/csv" className="hidden" onChange={attach} data-testid="chat-file" />
                <DropdownMenu>
                  <DropdownMenuTrigger asChild><Button type="button" size="icon" variant="ghost" className={round} aria-label="Attach" disabled={off}><Paperclip className="size-5" /></Button></DropdownMenuTrigger>
                  <DropdownMenuContent side="top" align="end" className="w-60 rounded-2xl p-2">
                    <DropdownMenuItem className="gap-3 rounded-xl p-2" onSelect={() => picker.current?.click()}>
                      <span className="flex size-9 items-center justify-center rounded-full bg-tone-2 text-tone-2-text"><FileText className="size-4" /></span>
                      <span><span className="block">Text file</span><span className="block text-xs text-muted-foreground">.txt, .md or .csv</span></span>
                    </DropdownMenuItem>
                    {NOT_CONNECTED.map((item) => (
                      <DropdownMenuItem key={item.label} disabled className="gap-3 rounded-xl p-2">
                        <span className="flex size-9 items-center justify-center rounded-full bg-muted"><item.icon className="size-4" /></span>
                        <span><span className="block">{item.label}</span><span className="block text-xs">Not connected yet</span></span>
                      </DropdownMenuItem>
                    ))}
                  </DropdownMenuContent>
                </DropdownMenu>
              </div>
            )}
            {voice.state === "recording" || typing ? (
              <Button type={voice.state === "recording" ? "button" : "submit"} size="icon" aria-label={voice.state === "recording" ? "Finish recording" : "Send"} className="size-11 shrink-0 rounded-full bg-(--chat-action) text-white hover:bg-(--chat-action)/90" disabled={voice.state !== "recording" && (busy || !ready)} onClick={voice.state === "recording" ? () => voice.stop(true) : undefined}>
                <SendHorizontal className="size-5" />
              </Button>
            ) : (
              <Button type="button" size="icon" aria-label="Record a voice message" className="size-11 shrink-0 rounded-full bg-(--chat-action) text-white hover:bg-(--chat-action)/90" disabled={!ready || !data?.openAiConfigured || voice.state === "writing"} onClick={() => void voice.start()}>
                {voice.state === "writing" ? <Loader2 className="size-5 animate-spin" /> : <Mic className="size-5" />}
              </Button>
            )}
          </form>
        </div>
        </>
        )}
      </div>
    </div>
  );
}
