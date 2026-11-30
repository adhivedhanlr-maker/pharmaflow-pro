"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { ArrowDown, ArrowUp, ArrowUpDown, ChevronLeft, ChevronRight, ChevronsLeft, ChevronsRight, Search } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { cn } from "@/lib/utils";

export const PAGE_SIZES = [10, 25, 50, 100] as const;
export type SortDir = "asc" | "desc";

/** Paging info returned by every accounting list endpoint. */
export interface PageInfo {
    total: number;
    page: number;
    pageSize: number;
    pageCount: number;
}

/**
 * State for a server-side table: page, page size (10/25/50/100), sort column + direction, and search.
 * Pass `resetKey` (e.g. JSON of other filters) so the table returns to page 1 when filters change.
 */
export function useServerTable<S extends string>(opts: { defaultSort: S; defaultDir?: SortDir; defaultPageSize?: number; resetKey?: string }) {
    const [pageSize, setPageSize] = useState<number>(opts.defaultPageSize ?? 25);
    const [sortBy, setSortBy] = useState<S>(opts.defaultSort);
    const [sortDir, setSortDir] = useState<SortDir>(opts.defaultDir ?? "asc");
    const [search, setSearch] = useState("");
    const [debouncedSearch, setDebouncedSearch] = useState("");

    useEffect(() => {
        const t = setTimeout(() => setDebouncedSearch(search.trim()), 350);
        return () => clearTimeout(t);
    }, [search]);

    // Any change to search, page size, sort or other filters starts again from page 1:
    // the remembered page only counts while everything else is unchanged.
    const viewKey = `${debouncedSearch}|${pageSize}|${sortBy}|${sortDir}|${opts.resetKey ?? ""}`;
    const [pageState, setPageState] = useState({ page: 1, key: viewKey });
    const page = pageState.key === viewKey ? pageState.page : 1;
    const setPage = useCallback((p: number) => setPageState({ page: Math.max(1, p), key: viewKey }), [viewKey]);

    const toggleSort = useCallback((field: S) => {
        if (field === sortBy) setSortDir((d) => (d === "asc" ? "desc" : "asc"));
        else {
            setSortBy(field);
            setSortDir("asc");
        }
    }, [sortBy]);

    /** page, pageSize, sortBy, sortDir and search as query-string values. */
    const query = useMemo(() => {
        const p = new URLSearchParams({ page: String(page), pageSize: String(pageSize), sortBy, sortDir });
        if (debouncedSearch) p.set("search", debouncedSearch);
        return p;
    }, [page, pageSize, sortBy, sortDir, debouncedSearch]);

    return { page, setPage, pageSize, setPageSize, sortBy, sortDir, toggleSort, search, setSearch, debouncedSearch, query };
}

export type ServerTable<S extends string> = ReturnType<typeof useServerTable<S>>;

/** Same search and sort as the table, but every row (for Excel export and print). */
export function allRowsQuery<S extends string>(table: ServerTable<S>): URLSearchParams {
    const p = new URLSearchParams(table.query);
    p.set("page", "1");
    p.set("pageSize", "all");
    return p;
}

/** Clickable column heading that sorts on the server. Put it inside a <th> / <TableHead>. */
export function SortHeader<S extends string>({ table, field, label, align = "left" }: { table: ServerTable<S>; field: S; label: string; align?: "left" | "right" }) {
    const active = table.sortBy === field;
    const Icon = !active ? ArrowUpDown : table.sortDir === "asc" ? ArrowUp : ArrowDown;
    return (
        <button
            type="button"
            onClick={() => table.toggleSort(field)}
            className={cn("inline-flex items-center gap-1 uppercase hover:text-slate-900", align === "right" && "ml-auto flex-row-reverse", active && "text-slate-900")}
            aria-label={`Sort by ${label}${active ? (table.sortDir === "asc" ? ", ascending" : ", descending") : ""}`}
        >
            {label}
            <Icon className={cn("h-3 w-3 shrink-0", !active && "opacity-40")} />
        </button>
    );
}

/** Search box bound to the table (searches on the server after you stop typing). */
export function TableSearch<S extends string>({ table, placeholder, className }: { table: ServerTable<S>; placeholder: string; className?: string }) {
    return (
        <div className={cn("relative flex-1", className)}>
            <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
            <Input value={table.search} onChange={(e) => table.setSearch(e.target.value)} placeholder={placeholder} className="pl-9" aria-label="Search" />
        </div>
    );
}

/** "Showing 26–50 of 312" + rows-per-page (10/25/50/100) + page buttons. */
export function TablePagination<S extends string>({ table, info, loading, noun = "record", plural }: { table: ServerTable<S>; info: PageInfo | null | undefined; loading?: boolean; noun?: string; plural?: string }) {
    const many = plural ?? `${noun}s`;
    const total = info?.total ?? 0;
    const pageCount = Math.max(1, info?.pageCount ?? 1);
    const page = Math.min(table.page, pageCount);
    const first = total === 0 ? 0 : (page - 1) * table.pageSize + 1;
    const last = Math.min(page * table.pageSize, total);

    return (
        <div className="flex flex-col gap-2 text-sm text-slate-500 sm:flex-row sm:items-center sm:justify-between">
            <span>{total === 0 ? `No ${many}` : `Showing ${first.toLocaleString("en-IN")}–${last.toLocaleString("en-IN")} of ${total.toLocaleString("en-IN")} ${total === 1 ? noun : many}`}</span>
            <div className="flex flex-wrap items-center gap-2">
                <span className="hidden sm:inline">Rows per page</span>
                <Select value={String(table.pageSize)} onValueChange={(v) => table.setPageSize(Number(v))}>
                    <SelectTrigger className="h-8 w-20" aria-label="Rows per page"><SelectValue /></SelectTrigger>
                    <SelectContent>{PAGE_SIZES.map((n) => <SelectItem key={n} value={String(n)}>{n}</SelectItem>)}</SelectContent>
                </Select>
                <Button size="icon" variant="outline" className="h-8 w-8" disabled={page <= 1 || loading} onClick={() => table.setPage(1)} aria-label="First page"><ChevronsLeft className="h-4 w-4" /></Button>
                <Button size="icon" variant="outline" className="h-8 w-8" disabled={page <= 1 || loading} onClick={() => table.setPage(page - 1)} aria-label="Previous page"><ChevronLeft className="h-4 w-4" /></Button>
                <span className="whitespace-nowrap">Page {page} of {pageCount}</span>
                <Button size="icon" variant="outline" className="h-8 w-8" disabled={page >= pageCount || loading} onClick={() => table.setPage(page + 1)} aria-label="Next page"><ChevronRight className="h-4 w-4" /></Button>
                <Button size="icon" variant="outline" className="h-8 w-8" disabled={page >= pageCount || loading} onClick={() => table.setPage(pageCount)} aria-label="Last page"><ChevronsRight className="h-4 w-4" /></Button>
            </div>
        </div>
    );
}
