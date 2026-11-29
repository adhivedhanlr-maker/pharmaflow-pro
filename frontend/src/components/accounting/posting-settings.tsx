"use client";

import { useCallback, useEffect, useState } from "react";
import { toast } from "sonner";
import { CreditCard, RefreshCw } from "lucide-react";
import { useAuth } from "@/context/auth-context";
import { Ledger, accountingFetch } from "@/lib/accounting-api";
import { LedgerPicker, PickedLedger } from "@/components/accounting/ledger-picker";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Skeleton } from "@/components/ui/skeleton";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";

type MethodKey = "upiLedgerId" | "cardLedgerId" | "bankTransferLedgerId";
const METHODS: { key: MethodKey; label: string }[] = [
    { key: "upiLedgerId", label: "UPI sales" },
    { key: "cardLedgerId", label: "Card sales" },
    { key: "bankTransferLedgerId", label: "Bank-transfer sales" },
];

interface Pending {
    sales: number;
    purchases: number;
    salesReturns: number;
    purchaseReturns: number;
}

interface RunResult {
    posted: number;
    skipped: number;
    failed: { document: string; error: string }[];
}

/** Settings → which ledger non-cash sales go to, and posting of invoices not yet in the books. */
export function PostingSettings({ isAdmin, settings }: { isAdmin: boolean; settings: Partial<Record<MethodKey, string | null>> }) {
    const { token } = useAuth();
    const [picked, setPicked] = useState<Record<MethodKey, PickedLedger | null>>({ upiLedgerId: null, cardLedgerId: null, bankTransferLedgerId: null });
    const [savingMap, setSavingMap] = useState(false);
    const [pending, setPending] = useState<Pending | null>(null);
    const [pendingLoading, setPendingLoading] = useState(true);
    const [running, setRunning] = useState(false);
    const [lastRun, setLastRun] = useState<RunResult | null>(null);

    // Show names for the ledgers already chosen
    useEffect(() => {
        if (!token) return;
        METHODS.forEach(async ({ key }) => {
            const id = settings[key];
            if (!id) return;
            try {
                const l = await accountingFetch<Ledger>(token, `/ledgers/${id}`);
                if (l) setPicked((prev) => ({ ...prev, [key]: { id: l.id, name: l.name } }));
            } catch {
                /* ledger removed — leave blank */
            }
        });
    }, [token, settings]);

    const loadPending = useCallback(async () => {
        setPendingLoading(true);
        try {
            setPending(await accountingFetch<Pending>(token, "/posting/pending"));
        } catch (e) {
            toast.error((e as Error).message);
        } finally {
            setPendingLoading(false);
        }
    }, [token]);

    useEffect(() => {
        if (token) loadPending();
    }, [token, loadPending]);

    const saveMapping = async () => {
        setSavingMap(true);
        try {
            await accountingFetch(token, "/settings/payment-ledgers", {
                method: "PUT",
                body: Object.fromEntries(METHODS.map(({ key }) => [key, picked[key]?.id ?? null])),
            });
            toast.success("Payment ledgers saved");
        } catch (e) {
            toast.error((e as Error).message);
        } finally {
            setSavingMap(false);
        }
    };

    const runPosting = async () => {
        setRunning(true);
        try {
            const res = await accountingFetch<RunResult>(token, "/posting/run", { method: "POST" });
            setLastRun(res);
            if (res?.failed?.length) toast.warning(`Posted ${res.posted}. ${res.failed.length} could not be posted — see below.`);
            else toast.success(`Posted ${res?.posted ?? 0} document(s) to the books`);
            loadPending();
        } catch (e) {
            toast.error((e as Error).message);
        } finally {
            setRunning(false);
        }
    };

    const totalPending = pending ? pending.sales + pending.purchases + pending.salesReturns + pending.purchaseReturns : 0;

    return (
        <>
            <Card>
                <CardHeader>
                    <CardTitle className="flex items-center gap-2 text-base">
                        <CreditCard className="h-4 w-4 text-blue-600" /> Where non-cash sales go
                    </CardTitle>
                    <CardDescription>
                        Cash sales go to Cash in Hand and credit sales to the customer. Choose the bank account each other payment
                        type lands in. Leave empty to use the built-in &quot;UPI / Card Collections&quot; ledger.
                    </CardDescription>
                </CardHeader>
                <CardContent className="space-y-3">
                    {METHODS.map(({ key, label }) => (
                        <div key={key} className="grid items-center gap-1.5 sm:grid-cols-[10rem_1fr_auto]">
                            <Label>{label}</Label>
                            {isAdmin ? (
                                <LedgerPicker kind="BANK" value={picked[key]} placeholder="UPI / Card Collections (default)"
                                    onChange={(l) => setPicked((prev) => ({ ...prev, [key]: l }))} />
                            ) : (
                                <span className="text-sm text-slate-700">{picked[key]?.name ?? "UPI / Card Collections (default)"}</span>
                            )}
                            {isAdmin && picked[key] && (
                                <Button variant="ghost" size="sm" onClick={() => setPicked((prev) => ({ ...prev, [key]: null }))}>Use default</Button>
                            )}
                        </div>
                    ))}
                    {isAdmin && (
                        <Button onClick={saveMapping} disabled={savingMap}>{savingMap ? "Saving…" : "Save"}</Button>
                    )}
                </CardContent>
            </Card>

            <Card>
                <CardHeader>
                    <CardTitle className="flex items-center gap-2 text-base">
                        <RefreshCw className="h-4 w-4 text-blue-600" /> Post invoices to the books
                    </CardTitle>
                    <CardDescription>
                        New sales, purchases and returns are posted automatically. Documents created before you set the books start
                        date (but dated on or after it) are posted here — each one only once.
                    </CardDescription>
                </CardHeader>
                <CardContent className="space-y-3">
                    {pendingLoading ? (
                        <Skeleton className="h-16 w-full" />
                    ) : pending ? (
                        <div className="grid grid-cols-2 gap-2 text-sm sm:grid-cols-4">
                            {[
                                ["Sales", pending.sales],
                                ["Purchases", pending.purchases],
                                ["Sales returns", pending.salesReturns],
                                ["Purchase returns", pending.purchaseReturns],
                            ].map(([label, n]) => (
                                <div key={label as string} className="rounded-md border border-slate-200 px-3 py-2">
                                    <div className="text-xs text-slate-500">{label}</div>
                                    <div className="text-lg font-semibold text-slate-900">{n}</div>
                                </div>
                            ))}
                        </div>
                    ) : null}
                    {isAdmin && (
                        <Button onClick={runPosting} disabled={running || totalPending === 0}>
                            {running ? "Posting…" : totalPending === 0 ? "Nothing to post" : `Post ${totalPending} document(s)`}
                        </Button>
                    )}
                    {lastRun?.failed?.length ? (
                        <div className="rounded-md border border-amber-200 bg-amber-50 p-3 text-xs text-amber-900">
                            <div className="mb-1 font-semibold">Could not post:</div>
                            <ul className="list-disc space-y-0.5 pl-4">
                                {lastRun.failed.slice(0, 20).map((f) => <li key={f.document}>{f.document}: {f.error}</li>)}
                            </ul>
                        </div>
                    ) : null}
                </CardContent>
            </Card>
        </>
    );
}
