"use client";

import { useState } from "react";
import { toast } from "sonner";
import { DatabaseBackup } from "lucide-react";
import { useAuth } from "@/context/auth-context";
import { accountingFetch, todayYmd } from "@/lib/accounting-api";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";

/** Admin: download a complete JSON copy of this client's accounting data. */
export function BackupCard() {
    const { token } = useAuth();
    const [busy, setBusy] = useState(false);

    const download = async () => {
        setBusy(true);
        try {
            const data = await accountingFetch<{ tenant?: { slug?: string | null }; counts?: Record<string, number> }>(token, "/backup");
            const blob = new Blob([JSON.stringify(data, null, 2)], { type: "application/json" });
            const url = URL.createObjectURL(blob);
            const a = document.createElement("a");
            a.href = url;
            a.download = `accounting-backup-${data?.tenant?.slug ?? "books"}-${todayYmd()}.json`;
            document.body.appendChild(a);
            a.click();
            a.remove();
            setTimeout(() => URL.revokeObjectURL(url), 1000);
            toast.success(`Backup downloaded (${data?.counts?.vouchers ?? 0} vouchers)`);
        } catch (e) {
            toast.error((e as Error).message);
        } finally {
            setBusy(false);
        }
    };

    return (
        <Card>
            <CardHeader>
                <CardTitle className="flex items-center gap-2 text-base"><DatabaseBackup className="h-4 w-4 text-blue-600" /> Accounting backup</CardTitle>
                <CardDescription>
                    Download a complete copy of this business&apos;s books — chart of accounts, ledgers, every voucher, bill settlements, cheques,
                    closing stock and year-end records — as one file. Keep it safe or share it with your auditor. The whole database is also
                    backed up automatically by the hosting provider.
                </CardDescription>
            </CardHeader>
            <CardContent>
                <Button variant="outline" onClick={download} disabled={busy}>{busy ? "Preparing…" : "Download backup"}</Button>
            </CardContent>
        </Card>
    );
}
