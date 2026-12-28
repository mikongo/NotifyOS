import { teamActivity } from "@services/activity";
import { PageHeader } from "@/components/forms";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { DatabaseNotice } from "@/components/database-notice";
import { db } from "@/lib/server/db";
import { requireUser } from "@/lib/server/session";

const when = (date: Date | null) =>
  date ? new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", timeZone: "Africa/Nairobi" }).format(date) : "Never";

export default async function ActivityPage() {
  await requireUser("dashboard.read");
  const { people, sessions } = await teamActivity(db);
  return (
    <section className="space-y-6">
      <PageHeader title="Team activity" description="Times are Nairobi time. Active means the BOS was open in the last five minutes; reload to update." />
      <DatabaseNotice feature="activity" />

      <Card>
        <CardHeader><CardTitle>People</CardTitle></CardHeader>
        <CardContent className="overflow-x-auto">
          <Table aria-label="People">
            <TableHeader><TableRow><TableHead>Person</TableHead><TableHead>Now</TableHead><TableHead>Last seen</TableHead></TableRow></TableHeader>
            <TableBody>
              {people.map((p) => (
                <TableRow key={p.id}>
                  <TableCell><span className="font-medium">{p.name}</span>{p.name !== p.email && <span className="block text-xs text-muted-foreground">{p.email}</span>}</TableCell>
                  <TableCell><Badge variant={p.active ? "default" : "outline"}>{p.active ? "Active" : "Away"}</Badge></TableCell>
                  <TableCell>{when(p.lastSeenAt)}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </CardContent>
      </Card>

      <Card>
        <CardHeader><CardTitle>Sign-ins, last 14 days</CardTitle></CardHeader>
        <CardContent className="overflow-x-auto">
          {sessions.length === 0 ? <p className="text-sm text-muted-foreground">No sign-ins recorded yet.</p> : (
            <Table aria-label="Sign-ins">
              <TableHeader><TableRow><TableHead>Person</TableHead><TableHead>Signed in</TableHead><TableHead>Signed out</TableHead></TableRow></TableHeader>
              <TableBody>
                {sessions.map((s) => (
                  <TableRow key={s.id}>
                    <TableCell>{s.name}</TableCell>
                    <TableCell>{when(s.startedAt)}</TableCell>
                    <TableCell>
                      {s.endedAt ? when(s.endedAt) : s.active ? <Badge>Still active</Badge> : <span className="text-muted-foreground">Didn&apos;t sign out · last seen {when(s.lastSeenAt)}</span>}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
        </CardContent>
      </Card>
    </section>
  );
}
