"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { toast } from "sonner";
import { CheckCircle2, Printer, Undo2 } from "lucide-react";
import { useAuth } from "@/context/auth-context";
import { BankReconciliation, VOUCHER_TYPE_LABELS, accountingFetch, formatAmount, formatDate, formatSided, isValidAmount, todayYmd } from "@/lib/accounting-api";
import { openPrintWindow, printReport } from "@/lib/report-export";
import { SortHeader, TablePagination, TableSearch, allRowsQuery, useServerTable } from "@/components/accounting/server-table";
import { LedgerPicker, PickedLedger } from "@/components/accounting/ledger-picker";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Skeleton } from "@/components/ui/skeleton";
import { Card, CardContent } from "@/components/ui/card";

export default function BankReconciliationPage() {
    const { token } = useAuth();
    const [bank, setBank] = useState<PickedLedger | null>(null);
    const [asOf, setAsOf] = useState(todayYmd());
    const [statementBalance, setStatementBalance] = useState("");
    const [data, setData] = useState<BankReconciliation | null>(null);
    const [loading, setLoading] = useState(false);
    const [selected, setSelected] = useState<Set<string>>(new Set());
    const [bankDate, setBankDate] = useState(todayYmd());
    const [saving, setSaving] = useState(false);

    const table = useServerTable<"date" | "number" | "deposit" | "withdrawal">({ defaultSort: "date", resetKey: `${bank?.id}|${asOf}` });
    const withFilters = (params: URLSearchParams) => {
        params.set("asOf", asOf);
        if (statementBalance.trim() && isValidAmount(statementBalance)) params.set("statementBalance", statementBalance.trim());
        return params;
    };

    const load = useCallback(async () => {
        if (!bank) return;
        setLoading(true);
        try {
            const params = withFilters(new URLSearchParams(table.query));
            setData(await accountingFetch<BankReconciliation>(token, `/reconciliation/${bank.id}?${params}`));
            setSelected(new Set());
        } catch (e) {
            toast.error((e as Error).message);
            setData(null);
        } finally {
            setLoading(false);
        }
    }, [token, bank, asOf, statementBalance, table.query]); // eslint-disable-line react-hooks/exhaustive-deps

    useEffect(() => {
        if (token && bank) load();
    }, [token, bank, load]);

    const mark = async (lineIds: string[], date: string | null) => {
        if (!lineIds.length) return toast.error("Tick the entries that appear in the bank statement");
        setSaving(true);
        try {
            const res = await accountingFetch<{ updated: number }>(token, "/reconciliation/mark", { method: "POST", body: { lineIds, bankDate: date } });
            toast.success(date ? `${res?.updated ?? 0} entr${res?.updated === 1 ? "y" : "ies"} reconciled` : "Moved back to un-reconciled");
            load();
        } catch (e) {
            toast.error((e as Error).message);
        } finally {
            setSaving(false);
        }
    };

    const toggle = (id: string) => setSelected((prev) => {
        const next = new Set(prev);
        if (next.has(id)) next.delete(id); else next.add(id);
        return next;
    });

    // Print lists every pending entry, not just the page on screen
    const print = async () => {
        if (!bank) return;
        const win = openPrintWindow();
        if (!win) return toast.error("Allow pop-ups for this site to print");
        try {
            const params = withFilters(allRowsQuery(table));
            params.delete("search");
            const data = await accountingFetch<BankReconciliation>(token, `/reconciliation/${bank.id}?${params}`);
            printReport({
            title: `Bank Reconciliation: ${data.bank.name}`,
            subtitle: `As on ${formatDate(data.asOf)}`,
            headers: ["Particulars", "Amount (₹)"],
            numeric: [1],
            rows: [
                ["Balance as per books", formatSided(data.bookBalance)],
                ["Less: deposits not yet credited by bank", formatAmount(data.notCredited)],
                ...data.pending.filter((p) => Number(p.deposit)).map((p) => [`   ${formatDate(p.date)} ${p.number ?? ""} ${p.particulars}`, formatAmount(p.deposit)]),
                ["Add: payments / cheques not yet debited by bank", formatAmount(data.notDebited)],
                ...data.pending.filter((p) => Number(p.withdrawal)).map((p) => [`   ${formatDate(p.date)} ${p.number ?? ""} ${p.particulars}`, formatAmount(p.withdrawal)]),
                ["Balance as per bank", formatSided(data.bankBalance)],
            ],
            }, win);
        } catch (e) {
            win.close();
            toast.error((e as Error).message);
        }
    };

    const diff = data?.difference !== null && data?.difference !== undefined ? Number(data.difference) : null;

    return (
        <div className="space-y-4">
            <div className="grid gap-3 md:grid-cols-[minmax(14rem,1fr)_auto_auto_auto] md:items-end">
                <div className="space-y-1.5">
                    <Label>Bank account</Label>
                    <LedgerPicker kind="BANK" value={bank} onChange={setBank} placeholder="Choose bank…" />
                </div>
                <div className="space-y-1.5">
                    <Label htmlFor="br-asof">As on</Label>
                    <Input id="br-asof" type="date" value={asOf} onChange={(e) => setAsOf(e.target.value)} />
                </div>
                <div className="space-y-1.5">
                    <Label htmlFor="br-stmt">Balance in bank statement (₹)</Label>
                    <Input id="br-stmt" inputMode="decimal" className="text-right font-mono" value={statementBalance} placeholder="Optional"
                        onChange={(e) => setStatementBalance(e.target.value)} onBlur={() => bank && load()} />
                </div>
                <Button variant="outline" onClick={print} disabled={!data}><Printer className="mr-2 h-4 w-4" /> Print</Button>
            </div>

            {!bank ? (
                <Card><CardContent className="py-12 text-center text-slate-500">Choose a bank account. Then tick each entry that appears in your bank statement and set the date it appeared.</CardContent></Card>
            ) : loading || !data ? (
                <Skeleton className="h-72 w-full" />
            ) : (
                <>
                    <div className="grid gap-3 sm:grid-cols-4">
                        <Card><CardContent className="py-4"><div className="text-xs text-slate-500">As per books</div><div className="font-mono text-lg font-semibold">₹{formatSided(data.bookBalance)}</div></CardContent></Card>
                        <Card><CardContent className="py-4"><div className="text-xs text-slate-500">Deposits not in bank yet</div><div className="font-mono text-lg">− ₹{formatAmount(data.notCredited)}</div></CardContent></Card>
                        <Card><CardContent className="py-4"><div className="text-xs text-slate-500">Payments not in bank yet</div><div className="font-mono text-lg">+ ₹{formatAmount(data.notDebited)}</div></CardContent></Card>
                        <Card><CardContent className="py-4">
                            <div className="text-xs text-slate-500">As per bank</div>
                            <div className="font-mono text-lg font-semibold">₹{formatSided(data.bankBalance)}</div>
                            {diff !== null && (diff === 0
                                ? <div className="flex items-center gap-1 text-xs text-emerald-700"><CheckCircle2 className="h-3 w-3" /> Matches the statement</div>
                                : <div className="text-xs text-red-600">Statement differs by ₹{formatAmount(Math.abs(diff))}</div>)}
                        </CardContent></Card>
                    </div>

                    <Card>
                        <CardContent className="p-0">
                            <div className="flex flex-wrap items-end gap-3 border-b px-4 py-3">
                                <div className="text-sm font-semibold text-slate-900">Not yet in the bank statement ({data.total})</div>
                                <TableSearch table={table} placeholder="Search particulars, voucher no., reference" className="max-w-xs" />
                                <div className="ml-auto flex items-end gap-2">
                                    <div className="space-y-1">
                                        <Label htmlFor="br-date" className="text-xs">Date in bank statement</Label>
                                        <Input id="br-date" type="date" value={bankDate} max={todayYmd()} onChange={(e) => setBankDate(e.target.value)} className="h-9 w-40" />
                                    </div>
                                    <Button onClick={() => mark([...selected], bankDate)} disabled={saving || selected.size === 0}>
                                        {saving ? "Saving…" : `Reconcile ${selected.size || ""} selected`}
                                    </Button>
                                </div>
                            </div>
                            <div className="acct-scroll">
                                <table className="w-full min-w-[720px] text-sm">
                                    <thead className="bg-slate-50 text-left text-xs uppercase text-slate-500">
                                        <tr>
                                            <th className="w-10 px-3 py-2">
                                                <input type="checkbox" aria-label="Select all" className="accent-blue-600"
                                                    checked={data.pending.length > 0 && selected.size === data.pending.length}
                                                    onChange={(e) => setSelected(e.target.checked ? new Set(data.pending.map((p) => p.lineId)) : new Set())} />
                                            </th>
                                            <th className="px-3 py-2"><SortHeader table={table} field="date" label="Date" /></th>
                                            <th className="px-3 py-2">Particulars</th>
                                            <th className="px-3 py-2"><SortHeader table={table} field="number" label="Voucher" /></th>
                                            <th className="px-3 py-2 text-right"><SortHeader table={table} field="deposit" label="Deposit (₹)" align="right" /></th>
                                            <th className="px-3 py-2 text-right"><SortHeader table={table} field="withdrawal" label="Withdrawal (₹)" align="right" /></th>
                                        </tr>
                                    </thead>
                                    <tbody>
                                        {data.pending.length === 0 ? (
                                            <tr><td colSpan={6} className="py-8 text-center text-emerald-700">Everything up to {formatDate(data.asOf)} is reconciled.</td></tr>
                                        ) : data.pending.map((p) => (
                                            <tr key={p.lineId} className="cursor-pointer border-t hover:bg-slate-50" onClick={() => toggle(p.lineId)}>
                                                <td className="px-3 py-2"><input type="checkbox" className="accent-blue-600" checked={selected.has(p.lineId)} onChange={() => toggle(p.lineId)} onClick={(e) => e.stopPropagation()} aria-label={`Select ${p.number}`} /></td>
                                                <td className="px-3 py-2">{formatDate(p.date)}</td>
                                                <td className="px-3 py-2">{p.particulars}{p.reference && <div className="text-xs text-slate-400">Ref {p.reference}</div>}</td>
                                                <td className="px-3 py-2 font-mono text-xs">
                                                    <Link href={`/app/accounting/vouchers?open=${p.voucherId}`} onClick={(e) => e.stopPropagation()} className="text-blue-600 hover:underline">{p.number}</Link>
                                                    <div className="font-sans text-slate-400">{VOUCHER_TYPE_LABELS[p.type]}</div>
                                                </td>
                                                <td className="px-3 py-2 text-right font-mono">{Number(p.deposit) ? formatAmount(p.deposit) : ""}</td>
                                                <td className="px-3 py-2 text-right font-mono">{Number(p.withdrawal) ? formatAmount(p.withdrawal) : ""}</td>
                                            </tr>
                                        ))}
                                    </tbody>
                                </table>
                            </div>
                        </CardContent>
                    </Card>

                    <TablePagination table={table} info={data} loading={loading} noun="pending entry" plural="pending entries" />
                    {data.recentlyReconciled.length > 0 && (
                        <Card>
                            <CardContent className="p-0">
                                <div className="border-b px-4 py-3 text-sm font-semibold text-slate-900">Reconciled in the last 60 days</div>
                                <div className="acct-scroll">
                                    <table className="w-full min-w-[640px] text-sm">
                                        <tbody>
                                            {data.recentlyReconciled.map((p) => (
                                                <tr key={p.lineId} className="border-t text-slate-600">
                                                    <td className="px-3 py-2">{formatDate(p.date)}</td>
                                                    <td className="px-3 py-2">{p.particulars}</td>
                                                    <td className="px-3 py-2 font-mono text-xs">{p.number}</td>
                                                    <td className="px-3 py-2 text-right font-mono">{Number(p.deposit) ? `+${formatAmount(p.deposit)}` : `−${formatAmount(p.withdrawal)}`}</td>
                                                    <td className="px-3 py-2 text-xs">in bank {formatDate(p.bankDate)}</td>
                                                    <td className="px-3 py-2 text-right">
                                                        <Button size="sm" variant="ghost" className="h-7 text-xs" onClick={() => mark([p.lineId], null)} disabled={saving}><Undo2 className="mr-1 h-3 w-3" /> Undo</Button>
                                                    </td>
                                                </tr>
                                            ))}
                                        </tbody>
                                    </table>
                                </div>
                            </CardContent>
                        </Card>
                    )}
                </>
            )}
        </div>
    );
}
