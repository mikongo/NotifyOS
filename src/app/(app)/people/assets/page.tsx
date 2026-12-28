import Link from "next/link";
import { listAssets } from "@services/hr-onboarding";
import { listEmployees } from "@services/people";
import { hasPermission } from "@services/rbac";
import { EmptyRow } from "@/components/list-controls";
import { Badge } from "@/components/ui/badge";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { formatDate, titleCase } from "@/lib/format";
import { DatabaseNotice } from "@/components/database-notice";
import { db } from "@/lib/server/db";
import { requireUser } from "@/lib/server/session";
import { AssetActions, NewAsset } from "../people-checklists";

export default async function AssetsPage() {
  const user = await requireUser("hr.read");
  const canWrite = hasPermission(user, "hr.write");
  const [assets, employees] = await Promise.all([listAssets(db, user), listEmployees(db, user)]);
  const options = employees.filter((e) => e.status !== "TERMINATED").map((e) => ({ value: e.id, label: `${e.fullName} (${e.employeeNumber})` }));
  return (
    <>
      <DatabaseNotice feature="hr" />
      {canWrite && <div className="mb-4 flex justify-end"><NewAsset /></div>}
      <div className="overflow-x-auto rounded-lg border bg-card">
        <Table>
          <TableHeader><TableRow><TableHead>Tag</TableHead><TableHead>Name</TableHead><TableHead>Serial number</TableHead><TableHead>Status</TableHead><TableHead>Held by</TableHead>{canWrite && <TableHead className="text-right">Actions</TableHead>}</TableRow></TableHeader>
          <TableBody>
            {assets.map((asset) => (
              <TableRow key={asset.id} data-testid={`asset-${asset.tag}`}>
                <TableCell className="whitespace-nowrap font-medium">{asset.tag}</TableCell>
                <TableCell>{asset.name}{asset.category && <span className="block text-xs text-muted-foreground">{asset.category}</span>}</TableCell>
                <TableCell>{asset.serialNumber}</TableCell>
                <TableCell><Badge variant="outline">{titleCase(asset.status)}</Badge></TableCell>
                <TableCell>{asset.holder && <><Link href={`/people/${asset.holder.id}`} className="underline-offset-2 hover:underline">{asset.holder.fullName}</Link><span className="block text-xs text-muted-foreground">since {formatDate(asset.holder.since)}</span></>}</TableCell>
                {canWrite && <TableCell><AssetActions asset={asset} employees={options} /></TableCell>}
              </TableRow>
            ))}
            {assets.length === 0 && <EmptyRow colSpan={canWrite ? 6 : 5}>No assets recorded yet.</EmptyRow>}
          </TableBody>
        </Table>
      </div>
    </>
  );
}
