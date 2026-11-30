"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { toast } from "sonner";
import { CheckCircle2, Circle, Lock, LockOpen } from "lucide-react";
import { useAuth } from "@/context/auth-context";
import { isAdminLikeRole } from "@/lib/roles";
import { FinancialYearList, FinancialYearRow, accountingFetch, formatAmount, formatDate } from "@/lib/accounting-api";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import { Skeleton } from "@/components/ui/skeleton";
import { Textarea } from "@/components/ui/textarea";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";

export default function FinancialYearsPage() {
    const { token, user } = useAuth();
    const isAdmin = isAdminLikeRole(user?.role);
    const [data, setData] = useState<FinancialYearList | null>(null);
    const [loading, setLoading] = useState(true);
    const [action, setAction] = useState<{ year: FinancialYearRow; kind: "close" | "reopen" } | null>(null);
    const [reason, setReason] = useState("");
    const [busy, setBusy] = useState(false);

    const load = useCallback(async () => {
        setLoading(true);
        try {
            setData(await accountingFetch<FinancialYearList>(token, "/financial-years"));
        } catch (e) {
            toast.error((e as Error).message);
        } finally {
            setLoading(false);
        }
    }, [token]);

    useEffect(() => {
        if (token) load();
    }, [token, load]);

    const run = async () => {
        if (!action) return;
        if (action.kind === "reopen" && !reason.trim()) return toast.error("Enter the reason");
        setBusy(true);
        try {
            await accountingFetch(token, `/financial-years/${action.year.code}/${action.kind}`, { method: "POST", body: action.kind === "reopen" ? { reason } : undefined });
            toast.success(action.kind === "close" ? `${action.year.label} closed and locked` : `${action.year.label} reopened`);
            setAction(null);
            setReason("");
            load();
        } catch (e) {
            toast.error((e as Error).message);
        } finally {
            setBusy(false);
        }
    };

    const latestClosed = data?.years.find((y) => y.status === "CLOSED")?.code;

    if (loading) return <Skeleton className="h-64 w-full" />;
    if (!data?.booksStartDate) {
        return (
            <Card><CardContent className="py-12 text-center text-slate-500">
                Set the books start date in <Link href="/app/accounting/settings" className="text-blue-600 underline">Accounting Settings</Link> first.
            </CardContent></Card>
        );
    }

    return (
        <div className="space-y-4">
            <p className="text-sm text-slate-600">
                Closing a year moves its profit (or loss) to <strong>Retained Earnings</strong>, carries the closing stock forward as next year&apos;s opening stock,
                and locks the year. Every ledger&apos;s closing balance is automatically the next year&apos;s opening, and unpaid bills carry forward.
                {data.lockedUntil && <> Books are locked up to <strong>{formatDate(data.lockedUntil)}</strong>.</>}
            </p>

            {data.years.map((y) => (
                <Card key={y.code}>
                    <CardHeader className="pb-2">
                        <CardTitle className="flex flex-wrap items-center gap-2 text-base">
                            {y.label}
                            <span className="text-sm font-normal text-slate-500">{formatDate(y.startDate)} – {formatDate(y.endDate)}</span>
                            {y.status === "CLOSED"
                                ? <Badge className="bg-slate-800"><Lock className="mr-1 h-3 w-3" />Closed</Badge>
                                : <Badge variant="outline" className="border-emerald-200 bg-emerald-50 text-emerald-700">Open</Badge>}
                        </CardTitle>
                    </CardHeader>
                    <CardContent className="space-y-3">
                        <div className="flex flex-wrap gap-6 text-sm">
                            <div>
                                <div className="text-xs text-slate-500">{y.status === "CLOSED" ? "Net profit transferred" : "Net profit so far"}</div>
                                <div className={`font-mono text-lg font-semibold ${Number(y.netProfit) < 0 ? "text-red-600" : "text-slate-900"}`}>₹{formatAmount(y.netProfit)}</div>
                            </div>
                            {y.closingStock && (
                                <div>
                                    <div className="text-xs text-slate-500">Closing stock carried forward</div>
                                    <div className="font-mono text-lg font-semibold">₹{formatAmount(y.closingStock)}</div>
                                </div>
                            )}
                            {y.closedAt && <div className="text-xs text-slate-500">Closed {new Date(y.closedAt).toLocaleString("en-IN")}</div>}
                            {y.reopenedAt && y.status === "OPEN" && <div className="text-xs text-amber-700">Reopened {new Date(y.reopenedAt).toLocaleString("en-IN")} — {y.reopenReason}</div>}
                        </div>

                        {y.checks && (
                            <ul className="space-y-1 text-sm">
                                {y.checks.items.map((c) => (
                                    <li key={c.key} className={`flex items-center gap-2 ${c.ok ? "text-slate-600" : "text-amber-800"}`}>
                                        {c.ok ? <CheckCircle2 className="h-4 w-4 text-emerald-600" /> : <Circle className="h-4 w-4 text-amber-500" />}
                                        {c.key === "closingStock" && !c.ok
                                            ? <Link href="/app/accounting/statements/closing-stock" className="underline">{c.label}</Link>
                                            : c.label}
                                    </li>
                                ))}
                            </ul>
                        )}

                        <div className="flex flex-wrap gap-2">
                            {y.closingVoucherId && (
                                <Button asChild variant="outline" size="sm"><Link href={`/app/accounting/vouchers?open=${y.closingVoucherId}`}>View year-end entry</Link></Button>
                            )}
                            {isAdmin && y.status === "OPEN" && (
                                <Button size="sm" disabled={!y.checks?.ready} onClick={() => setAction({ year: y, kind: "close" })}>
                                    <Lock className="mr-1 h-4 w-4" /> Close {y.label}
                                </Button>
                            )}
                            {isAdmin && y.status === "CLOSED" && y.code === latestClosed && (
                                <Button size="sm" variant="outline" className="text-amber-700" onClick={() => { setAction({ year: y, kind: "reopen" }); setReason(""); }}>
                                    <LockOpen className="mr-1 h-4 w-4" /> Reopen
                                </Button>
                            )}
                        </div>
                        {!isAdmin && <p className="text-xs text-slate-500">Only an Admin can close or reopen a year.</p>}
                    </CardContent>
                </Card>
            ))}

            <Dialog open={action !== null} onOpenChange={(o) => { if (!o && !busy) setAction(null); }}>
                <DialogContent className="sm:max-w-md">
                    {action && (
                        <>
                            <DialogHeader>
                                <DialogTitle>{action.kind === "close" ? `Close ${action.year.label}?` : `Reopen ${action.year.label}?`}</DialogTitle>
                                <DialogDescription>
                                    {action.kind === "close"
                                        ? `A year-end entry dated ${formatDate(action.year.endDate)} moves the net profit of ₹${formatAmount(action.year.netProfit)} to Retained Earnings and carries the closing stock forward. The year is then locked — nothing more can be posted into it.`
                                        : "The year-end entry is reversed (kept for the record) and the year is unlocked so corrections can be made. Close it again afterwards."}
                                </DialogDescription>
                            </DialogHeader>
                            {action.kind === "reopen" && (
                                <div className="space-y-1.5">
                                    <Label htmlFor="fy-reason">Reason</Label>
                                    <Textarea id="fy-reason" rows={2} value={reason} autoFocus onChange={(e) => setReason(e.target.value)} placeholder="e.g. Auditor's adjustment" />
                                </div>
                            )}
                            <DialogFooter>
                                <Button variant="outline" onClick={() => setAction(null)} disabled={busy}>Back</Button>
                                <Button onClick={run} disabled={busy}>{busy ? "Working…" : action.kind === "close" ? "Close year" : "Reopen year"}</Button>
                            </DialogFooter>
                        </>
                    )}
                </DialogContent>
            </Dialog>
        </div>
    );
}
