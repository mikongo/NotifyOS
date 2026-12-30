/** The email as the reader sees it. Sandboxed with nothing allowed, so it can only be looked at. */
export function EmailFrame({ html }: { html: string }) {
  return <iframe title="How the email looks" sandbox="" srcDoc={html} className="h-[36rem] w-full rounded-[18px] border bg-white" />;
}
