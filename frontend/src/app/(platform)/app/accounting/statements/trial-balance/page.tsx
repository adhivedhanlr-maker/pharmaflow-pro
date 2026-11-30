"use client";

import { Fragment, useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { toast } from "sonner";
import { AlertTriangle, CheckCircle2, Download, Printer } from "lucide-react";
import { useAuth } from "@/context/auth-context";
import { TrialBalance, accountingFetch, financialYearStart, formatAmount, formatDate, todayYmd } from "@/lib/accounting-api";
import { downloadCsv, openPrintWindow, printReport } from "@/lib/report-export";
import { SortHeader, TablePagination, TableSearch, allRowsQuery, useServerTable } from "@/components/accounting/server-table";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Skeleton } from "@/components/ui/skeleton";
import { Card, CardContent } from "@/components/ui/card";

const amt = (v: string) => (Number(v) ? formatAmount(v) : "");

export default function TrialBalancePage() {
    const { token } = useAuth();
    const [from, setFrom] = useState(financialYearStart());
    const [to, setTo] = useState(todayYmd());
    const [includeZero, setIncludeZero] = useState(false);
    const [data, setData] = useState<TrialBalance | null>(null);
    const [loading, setLoading] = useState(true);
    const table = useServerTable<"code" | "name" | "group" | "opening" | "debit" | "credit" | "closing">({ defaultSort: "code", resetKey: `${from}|${to}|${includeZero}` });

    const load = useCallback(async () => {
        setLoading(true);
        try {
            const params = new URLSearchParams(table.query);
            params.set("from", from);
            params.set("to", to);
            if (includeZero) params.set("includeZero", "true");
            setData(await accountingFetch<TrialBalance>(token, `/statements/trial-balance?${params}`));
        } catch (e) {
            toast.error((e as Error).message);
            setData(null);
        } finally {
            setLoading(false);
        }
    }, [token, from, to, includeZero, table.query]);

    useEffect(() => {
        if (token) load();
    }, [token, load]);

    // Group headings only when rows are ordered by code or group; other sorts show one flat list.
    const grouped = useMemo(() => {
        const rows = data?.rows ?? [];
        if (table.sortBy !== "code" && table.sortBy !== "group") return rows.length ? [["", rows] as [string, TrialBalance["rows"]]] : [];
        const out: [string, TrialBalance["rows"]][] = [];
        for (const row of rows) {
            const last = out[out.length - 1];
            if (last && last[0] === row.topGroup) last[1].push(row);
            else out.push([row.topGroup, [row]]);
        }
        return out;
    }, [data, table.sortBy]);

    const headers = ["Code", "Account", "Group", "Opening Dr", "Opening Cr", "Period Dr", "Period Cr", "Closing Dr", "Closing Cr"];
    const flat = (d: TrialBalance) => d.rows.map((r) => [r.code ?? "", r.name, r.groupName, r.opening.dr, r.opening.cr, r.period.dr, r.period.cr, r.closing.dr, r.closing.cr]);
    const t = data?.totals;
    const fetchAll = () => {
        const params = allRowsQuery(table);
        params.set("from", from);
        params.set("to", to);
        if (includeZero) params.set("includeZero", "true");
        return accountingFetch<TrialBalance>(token, `/statements/trial-balance?${params}`);
    };
    const exportCsv = async () => {
        try {
            const d = await fetchAll();
            const x = d.totals;
            downloadCsv(`Trial Balance ${d.from} to ${d.to}`, headers, [...flat(d), ["", "Total", "", x.openingDr, x.openingCr, x.periodDr, x.periodCr, x.closingDr, x.closingCr]]);
        } catch (e) {
            toast.error((e as Error).message);
        }
    };
    const print = async () => {
        const win = openPrintWindow();
        if (!win) return toast.error("Allow pop-ups for this site to print");
        try {
            const d = await fetchAll();
            const x = d.totals;
            printReport({
                title: "Trial Balance", subtitle: `${formatDate(d.from)} to ${formatDate(d.to)}`, headers,
                rows: flat(d).map((r) => r.map((c, i) => (i >= 3 ? amt(c) : c))), numeric: [3, 4, 5, 6, 7, 8],
                footer: ["", "Total", "", formatAmount(x.openingDr), formatAmount(x.openingCr), formatAmount(x.periodDr), formatAmount(x.periodCr), formatAmount(x.closingDr), formatAmount(x.closingCr)],
            }, win);
        } catch (e) {
            win.close();
            toast.error((e as Error).message);
        }
    };

    return (
        <div className="space-y-4">
            <div className="flex flex-col gap-3 md:flex-row md:items-end">
                <div className="space-y-1.5">
                    <Label htmlFor="tb-from">From</Label>
                    <Input id="tb-from" type="date" value={from} onChange={(e) => setFrom(e.target.value)} />
                </div>
                <div className="space-y-1.5">
                    <Label htmlFor="tb-to">To</Label>
                    <Input id="tb-to" type="date" value={to} onChange={(e) => setTo(e.target.value)} />
                </div>
                <TableSearch table={table} placeholder="Search account, code or group" className="md:max-w-xs" />
                <label className="flex items-center gap-2 pb-2 text-sm text-slate-600">
                    <Switch checked={includeZero} onCheckedChange={setIncludeZero} /> Include zero-balance accounts
                </label>
                <div className="flex gap-2 md:ml-auto">
                    <Button variant="outline" onClick={exportCsv} disabled={!data}><Download className="mr-2 h-4 w-4" /> Excel</Button>
                    <Button variant="outline" onClick={print} disabled={!data}><Printer className="mr-2 h-4 w-4" /> Print</Button>
                </div>
            </div>

            {data && (data.balanced ? (
                <div className="flex items-center gap-2 rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-2 text-sm text-emerald-800">
                    <CheckCircle2 className="h-4 w-4" /> Debit and credit totals match.
                </div>
            ) : (
                <div className="flex items-start gap-2 rounded-lg border border-amber-200 bg-amber-50 px-4 py-2 text-sm text-amber-900">
                    <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
                    <span>
                        Totals differ by ₹{formatAmount(data.openingDifference.amount)} ({data.openingDifference.side === "DR" ? "more debit" : "more credit"}) because the
                        opening balances entered in <Link href="/app/accounting/ledgers" className="font-medium underline">Ledger Masters</Link> do not balance.
                        Every voucher itself balances — no adjusting entry is added to hide this.
                    </span>
                </div>
            ))}

            <Card>
                <CardContent className="p-0">
                    <div className="acct-scroll">
                        <table className="w-full min-w-[900px] text-sm">
                            <thead className="border-b bg-slate-50 text-xs uppercase text-slate-500">
                                <tr>
                                    <th rowSpan={2} className="px-3 py-2 text-left">
                                        <div className="flex items-center gap-1 whitespace-nowrap">
                                            <SortHeader table={table} field="code" label="Code" />
                                            <span className="text-slate-300">·</span>
                                            <SortHeader table={table} field="name" label="Account" />
                                            <span className="text-slate-300">·</span>
                                            <SortHeader table={table} field="group" label="Group" />
                                        </div>
                                    </th>
                                    <th colSpan={2} className="px-3 pt-2 text-center"><SortHeader table={table} field="opening" label="Opening" /></th>
                                    <th colSpan={2} className="px-3 pt-2 text-center">During period</th>
                                    <th colSpan={2} className="px-3 pt-2 text-center"><SortHeader table={table} field="closing" label="Closing" /></th>
                                </tr>
                                <tr>
                                    <th className="px-3 pb-2 text-right">Dr (₹)</th>
                                    <th className="px-3 pb-2 text-right">Cr (₹)</th>
                                    <th className="px-3 pb-2 text-right"><SortHeader table={table} field="debit" label="Dr (₹)" align="right" /></th>
                                    <th className="px-3 pb-2 text-right"><SortHeader table={table} field="credit" label="Cr (₹)" align="right" /></th>
                                    <th className="px-3 pb-2 text-right">Dr (₹)</th>
                                    <th className="px-3 pb-2 text-right">Cr (₹)</th>
                                </tr>
                            </thead>
                            <tbody>
                                {loading || !data ? (
                                    Array.from({ length: 10 }).map((_, i) => <tr key={i}><td colSpan={7} className="px-3 py-2"><Skeleton className="h-4 w-full" /></td></tr>)
                                ) : grouped.length === 0 ? (
                                    <tr><td colSpan={7} className="py-10 text-center text-slate-500">{table.debouncedSearch ? "No accounts match the search." : "No balances in this period."}</td></tr>
                                ) : (
                                    grouped.map(([top, rows], gi) => (
                                        <Fragment key={`${gi}-${top}`}>
                                            {top && <tr className="bg-slate-50/60"><td colSpan={7} className="px-3 py-1.5 text-xs font-semibold uppercase text-slate-500">{top}</td></tr>}
                                            {rows.map((r) => (
                                                <tr key={r.ledgerId} className="border-b border-slate-100">
                                                    <td className="px-3 py-1.5">
                                                        <Link href={`/app/accounting/books/ledger?ledgerId=${r.ledgerId}&from=${data.from}&to=${data.to}`} className="hover:text-blue-600 hover:underline">
                                                            {r.code && <span className="mr-2 font-mono text-xs text-slate-400">{r.code}</span>}{r.name}
                                                        </Link>
                                                        {!top && <div className="text-xs text-slate-400">{r.groupName}</div>}
                                                    </td>
                                                    {[r.opening.dr, r.opening.cr, r.period.dr, r.period.cr, r.closing.dr, r.closing.cr].map((v, i) => (
                                                        <td key={i} className="px-3 py-1.5 text-right font-mono">{amt(v)}</td>
                                                    ))}
                                                </tr>
                                            ))}
                                        </Fragment>
                                    ))
                                )}
                            </tbody>
                            {data && t && !loading && (
                                <tfoot className="border-t-2 font-semibold">
                                    <tr>
                                        <td className="px-3 py-2">Total (all accounts)</td>
                                        {[t.openingDr, t.openingCr, t.periodDr, t.periodCr, t.closingDr, t.closingCr].map((v, i) => (
                                            <td key={i} className="px-3 py-2 text-right font-mono">{formatAmount(v)}</td>
                                        ))}
                                    </tr>
                                    <tr className="text-xs font-normal text-slate-500">
                                        <td colSpan={7} className="px-3 pb-2">
                                            Memo: closing stock on {formatDate(data.to)} ₹{formatAmount(data.closingStockMemo.value)} (used in Profit &amp; Loss and Balance Sheet; the Stock ledger above shows opening stock).
                                        </td>
                                    </tr>
                                </tfoot>
                            )}
                        </table>
                    </div>
                </CardContent>
            </Card>
            <TablePagination table={table} info={data} loading={loading} noun="account" />
        </div>
    );
}
