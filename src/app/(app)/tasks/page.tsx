import { tasksOverview } from "@services/overviews";
import { activeUserOptions } from "@services/projects";
import { hasPermission } from "@services/rbac";
import { Panel } from "@/components/landing/cards";
import { ChartPanel, LandingLine, MINT, RingPanel, Row, TopCards } from "@/components/landing/landing";
import { ShortList } from "@/components/landing/list-card";
import { ProgressList } from "@/components/landing/progress-list";
import { NewTask } from "@/components/task-board";
import { titleCase } from "@/lib/format";
import { db } from "@/lib/server/db";
import { requireUser } from "@/lib/server/session";

const time = (date: Date) => date.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit", timeZone: "Africa/Nairobi" });

export default async function TasksOverviewPage() {
  const user = await requireUser("tasks.read");
  const canWrite = hasPermission(user, "tasks.write");
  const [data, users] = await Promise.all([tasksOverview(db, user), canWrite ? activeUserOptions(db) : []]);
  const most = Math.max(1, ...data.byProject.map((row) => row.count));

  return (
    <div className="space-y-[14px]">
      <LandingLine line={data.dueToday === 0 ? "Nothing of yours is due today." : `${data.dueToday} of your tasks ${data.dueToday === 1 ? "is" : "are"} due today.`}>
        {canWrite && <NewTask people={users.map((u) => ({ value: u.id, label: u.name ?? u.email }))} />}
      </LandingLine>
      <TopCards cards={[
        { label: "My tasks", value: data.open, note: "open", href: "/tasks/my" },
        { label: "Due today", value: data.dueToday, note: "tasks", href: "/tasks/my" },
        { label: "Meetings today", value: data.meetingsToday, note: "on the calendar", href: "/tasks/calendar" },
        { label: "Overdue", value: data.overdue, note: "tasks", href: "/tasks/my" },
      ]} />
      <Row>
        <ChartPanel title="Finished this week" rows={data.finished.map((day) => ({ label: day.label, value: day.count }))} />
        <Panel title="My work by project" className={MINT}>
          <ProgressList empty="You have no open tasks." rows={data.byProject.map((row) => ({ key: row.label, label: row.label, value: String(row.count), share: row.count / most }))} />
        </Panel>
      </Row>
      <Row>
        <Panel title="Today" className="lg:col-span-2">
          <ShortList empty="Nothing is on the calendar today." rows={data.today.map((row) => ({ key: row.key, mark: true, title: row.title, note: row.kind, end: row.startsAt ? time(row.startsAt) : undefined, href: row.href }))} />
        </Panel>
        <RingPanel title="Tasks by priority" total={String(data.open)} caption="open" empty="You have no open tasks." rows={data.priorities.map((row) => ({ label: titleCase(row.priority), value: row.count }))} />
      </Row>
    </div>
  );
}
