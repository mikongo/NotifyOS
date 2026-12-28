import { Download } from "@/components/icons";
import { Button } from "@/components/ui/button";

/** A plain link, so the browser downloads the file itself. `label` names the record for screen readers. */
export function DownloadLink({ href, label, children = "PDF" }: { href: string; label: string; children?: string }) {
  return (
    <Button asChild variant="outline" size="sm">
      <a href={href} download aria-label={label}><Download aria-hidden />{children}</a>
    </Button>
  );
}
