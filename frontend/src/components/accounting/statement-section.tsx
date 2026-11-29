"use client";

import Link from "next/link";
import { StatementSection, formatAmount } from "@/lib/accounting-api";

/** One section of a P&L or Balance Sheet: groups with their ledgers (each clickable to its ledger) and a total. */
export function StatementSectionBlock({ section, ledgerLink, hideTitle = false }: { section: StatementSection; ledgerLink: (ledgerId: string) => string; hideTitle?: boolean }) {
    if (!section.groups.length) {
        return hideTitle ? null : (
            <div className="flex justify-between py-1.5 text-sm text-slate-400">
                <span>{section.title}</span><span className="font-mono">0.00</span>
            </div>
        );
    }
    return (
        <div className="py-1">
            {!hideTitle && (
                <div className="flex justify-between py-1 text-sm font-semibold text-slate-900">
                    <span>{section.title}</span>
                    <span className="font-mono">{formatAmount(section.total)}</span>
                </div>
            )}
            {section.groups.map((g, gi) => (
                <div key={`${gi}-${g.name}`} className="pl-3">
                    {section.groups.length > 1 && (
                        <div className="flex justify-between pt-1 text-xs font-medium uppercase text-slate-500">
                            <span>{g.name}</span><span className="font-mono">{formatAmount(g.total)}</span>
                        </div>
                    )}
                    {g.lines.map((l) => (
                        <div key={l.ledgerId || l.name} className="flex justify-between py-0.5 pl-3 text-sm text-slate-700">
                            {l.ledgerId ? (
                                <Link href={ledgerLink(l.ledgerId)} className="hover:text-blue-600 hover:underline">{l.name}</Link>
                            ) : <span>{l.name}</span>}
                            <span className={`font-mono ${Number(l.amount) < 0 ? "text-red-600" : ""}`}>{formatAmount(l.amount)}</span>
                        </div>
                    ))}
                </div>
            ))}
        </div>
    );
}
