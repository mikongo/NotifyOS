import { requireUser } from "@/lib/server/session";
import { FinishConnect } from "./finish";

/** Instagram sends the person back here. The code is handed to the server from our own page. */
export default async function InstagramReturnPage({ searchParams }: { searchParams: Promise<{ code?: string; state?: string }> }) {
  await requireUser("integrations.manage");
  const { code, state } = await searchParams;
  return <FinishConnect code={code ?? null} state={state ?? null} />;
}
