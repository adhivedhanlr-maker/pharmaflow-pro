"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { toast } from "sonner";
import { AlertTriangle, Download, Printer } from "lucide-react";
import { SortHeader, TablePagination, TableSearch, allRowsQuery, useServerTable } from "@/components/accounting/server-table";
import { useAuth } from "@/context/auth-context";
import { AgeBucketKey, OutstandingReport, accountingFetch, financialYearStart, formatAmount, formatDate, todayYmd } from "@/lib/accounting-api";
import { downloadCsv, openPrintWindow, printReport } from "@/lib/report-export";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Switch } from "@/components/ui/switch";
import { Skeleton } from "@/components/ui/skeleton";
import { Card, CardContent } from "@/components/ui/card";

const KEYS: AgeBucketKey[] = ["notDue", "d0_30", "d31_60", "d61_90", "d90plus"];
const amt = (v: string) => (Number(v) ? formatAmount(v) : "—");

export default function OutstandingPage() {
    const { token } = useAuth();
    const [type, setType] = useState<"customers" | "suppliers">("customers");
    const [view, setView] = useState<"party" | "salesperson">("party");
    const [overdueOnly, setOverdueOnly] = useState(false);
    const [data, setData] = useState<OutstandingReport | null>(null);
    const [loading, setLoading] = useState(true);

    useEffect(() => { if (type === "suppliers") setView("party"); }, [type]);

    const table = useServerTable<"name" | "totalDue" | "overdue" | "notDue" | "d0_30" | "d31_60" | "d61_90" | "d90plus" | "onAccount" | "oldest">({ defaultSort: "totalDue", defaultDir: "desc", resetKey: `${type}|${view}|${overdueOnly}` });

    const load = useCallback(async () => {
        setLoading(true);
        try {
            const params = new URLSearchParams(table.query);
            params.set("type", type);
            if (view === "salesperson") params.set("groupBy", "salesperson");
            if (overdueOnly) params.set("overdueOnly", "true");
            setData(await accountingFetch<OutstandingReport>(token, `/outstanding?${params}`));
        } catch (e) {
            toast.error((e as Error).message);
            setData(null);
        } finally {
            setLoading(false);
        }
    }, [token, type, view, overdueOnly, table.query]);

    useEffect(() => {
        if (token) load();
    }, [token, load]);

    const labels = data?.buckets ?? [];
    const title = type === "customers" ? "Outstanding Receivables (Debtors)" : "Outstanding Payables (Creditors)";
    const headers = [type === "customers" ? "Customer" : "Supplier", ...labels.map((b) => b.label), "Total due", "Advance held"];
    const rows = (d: OutstandingReport) => d.parties.map((p) => [p.name, ...KEYS.map((k) => p.buckets[k]), p.totalDue, p.onAccount]);
    const fetchAll = () => {
        const params = allRowsQuery(table);
        params.set("type", type);
        if (overdueOnly) params.set("overdueOnly", "true");
        return accountingFetch<OutstandingReport>(token, `/outstanding?${params}`);
    };
    const exportCsv = async () => {
        try {
            const d = await fetchAll();
            downloadCsv(`${title} ${d.asOf}`, headers, rows(d));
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
                title, subtitle: `Ageing as on ${formatDate(d.asOf)} (days past due date)`, headers,
                rows: rows(d).map((r) => r.map((c, i) => (i === 0 ? c : amt(String(c))))),
                numeric: [1, 2, 3, 4, 5, 6, 7],
                footer: ["Total", ...KEYS.map((k) => formatAmount(d.totals[k])), formatAmount(d.totals.total), ""],
            }, win);
        } catch (e) {
            win.close();
            toast.error((e as Error).message);
        }
    };
    const stmtLink = (ledgerId: string) => `/app/accounting/books/ledger?ledgerId=${ledgerId}&from=${financialYearStart()}&to=${todayYmd()}`;

    return (
        <div className="space-y-4">
            <div className="flex flex-col gap-3 lg:flex-row lg:items-center">
                <div className="flex rounded-md border border-slate-200 p-0.5">
                    {(["customers", "suppliers"] as const).map((t) => (
                        <button key={t} type="button" onClick={() => setType(t)}
                            className={`rounded px-3 py-1.5 text-sm font-medium ${type === t ? "bg-blue-600 text-white" : "text-slate-600 hover:bg-slate-50"}`}>
                            {t === "customers" ? "Receivables" : "Payables"}
                        </button>
                    ))}
                </div>
                {type === "customers" && (
                    <div className="flex rounded-md border border-slate-200 p-0.5">
                        {(["party", "salesperson"] as const).map((v) => (
                            <button key={v} type="button" onClick={() => setView(v)}
                                className={`rounded px-3 py-1.5 text-sm font-medium ${view === v ? "bg-slate-800 text-white" : "text-slate-600 hover:bg-slate-50"}`}>
                                {v === "party" ? "Customer-wise" : "Salesperson-wise"}
                            </button>
                        ))}
                    </div>
                )}
                <TableSearch table={table} placeholder="Search name" />
                <label className="flex items-center gap-2 text-sm text-slate-600"><Switch checked={overdueOnly} onCheckedChange={setOverdueOnly} /> Overdue only</label>
                <div className="flex gap-2">
                    <Button variant="outline" onClick={exportCsv} disabled={!data}><Download className="mr-2 h-4 w-4" /> Excel</Button>
                    <Button variant="outline" onClick={print} disabled={!data}><Printer className="mr-2 h-4 w-4" /> Print</Button>
                </div>
            </div>

            {data && (
                <div className="grid gap-3 sm:grid-cols-3">
                    <Card><CardContent className="py-4"><div className="text-xs text-slate-500">Total outstanding</div><div className="font-mono text-lg font-semibold">₹{formatAmount(data.totals.total)}</div></CardContent></Card>
                    <Card><CardContent className="py-4"><div className="text-xs text-slate-500">Overdue</div><div className="font-mono text-lg font-semibold text-red-600">₹{formatAmount(data.totals.overdue)}</div></CardContent></Card>
                    <Card><CardContent className="py-4">
                        <div className="text-xs text-slate-500">{type === "customers" ? "Over credit limit" : "Over 90 days"}</div>
                        <div className="text-lg font-semibold">{type === "customers" ? `${data.overLimitCount} customer(s)` : `₹${formatAmount(data.totals.d90plus)}`}</div>
                    </CardContent></Card>
                </div>
            )}

            <Card>
                <CardContent className="p-0">
                    <div className="acct-scroll">
                        <table className="w-full min-w-[900px] text-sm">
                            <thead className="border-b bg-slate-50 text-xs uppercase text-slate-500">
                                <tr>
                                    {view === "salesperson" ? (
                                        <>
                                            <th className="px-3 py-2 text-left">Salesperson</th>
                                            {labels.map((b) => <th key={b.key} className="px-3 py-2 text-right">{b.label}</th>)}
                                            <th className="px-3 py-2 text-right">Total due (₹)</th>
                                            <th className="px-3 py-2 text-right">Customers</th>
                                        </>
                                    ) : (
                                        <>
                                            <th className="px-3 py-2 text-left"><SortHeader table={table} field="name" label={type === "customers" ? "Customer" : "Supplier"} /></th>
                                            {labels.map((b) => <th key={b.key} className="px-3 py-2 text-right"><SortHeader table={table} field={b.key} label={b.label} align="right" /></th>)}
                                            <th className="px-3 py-2 text-right"><SortHeader table={table} field="totalDue" label="Total due (₹)" align="right" /></th>
                                            <th className="px-3 py-2 text-right"><SortHeader table={table} field="onAccount" label="Advance (₹)" align="right" /></th>
                                        </>
                                    )}
                                </tr>
                            </thead>
                            <tbody>
                                {loading || !data ? (
                                    Array.from({ length: 6 }).map((_, i) => <tr key={i}><td colSpan={8} className="px-3 py-2"><Skeleton className="h-4 w-full" /></td></tr>)
                                ) : view === "salesperson" ? (
                                    data.salespeople.length === 0 ? (
                                        <tr><td colSpan={8} className="py-10 text-center text-slate-500">Nothing outstanding.</td></tr>
                                    ) : data.salespeople.map((s) => (
                                        <tr key={s.repId ?? "none"} className="border-b border-slate-100">
                                            <td className="px-3 py-2 font-medium">{s.name}<div className="text-xs text-slate-400">{s.bills} bill(s)</div></td>
                                            {KEYS.map((k) => <td key={k} className={`px-3 py-2 text-right font-mono ${k !== "notDue" && Number(s.buckets[k]) ? "text-red-600" : ""}`}>{amt(s.buckets[k])}</td>)}
                                            <td className="px-3 py-2 text-right font-mono font-semibold">{formatAmount(s.totalDue)}</td>
                                            <td className="px-3 py-2 text-right">{s.customers}</td>
                                        </tr>
                                    ))
                                ) : data.parties.length === 0 ? (
                                    <tr><td colSpan={8} className="py-10 text-center text-slate-500">Nothing outstanding. Only bills posted in the books (from the books start date) and opening balances are shown.</td></tr>
                                ) : data.parties.map((p) => (
                                    <tr key={p.ledgerId} className="border-b border-slate-100">
                                        <td className="px-3 py-2">
                                            <Link href={stmtLink(p.ledgerId)} className="font-medium hover:text-blue-600 hover:underline">{p.name}</Link>
                                            <div className="flex flex-wrap items-center gap-1 text-xs text-slate-400">
                                                {p.bills} bill(s){p.phone ? ` · ${p.phone}` : ""}{p.creditDays ? ` · ${p.creditDays} days credit` : ""}
                                                {p.overLimit && <Badge variant="outline" className="border-red-200 bg-red-50 text-red-700"><AlertTriangle className="mr-1 h-3 w-3" />Over limit ₹{formatAmount(p.creditLimit)}</Badge>}
                                            </div>
                                        </td>
                                        {KEYS.map((k) => <td key={k} className={`px-3 py-2 text-right font-mono ${k !== "notDue" && Number(p.buckets[k]) ? "text-red-600" : ""}`}>{amt(p.buckets[k])}</td>)}
                                        <td className="px-3 py-2 text-right font-mono font-semibold">{formatAmount(p.totalDue)}</td>
                                        <td className="px-3 py-2 text-right font-mono text-emerald-700">{amt(p.onAccount)}</td>
                                    </tr>
                                ))}
                            </tbody>
                            {data && !loading && (
                                <tfoot className="border-t-2 font-semibold">
                                    <tr>
                                        <td className="px-3 py-2">Total</td>
                                        {KEYS.map((k) => <td key={k} className="px-3 py-2 text-right font-mono">{formatAmount(data.totals[k])}</td>)}
                                        <td className="px-3 py-2 text-right font-mono">{formatAmount(data.totals.total)}</td>
                                        <td />
                                    </tr>
                                </tfoot>
                            )}
                        </table>
                    </div>
                </CardContent>
            </Card>
            {view === "party" && <TablePagination table={table} info={data} loading={loading} noun={type === "customers" ? "customer" : "supplier"} />}
            <p className="text-xs text-slate-500">Age is counted in days past each bill&apos;s due date (bill date + the party&apos;s credit days). Click a name for the full ledger statement. Record collections in Receipts &amp; Payments.</p>
        </div>
    );
}
