"use client";

import { LedgerStatementView } from "@/components/accounting/ledger-statement-view";

export default function BankBookPage() {
    return <LedgerStatementView kind="BANK" />;
}
