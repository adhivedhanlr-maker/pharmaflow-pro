"use client";

import { Fragment, useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { toast } from "sonner";
import { Download, Printer } from "lucide-react";
import { SortHeader, TablePagination, TableSearch, allRowsQuery, useServerTable } from "@/components/accounting/server-table";
import { useAuth } from "@/context/auth-context";
import { DayBook, VOUCHER_TYPE_LABELS, VoucherType, accountingFetch, formatAmount, formatDate, todayYmd } from "@/lib/accounting-api";
import { downloadCsv, openPrintWindow, printReport } from "@/lib/report-export";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Skeleton } from "@/components/ui/skeleton";
import { Card, CardContent } from "@/components/ui/card";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";

const REGISTERS: VoucherType[] = ["SALES", "PURCHASE", "RECEIPT", "PAYMENT", "CONTRA", "JOURNAL", "SALES_RETURN", "PURCHASE_RETURN", "CREDIT_NOTE", "DEBIT_NOTE", "EXPENSE", "INCOME"];

export default function DayBookPage() {
    const { token } = useAuth();
    const [from, setFrom] = useState(todayYmd());
    const [to, setTo] = useState(todayYmd());
    const [type, setType] = useState("all");
    const [showCancelled, setShowCancelled] = useState(false);
    const [data, setData] = useState<DayBook | null>(null);
    const [loading, setLoading] = useState(true);

    const table = useServerTable<"date" | "number" | "type" | "amount">({ defaultSort: "date", resetKey: `${from}|${to}|${type}|${showCancelled}` });

    const load = useCallback(async () => {
        setLoading(true);
        try {
            const params = new URLSearchParams(table.query);
            params.set("from", from);
            params.set("to", to);
            if (type !== "all") params.set("type", type);
            if (showCancelled) params.set("showCancelled", "true");
            setData(await accountingFetch<DayBook>(token, `/books/day-book?${params}`));
        } catch (e) {
            toast.error((e as Error).message);
            setData(null);
        } finally {
            setLoading(false);
        }
    }, [token, from, to, type, showCancelled, table.query]);

    useEffect(() => {
        if (token) load();
    }, [token, load]);

    const title = type === "all" ? "Day Book" : `${VOUCHER_TYPE_LABELS[type as VoucherType]} Register`;
    const headers = ["Date", "Voucher no.", "Type", "Ledger", "Debit", "Credit"];
    const flatRows = (d: DayBook) =>
        d.vouchers.flatMap((v) =>
            v.lines.map((l, i) => [
                i === 0 ? formatDate(v.date) : "", i === 0 ? v.number ?? "" : "", i === 0 ? VOUCHER_TYPE_LABELS[v.type] : "",
                l.ledger, Number(l.debit) ? l.debit : "", Number(l.credit) ? l.credit : "",
            ]),
        );

    const fetchAll = () => {
        const params = allRowsQuery(table);
        params.set("from", from);
        params.set("to", to);
        if (type !== "all") params.set("type", type);
        if (showCancelled) params.set("showCancelled", "true");
        return accountingFetch<DayBook>(token, `/books/day-book?${params}`);
    };
    const exportCsv = async () => {
        try {
            const d = await fetchAll();
            downloadCsv(`${title} ${d.from} to ${d.to}`, headers, flatRows(d));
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
                title, subtitle: `${formatDate(d.from)} to ${formatDate(d.to)} · ${d.total} voucher(s)`,
                headers, numeric: [4, 5],
                rows: flatRows(d).map((r) => [r[0], r[1], r[2], r[3], r[4] ? formatAmount(r[4] as string) : "", r[5] ? formatAmount(r[5] as string) : ""]),
                footer: ["", "", "", "Total", formatAmount(d.totalAmount), formatAmount(d.totalAmount)],
            }, win);
        } catch (e) {
            win.close();
            toast.error((e as Error).message);
        }
    };


    return (
        <div className="space-y-4">
            <div className="flex flex-col gap-3 md:flex-row md:items-end">
                <TableSearch table={table} placeholder="Search voucher no., ledger, narration" className="md:max-w-xs" />
                <div className="space-y-1.5">
                    <Label>Register</Label>
                    <Select value={type} onValueChange={setType}>
                        <SelectTrigger className="md:w-56"><SelectValue /></SelectTrigger>
                        <SelectContent>
                            <SelectItem value="all">Day Book (all vouchers)</SelectItem>
                            {REGISTERS.map((t) => <SelectItem key={t} value={t}>{VOUCHER_TYPE_LABELS[t]} Register</SelectItem>)}
                        </SelectContent>
                    </Select>
                </div>
                <div className="space-y-1.5">
                    <Label htmlFor="db-from">From</Label>
                    <Input id="db-from" type="date" value={from} onChange={(e) => setFrom(e.target.value)} />
                </div>
                <div className="space-y-1.5">
                    <Label htmlFor="db-to">To</Label>
                    <Input id="db-to" type="date" value={to} onChange={(e) => setTo(e.target.value)} />
                </div>
                <div className="flex gap-2 md:ml-auto">
                    <Button variant="outline" onClick={exportCsv} disabled={!data}><Download className="mr-2 h-4 w-4" /> Excel</Button>
                    <Button variant="outline" onClick={print} disabled={!data}><Printer className="mr-2 h-4 w-4" /> Print</Button>
                </div>
            </div>
            <label className="flex items-center gap-2 text-sm text-slate-600">
                <Switch checked={showCancelled} onCheckedChange={setShowCancelled} /> Show cancelled vouchers and reversals
            </label>

            <Card>
                <CardContent className="p-0">
                    <div className="acct-scroll">
                        <table className="w-full min-w-[720px] text-sm">
                            <thead className="border-b bg-slate-50 text-left text-xs uppercase text-slate-500">
                                <tr>
                                    <th className="w-28 px-4 py-2"><SortHeader table={table} field="date" label="Date" /></th>
                                    <th className="w-56 px-4 py-2">
                                        <div className="flex items-center gap-1 whitespace-nowrap">
                                            <SortHeader table={table} field="number" label="Voucher" />
                                            <span className="text-slate-300">·</span>
                                            <SortHeader table={table} field="type" label="Type" />
                                        </div>
                                    </th>
                                    <th className="px-4 py-2">Ledger</th>
                                    <th className="px-4 py-2 text-right"><SortHeader table={table} field="amount" label="Debit (₹)" align="right" /></th>
                                    <th className="px-4 py-2 text-right">Credit (₹)</th>
                                </tr>
                            </thead>
                            <tbody>
                                {loading ? (
                                    Array.from({ length: 6 }).map((_, i) => (
                                        <tr key={i}><td colSpan={5} className="px-4 py-2"><Skeleton className="h-5 w-full" /></td></tr>
                                    ))
                                ) : !data?.vouchers.length ? (
                                    <tr><td colSpan={5} className="py-10 text-center text-slate-500">No vouchers in this period.</td></tr>
                                ) : (
                                    data.vouchers.map((v) => (
                                        <Fragment key={v.id}>
                                            {v.lines.map((l, i) => (
                                                <tr key={`${v.id}-${i}`} className={`${i === v.lines.length - 1 ? "border-b" : ""} ${v.status === "CANCELLED" || v.reversalOf ? "text-slate-400" : ""}`}>
                                                    <td className="px-4 py-1.5 align-top">{i === 0 ? formatDate(v.date) : ""}</td>
                                                    <td className="px-4 py-1.5 align-top">
                                                        {i === 0 && (
                                                            <>
                                                                <Link href={`/app/accounting/vouchers?open=${v.id}`} className="font-mono text-xs text-blue-600 hover:underline">{v.number}</Link>
                                                                <div className="text-xs text-slate-500">{VOUCHER_TYPE_LABELS[v.type]}{v.status === "CANCELLED" ? " · cancelled" : v.reversalOf ? ` · reversal of ${v.reversalOf}` : ""}</div>
                                                            </>
                                                        )}
                                                    </td>
                                                    <td className="px-4 py-1.5">
                                                        <span className={Number(l.credit) ? "pl-6" : ""}>{Number(l.credit) ? "To " : ""}{l.ledger}</span>
                                                        {i === v.lines.length - 1 && v.narration && <div className="pl-6 text-xs italic text-slate-400">({v.narration})</div>}
                                                    </td>
                                                    <td className="px-4 py-1.5 text-right font-mono">{Number(l.debit) ? formatAmount(l.debit) : ""}</td>
                                                    <td className="px-4 py-1.5 text-right font-mono">{Number(l.credit) ? formatAmount(l.credit) : ""}</td>
                                                </tr>
                                            ))}
                                        </Fragment>
                                    ))
                                )}
                            </tbody>
                            {data && !loading && data.vouchers.length > 0 && (
                                <tfoot>
                                    <tr className="border-t-2 font-semibold">
                                        <td colSpan={3} className="px-4 py-2">Total ({data.total} voucher{data.total === 1 ? "" : "s"})</td>
                                        <td className="px-4 py-2 text-right font-mono">{formatAmount(data.totalAmount)}</td>
                                        <td className="px-4 py-2 text-right font-mono">{formatAmount(data.totalAmount)}</td>
                                    </tr>
                                </tfoot>
                            )}
                        </table>
                    </div>
                </CardContent>
            </Card>

            <TablePagination table={table} info={data} loading={loading} noun="voucher" />
        </div>
    );
}
