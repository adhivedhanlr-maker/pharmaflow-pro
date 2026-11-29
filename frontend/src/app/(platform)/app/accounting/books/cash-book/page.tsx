"use client";

import { LedgerStatementView } from "@/components/accounting/ledger-statement-view";

export default function CashBookPage() {
    return <LedgerStatementView kind="CASH" />;
}
