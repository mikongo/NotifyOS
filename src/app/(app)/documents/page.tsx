import Link from "next/link";
import { listDocuments, searchDocuments } from "@services/documents";
import { listRoles } from "@services/identity";
import { hasPermission } from "@services/rbac";
import { PageHeader } from "@/components/forms";
import { Panel } from "@/components/landing/cards";
import { ChartPanel, MINT, RingPanel, Row, TopCards } from "@/components/landing/landing";
import { ShortList } from "@/components/landing/list-card";
import { ProgressList } from "@/components/landing/progress-list";
import { documentsOverview } from "@services/overviews";
import { EmptyRow } from "@/components/list-controls";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { formatDate } from "@/lib/format";
import { db } from "@/lib/server/db";
import { requireUser } from "@/lib/server/session";
import { UploadDocument } from "./document-forms";

/** ts_headline marks matches with << and >>. Rendering them as elements means document text is never treated as HTML. */
function Snippet({ text }: { text: string }) {
  const parts = text.split(/(<<.*?>>)/g);
  return <>{parts.map((part, index) => (part.startsWith("<<") ? <mark key={index} className="rounded bg-accent px-0.5 text-accent-foreground">{part.slice(2, -2)}</mark> : part))}</>;
}

export default async function DocumentsPage({ searchParams }: { searchParams: Promise<{ q?: string }> }) {
  const user = await requireUser("documents.read");
  const params = await searchParams;
  const q = params.q?.trim().slice(0, 200) || "";
  const canWrite = hasPermission(user, "documents.write");
  const [documents, roles, search, data] = await Promise.all([
    listDocuments(db, user), canWrite ? listRoles(db) : [], q.length >= 2 ? searchDocuments(db, user, { query: q }) : null, documentsOverview(db, user),
  ]);
  return (
    <section className="space-y-4">
      <PageHeader title="Documents" description={data.total === 0 ? "Upload a file to start the knowledge base." : `${data.addedThisMonth} added this month.`}>
        {canWrite && <UploadDocument roles={roles.map((r) => ({ id: r.id, name: r.name }))} />}
      </PageHeader>
      <div className="space-y-[14px]">
        <TopCards cards={[
          { label: "Documents", value: data.total, note: "you can open" },
          { label: "Added this month", value: data.addedThisMonth, note: "documents" },
          { label: "Could not be read", value: data.unreadable, note: "not searchable" },
          { label: "My uploads", value: data.mine, note: "documents" },
        ]} />
        <Row>
          <ChartPanel title="Added each month" rows={data.byMonth.map((m) => ({ label: m.label, value: m.count }))} />
          <Panel title="Most updated" className={MINT}>
            <ProgressList empty="No documents yet." rows={data.mostUpdated.map((row) => ({ key: row.id, label: row.title, value: `${row.versions} version${row.versions === 1 ? "" : "s"}`, share: row.versions / Math.max(1, data.mostUpdated[0]?.versions ?? 1) }))} />
          </Panel>
        </Row>
        <Row>
          <Panel title="Recent" className="lg:col-span-2">
            <ShortList empty="No documents yet." rows={data.recent.map((row) => ({ key: row.id, mark: true, title: row.title, note: row.category ?? "No category", end: formatDate(row.updatedAt), href: `/documents/${row.id}` }))} />
          </Panel>
          <RingPanel title="Documents by category" total={String(data.total)} caption="documents" empty="No documents yet." rows={data.categories.map((row) => ({ label: row.label, value: row.count }))} />
        </Row>
      </div>
      <h2 className="pt-2 text-base font-semibold">All documents</h2>
      <form className="flex max-w-xl gap-2">
        <Input name="q" defaultValue={q} placeholder="Search by name or words inside" aria-label="Search documents" />
        <Button type="submit" variant="outline">Search</Button>
      </form>

      {search && (
        <Card data-testid="search-results">
          <CardHeader><CardTitle>Results for &ldquo;{q}&rdquo;</CardTitle></CardHeader>
          <CardContent className="space-y-3">
            {search.notice && <p className="text-xs text-muted-foreground" data-testid="search-notice">{search.notice}</p>}
            {search.named.length > 0 && (
              <ul className="divide-y text-sm">
                {search.named.map((match) => (
                  <li key={match.documentId} className="py-2" data-testid="name-match">
                    <Link href={`/documents/${match.documentId}`} className="font-medium underline">{match.title}</Link>
                    <span className="text-xs text-muted-foreground"> · name matches · {match.filename}</span>
                  </li>
                ))}
              </ul>
            )}
            <ul className="divide-y text-sm">
              {search.results.map((result, index) => (
                <li key={index} className="py-2" data-testid="search-result">
                  <p className="text-muted-foreground"><Snippet text={result.snippet} /></p>
                  <p className="mt-1 text-xs">
                    <Link href={`/documents/${result.documentId}`} className="font-medium underline">{result.title}</Link>
                    {" · "}version {result.version}{result.page ? ` · page ${result.page}` : ` · section ${result.chunk}`}
                  </p>
                </li>
              ))}
              {search.results.length === 0 && search.named.length === 0 && <li className="py-2 text-muted-foreground">Nothing found in the documents you can open.</li>}
            </ul>
          </CardContent>
        </Card>
      )}

      <div className="overflow-x-auto rounded-lg border bg-card">
        <Table>
          <TableHeader><TableRow><TableHead>Title</TableHead><TableHead>Category</TableHead><TableHead>Version</TableHead><TableHead>Updated</TableHead><TableHead>Access</TableHead></TableRow></TableHeader>
          <TableBody>
            {documents.map((document) => (
              <TableRow key={document.id} data-testid={`document-${document.title}`}>
                <TableCell><Link href={`/documents/${document.id}`} className="font-medium underline-offset-2 hover:underline">{document.title}</Link></TableCell>
                <TableCell>{document.category}</TableCell>
                <TableCell>{document.currentVersion?.version}</TableCell>
                <TableCell className="whitespace-nowrap">{formatDate(document.updatedAt)}</TableCell>
                <TableCell className="space-x-1 whitespace-nowrap">
                  {document.isHr && <Badge variant="destructive">HR</Badge>}
                  {document.visibility === "ROLES" && <Badge variant="outline">Restricted</Badge>}
                  {document.approvedForAi && <Badge>AI approved</Badge>}
                </TableCell>
              </TableRow>
            ))}
            {documents.length === 0 && <EmptyRow colSpan={5}>No documents yet.</EmptyRow>}
          </TableBody>
        </Table>
      </div>
    </section>
  );
}
