import { titleCase } from "@/lib/format";

export const KINDS = ["GRANT", "INVESTMENT", "COMPETITION", "SPEAKING", "RESEARCH", "EVENT"] as const;
export const label = (value: string | null | undefined) => (value ? titleCase(value) : "");
