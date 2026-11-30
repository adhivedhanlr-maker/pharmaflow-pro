"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { toast } from "sonner";
import { Download, Printer } from "lucide-react";
import { SortHeader, TablePagination, TableSearch, allRowsQuery, useServerTable } from "@/components/accounting/server-table";
import { useAuth } from "@/context/auth-context";
import {
    Ledger, LedgerStatement, VOUCHER_TYPE_LABELS,
    accountingFetch, financialYearStart, formatAmount, formatDate, formatSided, todayYmd,
} from "@/lib/accounting-api";
import { downloadCsv, openPrintWindow, printReport } from "@/lib/report-export";
import { LedgerPicker, PickedLedger } from "@/components/accounting/ledger-picker";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Skeleton } from "@/components/ui/skeleton";
import { Card, CardContent } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableFooter, TableHead, TableHeader, TableRow } from "@/components/ui/table";


/** ?kind=CASH | BANK | CUSTOMER | SUPPLIER turns this page into the Cash Book, Bank Book, Customer Ledger or Supplier Ledger. */
const BOOK_TITLES: Record<string, { title: string; placeholder: string }> = {
    CASH: { title: "Cash Book", placeholder: "Choose cash account…" },
    BANK: { title: "Bank Book", placeholder: "Choose bank account…" },
    CUSTOMER: { title: "Customer Ledger", placeholder: "Search customer…" },
    SUPPLIER: { title: "Supplier Ledger", placeholder: "Search supplier…" },
};

/** General Ledger, or with `kind` the Cash Book / Bank Book / Customer Ledger / Supplier Ledger. */
export function LedgerStatementView({ kind: fixedKind }: { kind?: string }) {
    const { token } = useAuth();
    const [ledger, setLedger] = useState<PickedLedger | null>(null);
    const [from, setFrom] = useState(financialYearStart());
    const [to, setTo] = useState(todayYmd());
    const [showCancelled, setShowCancelled] = useState(false);
    const [data, setData] = useState<LedgerStatement | null>(null);
    const [loading, setLoading] = useState(false);
    const [kind, setKind] = useState<string | null>(fixedKind ?? null);

    // Links like /app/accounting/books/ledger?ledgerId=…&from=…&to=…
    useEffect(() => {
        const params = new URLSearchParams(window.location.search);
        const id = params.get("ledgerId");
        const k = fixedKind ?? params.get("kind");
        if (k && BOOK_TITLES[k]) setKind(k);
        if (params.get("from")) setFrom(params.get("from")!);
        if (params.get("to")) setTo(params.get("to")!);
        if (id && token) {
            accountingFetch<Ledger>(token, `/ledgers/${id}`)
                .then((l) => l && setLedger({ id: l.id, name: l.name }))
                .catch(() => undefined);
        } else if ((k === "CASH" || k === "BANK") && token) {
            // Cash Book / Bank Book open on the first account of that kind
            accountingFetch<{ items: Ledger[] }>(token, `/ledgers?kind=${k}&take=1`)
                .then((d) => d?.items?.[0] && setLedger({ id: d.items[0].id, name: d.items[0].name }))
                .catch(() => undefined);
        }
    }, [token, fixedKind]);

    const table = useServerTable<"date" | "number" | "debit" | "credit">({ defaultSort: "date", resetKey: `${ledger?.id}|${from}|${to}|${showCancelled}` });

    const load = useCallback(async () => {
        if (!ledger) return;
        setLoading(true);
        try {
            const params = new URLSearchParams(table.query);
            params.set("from", from);
            params.set("to", to);
            if (showCancelled) params.set("showCancelled", "true");
            setData(await accountingFetch<LedgerStatement>(token, `/books/ledger/${ledger.id}?${params}`));
        } catch (e) {
            toast.error((e as Error).message);
            setData(null);
        } finally {
            setLoading(false);
        }
    }, [token, ledger, from, to, showCancelled, table.query]);

    useEffect(() => {
        if (token && ledger) load();
    }, [token, ledger, load]);

    const rowsForExport = (d: LedgerStatement) => [
        [formatDate(d.from), "Opening balance", "", "", "", "", formatSided(d.opening)],
        ...d.entries.map((e) => [
            formatDate(e.date), e.particulars, VOUCHER_TYPE_LABELS[e.type], e.number ?? "",
            Number(e.debit) ? e.debit : "", Number(e.credit) ? e.credit : "", formatSided(e.balance),
        ]),
    ];
    const headers = ["Date", "Particulars", "Voucher type", "Voucher no.", "Debit", "Credit", "Balance"];

    // Export / print: the whole statement in date order (with opening balance), ignoring the search
    const fetchAll = () => {
        const params = allRowsQuery(table);
        params.set("from", from);
        params.set("to", to);
        params.set("sortBy", "date");
        params.set("sortDir", "asc");
        params.delete("search");
        if (showCancelled) params.set("showCancelled", "true");
        return accountingFetch<LedgerStatement>(token, `/books/ledger/${ledger!.id}?${params}`);
    };

    const exportCsv = async () => {
        try {
            const d = await fetchAll();
            downloadCsv(`Ledger - ${d.ledger.name} - ${d.from} to ${d.to}`, headers, [
                ...rowsForExport(d),
                ["", "Total", "", "", d.totalDebit, d.totalCredit, ""],
                [formatDate(d.to), "Closing balance", "", "", "", "", formatSided(d.closing)],
            ]);
        } catch (e) {
            toast.error((e as Error).message);
        }
    };

    const print = async () => {
        const win = openPrintWindow();
        if (!win) return toast.error("Allow pop-ups for this site to print");
        try {
            const d = await fetchAll();
            printReport({
                title: `Ledger: ${d.ledger.name}`,
                subtitle: `${d.ledger.group?.name ?? ""} · ${formatDate(d.from)} to ${formatDate(d.to)}`,
                headers,
                rows: rowsForExport(d).map((r, i) => (i === 0 ? r : [r[0], r[1], r[2], r[3], r[4] ? formatAmount(r[4] as string) : "", r[5] ? formatAmount(r[5] as string) : "", r[6]])),
                numeric: [4, 5, 6],
                footer: ["", "Closing balance", "", "", formatAmount(d.totalDebit), formatAmount(d.totalCredit), formatSided(d.closing)],
            }, win);
        } catch (e) {
            win.close();
            toast.error((e as Error).message);
        }
    };

    // Opening balance row only makes sense at the top of the date-ordered, unfiltered first page
    const showOpeningRow = table.page === 1 && table.sortBy === "date" && table.sortDir === "asc" && !table.debouncedSearch;

    return (
        <div className="space-y-4">
            <div className="grid gap-3 md:grid-cols-[minmax(16rem,1fr)_auto_auto_auto] md:items-end">
                <div className="space-y-1.5">
                    <Label>{kind === "CUSTOMER" ? "Customer" : kind === "SUPPLIER" ? "Supplier" : kind ? "Account" : "Ledger"}</Label>
                    <LedgerPicker key={kind ?? "all"} kind={kind ?? undefined} value={ledger} onChange={setLedger}
                        placeholder={kind ? BOOK_TITLES[kind].placeholder : "Choose any ledger — customer, supplier, bank, expense…"} />
                </div>
                <div className="space-y-1.5">
                    <Label htmlFor="gl-from">From</Label>
                    <Input id="gl-from" type="date" value={from} onChange={(e) => setFrom(e.target.value)} />
                </div>
                <div className="space-y-1.5">
                    <Label htmlFor="gl-to">To</Label>
                    <Input id="gl-to" type="date" value={to} onChange={(e) => setTo(e.target.value)} />
                </div>
                <div className="flex gap-2">
                    <Button variant="outline" onClick={exportCsv} disabled={!data}><Download className="mr-2 h-4 w-4" /> Excel</Button>
                    <Button variant="outline" onClick={print} disabled={!data}><Printer className="mr-2 h-4 w-4" /> Print</Button>
                </div>
            </div>
            <div className="flex flex-col gap-3 md:flex-row md:items-center">
                <TableSearch table={table} placeholder="Search particulars, narration, voucher no., reference" className="md:max-w-md" />
                <label className="flex items-center gap-2 text-sm text-slate-600">
                    <Switch checked={showCancelled} onCheckedChange={setShowCancelled} /> Show cancelled entries and their reversals
                </label>
            </div>

            {!ledger ? (
                <Card><CardContent className="py-12 text-center text-slate-500">Choose a ledger to see its entries and running balance.</CardContent></Card>
            ) : (
                <Card>
                    <CardContent className="p-0">
                        {data && (
                            <div className="flex flex-wrap items-center justify-between gap-2 border-b px-4 py-3 text-sm">
                                <div>
                                    <span className="font-semibold text-slate-900">{data.ledger.name}</span>
                                    <span className="ml-2 text-slate-500">{data.ledger.group?.name}{data.ledger.gstin ? ` · GSTIN ${data.ledger.gstin}` : ""}</span>
                                </div>
                                <div className="text-slate-600">Closing balance: <strong className="font-mono">{formatSided(data.closing)}</strong></div>
                            </div>
                        )}
                        <div className="acct-scroll">
                            <Table>
                                <TableHeader>
                                    <TableRow>
                                        <TableHead className="w-28"><SortHeader table={table} field="date" label="Date" /></TableHead>
                                        <TableHead>Particulars</TableHead>
                                        <TableHead className="w-32">Vch type</TableHead>
                                        <TableHead className="w-36"><SortHeader table={table} field="number" label="Vch no." /></TableHead>
                                        <TableHead className="text-right"><SortHeader table={table} field="debit" label="Debit (₹)" align="right" /></TableHead>
                                        <TableHead className="text-right"><SortHeader table={table} field="credit" label="Credit (₹)" align="right" /></TableHead>
                                        <TableHead className="text-right">Balance (₹)</TableHead>
                                    </TableRow>
                                </TableHeader>
                                <TableBody>
                                    {loading || !data ? (
                                        Array.from({ length: 8 }).map((_, i) => (
                                            <TableRow key={i}>{Array.from({ length: 7 }).map((__, j) => <TableCell key={j}><Skeleton className="h-4 w-full" /></TableCell>)}</TableRow>
                                        ))
                                    ) : (
                                        <>
                                            {showOpeningRow && (
                                                <TableRow className="bg-slate-50 font-medium">
                                                    <TableCell>{formatDate(data.from)}</TableCell>
                                                    <TableCell colSpan={5}>Opening balance</TableCell>
                                                    <TableCell className="text-right font-mono">{formatSided(data.opening)}</TableCell>
                                                </TableRow>
                                            )}
                                            {data.entries.length === 0 && (
                                                <TableRow><TableCell colSpan={7} className="py-8 text-center text-slate-500">No entries in this period.</TableCell></TableRow>
                                            )}
                                            {data.entries.map((e) => (
                                                <TableRow key={e.lineId} className={e.cancelled || e.reversalOf ? "text-slate-400" : ""}>
                                                    <TableCell className="text-sm">{formatDate(e.date)}</TableCell>
                                                    <TableCell>
                                                        <div className="text-sm font-medium">{Number(e.credit) ? "By " : "To "}{e.particulars}</div>
                                                        {e.narration && <div className="max-w-md truncate text-xs text-slate-400">{e.narration}</div>}
                                                        {e.cancelled && <div className="text-xs text-red-500">Cancelled</div>}
                                                        {e.reversalOf && <div className="text-xs text-slate-500">Reversal of {e.reversalOf}</div>}
                                                    </TableCell>
                                                    <TableCell className="text-sm">{VOUCHER_TYPE_LABELS[e.type]}</TableCell>
                                                    <TableCell className="font-mono text-xs">
                                                        <Link href={`/app/accounting/vouchers?open=${e.voucherId}`} className="text-blue-600 hover:underline">{e.number}</Link>
                                                    </TableCell>
                                                    <TableCell className="text-right font-mono text-sm">{Number(e.debit) ? formatAmount(e.debit) : ""}</TableCell>
                                                    <TableCell className="text-right font-mono text-sm">{Number(e.credit) ? formatAmount(e.credit) : ""}</TableCell>
                                                    <TableCell className="text-right font-mono text-sm">{formatSided(e.balance)}</TableCell>
                                                </TableRow>
                                            ))}
                                        </>
                                    )}
                                </TableBody>
                                {data && !loading && (
                                    <TableFooter>
                                        <TableRow>
                                            <TableCell colSpan={4} className="font-semibold">Total for the period</TableCell>
                                            <TableCell className="text-right font-mono font-semibold">{formatAmount(data.totalDebit)}</TableCell>
                                            <TableCell className="text-right font-mono font-semibold">{formatAmount(data.totalCredit)}</TableCell>
                                            <TableCell />
                                        </TableRow>
                                        <TableRow>
                                            <TableCell>{formatDate(data.to)}</TableCell>
                                            <TableCell colSpan={5} className="font-semibold">Closing balance</TableCell>
                                            <TableCell className="text-right font-mono font-semibold">{formatSided(data.closing)}</TableCell>
                                        </TableRow>
                                    </TableFooter>
                                )}
                            </Table>
                        </div>
                    </CardContent>
                </Card>
            )}

            {ledger && <TablePagination table={table} info={data} loading={loading} noun="entry" plural="entries" />}
        </div>
    );
}
