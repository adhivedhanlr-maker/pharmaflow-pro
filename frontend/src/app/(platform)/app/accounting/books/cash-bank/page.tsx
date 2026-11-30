"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { toast } from "sonner";
import { Banknote, Building2, Download, FileCheck2, Printer } from "lucide-react";
import { useAuth } from "@/context/auth-context";
import { CashBankSummary, accountingFetch, financialYearStart, formatAmount, formatDate, formatSided, todayYmd } from "@/lib/accounting-api";
import { downloadCsv, printReport } from "@/lib/report-export";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Skeleton } from "@/components/ui/skeleton";
import { Card, CardContent } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";

const KIND_LABEL = { CASH: "Cash", BANK: "Bank", CHEQUES: "Cheques in hand" } as const;

export default function CashBankPage() {
    const { token } = useAuth();
    const [from, setFrom] = useState(financialYearStart());
    const [to, setTo] = useState(todayYmd());
    const [data, setData] = useState<CashBankSummary | null>(null);
    const [loading, setLoading] = useState(true);

    const load = useCallback(async () => {
        setLoading(true);
        try {
            setData(await accountingFetch<CashBankSummary>(token, `/books/cash-bank?from=${from}&to=${to}`));
        } catch (e) {
            toast.error((e as Error).message);
            setData(null);
        } finally {
            setLoading(false);
        }
    }, [token, from, to]);

    useEffect(() => {
        if (token) load();
    }, [token, load]);

    const headers = ["Account", "Type", "Opening", "Money in", "Money out", "Closing"];
    const rows = () => (data?.accounts ?? []).map((a) => [a.name, KIND_LABEL[a.kind], formatSided(a.opening), formatAmount(a.inflow), formatAmount(a.outflow), formatSided(a.closing)]);

    const exportCsv = () => data && downloadCsv(`Cash and Bank ${data.from} to ${data.to}`, headers, rows());
    const print = () => {
        if (!data) return;
        const ok = printReport({ title: "Cash & Bank Summary", subtitle: `${formatDate(data.from)} to ${formatDate(data.to)}`, headers, rows: rows(), numeric: [2, 3, 4, 5] });
        if (!ok) toast.error("Allow pop-ups for this site to print");
    };

    const tiles = data ? [
        { label: "Cash", value: data.totals.cash, icon: Banknote },
        { label: "Bank", value: data.totals.bank, icon: Building2 },
        { label: "Cheques in hand", value: data.totals.chequesInHand, icon: FileCheck2 },
    ] : [];

    return (
        <div className="space-y-4">
            <div className="flex flex-col gap-3 md:flex-row md:items-end">
                <div className="space-y-1.5">
                    <Label htmlFor="cb-from">From</Label>
                    <Input id="cb-from" type="date" value={from} onChange={(e) => setFrom(e.target.value)} />
                </div>
                <div className="space-y-1.5">
                    <Label htmlFor="cb-to">To</Label>
                    <Input id="cb-to" type="date" value={to} onChange={(e) => setTo(e.target.value)} />
                </div>
                <div className="flex gap-2 md:ml-auto">
                    <Button variant="outline" onClick={exportCsv} disabled={!data}><Download className="mr-2 h-4 w-4" /> Excel</Button>
                    <Button variant="outline" onClick={print} disabled={!data}><Printer className="mr-2 h-4 w-4" /> Print</Button>
                </div>
            </div>

            <div className="grid gap-3 sm:grid-cols-3">
                {loading || !data
                    ? Array.from({ length: 3 }).map((_, i) => <Skeleton key={i} className="h-20 w-full" />)
                    : tiles.map(({ label, value, icon: Icon }) => (
                        <Card key={label}>
                            <CardContent className="flex items-center gap-3 py-4">
                                <Icon className="h-8 w-8 text-blue-600" />
                                <div>
                                    <div className="text-xs text-slate-500">{label} on {formatDate(data.to)}</div>
                                    <div className="font-mono text-lg font-semibold text-slate-900">₹{formatSided(value)}</div>
                                </div>
                            </CardContent>
                        </Card>
                    ))}
            </div>

            <Card>
                <CardContent className="p-0">
                    <div className="acct-scroll">
                        <Table>
                            <TableHeader>
                                <TableRow>
                                    <TableHead>Account</TableHead>
                                    <TableHead className="text-right">Opening (₹)</TableHead>
                                    <TableHead className="text-right">Money in (₹)</TableHead>
                                    <TableHead className="text-right">Money out (₹)</TableHead>
                                    <TableHead className="text-right">Closing (₹)</TableHead>
                                </TableRow>
                            </TableHeader>
                            <TableBody>
                                {loading || !data ? (
                                    Array.from({ length: 4 }).map((_, i) => (
                                        <TableRow key={i}>{Array.from({ length: 5 }).map((__, j) => <TableCell key={j}><Skeleton className="h-4 w-full" /></TableCell>)}</TableRow>
                                    ))
                                ) : data.accounts.length === 0 ? (
                                    <TableRow><TableCell colSpan={5} className="py-8 text-center text-slate-500">No cash or bank accounts yet.</TableCell></TableRow>
                                ) : (
                                    data.accounts.map((a) => (
                                        <TableRow key={a.id}>
                                            <TableCell>
                                                <Link href={`/app/accounting/books/ledger?ledgerId=${a.id}&from=${data.from}&to=${data.to}`} className="font-medium text-blue-600 hover:underline">
                                                    {a.name}
                                                </Link>
                                                <div className="text-xs text-slate-400">
                                                    {KIND_LABEL[a.kind]}{a.bankName ? ` · ${a.bankName}` : ""}{a.accountNumber ? ` · A/c ${a.accountNumber}` : ""}
                                                </div>
                                            </TableCell>
                                            <TableCell className="text-right font-mono text-sm">{formatSided(a.opening)}</TableCell>
                                            <TableCell className="text-right font-mono text-sm text-emerald-700">{formatAmount(a.inflow)}</TableCell>
                                            <TableCell className="text-right font-mono text-sm text-orange-700">{formatAmount(a.outflow)}</TableCell>
                                            <TableCell className="text-right font-mono text-sm font-semibold">{formatSided(a.closing)}</TableCell>
                                        </TableRow>
                                    ))
                                )}
                            </TableBody>
                        </Table>
                    </div>
                </CardContent>
            </Card>
            <p className="text-xs text-slate-500">Click an account to open its Cash Book / Bank Book with every entry and running balance.</p>
        </div>
    );
}
