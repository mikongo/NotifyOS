"use client";

import { useRouter } from "next/navigation";
import { useEffect, useMemo, useRef, useState } from "react";
import { Command as CommandPrimitive } from "cmdk";
import { Search } from "@/components/icons";
import { Button } from "@/components/ui/button";
import { Command, CommandEmpty, CommandGroup, CommandItem, CommandList } from "@/components/ui/command";
import { api } from "@/lib/client/api";
import { NAV_ITEMS } from "@/lib/navigation";

type Result = { type: string; id: string; title: string; subtitle?: string; href: string };

export function GlobalSearch({ visibleKeys }: { visibleKeys: string[] }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<Result[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [searching, setSearching] = useState(false);
  const box = useRef<HTMLDivElement>(null);

  // Clicking anywhere else folds the search away again.
  useEffect(() => {
    if (!open) return;
    const onPointerDown = (event: PointerEvent) => { if (!box.current?.contains(event.target as Node)) setOpen(false); };
    window.addEventListener("pointerdown", onPointerDown);
    return () => window.removeEventListener("pointerdown", onPointerDown);
  }, [open]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key.toLowerCase() === "k" && (event.metaKey || event.ctrlKey)) {
        event.preventDefault();
        setOpen((current) => !current);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  useEffect(() => {
    const q = query.trim();
    setError(null);
    if (q.length < 2) {
      setResults([]);
      setSearching(false);
      return;
    }
    setSearching(true);
    let cancelled = false;
    const timer = setTimeout(async () => {
      try {
        const found = await api<Result[]>(`/api/v1/search?q=${encodeURIComponent(q)}`);
        if (!cancelled) setResults(found);
      } catch (err) {
        if (!cancelled) {
          setResults([]);
          setError(err instanceof Error ? err.message : "Search failed");
        }
      } finally {
        if (!cancelled) setSearching(false);
      }
    }, 250);
    return () => { cancelled = true; clearTimeout(timer); };
  }, [query]);

  const modules = useMemo(() => {
    const q = query.trim().toLowerCase();
    return NAV_ITEMS.filter((item) => visibleKeys.includes(item.key) && (!q || item.label.toLowerCase().includes(q)));
  }, [query, visibleKeys]);

  function go(href: string) {
    setOpen(false);
    setQuery("");
    router.push(href);
  }

  if (!open) {
    return (
      <Button variant="outline" size="icon" className="rounded-full bg-card" aria-label="Search" title="Search (Ctrl K)" onClick={() => setOpen(true)}>
        <Search className="size-4" />
      </Button>
    );
  }
  return (
    <div ref={box} className="relative motion-safe:animate-in motion-safe:fade-in motion-safe:slide-in-from-right-8">
      {/* Results are already filtered: modules below, records on the server. */}
      <Command shouldFilter={false} label="Search Notify OS" className="h-auto w-[min(22rem,calc(100vw-10rem))] overflow-visible bg-transparent p-0"
        onKeyDown={(event) => { if (event.key === "Escape") setOpen(false); }}>
        <div className="flex h-9 items-center gap-2 rounded-full border border-ring bg-card px-3 shadow-sm">
          <Search className="size-4 shrink-0 text-muted-foreground" />
          <CommandPrimitive.Input autoFocus value={query} onValueChange={setQuery} placeholder="Search modules and records..." className="w-full min-w-0 bg-transparent text-sm outline-none" />
        </div>
        <CommandList className="fixed inset-x-3 top-14 z-40 max-h-80 sm:absolute sm:inset-x-auto sm:top-full sm:right-0 sm:mt-2 sm:w-[22rem] rounded-2xl border bg-popover p-1 text-popover-foreground shadow-xl">
          {error && <p role="alert" className="p-3 text-sm text-destructive">{error}</p>}
          {!error && !searching && modules.length === 0 && results.length === 0 && <CommandEmpty>Nothing found.</CommandEmpty>}
          {results.length > 0 && (
            <CommandGroup heading="Records">
              {results.map((result) => (
                <CommandItem key={`${result.type}:${result.id}`} value={`${result.type}:${result.id}`} onSelect={() => go(result.href)}>
                  <span className="truncate">{result.title}</span>
                  <span className="ml-auto truncate text-xs text-muted-foreground">{result.type}{result.subtitle && result.subtitle !== result.title ? ` · ${result.subtitle}` : ""}</span>
                </CommandItem>
              ))}
            </CommandGroup>
          )}
          {modules.length > 0 && (
            <CommandGroup heading="Modules">
              {modules.map((item) => (
                <CommandItem key={item.key} value={`module:${item.key}`} onSelect={() => go(item.href)}>
                  <item.icon />
                  <span>{item.label}</span>
                </CommandItem>
              ))}
            </CommandGroup>
          )}
        </CommandList>
      </Command>
    </div>
  );
}
