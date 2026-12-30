import type { ToolCall } from "@/components/agents/types";

/** The latest reply's actions, plus any earlier one still waiting for a press: talking on must never hide a Confirm. */
export function shownCalls(turns: { role: "you" | "sekani"; calls: ToolCall[] }[]) {
  const asked = turns.findLastIndex((turn) => turn.role === "you");
  return turns.flatMap((turn, at) => turn.calls.filter((call) => at > asked || call.status === "AWAITING_CONFIRMATION"));
}
