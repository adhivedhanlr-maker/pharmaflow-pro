"use client";

import { LedgerStatementView } from "@/components/accounting/ledger-statement-view";

export default function CustomerLedgerPage() {
    return <LedgerStatementView kind="CUSTOMER" />;
}
