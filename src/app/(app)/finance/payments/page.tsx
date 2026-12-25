import Link from "next/link";
import { listPayments } from "@services/finance";
import { EmptyRow } from "@/components/list-controls";
import { Badge } from "@/components/ui/badge";
import { DownloadLink } from "@/components/download-link";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { formatDate, formatMoney, toClient } from "@/lib/format";
import { db } from "@/lib/server/db";
import { requireUser } from "@/lib/server/session";

export default async function PaymentsPage() {
  await requireUser("finance.read");
  const items = toClient(await listPayments(db));
  return (
    <>
      <p className="mb-4 text-sm text-muted-foreground">Record a payment from its invoice. Each payment has a receipt to download.</p>
      <div className="overflow-x-auto rounded-lg border bg-card">
        <Table>
          <TableHeader><TableRow><TableHead>Date</TableHead><TableHead>Invoice</TableHead><TableHead>Reference</TableHead><TableHead>Into</TableHead><TableHead className="text-right">Amount</TableHead><TableHead /></TableRow></TableHeader>
          <TableBody>
            {items.map((row) => (
              <TableRow key={row.id}>
                <TableCell className="whitespace-nowrap">{formatDate(row.date)}</TableCell>
                <TableCell><Link href={`/finance/invoices/${row.invoice.id}`} className="underline-offset-2 hover:underline">{row.invoice.number}</Link><span className="block text-xs text-muted-foreground">{row.invoice.organisation.name}</span></TableCell>
                <TableCell>{row.providerRef}</TableCell>
                <TableCell>{row.bankAccount?.name}</TableCell>
                <TableCell className="text-right whitespace-nowrap">{formatMoney(row.amount, row.invoice.currency)}</TableCell>
                <TableCell>{row.reversedAt ? <Badge variant="destructive">Reversed</Badge> : <DownloadLink href={`/api/v1/payments/${row.id}/receipt`} label={`Download receipt for ${row.providerRef}`}>Receipt</DownloadLink>}</TableCell>
              </TableRow>
            ))}
            {items.length === 0 && <EmptyRow colSpan={6}>No payments yet.</EmptyRow>}
          </TableBody>
        </Table>
      </div>
    </>
  );
}
