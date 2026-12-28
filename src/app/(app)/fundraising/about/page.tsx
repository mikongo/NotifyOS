import { fundingProfile } from "@services/fundraising";
import { workLimits } from "@services/fundraising-planning";
import { hasPermission } from "@services/rbac";
import { db } from "@/lib/server/db";
import { requireUser } from "@/lib/server/session";
import { SetLimits } from "../_components/forms";
import { ProfileForm } from "../_components/profile-form";

export default async function AboutPage() {
  const user = await requireUser("fundraising.read");
  const [saved, limits] = await Promise.all([fundingProfile(db), workLimits(db)]);
  return (
    <div className="space-y-4">
      <div><h1 className="text-2xl font-semibold">Facts and proof</h1><p className="text-sm text-muted-foreground">The agents use only what is written here. Where proof is missing they write [PROOF NEEDED].</p></div>
      <ProfileForm {...saved} canWrite={hasPermission(user, "fundraising.write")} />
      <section className="flex flex-wrap items-center justify-between gap-3 rounded-[18px] border bg-card p-5">
        <div>
          <h2 className="text-sm font-semibold">Daily limits</h2>
          <p className="text-sm text-muted-foreground">Each person: {limits.applications} applications, {limits.reviews} reviews and {limits.selfTasks} do-it-myself tasks a day, between {limits.fromHour}:00 and {limits.toHour}:00.</p>
        </div>
        {hasPermission(user, "fundraising.approve") && <SetLimits limits={limits} />}
      </section>
    </div>
  );
}
