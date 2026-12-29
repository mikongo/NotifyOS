import { databaseReady, type Feature } from "@services/readiness";
import { db } from "@/lib/server/db";

/** Shown on a feature that is live before its database update. It disappears by itself once the update has run. */
export async function DatabaseNotice({ feature }: { feature: Feature }) {
  if (await databaseReady(db, feature)) return null;
  return (
    <p role="status" data-testid="database-notice" className="mb-4 rounded-md border border-accent bg-accent px-3 py-2 text-sm text-accent-foreground">
      Waiting for the database update. You can look around, but nothing can be saved here yet. It will switch on by itself.
    </p>
  );
}
