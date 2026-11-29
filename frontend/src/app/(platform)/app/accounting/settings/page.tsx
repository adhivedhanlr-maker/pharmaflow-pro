"use client";

import { useCallback, useEffect, useState } from "react";
import { toast } from "sonner";
import { CalendarDays, Lock } from "lucide-react";
import { useAuth } from "@/context/auth-context";
import { isAdminLikeRole } from "@/lib/roles";
import { accountingFetch } from "@/lib/accounting-api";
import { PostingSettings } from "@/components/accounting/posting-settings";
import { BackupCard } from "@/components/accounting/backup-card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Skeleton } from "@/components/ui/skeleton";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";

interface Settings {
    booksStartDate: string | null;
    lockedUntil: string | null;
    upiLedgerId: string | null;
    cardLedgerId: string | null;
    bankTransferLedgerId: string | null;
}

export default function AccountingSettingsPage() {
    const { token, user } = useAuth();
    const isAdmin = isAdminLikeRole(user?.role);
    const [loading, setLoading] = useState(true);
    const [saving, setSaving] = useState<"start" | "lock" | null>(null);
    const [booksStartDate, setBooksStartDate] = useState("");
    const [lockedUntil, setLockedUntil] = useState("");
    const [paymentLedgers, setPaymentLedgers] = useState<Partial<Settings>>({});

    const load = useCallback(async () => {
        setLoading(true);
        try {
            const data = await accountingFetch<Settings>(token, "/settings");
            setPaymentLedgers({ upiLedgerId: data?.upiLedgerId ?? null, cardLedgerId: data?.cardLedgerId ?? null, bankTransferLedgerId: data?.bankTransferLedgerId ?? null });
            setBooksStartDate(data?.booksStartDate ? data.booksStartDate.slice(0, 10) : "");
            setLockedUntil(data?.lockedUntil ? data.lockedUntil.slice(0, 10) : "");
        } catch (error) {
            toast.error((error as Error).message);
        } finally {
            setLoading(false);
        }
    }, [token]);

    useEffect(() => {
        if (token) load();
    }, [token, load]);

    const save = async (which: "start" | "lock") => {
        setSaving(which);
        try {
            const body = which === "start" ? { booksStartDate: booksStartDate || null } : { lockedUntil: lockedUntil || null };
            await accountingFetch(token, "/settings", { method: "PUT", body });
            toast.success(which === "start" ? "Books start date saved" : lockedUntil ? "Period locked" : "Lock removed");
        } catch (error) {
            toast.error((error as Error).message);
            load();
        } finally {
            setSaving(null);
        }
    };

    if (loading) {
        return (
            <div className="grid gap-4 lg:grid-cols-2">
                <Skeleton className="h-48 w-full" />
                <Skeleton className="h-48 w-full" />
            </div>
        );
    }

    return (
        <div className="grid gap-4 lg:grid-cols-2">
            <Card>
                <CardHeader>
                    <CardTitle className="flex items-center gap-2 text-base">
                        <CalendarDays className="h-4 w-4 text-blue-600" /> Books start date
                    </CardTitle>
                    <CardDescription>
                        The date your accounts begin. Ledger opening balances are as of this date, and nothing can be posted
                        before it. Usually the start of a financial year, e.g. 1 April.
                    </CardDescription>
                </CardHeader>
                <CardContent>
                    <form className="flex flex-col gap-3 sm:flex-row sm:items-end" onSubmit={(e) => { e.preventDefault(); save("start"); }}>
                        <div className="space-y-1.5">
                            <Label htmlFor="books-start">Books begin on</Label>
                            <Input id="books-start" type="date" value={booksStartDate} disabled={!isAdmin}
                                onChange={(e) => setBooksStartDate(e.target.value)} className="w-48" />
                        </div>
                        {isAdmin && <Button type="submit" disabled={saving !== null}>{saving === "start" ? "Saving…" : "Save"}</Button>}
                    </form>
                </CardContent>
            </Card>

            <Card>
                <CardHeader>
                    <CardTitle className="flex items-center gap-2 text-base">
                        <Lock className="h-4 w-4 text-blue-600" /> Lock books up to
                    </CardTitle>
                    <CardDescription>
                        Once a period is checked (e.g. after GST filing or audit), lock it. Nothing dated on or before this day
                        can be posted, edited or cancelled. Leave empty to keep all periods open.
                    </CardDescription>
                </CardHeader>
                <CardContent>
                    <form className="flex flex-col gap-3 sm:flex-row sm:items-end" onSubmit={(e) => { e.preventDefault(); save("lock"); }}>
                        <div className="space-y-1.5">
                            <Label htmlFor="locked-until">Locked up to and including</Label>
                            <Input id="locked-until" type="date" value={lockedUntil} disabled={!isAdmin}
                                onChange={(e) => setLockedUntil(e.target.value)} className="w-48" />
                        </div>
                        {isAdmin && <Button type="submit" disabled={saving !== null}>{saving === "lock" ? "Saving…" : "Save"}</Button>}
                    </form>
                </CardContent>
            </Card>

            <PostingSettings isAdmin={isAdmin} settings={paymentLedgers} />
            {isAdmin && <BackupCard />}

            {!isAdmin && <p className="text-xs text-slate-500 lg:col-span-2">Only an Admin can change these settings.</p>}
        </div>
    );
}
