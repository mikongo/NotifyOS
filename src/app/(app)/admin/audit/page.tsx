import Link from "next/link";
import { listAuditLogs } from "@services/identity";
import { hasPermission } from "@services/rbac";
import { securityOverview } from "@services/security-watch";
import { ActionButton } from "@/components/action-button";
import { PageHeader } from "@/components/forms";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { db } from "@/lib/server/db";
import { requireUser } from "@/lib/server/session";

const PAGE_SIZE = 50;

export default async function AuditPage({ searchParams }: { searchParams: Promise<{ action?: string; page?: string }> }) {
  const user = await requireUser("audit.read");
  const params = await searchParams;
  const action = params.action?.trim().slice(0, 64) || undefined;
  const page = Math.max(1, Number.parseInt(params.page ?? "1", 10) || 1);
  const rows = await listAuditLogs(db, { take: PAGE_SIZE + 1, skip: (page - 1) * PAGE_SIZE, action });
  const security = page === 1 && !action ? await securityOverview(db) : null;
  const hasMore = rows.length > PAGE_SIZE;
  const link = (target: number) => `/admin/audit?${new URLSearchParams({ ...(action ? { action } : {}), page: String(target) })}`;

  return (
    <section>
      <PageHeader title="Audit Logs" description="Who did what, and when. Newest first." />
      {security && (
        <Card className="mb-4" data-testid="security-watch">
          <CardHeader>
            <CardTitle>Security</CardTitle>
            <CardDescription>
              {security.reportedToday > 0 ? `${security.reportedToday} noticed in the last day.` : "No attack noticed in the last day."} Blocks end by themselves after an hour, or a day if it happens again.
            </CardDescription>
          </CardHeader>
          {(security.blocks.length > 0 || security.events.length > 0) && (
            <CardContent className="space-y-2 text-sm">
              {security.blocks.map((block) => (
                <div key={block.ip} className="flex flex-wrap items-center justify-between gap-2" data-testid="blocked-address">
                  <span><Badge variant="destructive">Blocked</Badge> <span className="font-mono">{block.ip}</span>, {block.what}, until {block.until.toISOString().replace("T", " ").slice(0, 16)} UTC</span>
                  {hasPermission(user, "users.manage") && <ActionButton url="/api/v1/security/unblock" body={{ ip: block.ip }} label="Unblock" confirm="Let this address try again?" />}
                </div>
              ))}
              {security.events.map((event) => (
                <p key={event.key} className="text-muted-foreground">{event.lastAt.toISOString().replace("T", " ").slice(0, 16)} UTC: {event.what}, {event.times} times ({event.ip})</p>
              ))}
            </CardContent>
          )}
        </Card>
      )}
      <form className="mb-4 flex max-w-md gap-2">
        <Input name="action" defaultValue={action} placeholder="Exact action, such as auth.login" aria-label="Filter by action" />
        <Button type="submit" variant="outline">Filter</Button>
      </form>
      <div className="overflow-x-auto rounded-lg border bg-card">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>When</TableHead>
              <TableHead>Who</TableHead>
              <TableHead>Action</TableHead>
              <TableHead>Target</TableHead>
              <TableHead>Details</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {rows.slice(0, PAGE_SIZE).map((row) => (
              <TableRow key={row.id}>
                <TableCell className="whitespace-nowrap">{row.createdAt.toISOString().replace("T", " ").slice(0, 19)} UTC</TableCell>
                <TableCell>{row.actor?.email ?? "System"}</TableCell>
                <TableCell><Badge variant="outline">{row.action}</Badge></TableCell>
                <TableCell>{row.entity}</TableCell>
                <TableCell className="max-w-xs truncate font-mono text-xs" title={row.meta ? JSON.stringify(row.meta) : undefined}>{row.meta ? JSON.stringify(row.meta) : ""}</TableCell>
              </TableRow>
            ))}
            {rows.length === 0 && <TableRow><TableCell colSpan={5} className="py-8 text-center text-muted-foreground">No matching entries.</TableCell></TableRow>}
          </TableBody>
        </Table>
      </div>
      <div className="mt-4 flex gap-2">
        {page > 1 && <Button variant="outline" asChild><Link href={link(page - 1)}>Newer</Link></Button>}
        {hasMore && <Button variant="outline" asChild><Link href={link(page + 1)}>Older</Link></Button>}
      </div>
    </section>
  );
}
