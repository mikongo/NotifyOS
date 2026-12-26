import type { ContentCopy, visibleAttachments } from "@services/content-approval";

type Attachment = Awaited<ReturnType<typeof visibleAttachments>>[number];

const IMAGE = /\.(png|jpe?g|webp)$/i;

/** Exactly what will be approved. */
export function PostReview({ copy, attachments, folderUrl }: { copy: ContentCopy; attachments: Attachment[]; folderUrl: string | null }) {
  const hidden = copy.attachments.length - attachments.length;
  return (
    <div className="order-last w-full space-y-3 border-t pt-3 text-sm">
      <dl className="flex flex-wrap gap-x-6 gap-y-1">
        {[["Channel", copy.channel], ["Publish date", copy.publishDate?.slice(0, 10)], ["Campaign", copy.campaignName ?? "None"]].map(([name, value]) => (
          <div key={name} className="flex gap-1.5"><dt className="text-muted-foreground">{name}</dt><dd className="font-medium">{value}</dd></div>
        ))}
      </dl>
      <p className="max-h-96 overflow-y-auto rounded-lg border bg-muted p-3 break-words whitespace-pre-wrap">{copy.text}</p>
      {attachments.filter((a) => IMAGE.test(a.filename)).map((a) => (
        <figure key={a.versionId} className="space-y-1">
          {/* Served from this site behind the document's own access check, so next/image cannot fetch it. */}
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={`/api/v1/documents/${a.documentId}/preview?version=${a.versionId}`} alt={a.title} className="max-h-[32rem] w-auto max-w-full rounded-lg border" />
          <figcaption className="text-xs text-muted-foreground">{a.title}</figcaption>
        </figure>
      ))}
      {attachments.length > 0 && (
        <ul className="space-y-1">
          {attachments.map((a) => (
            <li key={a.versionId}>
              <a className="underline" href={`/api/v1/documents/${a.documentId}/download?version=${a.versionId}`}>{a.title}</a>
              <span className="text-muted-foreground"> ({a.filename}, version {a.version}{a.current ? "" : ", since replaced"})</span>
            </li>
          ))}
        </ul>
      )}
      {hidden > 0 && <p className="text-destructive">You cannot open {hidden} of the attachments, so you cannot approve this.</p>}
      {copy.files.length > 0 && (
        <div>
          <h3 className="font-semibold">Files to upload and post by hand</h3>
          <ul className="list-disc pl-5">{copy.files.map((name) => <li key={name} className="break-words">{name}</li>)}</ul>
          <p className="text-muted-foreground">
            Only the names are recorded here. Check the files where the team keeps them.
            {folderUrl && <> <a className="font-medium underline" href={folderUrl} target="_blank" rel="noopener noreferrer">Open folder</a></>}
          </p>
        </div>
      )}
    </div>
  );
}
