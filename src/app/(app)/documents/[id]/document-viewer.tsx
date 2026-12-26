import type { DocumentView } from "@services/document-view";

const box = "rounded-lg border bg-card";

/** The contents of one version, on the page. */
export function DocumentViewer({ documentId, title, view }: { documentId: string; title: string; view: DocumentView }) {
  const source = `/api/v1/documents/${documentId}/preview?version=${view.versionId}`;
  if (view.kind === "pdf") {
    return (
      <div className="space-y-2">
        <iframe src={source} title={title} className={`${box} h-[80dvh] w-full`} />
        <p className="text-xs text-muted-foreground">Nothing showing? <a className="underline" href={source} target="_blank" rel="noopener noreferrer">Open it full screen</a>. Some phones can only show a PDF after downloading it.</p>
      </div>
    );
  }
  if (view.kind === "image") {
    // Served from this site behind the document's own access check, so next/image cannot fetch it.
    // eslint-disable-next-line @next/next/no-img-element
    return <img src={source} alt={title} className={`${box} max-h-[80dvh] max-w-full`} />;
  }
  // sandbox="" turns scripts, forms and navigation off for whatever the Word file contained.
  if (view.kind === "page") return <iframe sandbox="" srcDoc={view.html} title={title} className={`${box} h-[80dvh] w-full bg-white`} />;
  if (view.kind === "text") {
    return (
      <div className="space-y-2">
        <pre className={`${box} max-h-[80dvh] overflow-auto p-4 font-sans text-sm break-words whitespace-pre-wrap`}>{view.text}</pre>
        {view.truncated && <p className="text-xs text-muted-foreground">Only the start is shown. Download the file for the rest.</p>}
      </div>
    );
  }
  if (view.kind === "sheets") {
    return (
      <div className="space-y-3">
        {view.sheets.map((sheet, index) => (
          <section key={index} className="space-y-1">
            <h3 className="text-sm font-semibold">{sheet.name}</h3>
            <div className={`${box} max-h-[70dvh] overflow-auto`}>
              <table className="text-sm">
                <tbody>
                  {sheet.rows.map((row, r) => <tr key={r} className="border-b">{row.map((cell, c) => <td key={c} className="border-r px-2 py-1 whitespace-pre-wrap">{cell}</td>)}</tr>)}
                </tbody>
              </table>
              {sheet.rows.length === 0 && <p className="p-3 text-sm text-muted-foreground">This sheet is empty.</p>}
            </div>
            {sheet.truncated && <p className="text-xs text-muted-foreground">Only the first rows are shown.</p>}
          </section>
        ))}
        <p className="text-xs text-muted-foreground">Values are shown as the file stores them, so dates can appear as numbers.</p>
      </div>
    );
  }
  if (view.kind === "slides") {
    return (
      <div className="space-y-3">
        {view.slides.map((lines, index) => (
          <section key={index} className={`${box} p-4`}>
            <h3 className="mb-1 text-xs font-semibold text-muted-foreground">Slide {index + 1}</h3>
            {lines.map((line, i) => <p key={i} className="text-sm break-words">{line}</p>)}
          </section>
        ))}
        <p className="text-xs text-muted-foreground">Only the words are shown here. Download the file for pictures and layout.</p>
      </div>
    );
  }
  return <p className={`${box} p-4 text-sm`}>This file could not be shown here. Download it to open it.</p>;
}
