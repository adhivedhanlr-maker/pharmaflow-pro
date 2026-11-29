"use client";

import { useCallback, useEffect, useState } from "react";
import { toast } from "sonner";
import { Boxes, Trash2 } from "lucide-react";
import { useAuth } from "@/context/auth-context";
import { ClosingStockView, accountingFetch, formatAmount, formatDate, isValidAmount, todayYmd } from "@/lib/accounting-api";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Skeleton } from "@/components/ui/skeleton";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";

export default function ClosingStockPage() {
    const { token } = useAuth();
    const [asOf, setAsOf] = useState(todayYmd());
    const [value, setValue] = useState("");
    const [note, setNote] = useState("");
    const [data, setData] = useState<ClosingStockView | null>(null);
    const [loading, setLoading] = useState(true);
    const [saving, setSaving] = useState(false);

    const load = useCallback(async () => {
        setLoading(true);
        try {
            const d = await accountingFetch<ClosingStockView>(token, `/statements/closing-stock?asOf=${asOf}`);
            setData(d);
            setValue(d?.saved?.value ?? "");
            setNote(d?.saved?.note ?? "");
        } catch (e) {
            toast.error((e as Error).message);
        } finally {
            setLoading(false);
        }
    }, [token, asOf]);

    useEffect(() => {
        if (token) load();
    }, [token, load]);

    const save = async (useLive: boolean) => {
        if (!useLive && (!value.trim() || !isValidAmount(value))) return toast.error("Enter the stock value (up to 2 decimals)");
        setSaving(true);
        try {
            await accountingFetch(token, "/statements/closing-stock", { method: "PUT", body: { asOf, value, useLive, note } });
            toast.success(`Closing stock for ${formatDate(asOf)} saved`);
            load();
        } catch (e) {
            toast.error((e as Error).message);
        } finally {
            setSaving(false);
        }
    };

    const remove = async (date: string) => {
        try {
            await accountingFetch(token, `/statements/closing-stock?asOf=${date}`, { method: "DELETE" });
            toast.success("Removed");
            load();
        } catch (e) {
            toast.error((e as Error).message);
        }
    };

    const isToday = asOf >= todayYmd();

    return (
        <div className="grid gap-4 lg:grid-cols-2">
            <Card>
                <CardHeader>
                    <CardTitle className="flex items-center gap-2 text-base"><Boxes className="h-4 w-4 text-blue-600" /> Closing stock value</CardTitle>
                    <CardDescription>
                        Profit depends on the value of stock left at the end of the period. Today&apos;s value is worked out from your batches
                        (quantity × cost price). For a month-end or year-end, save the value on that date — or enter the figure from a physical stock count.
                    </CardDescription>
                </CardHeader>
                <CardContent className="space-y-4">
                    <div className="space-y-1.5">
                        <Label htmlFor="cs-date">Date</Label>
                        <Input id="cs-date" type="date" value={asOf} onChange={(e) => setAsOf(e.target.value)} className="w-48" />
                    </div>
                    {loading || !data ? <Skeleton className="h-32 w-full" /> : (
                        <>
                            <div className="rounded-lg border border-slate-200 p-3 text-sm">
                                <div className="flex justify-between"><span className="text-slate-600">Current stock at cost ({data.live.batches} batches)</span><span className="font-mono font-semibold">₹{formatAmount(data.live.value)}</span></div>
                                {Number(data.live.expiredValue) > 0 && (
                                    <div className="flex justify-between text-xs text-amber-700"><span>of which expired</span><span className="font-mono">₹{formatAmount(data.live.expiredValue)}</span></div>
                                )}
                                <div className="mt-2 flex justify-between border-t pt-2">
                                    <span className="text-slate-600">Saved for {formatDate(data.asOf)}</span>
                                    <span className="font-mono font-semibold">{data.saved ? `₹${formatAmount(data.saved.value)} (${data.saved.method === "MANUAL" ? "entered" : "from batches"})` : "—"}</span>
                                </div>
                            </div>
                            {isToday && (
                                <Button variant="outline" onClick={() => save(true)} disabled={saving}>Save current batch value for {formatDate(asOf)}</Button>
                            )}
                            <div className="grid gap-3 sm:grid-cols-[1fr_2fr]">
                                <div className="space-y-1.5">
                                    <Label htmlFor="cs-value">Value from stock count (₹)</Label>
                                    <Input id="cs-value" inputMode="decimal" className="text-right font-mono" value={value} onChange={(e) => setValue(e.target.value)} />
                                </div>
                                <div className="space-y-1.5">
                                    <Label htmlFor="cs-note">Note</Label>
                                    <Input id="cs-note" value={note} placeholder="e.g. Physical count 31 March" onChange={(e) => setNote(e.target.value)} />
                                </div>
                            </div>
                            <Button onClick={() => save(false)} disabled={saving}>{saving ? "Saving…" : "Save entered value"}</Button>
                        </>
                    )}
                </CardContent>
            </Card>

            <Card>
                <CardHeader>
                    <CardTitle className="text-base">Saved closing stock</CardTitle>
                    <CardDescription>The value saved for a date is also the opening stock of the next day.</CardDescription>
                </CardHeader>
                <CardContent className="p-0">
                    <div className="acct-scroll">
                    <Table>
                        <TableHeader>
                            <TableRow>
                                <TableHead>Date</TableHead>
                                <TableHead className="text-right">Value (₹)</TableHead>
                                <TableHead>Source</TableHead>
                                <TableHead className="w-10" />
                            </TableRow>
                        </TableHeader>
                        <TableBody>
                            {!data?.history.length ? (
                                <TableRow><TableCell colSpan={4} className="py-8 text-center text-slate-500">Nothing saved yet.</TableCell></TableRow>
                            ) : data.history.map((h) => (
                                <TableRow key={h.asOf}>
                                    <TableCell>{formatDate(h.asOf)}</TableCell>
                                    <TableCell className="text-right font-mono">{formatAmount(h.value)}</TableCell>
                                    <TableCell className="text-sm text-slate-600">{h.method === "MANUAL" ? "Entered" : "From batches"}{h.note ? ` · ${h.note}` : ""}</TableCell>
                                    <TableCell>
                                        <Button size="icon" variant="ghost" aria-label={`Remove ${h.asOf}`} onClick={() => remove(h.asOf)}><Trash2 className="h-4 w-4" /></Button>
                                    </TableCell>
                                </TableRow>
                            ))}
                        </TableBody>
                    </Table>
                    </div>
                </CardContent>
            </Card>
        </div>
    );
}
