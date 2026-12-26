import Link from "next/link";
import type { dealChecklist } from "@services/playbooks";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { formatDate } from "@/lib/format";
import { AttachFile, CompleteStage, RemoveChecklist, ReopenStage, StartPlaybook } from "../../playbook-forms";

type Checklist = Awaited<ReturnType<typeof dealChecklist>>;

const STATES = { DONE: "Done", CURRENT: "Now", LOCKED: "Later", NOT_NEEDED: "Not needed" } as const;

export function LifeCycle({ opportunityId, checklist, playbooks, canWrite, canSignOff, canAttach, canOpenFiles }: {
  opportunityId: string;
  checklist: Checklist;
  playbooks: { value: string; label: string }[];
  canWrite: boolean;
  canSignOff: boolean;
  canAttach: boolean;
  canOpenFiles: boolean;
}) {
  const needed = checklist?.stages.filter((stage) => stage.state !== "NOT_NEEDED") ?? [];
  const untouched = !!checklist && checklist.stages.every((stage) => stage.state !== "DONE" && stage.files.length + stage.hiddenFiles === 0);
  return (
    <Card data-testid="life-cycle">
      <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-3">
        <div>
          <CardTitle>Client life cycle{checklist && `: ${checklist.name}`}</CardTitle>
          {checklist && <p className="text-sm text-muted-foreground">{needed.filter((stage) => stage.state === "DONE").length} of {needed.length} stages done</p>}
        </div>
        {canWrite && !checklist && <StartPlaybook opportunityId={opportunityId} playbooks={playbooks} />}
        {canWrite && untouched && <RemoveChecklist opportunityId={opportunityId} />}
      </CardHeader>
      <CardContent>
        {!checklist ? <p className="text-sm text-muted-foreground">No checklist on this deal yet.</p> : (
          <ol className="divide-y text-sm">
            {checklist.stages.map((stage, index) => {
              const companyCheck = stage.kind === "COMPANY_CHECK";
              const mayComplete = canWrite && (!companyCheck || canSignOff);
              return (
                <li key={stage.id} className="flex flex-wrap items-start justify-between gap-3 py-3" data-testid={`stage-${stage.name}`}>
                  <div className="min-w-0 flex-1 basis-60 space-y-0.5">
                    <p className="font-medium">{index + 1}. {stage.name} <Badge variant={stage.state === "CURRENT" ? "default" : "outline"}>{STATES[stage.state]}</Badge></p>
                    {stage.state !== "NOT_NEEDED" && <>
                      {stage.fromClient.length > 0 && <p>From client: {stage.fromClient.join(", ")}</p>}
                      {stage.weSend.length > 0 && <p>We send: {stage.weSend.join(", ")}</p>}
                      <p className="text-muted-foreground">Move on when: {stage.doneWhen}{stage.needsFile && " (file required)"}</p>
                    </>}
                    {stage.completedAt && <p className="text-muted-foreground">Completed by {stage.completedBy} on {formatDate(stage.completedAt)}</p>}
                    {stage.reference && <p>Registration number: {stage.reference}{stage.feeReference && ` · Fee reference: ${stage.feeReference}`}</p>}
                    {stage.note && <p className="whitespace-pre-wrap">{stage.note}</p>}
                    {stage.files.map((file) => (
                      <p key={file.id}>{canOpenFiles ? <Link href={`/documents/${file.id}`} className="underline underline-offset-2">{file.title}</Link> : file.title}</p>
                    ))}
                    {stage.hiddenFiles > 0 && <p className="text-muted-foreground">{stage.hiddenFiles} file{stage.hiddenFiles === 1 ? "" : "s"} you do not have access to</p>}
                  </div>
                  <div className="flex flex-wrap items-start gap-1.5">
                    {canWrite && canAttach && stage.state !== "NOT_NEEDED" && <AttachFile id={stage.id} name={stage.name} identity={companyCheck} />}
                    {mayComplete && stage.state === "CURRENT" && <CompleteStage id={stage.id} name={stage.name} companyCheck={companyCheck} searchFee={checklist.searchFee} />}
                    {mayComplete && stage.state === "DONE" && <ReopenStage id={stage.id} name={stage.name} />}
                    {companyCheck && stage.state === "CURRENT" && !canSignOff && <span className="text-muted-foreground">A director signs this off</span>}
                  </div>
                </li>
              );
            })}
          </ol>
        )}
      </CardContent>
    </Card>
  );
}
