import Link from "next/link";
import { organisationOptions } from "@services/crm";
import { listProjects } from "@services/projects";
import { hasPermission } from "@services/rbac";
import { PageHeader } from "@/components/forms";
import { Panel } from "@/components/landing/cards";
import { ChartPanel, MINT, RingPanel, Row, TopCards } from "@/components/landing/landing";
import { ShortList } from "@/components/landing/list-card";
import { ProgressList } from "@/components/landing/progress-list";
import { projectsOverview } from "@services/overviews";
import { EmptyRow } from "@/components/list-controls";
import { Badge } from "@/components/ui/badge";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { formatDate, titleCase } from "@/lib/format";
import { db } from "@/lib/server/db";
import { requireUser } from "@/lib/server/session";
import { NewProject } from "./project-forms";

export default async function ProjectsPage() {
  const user = await requireUser("projects.read");
  const canWrite = hasPermission(user, "projects.write");
  const [projects, organisations, data] = await Promise.all([listProjects(db), canWrite ? organisationOptions(db) : [], projectsOverview(db, user)]);
  return (
    <section className="space-y-[14px]">
      <PageHeader title="Projects" description={data.active === 0 ? "Projects show here as work starts." : `${data.onTrack} of ${data.active} projects ${data.onTrack === 1 ? "is" : "are"} on track.`}>
        {canWrite && organisations.length > 0 && <NewProject organisations={organisations.map((o) => ({ value: o.id, label: o.name }))} />}
      </PageHeader>
      <div className="space-y-[14px]">
        <TopCards cards={[
          { label: "Active projects", value: data.active, note: `${data.startedThisMonth} started this month` },
          { label: "On track", value: data.onTrack, note: `of ${data.active}` },
          { label: "Due this week", value: data.dueThisWeek, note: "tasks" },
          { label: "Overdue", value: data.overdueTasks, note: "tasks" },
        ]} />
        <Row>
          <ChartPanel title="Tasks finished each week" rows={data.byWeek.map((w) => ({ label: w.label, value: w.count }))} />
          <Panel title="Progress" className={MINT}>
            <ProgressList empty="No active projects." rows={data.progress.map((row) => ({ key: row.id, label: row.name, value: `${row.tasks ? Math.round((row.done * 100) / row.tasks) : 0}%`, share: row.tasks ? row.done / row.tasks : 0 }))} />
          </Panel>
        </Row>
        <Row>
          <Panel title="Next deadlines" className="lg:col-span-2">
            <ShortList empty="No milestones are coming up." rows={data.deadlines.map((row) => ({ key: row.id, mark: true, title: row.project, note: row.name, end: formatDate(row.date), href: `/projects/${row.projectId}` }))} />
          </Panel>
          <RingPanel title="Project health" total={String(data.active)} caption="projects" empty="No active projects." rows={[{ label: "On track", value: data.onTrack }, { label: "At risk", value: data.atRisk }, { label: "Late", value: data.late }]} />
        </Row>
      </div>
      <h2 className="pt-2 text-base font-semibold">All projects</h2>
      <div className="overflow-x-auto rounded-lg border bg-card">
        <Table>
          <TableHeader><TableRow><TableHead>Project</TableHead><TableHead>Client</TableHead><TableHead>Due</TableHead><TableHead>Tasks done</TableHead><TableHead>Status</TableHead></TableRow></TableHeader>
          <TableBody>
            {projects.map((project) => (
              <TableRow key={project.id} data-testid={`project-${project.name}`}>
                <TableCell><Link href={`/projects/${project.id}`} className="font-medium underline-offset-2 hover:underline">{project.name}</Link></TableCell>
                <TableCell>{project.organisation.name}</TableCell>
                <TableCell className="whitespace-nowrap">{formatDate(project.dueDate)}</TableCell>
                <TableCell>{project.doneCount} of {project.taskCount}</TableCell>
                <TableCell><Badge variant="outline">{titleCase(project.status)}</Badge></TableCell>
              </TableRow>
            ))}
            {projects.length === 0 && <EmptyRow colSpan={5}>No projects yet. Winning a deal creates one, or add one here.</EmptyRow>}
          </TableBody>
        </Table>
      </div>
    </section>
  );
}
