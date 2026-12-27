import { fundingProfile } from "@services/fundraising";
import { hasPermission } from "@services/rbac";
import { db } from "@/lib/server/db";
import { requireUser } from "@/lib/server/session";
import { ProfileForm } from "../_components/profile-form";

export default async function AboutPage() {
  const user = await requireUser("fundraising.read");
  const saved = await fundingProfile(db);
  return (
    <div className="space-y-4">
      <div><h1 className="text-2xl font-semibold">Facts and proof</h1><p className="text-sm text-muted-foreground">The agents use only what is written here. Where proof is missing they write [PROOF NEEDED].</p></div>
      <ProfileForm {...saved} canWrite={hasPermission(user, "fundraising.write")} />
    </div>
  );
}
