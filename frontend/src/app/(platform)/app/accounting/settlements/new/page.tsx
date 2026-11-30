"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { ArrowLeft, Wand2 } from "lucide-react";
import { useAuth } from "@/context/auth-context";
import {
    Outstanding, SettlementDirection, SettlementMode,
    accountingFetch, formatAmount, formatDate, paiseToText, toPaise, todayYmd,
} from "@/lib/accounting-api";
import { LedgerPicker, PickedLedger } from "@/components/accounting/ledger-picker";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import { Skeleton } from "@/components/ui/skeleton";
import { Textarea } from "@/components/ui/textarea";
import { Card, CardContent } from "@/components/ui/card";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";

export default function NewSettlementPage() {
    const { token } = useAuth();
    const router = useRouter();

    const [direction, setDirection] = useState<SettlementDirection>("RECEIPT");
    const [party, setParty] = useState<PickedLedger | null>(null);
    const [date, setDate] = useState(todayYmd());
    const [mode, setMode] = useState<SettlementMode>("CASH");
    const [bank, setBank] = useState<PickedLedger | null>(null);
    const [amount, setAmount] = useState("");
    const [chequeNumber, setChequeNumber] = useState("");
    const [chequeDate, setChequeDate] = useState(todayYmd());
    const [drawerBank, setDrawerBank] = useState("");
    const [reference, setReference] = useState("");
    const [narration, setNarration] = useState("");
    const [outstanding, setOutstanding] = useState<Outstanding | null>(null);
    const [loadingBills, setLoadingBills] = useState(false);
    const [alloc, setAlloc] = useState<Record<string, string>>({});
    const [saving, setSaving] = useState(false);

    const isReceipt = direction === "RECEIPT";

    useEffect(() => {
        const type = new URLSearchParams(window.location.search).get("type");
        if (type === "payment") setDirection("PAYMENT");
    }, []);

    const loadBills = useCallback(async (ledgerId: string) => {
        setLoadingBills(true);
        setAlloc({});
        try {
            setOutstanding(await accountingFetch<Outstanding>(token, `/settlements/outstanding/${ledgerId}`));
        } catch (e) {
            toast.error((e as Error).message);
            setOutstanding(null);
        } finally {
            setLoadingBills(false);
        }
    }, [token]);

    useEffect(() => {
        if (party?.id && token) loadBills(party.id);
        else setOutstanding(null);
    }, [party?.id, token, loadBills]);

    const amountPaise = toPaise(amount);
    const allocPaise = useMemo(
        () => Object.values(alloc).reduce((t, v) => t + (toPaise(v) ?? 0), 0),
        [alloc],
    );
    const leftover = (amountPaise ?? 0) - allocPaise;
    const badAlloc = Object.entries(alloc).some(([key, v]) => {
        const p = toPaise(v);
        const bill = outstanding?.bills.find((b) => `${b.billType}:${b.billId}` === key);
        return p === null || (bill ? p > (toPaise(bill.due) ?? 0) : false);
    });
    const isPostDated = mode === "CHEQUE" && chequeDate > todayYmd();

    /** Settles the oldest bills first with the amount entered. */
    const autoAllocate = () => {
        let remaining = amountPaise ?? 0;
        if (remaining <= 0) return toast.error("Enter the amount first");
        const next: Record<string, string> = {};
        for (const b of outstanding?.bills ?? []) {
            if (remaining <= 0) break;
            const due = toPaise(b.due) ?? 0;
            const take = Math.min(due, remaining);
            if (take > 0) next[`${b.billType}:${b.billId}`] = paiseToText(take);
            remaining -= take;
        }
        setAlloc(next);
    };

    const save = async () => {
        if (!party) return toast.error(isReceipt ? "Choose the customer" : "Choose the supplier");
        if (!amountPaise) return toast.error("Enter the amount");
        if (badAlloc) return toast.error("A bill amount is invalid or more than its due");
        if (leftover < 0) return toast.error("Bills allocated are more than the amount");
        if ((mode === "BANK" || (mode === "CHEQUE" && !isReceipt)) && !bank) return toast.error("Choose the bank account");
        if (mode === "CHEQUE" && !chequeNumber.trim()) return toast.error("Enter the cheque number");

        setSaving(true);
        try {
            const res = await accountingFetch<{ voucherId: string | null; postDated: boolean }>(
                token, `/settlements/${isReceipt ? "receipt" : "payment"}`, {
                    method: "POST",
                    body: {
                        partyLedgerId: party.id, date, mode, amount: paiseToText(amountPaise),
                        moneyLedgerId: mode === "CASH" ? undefined : bank?.id,
                        reference, narration,
                        cheque: mode === "CHEQUE" ? { number: chequeNumber, date: chequeDate, drawerBank } : undefined,
                        allocations: Object.entries(alloc)
                            .filter(([, v]) => (toPaise(v) ?? 0) > 0)
                            .map(([key, v]) => {
                                const [billType, billId] = key.split(":");
                                return { billType, billId, amount: paiseToText(toPaise(v) ?? 0) };
                            }),
                    },
                });
            toast.success(res?.postDated
                ? "Post-dated cheque registered. It will be posted when accepted on its date."
                : `${isReceipt ? "Receipt" : "Payment"} saved`);
            router.push(res?.postDated ? "/app/accounting/cheques" : "/app/accounting/settlements");
        } catch (e) {
            toast.error((e as Error).message);
        } finally {
            setSaving(false);
        }
    };

    return (
        <div className="space-y-4">
            <div className="flex items-center gap-2">
                <Button asChild variant="ghost" size="sm">
                    <Link href="/app/accounting/settlements"><ArrowLeft className="mr-1 h-4 w-4" /> Receipts &amp; Payments</Link>
                </Button>
            </div>

            <Card>
                <CardContent className="space-y-4 pt-6">
                    <div className="grid gap-3 sm:grid-cols-3">
                        <div className="space-y-1.5">
                            <Label>Type</Label>
                            <Select value={direction} onValueChange={(v) => { setDirection(v as SettlementDirection); setParty(null); setAlloc({}); }}>
                                <SelectTrigger><SelectValue /></SelectTrigger>
                                <SelectContent>
                                    <SelectItem value="RECEIPT">Receipt from customer</SelectItem>
                                    <SelectItem value="PAYMENT">Payment to supplier</SelectItem>
                                </SelectContent>
                            </Select>
                        </div>
                        <div className="space-y-1.5 sm:col-span-2">
                            <Label>{isReceipt ? "Customer" : "Supplier"}</Label>
                            <LedgerPicker key={direction} kind={isReceipt ? "CUSTOMER" : "SUPPLIER"} value={party} onChange={setParty}
                                placeholder={isReceipt ? "Search customer…" : "Search supplier…"} />
                        </div>
                    </div>

                    <div className="grid gap-3 sm:grid-cols-4">
                        <div className="space-y-1.5">
                            <Label htmlFor="s-date">Date</Label>
                            <Input id="s-date" type="date" value={date} max={todayYmd()} onChange={(e) => setDate(e.target.value)} />
                        </div>
                        <div className="space-y-1.5">
                            <Label>Paid by</Label>
                            <Select value={mode} onValueChange={(v) => setMode(v as SettlementMode)}>
                                <SelectTrigger><SelectValue /></SelectTrigger>
                                <SelectContent>
                                    <SelectItem value="CASH">Cash</SelectItem>
                                    <SelectItem value="BANK">Bank transfer / UPI</SelectItem>
                                    <SelectItem value="CHEQUE">Cheque</SelectItem>
                                </SelectContent>
                            </Select>
                        </div>
                        <div className="space-y-1.5">
                            <Label htmlFor="s-amount">Amount (₹)</Label>
                            <Input id="s-amount" inputMode="decimal" className="text-right font-mono" value={amount} onChange={(e) => setAmount(e.target.value)} />
                        </div>
                        <div className="space-y-1.5">
                            <Label htmlFor="s-ref">Reference</Label>
                            <Input id="s-ref" value={reference} placeholder="UTR / receipt no." onChange={(e) => setReference(e.target.value)} />
                        </div>
                    </div>

                    {(mode === "BANK" || (mode === "CHEQUE" && !isReceipt)) && (
                        <div className="space-y-1.5 sm:max-w-md">
                            <Label>{isReceipt ? "Received into bank account" : "Paid from bank account"}</Label>
                            <LedgerPicker kind="BANK" value={bank} onChange={setBank} placeholder="Choose bank…" />
                        </div>
                    )}

                    {mode === "CHEQUE" && (
                        <div className="grid gap-3 rounded-lg border border-slate-200 p-3 sm:grid-cols-3">
                            <div className="space-y-1.5">
                                <Label htmlFor="c-no">Cheque no.</Label>
                                <Input id="c-no" value={chequeNumber} onChange={(e) => setChequeNumber(e.target.value)} />
                            </div>
                            <div className="space-y-1.5">
                                <Label htmlFor="c-date">Cheque date</Label>
                                <Input id="c-date" type="date" value={chequeDate} onChange={(e) => setChequeDate(e.target.value)} />
                            </div>
                            <div className="space-y-1.5">
                                <Label htmlFor="c-bank">{isReceipt ? "Customer's bank" : "Payee"}</Label>
                                <Input id="c-bank" value={drawerBank} placeholder="Optional" onChange={(e) => setDrawerBank(e.target.value)} />
                            </div>
                            <p className="text-xs text-slate-500 sm:col-span-3">
                                {isPostDated
                                    ? "Post-dated: the cheque is registered now and posted to the books when you accept it on its date (Cheques tab)."
                                    : isReceipt
                                        ? "The amount goes to “Cheques in Hand” and moves to the bank only when you mark the cheque cleared."
                                        : "The bank is credited now. Mark the cheque cleared when it appears in your bank statement."}
                            </p>
                        </div>
                    )}

                    {/* Outstanding bills */}
                    {party && (
                        <div className="space-y-2">
                            <div className="flex flex-wrap items-center justify-between gap-2">
                                <div className="text-sm">
                                    <span className="font-semibold text-slate-900">Unpaid bills</span>
                                    {outstanding && (
                                        <span className="ml-2 text-slate-500">
                                            Total due ₹{formatAmount(outstanding.totalDue)}
                                            {Number(outstanding.onAccount) > 0 && ` · Advance already held ₹${formatAmount(outstanding.onAccount)}`}
                                        </span>
                                    )}
                                </div>
                                <Button type="button" variant="outline" size="sm" onClick={autoAllocate} disabled={!outstanding?.bills.length}>
                                    <Wand2 className="mr-1 h-4 w-4" /> Auto-allocate (oldest first)
                                </Button>
                            </div>
                            <div className="acct-scroll rounded-lg border border-slate-200">
                                <table className="w-full min-w-[620px] text-sm">
                                    <thead className="bg-slate-50 text-left text-xs uppercase text-slate-500">
                                        <tr>
                                            <th className="px-3 py-2">Bill</th>
                                            <th className="px-3 py-2">Date</th>
                                            <th className="px-3 py-2">Due date</th>
                                            <th className="px-3 py-2 text-right">Due (₹)</th>
                                            <th className="w-40 px-3 py-2 text-right">Settle now (₹)</th>
                                        </tr>
                                    </thead>
                                    <tbody>
                                        {loadingBills ? (
                                            Array.from({ length: 3 }).map((_, i) => (
                                                <tr key={i}><td colSpan={5} className="px-3 py-2"><Skeleton className="h-4 w-full" /></td></tr>
                                            ))
                                        ) : !outstanding?.bills.length ? (
                                            <tr><td colSpan={5} className="px-3 py-6 text-center text-slate-500">No unpaid bills. The full amount will be kept as an advance.</td></tr>
                                        ) : (
                                            outstanding.bills.map((b) => {
                                                const key = `${b.billType}:${b.billId}`;
                                                return (
                                                    <tr key={key} className="border-t">
                                                        <td className="px-3 py-2 font-medium">{b.number}</td>
                                                        <td className="px-3 py-2">{formatDate(b.date)}</td>
                                                        <td className="px-3 py-2">
                                                            {formatDate(b.dueDate)}
                                                            {b.daysOverdue > 0 && <Badge variant="outline" className="ml-2 border-red-200 bg-red-50 text-red-700">{b.daysOverdue}d overdue</Badge>}
                                                        </td>
                                                        <td className="px-3 py-2 text-right font-mono">{formatAmount(b.due)}</td>
                                                        <td className="px-3 py-2">
                                                            <Input inputMode="decimal" className="h-8 text-right font-mono" value={alloc[key] ?? ""}
                                                                aria-label={`Settle ${b.number}`}
                                                                onChange={(e) => setAlloc((prev) => ({ ...prev, [key]: e.target.value }))} />
                                                        </td>
                                                    </tr>
                                                );
                                            })
                                        )}
                                    </tbody>
                                </table>
                            </div>
                            <div className="flex flex-wrap justify-end gap-4 text-sm">
                                <span>Settled against bills: <strong className="font-mono">₹{formatAmount(allocPaise / 100)}</strong></span>
                                <span className={leftover < 0 ? "text-red-600" : "text-slate-600"}>
                                    {leftover < 0 ? "Over-allocated by " : "Kept as advance: "}
                                    <strong className="font-mono">₹{formatAmount(Math.abs(leftover) / 100)}</strong>
                                </span>
                            </div>
                        </div>
                    )}

                    <div className="space-y-1.5">
                        <Label htmlFor="s-narr">Narration</Label>
                        <Textarea id="s-narr" rows={2} value={narration} placeholder="Optional" onChange={(e) => setNarration(e.target.value)} />
                    </div>

                    <div className="flex justify-end gap-2">
                        <Button variant="outline" asChild><Link href="/app/accounting/settlements">Cancel</Link></Button>
                        <Button onClick={save} disabled={saving || !party || !amountPaise || leftover < 0 || badAlloc}>
                            {saving ? "Saving…" : isPostDated ? "Register post-dated cheque" : `Save ${isReceipt ? "receipt" : "payment"}`}
                        </Button>
                    </div>
                </CardContent>
            </Card>
        </div>
    );
}
