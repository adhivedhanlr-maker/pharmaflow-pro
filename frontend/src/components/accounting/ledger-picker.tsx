"use client";

import { useEffect, useState } from "react";
import { Check, ChevronsUpDown } from "lucide-react";
import { useAuth } from "@/context/auth-context";
import { KIND_LABELS, Ledger, accountingFetch } from "@/lib/accounting-api";
import { Button } from "@/components/ui/button";
import { Command, CommandEmpty, CommandInput, CommandItem, CommandList } from "@/components/ui/command";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { cn } from "@/lib/utils";

export interface PickedLedger {
    id: string;
    name: string;
}

interface Props {
    value: PickedLedger | null;
    onChange: (ledger: PickedLedger) => void;
    placeholder?: string;
    id?: string;
    className?: string;
    /** Only show ledgers of this kind, e.g. "BANK". */
    kind?: string;
}

/** Searchable ledger dropdown. Searches the server as you type (active ledgers only). */
export function LedgerPicker({ value, onChange, placeholder = "Choose ledger…", id, className, kind }: Props) {
    const { token } = useAuth();
    const [open, setOpen] = useState(false);
    const [query, setQuery] = useState("");
    const [results, setResults] = useState<Ledger[]>([]);
    const [loading, setLoading] = useState(false);
    const [error, setError] = useState<string | null>(null);

    useEffect(() => {
        if (!open || !token) return;
        let cancelled = false;
        const t = setTimeout(async () => {
            setLoading(true);
            setError(null);
            try {
                const params = new URLSearchParams({ take: "30" });
                if (query.trim()) params.set("search", query.trim());
                if (kind) params.set("kind", kind);
                const data = await accountingFetch<{ items: Ledger[] }>(token, `/ledgers?${params}`);
                if (!cancelled) setResults(data?.items ?? []);
            } catch (e) {
                if (!cancelled) {
                    setResults([]);
                    setError((e as Error).message);
                }
            } finally {
                if (!cancelled) setLoading(false);
            }
        }, 250);
        return () => {
            cancelled = true;
            clearTimeout(t);
        };
    }, [open, query, token, kind]);

    return (
        <Popover open={open} onOpenChange={setOpen}>
            <PopoverTrigger asChild>
                <Button
                    id={id}
                    type="button"
                    variant="outline"
                    role="combobox"
                    aria-expanded={open}
                    className={cn("w-full justify-between font-normal", !value && "text-slate-400", className)}
                >
                    <span className="truncate">{value?.name ?? placeholder}</span>
                    <ChevronsUpDown className="ml-2 h-4 w-4 shrink-0 opacity-50" />
                </Button>
            </PopoverTrigger>
            <PopoverContent className="w-[min(24rem,90vw)] p-0" align="start">
                <Command shouldFilter={false}>
                    <CommandInput placeholder="Type to search ledgers…" value={query} onValueChange={setQuery} />
                    <CommandList>
                        <CommandEmpty>{loading ? "Searching…" : error ?? "No ledger found."}</CommandEmpty>
                        {results.map((l) => (
                            <CommandItem
                                key={l.id}
                                value={l.id}
                                onSelect={() => {
                                    onChange({ id: l.id, name: l.name });
                                    setOpen(false);
                                    setQuery("");
                                }}
                            >
                                <Check className={cn("mr-2 h-4 w-4", value?.id === l.id ? "opacity-100" : "opacity-0")} />
                                <div className="min-w-0 flex-1">
                                    <div className="truncate">{l.name}</div>
                                    <div className="truncate text-xs text-slate-400">
                                        {l.group?.name}{l.kind !== "GENERAL" ? ` · ${KIND_LABELS[l.kind]}` : ""}
                                    </div>
                                </div>
                            </CommandItem>
                        ))}
                    </CommandList>
                </Command>
            </PopoverContent>
        </Popover>
    );
}
