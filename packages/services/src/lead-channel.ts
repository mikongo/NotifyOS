/** A lead's source is free text, so only the channels it plainly names are recognised. */
export function channelOf(source: string | null): "instagram" | "linkedin" | "email" | "other" | "unrecorded" {
  const text = source?.trim().toLowerCase();
  if (!text) return "unrecorded";
  if (text.includes("instagram")) return "instagram";
  if (text.includes("linkedin")) return "linkedin";
  if (text.includes("email") || text.includes("e-mail")) return "email";
  return "other";
}
