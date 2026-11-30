"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { toast } from "sonner";
import { AlertTriangle, ArrowDownLeft, ArrowUpRight, Banknote, Building2, FileCheck2, Info, Plus } from "lucide-react";
import { useAuth } from "@/context/auth-context";
import { AccountingDashboard, VOUCHER_TYPE_LABELS, accountingFetch, formatAmount, formatDate, formatSided } from "@/lib/accounting-api";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";

function Tile({ label, value, sub, href, tone }: { label: string; value: string; sub?: string; href?: string; tone?: "red" | "green" }) {
    const body = (
        <Card className="h-full transition-colors hover:border-blue-300">
            <CardContent className="py-4">
                <div className="text-xs text-slate-500">{label}</div>
                <div className={`font-mono text-xl font-semibold ${tone === "red" ? "text-red-600" : tone === "green" ? "text-emerald-700" : "text-slate-900"}`}>{value}</div>
                {sub && <div className="mt-0.5 text-xs text-slate-500">{sub}</div>}
            </CardContent>
        </Card>
    );
    return href ? <Link href={href}>{body}</Link> : body;
}

export default function AccountingDashboardPage() {
    const { token } = useAuth();
    const [data, setData] = useState<AccountingDashboard | null>(null);
    const [loading, setLoading] = useState(true);

    const load = useCallback(async () => {
        setLoading(true);
        try {
            setData(await accountingFetch<AccountingDashboard>(token, "/dashboard"));
        } catch (e) {
            toast.error((e as Error).message);
        } finally {
            setLoading(false);
        }
    }, [token]);

    useEffect(() => {
        if (token) load();
    }, [token, load]);

    if (loading || !data) {
        return (
            <div className="space-y-4">
                <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">{Array.from({ length: 8 }).map((_, i) => <Skeleton key={i} className="h-24 w-full" />)}</div>
                <Skeleton className="h-64 w-full" />
            </div>
        );
    }

    if (!data.ready) {
        return (
            <Card>
                <CardContent className="space-y-3 py-10 text-center">
                    <p className="text-slate-700">Accounting has not started yet.</p>
                    <p className="text-sm text-slate-500">Set the <strong>books start date</strong> and enter opening balances (capital, cash, bank, stock, customers and suppliers) to begin.</p>
                    <div className="flex justify-center gap-2">
                        <Button asChild><Link href="/app/accounting/settings">Accounting Settings</Link></Button>
                        <Button asChild variant="outline"><Link href="/app/accounting/ledgers">Ledger Masters</Link></Button>
                    </div>
                </CardContent>
            </Card>
        );
    }

    const np = Number(data.year.netProfit);
    return (
        <div className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2 text-sm text-slate-500">
                <span>Books from {formatDate(data.booksStartDate)}{data.lockedUntil ? ` · locked up to ${formatDate(data.lockedUntil)}` : ""}</span>
                <div className="flex flex-wrap gap-2">
                    <Button asChild size="sm"><Link href="/app/accounting/settlements/new?type=receipt"><ArrowDownLeft className="mr-1 h-4 w-4" /> Receipt</Link></Button>
                    <Button asChild size="sm" variant="outline"><Link href="/app/accounting/settlements/new?type=payment"><ArrowUpRight className="mr-1 h-4 w-4" /> Payment</Link></Button>
                    <Button asChild size="sm" variant="outline"><Link href="/app/accounting/vouchers/new"><Plus className="mr-1 h-4 w-4" /> Voucher</Link></Button>
                </div>
            </div>

            {data.alerts.length > 0 && (
                <div className="space-y-2">
                    {data.alerts.map((a, i) => (
                        <Link key={i} href={a.href} className={`flex items-center gap-2 rounded-lg border px-4 py-2 text-sm hover:underline ${a.level === "warning" ? "border-amber-200 bg-amber-50 text-amber-900" : "border-blue-200 bg-blue-50 text-blue-900"}`}>
                            {a.level === "warning" ? <AlertTriangle className="h-4 w-4 shrink-0" /> : <Info className="h-4 w-4 shrink-0" />} {a.text}
                        </Link>
                    ))}
                </div>
            )}

            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
                <Tile label="Cash in hand" value={`₹${formatSided(data.cash.cash)}`} href="/app/accounting/books/cash-bank" />
                <Tile label="Bank balance" value={`₹${formatSided(data.cash.bank)}`} href="/app/accounting/books/cash-bank" />
                <Tile label="Cheques in hand" value={`₹${formatAmount(data.cash.chequesInHand.amount)}`} sub={`${data.cash.chequesInHand.count} cheque(s) not cleared`} href="/app/accounting/cheques" />
                <Tile label={np >= 0 ? "Net profit this year" : "Net loss this year"} value={`₹${formatAmount(Math.abs(np))}`} sub={`Since ${formatDate(data.year.from)}`} tone={np >= 0 ? "green" : "red"} href="/app/accounting/statements/profit-and-loss" />
                <Tile label="To receive from customers" value={`₹${formatAmount(data.receivables.total)}`} sub={`₹${formatAmount(data.receivables.overdue)} overdue${data.receivables.overLimit ? ` · ${data.receivables.overLimit} over limit` : ""}`} tone={Number(data.receivables.overdue) > 0 ? "red" : undefined} href="/app/accounting/outstanding" />
                <Tile label="To pay suppliers" value={`₹${formatAmount(data.payables.total)}`} sub={`₹${formatAmount(data.payables.overdue)} overdue`} href="/app/accounting/outstanding" />
                <Tile label="Sales this month" value={`₹${formatAmount(data.month.sales)}`} sub={`Purchases ₹${formatAmount(data.month.purchases)}`} href="/app/accounting/books/day-book" />
                <Tile label="Expenses this month" value={`₹${formatAmount(data.month.expenses)}`} sub={`Net ${Number(data.month.netProfit) >= 0 ? "profit" : "loss"} ₹${formatAmount(Math.abs(Number(data.month.netProfit)))}`} href="/app/accounting/statements/profit-and-loss" />
            </div>

            <div className="grid gap-4 lg:grid-cols-[1fr_22rem]">
                <Card>
                    <CardHeader className="pb-2"><CardTitle className="text-base">Recent entries</CardTitle></CardHeader>
                    <CardContent className="p-0">
                        {data.recent.length === 0 ? <p className="px-6 py-6 text-sm text-slate-500">No entries yet.</p> : (
                            <ul className="divide-y">
                                {data.recent.map((v) => (
                                    <li key={v.id}>
                                        <Link href={`/app/accounting/vouchers?open=${v.id}`} className="flex items-center justify-between gap-3 px-6 py-2 text-sm hover:bg-slate-50">
                                            <span className="min-w-0">
                                                <span className="font-mono text-xs text-blue-600">{v.number}</span>
                                                <span className="ml-2 text-slate-500">{VOUCHER_TYPE_LABELS[v.type]} · {formatDate(v.date)}</span>
                                                {v.narration && <span className="block truncate text-xs text-slate-400">{v.narration}</span>}
                                            </span>
                                            <span className={`shrink-0 font-mono ${v.status === "CANCELLED" ? "text-slate-400 line-through" : ""}`}>₹{formatAmount(v.totalAmount)}</span>
                                        </Link>
                                    </li>
                                ))}
                            </ul>
                        )}
                    </CardContent>
                </Card>
                <Card>
                    <CardHeader className="pb-2"><CardTitle className="text-base">Cash &amp; bank accounts</CardTitle></CardHeader>
                    <CardContent className="space-y-1 text-sm">
                        {data.cash.accounts.map((a) => (
                            <Link key={a.id} href={`/app/accounting/books/ledger?ledgerId=${a.id}`} className="flex items-center justify-between rounded px-2 py-1.5 hover:bg-slate-50">
                                <span className="flex items-center gap-2">{a.kind === "CASH" ? <Banknote className="h-4 w-4 text-slate-400" /> : <Building2 className="h-4 w-4 text-slate-400" />}{a.name}</span>
                                <span className="font-mono">{formatSided(a.closing)}</span>
                            </Link>
                        ))}
                        <Link href="/app/accounting/bank-reconciliation" className="flex items-center gap-2 px-2 pt-2 text-xs text-blue-600 hover:underline"><FileCheck2 className="h-3 w-3" /> Reconcile with bank statement</Link>
                    </CardContent>
                </Card>
            </div>
        </div>
    );
}
