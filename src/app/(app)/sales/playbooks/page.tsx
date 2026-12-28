import { canManagePlaybooks, listPlaybooks } from "@services/playbooks";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { formatMoney, toClient } from "@/lib/format";
import { DatabaseNotice } from "@/components/database-notice";
import { db } from "@/lib/server/db";
import { requireUser } from "@/lib/server/session";
import { PlaybookDialog, StageDialog, StageOrder } from "../playbook-forms";
import { STAGE_KIND_LABELS } from "../stage-kinds";

export default async function PlaybooksPage() {
  const user = await requireUser("sales.read");
  const playbooks = toClient(await listPlaybooks(db, user));
  const canManage = canManagePlaybooks(user);

  return (
    <div className="space-y-4">
      <DatabaseNotice feature="playbooks" />
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-sm text-muted-foreground">The steps each kind of client goes through. Start one from a deal&apos;s page.{!canManage && " Only a director can change them."}</p>
        {canManage && <PlaybookDialog />}
      </div>
      {playbooks.map((playbook) => (
        <Card key={playbook.id} data-testid={`playbook-${playbook.name}`}>
          <CardHeader className="flex flex-row flex-wrap items-start justify-between gap-3">
            <div className="space-y-1">
              <CardTitle>{playbook.name} {!playbook.active && <Badge variant="outline">Not in use</Badge>}</CardTitle>
              <p className="text-sm text-muted-foreground">
                {playbook.description} Deposit {playbook.depositPercent}%.
                {playbook.companyCheckAbove && ` Company check above ${formatMoney(playbook.companyCheckAbove, "KES")} before tax.`}
                {playbook.searchFee && ` Search fee ${formatMoney(playbook.searchFee, "KES")}.`}
              </p>
            </div>
            {canManage && <PlaybookDialog playbook={playbook} />}
          </CardHeader>
          <CardContent className="space-y-3">
            <ol className="divide-y text-sm">
              {playbook.stages.map((stage, index) => (
                <li key={stage.id} className="flex flex-wrap items-start justify-between gap-3 py-2">
                  <div className="min-w-0 flex-1 basis-60">
                    <p className="font-medium">{index + 1}. {stage.name} {stage.kind !== "STANDARD" && <Badge variant="outline">{STAGE_KIND_LABELS[stage.kind]}</Badge>}</p>
                    {stage.fromClient.length > 0 && <p>From client: {stage.fromClient.join(", ")}</p>}
                    {stage.weSend.length > 0 && <p>We send: {stage.weSend.join(", ")}</p>}
                    <p className="text-muted-foreground">Move on when: {stage.doneWhen}{stage.needsFile && " (file required)"}</p>
                  </div>
                  {canManage && (
                    <div className="flex flex-wrap items-start gap-1.5">
                      <StageDialog playbookId={playbook.id} stage={stage} />
                      <StageOrder id={stage.id} name={stage.name} first={index === 0} last={index === playbook.stages.length - 1} />
                    </div>
                  )}
                </li>
              ))}
              {playbook.stages.length === 0 && <li className="py-2 text-muted-foreground">No stages yet.</li>}
            </ol>
            {canManage && <StageDialog playbookId={playbook.id} />}
          </CardContent>
        </Card>
      ))}
    </div>
  );
}
