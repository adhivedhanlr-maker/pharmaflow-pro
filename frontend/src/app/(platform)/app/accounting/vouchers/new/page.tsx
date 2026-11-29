"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { toast } from "sonner";
import { ArrowLeft, Plus, Trash2 } from "lucide-react";
import { useAuth } from "@/context/auth-context";
import {
    MANUAL_VOUCHER_TYPES, VOUCHER_TYPE_HINTS, VOUCHER_TYPE_LABELS, VoucherType, VoucherView,
    accountingFetch, formatAmount, paiseToText, toPaise, todayYmd,
} from "@/lib/accounting-api";
import { LedgerPicker, PickedLedger } from "@/components/accounting/ledger-picker";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Skeleton } from "@/components/ui/skeleton";
import { Textarea } from "@/components/ui/textarea";
import { Card, CardContent } from "@/components/ui/card";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";

interface Row {
    key: number;
    ledger: PickedLedger | null;
    debit: string;
    credit: string;
}

let rowKey = 0;
const newRow = (debit = "", credit = ""): Row => ({ key: ++rowKey, ledger: null, debit, credit });

export default function VoucherEntryPage() {
    const { token } = useAuth();
    const router = useRouter();

    const [editingId, setEditingId] = useState<string | null>(null);
    const [loading, setLoading] = useState(false);
    const [type, setType] = useState<VoucherType>("RECEIPT");
    const [date, setDate] = useState(todayYmd());
    const [reference, setReference] = useState("");
    const [narration, setNarration] = useState("");
    const [rows, setRows] = useState<Row[]>(() => [newRow(), newRow()]);
    const [saving, setSaving] = useState<"draft" | "post" | null>(null);
    const lastAmountRef = useRef<HTMLInputElement | null>(null);

    // Editing an existing draft: /app/accounting/vouchers/new?id=...
    useEffect(() => {
        const id = new URLSearchParams(window.location.search).get("id");
        if (!id || !token) return;
        setEditingId(id);
        setLoading(true);
        accountingFetch<VoucherView>(token, `/vouchers/${id}`)
            .then((v) => {
                if (v?.status !== "DRAFT") {
                    toast.error("Only draft vouchers can be edited.");
                    router.replace("/app/accounting/vouchers");
                    return;
                }
                setType(v.type);
                setDate(v.date.slice(0, 10));
                setReference(v.reference ?? "");
                setNarration(v.narration ?? "");
                setRows((v.lines ?? []).map((l) => ({
                    key: ++rowKey,
                    ledger: { id: l.ledger.id, name: l.ledger.name },
                    debit: Number(l.debit) ? l.debit : "",
                    credit: Number(l.credit) ? l.credit : "",
                })));
            })
            .catch((e) => toast.error((e as Error).message))
            .finally(() => setLoading(false));
    }, [token, router]);

    const totals = useMemo(() => {
        let dr = 0, cr = 0, invalid = false;
        for (const r of rows) {
            const d = toPaise(r.debit), c = toPaise(r.credit);
            if (d === null || c === null) invalid = true;
            dr += d ?? 0;
            cr += c ?? 0;
        }
        return { dr, cr, diff: dr - cr, invalid };
    }, [rows]);

    const filledRows = rows.filter((r) => r.ledger || r.debit.trim() || r.credit.trim());
    const rowProblems = filledRows.some((r) => {
        const d = toPaise(r.debit) ?? 0, c = toPaise(r.credit) ?? 0;
        return !r.ledger || (d > 0) === (c > 0);
    });
    const canPost = !totals.invalid && !rowProblems && filledRows.length >= 2 && totals.dr > 0 && totals.diff === 0;

    const updateRow = (key: number, patch: Partial<Row>) =>
        setRows((prev) => prev.map((r) => (r.key === key ? { ...r, ...patch } : r)));

    /** Adds a line pre-filled with whatever amount is needed to balance the voucher. */
    const addRow = useCallback(() => {
        setRows((prev) => {
            let dr = 0, cr = 0;
            for (const r of prev) {
                dr += toPaise(r.debit) ?? 0;
                cr += toPaise(r.credit) ?? 0;
            }
            const diff = dr - cr;
            return [...prev, diff > 0 ? newRow("", paiseToText(diff)) : diff < 0 ? newRow(paiseToText(-diff), "") : newRow()];
        });
    }, []);

    const removeRow = (key: number) => setRows((prev) => (prev.length <= 2 ? prev : prev.filter((r) => r.key !== key)));

    const save = useCallback(async (action: "draft" | "post") => {
        if (totals.invalid) return toast.error("Amounts must be numbers with up to 2 decimals.");
        if (rowProblems) return toast.error("Each line needs a ledger and either a debit or a credit amount.");
        if (filledRows.length < 2) return toast.error("Add at least one debit line and one credit line.");
        if (action === "post" && totals.diff !== 0) return toast.error("Debit and credit totals must be equal before posting.");

        const body = {
            type, date, reference, narration, action,
            lines: filledRows.map((r) => ({
                ledgerId: r.ledger!.id,
                debit: paiseToText(toPaise(r.debit) ?? 0),
                credit: paiseToText(toPaise(r.credit) ?? 0),
            })),
        };
        setSaving(action);
        try {
            let saved: VoucherView;
            if (editingId) {
                saved = await accountingFetch<VoucherView>(token, `/vouchers/${editingId}`, { method: "PUT", body });
                if (action === "post") saved = await accountingFetch<VoucherView>(token, `/vouchers/${editingId}/post`, { method: "POST" });
            } else {
                saved = await accountingFetch<VoucherView>(token, "/vouchers", { method: "POST", body });
            }
            toast.success(action === "post" ? `Posted ${saved?.number ?? "voucher"}` : "Draft saved");
            router.push(`/app/accounting/vouchers?open=${saved?.id ?? ""}`);
        } catch (e) {
            toast.error((e as Error).message);
        } finally {
            setSaving(null);
        }
    }, [totals, rowProblems, filledRows, type, date, reference, narration, editingId, token, router]);

    // Keyboard: Ctrl+Enter = post, Ctrl+S = save draft
    useEffect(() => {
        const onKey = (e: KeyboardEvent) => {
            if (!(e.ctrlKey || e.metaKey) || saving) return;
            if (e.key === "Enter") {
                e.preventDefault();
                save("post");
            } else if (e.key.toLowerCase() === "s") {
                e.preventDefault();
                save("draft");
            }
        };
        window.addEventListener("keydown", onKey);
        return () => window.removeEventListener("keydown", onKey);
    }, [save, saving]);

    if (loading) {
        return (
            <div className="space-y-3">
                <Skeleton className="h-10 w-full" />
                <Skeleton className="h-48 w-full" />
            </div>
        );
    }

    return (
        <div className="space-y-4">
            <div className="flex items-center gap-2">
                <Button asChild variant="ghost" size="sm">
                    <Link href="/app/accounting/vouchers"><ArrowLeft className="mr-1 h-4 w-4" /> Vouchers</Link>
                </Button>
                {editingId && <span className="text-sm font-medium text-amber-700">Editing a draft voucher</span>}
            </div>

            <Card>
                <CardContent className="space-y-4 pt-6">
                    <div className="grid gap-3 sm:grid-cols-3">
                        <div className="space-y-1.5">
                            <Label>Voucher type</Label>
                            <Select value={type} onValueChange={(v) => setType(v as VoucherType)}>
                                <SelectTrigger><SelectValue /></SelectTrigger>
                                <SelectContent>
                                    {MANUAL_VOUCHER_TYPES.map((t) => (
                                        <SelectItem key={t} value={t}>{VOUCHER_TYPE_LABELS[t]}</SelectItem>
                                    ))}
                                </SelectContent>
                            </Select>
                        </div>
                        <div className="space-y-1.5">
                            <Label htmlFor="v-date">Date</Label>
                            <Input id="v-date" type="date" value={date} onChange={(e) => setDate(e.target.value)} />
                        </div>
                        <div className="space-y-1.5">
                            <Label htmlFor="v-ref">Reference no.</Label>
                            <Input id="v-ref" value={reference} placeholder="Bill / cheque / UTR no." onChange={(e) => setReference(e.target.value)} />
                        </div>
                    </div>
                    {VOUCHER_TYPE_HINTS[type] && <p className="text-xs text-slate-500">{VOUCHER_TYPE_HINTS[type]}</p>}

                    <div className="acct-scroll">
                        <table className="w-full min-w-[560px] text-sm">
                            <thead>
                                <tr className="border-b text-left text-xs uppercase text-slate-500">
                                    <th className="w-8 py-2">#</th>
                                    <th className="py-2">Ledger</th>
                                    <th className="w-36 py-2 text-right">Debit (₹)</th>
                                    <th className="w-36 py-2 text-right">Credit (₹)</th>
                                    <th className="w-10" />
                                </tr>
                            </thead>
                            <tbody>
                                {rows.map((r, i) => {
                                    const isLast = i === rows.length - 1;
                                    const onAmountKey = (e: React.KeyboardEvent<HTMLInputElement>) => {
                                        if (e.key === "Enter" && !e.ctrlKey && !e.metaKey && isLast) {
                                            e.preventDefault();
                                            addRow();
                                        }
                                    };
                                    return (
                                        <tr key={r.key} className="border-b last:border-0">
                                            <td className="py-2 text-slate-400">{i + 1}</td>
                                            <td className="py-2 pr-2">
                                                <LedgerPicker value={r.ledger} onChange={(ledger) => updateRow(r.key, { ledger })} />
                                            </td>
                                            <td className="py-2 pr-2">
                                                <Input
                                                    inputMode="decimal"
                                                    className="text-right font-mono"
                                                    value={r.debit}
                                                    aria-label={`Line ${i + 1} debit`}
                                                    onChange={(e) => updateRow(r.key, { debit: e.target.value, ...(e.target.value ? { credit: "" } : {}) })}
                                                    onKeyDown={onAmountKey}
                                                    ref={isLast ? lastAmountRef : undefined}
                                                />
                                            </td>
                                            <td className="py-2 pr-2">
                                                <Input
                                                    inputMode="decimal"
                                                    className="text-right font-mono"
                                                    value={r.credit}
                                                    aria-label={`Line ${i + 1} credit`}
                                                    onChange={(e) => updateRow(r.key, { credit: e.target.value, ...(e.target.value ? { debit: "" } : {}) })}
                                                    onKeyDown={onAmountKey}
                                                />
                                            </td>
                                            <td className="py-2 text-right">
                                                <Button type="button" size="icon" variant="ghost" disabled={rows.length <= 2}
                                                    onClick={() => removeRow(r.key)} aria-label={`Remove line ${i + 1}`}>
                                                    <Trash2 className="h-4 w-4" />
                                                </Button>
                                            </td>
                                        </tr>
                                    );
                                })}
                            </tbody>
                            <tfoot>
                                <tr className="border-t-2 font-semibold">
                                    <td />
                                    <td className="py-2">
                                        <Button type="button" variant="outline" size="sm" onClick={addRow}>
                                            <Plus className="mr-1 h-4 w-4" /> Add line
                                        </Button>
                                    </td>
                                    <td className="py-2 pr-2 text-right font-mono">{formatAmount(totals.dr / 100)}</td>
                                    <td className="py-2 pr-2 text-right font-mono">{formatAmount(totals.cr / 100)}</td>
                                    <td />
                                </tr>
                                {totals.diff !== 0 && (
                                    <tr>
                                        <td />
                                        <td colSpan={3} className="pb-2 text-right text-sm font-medium text-red-600">
                                            Difference ₹{formatAmount(Math.abs(totals.diff) / 100)} — {totals.diff > 0 ? "credit" : "debit"} side is short
                                        </td>
                                        <td />
                                    </tr>
                                )}
                            </tfoot>
                        </table>
                    </div>

                    <div className="space-y-1.5">
                        <Label htmlFor="v-narration">Narration</Label>
                        <Textarea id="v-narration" rows={2} value={narration} placeholder="What is this entry for?" onChange={(e) => setNarration(e.target.value)} />
                    </div>

                    <div className="flex flex-col-reverse gap-2 sm:flex-row sm:items-center sm:justify-between">
                        <p className="text-xs text-slate-400">Ctrl+Enter to post · Ctrl+S to save draft · Enter on the last amount adds a line</p>
                        <div className="flex gap-2">
                            <Button type="button" variant="outline" disabled={saving !== null} onClick={() => save("draft")}>
                                {saving === "draft" ? "Saving…" : "Save as draft"}
                            </Button>
                            <Button type="button" disabled={saving !== null || !canPost} onClick={() => save("post")}>
                                {saving === "post" ? "Posting…" : "Post voucher"}
                            </Button>
                        </div>
                    </div>
                </CardContent>
            </Card>
        </div>
    );
}
