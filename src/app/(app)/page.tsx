import { redirect } from "next/navigation";
import { landingPath } from "@/lib/navigation";
import { requireUser } from "@/lib/server/session";

/** There is no home page: "/" forwards to the first page the person may open. */
export default async function StartPage() {
  const href = landingPath(await requireUser());
  if (href) redirect(href);
  return <p className="text-sm">Your role has no pages yet. Ask an administrator for access.</p>;
}
