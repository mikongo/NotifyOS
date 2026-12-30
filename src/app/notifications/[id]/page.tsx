import { redirect } from "next/navigation";
import { z } from "zod";
import { openNotification } from "@services/notifications";
import { db } from "@/lib/server/db";
import { getCurrentUser } from "@/lib/server/session";

/** Where a tapped phone notification lands. It carries only an id: what it was about is looked up after sign-in. */
export default async function OpenNotificationPage({ params }: { params: Promise<{ id: string }> }) {
  const id = z.uuid().safeParse((await params).id);
  if (!id.success) redirect("/");
  const user = await getCurrentUser();
  if (!user) redirect(`/login?next=${encodeURIComponent(`/notifications/${id.data}`)}`);
  const found = await openNotification(db, user.id, id.data);
  // Saved links always start with one slash; anything else could lead to another site.
  redirect(found && /^\/(?![/\\])/.test(found.href) ? found.href : "/");
}
