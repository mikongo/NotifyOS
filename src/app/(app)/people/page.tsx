import { openChecklists } from "@services/hr-onboarding";
import { peopleOverview } from "@services/people";
import { activeUserOptions } from "@services/projects";
import { hasPermission } from "@services/rbac";
import { Panel } from "@/components/landing/cards";
import { ChartPanel, LandingLine, MINT, RingPanel, Row, TopCards } from "@/components/landing/landing";
import { ShortList } from "@/components/landing/list-card";
import { formatDate } from "@/lib/format";
import { db } from "@/lib/server/db";
import { requireUser } from "@/lib/server/session";
import { NewEmployee } from "./people-forms";

export default async function PeopleOverviewPage() {
  const user = await requireUser("hr.read");
  const canWrite = hasPermission(user, "hr.write");
  const [data, users, checklists] = await Promise.all([peopleOverview(db, user), canWrite ? activeUserOptions(db) : [], openChecklists(db, user)]);

  return (
    <div className="space-y-[14px]">
      <LandingLine line={data.awayToday === 0 ? "Nobody is on leave today." : `${data.awayToday} ${data.awayToday === 1 ? "person is" : "people are"} on leave today.`}>
        {canWrite && <NewEmployee users={users.map((u) => ({ value: u.id, label: u.name ?? u.email }))} />}
      </LandingLine>
      <TopCards cards={[
        { label: "Team", value: data.team, note: "people", href: "/people/employees" },
        { label: "Away today", value: data.awayToday, note: "on approved leave", href: "/people/leave" },
        { label: "Open requests", value: data.requests.length, note: "leave waiting", href: "/people/leave" },
        { label: "Joined this quarter", value: data.joinedThisQuarter, note: "new people", href: "/people/employees" },
      ]} />
      <Row>
        <ChartPanel title="Team size by quarter" rows={data.byQuarter.map((q) => ({ label: q.label, value: q.count }))} />
        <Panel title="Recent joiners" className={MINT}>
          <ShortList empty="No employees yet." rows={data.joiners.map((row) => ({ key: row.id, title: row.name, end: formatDate(row.date), href: `/people/${row.id}` }))} />
        </Panel>
      </Row>
      <Panel title="Open checklists">
        <ShortList empty="No onboarding or offboarding is in progress." rows={checklists.slice(0, 6).map((row) => ({ key: `${row.employeeId}-${row.kind}`, title: row.name, note: `${row.kind === "ONBOARDING" ? "Onboarding" : "Offboarding"} · ${row.open} left${row.overdue ? `, ${row.overdue} overdue` : ""}`, end: row.nextDue ? formatDate(row.nextDue) : "", href: `/people/${row.employeeId}` }))} />
      </Panel>
      <Row>
        <Panel title="Coming up" className="lg:col-span-2">
          <ShortList empty="No approved leave is coming up." rows={data.upcoming.map((row) => ({ key: row.id, mark: true, title: row.name, note: "On leave", end: `${formatDate(row.from)} to ${formatDate(row.to)}`, href: `/people/${row.employeeId}` }))} />
        </Panel>
        <RingPanel title="People by team" total={String(data.team)} caption="people" empty="No employees yet." rows={data.departments.map((row) => ({ label: row.label, value: row.count }))} />
      </Row>
    </div>
  );
}
