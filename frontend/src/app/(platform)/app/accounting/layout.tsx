"use client";

import { useEffect } from "react";
import { usePathname } from "next/navigation";
import { useAuth } from "@/context/auth-context";
import { loadPrintCompany } from "@/lib/report-export";
import { ShieldAlert } from "lucide-react";
import { ACCOUNTING_PERMISSION_KEYS, accountingPageFor, accountingPermissionFor } from "@/components/accounting/accounting-menu";
import { useMyPermissions } from "@/hooks/use-my-permissions";
import { Skeleton } from "@/components/ui/skeleton";

/**
 * Accounting pages. Each page needs its own permission (Settings → Role Permissions → Accounting);
 * Admin always has all. Each page gets its own heading and description; navigation is in the sidebar.
 */
export default function AccountingLayout({ children }: { children: React.ReactNode }) {
    const pathname = usePathname();
    const page = accountingPageFor(pathname);
    const { loading, can, canAny } = useMyPermissions();
    const { token } = useAuth();

    // Company name, address, GSTIN… for the header of every printed accounting report
    useEffect(() => {
        void loadPrintCompany(token);
    }, [token]);

    if (loading) {
        return (
            <div className="space-y-4">
                <Skeleton className="h-8 w-64" />
                <Skeleton className="h-4 w-96 max-w-full" />
                <Skeleton className="h-64 w-full" />
            </div>
        );
    }

    const needed = accountingPermissionFor(pathname);
    if (needed ? !can(needed) : !canAny(ACCOUNTING_PERMISSION_KEYS)) {
        return (
            <div className="flex flex-col items-center justify-center space-y-3 py-20 text-center">
                <ShieldAlert className="h-12 w-12 text-red-500" />
                <h1 className="text-xl font-bold">No access to {page.title}</h1>
                <p className="max-w-sm text-slate-500">Ask your admin to turn this page on for your role in Settings → Role Permissions → Accounting.</p>
            </div>
        );
    }

    return (
        <div className="space-y-6">
            <div>
                <h1 className="text-2xl font-bold tracking-tight">{page.title}</h1>
                <p className="text-muted-foreground">{page.description}</p>
            </div>
            {children}
        </div>
    );
}
