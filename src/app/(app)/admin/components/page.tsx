import { requireUser } from "@/lib/server/session";
import { PageHeader } from "@/components/forms";
import { ComponentGallery } from "./component-gallery";

export default async function ComponentsPage() {
  await requireUser("settings.manage");
  return (
    <section>
      <PageHeader title="Component Library" description="Every shared component in the Notify theme. All text and rows here are examples, not company data." />
      <ComponentGallery />
      <p className="mt-6 text-xs text-muted-foreground">Icons: <a className="underline" href="https://www.figma.com/community/file/1166831539721848736" target="_blank" rel="noreferrer">Solar Icons Set</a> by 480 Design, licensed <a className="underline" href="https://creativecommons.org/licenses/by/4.0/" target="_blank" rel="noreferrer">CC BY 4.0</a>.</p>
    </section>
  );
}
