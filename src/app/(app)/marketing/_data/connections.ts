/**
 * Everything the Marketing page is ready to show but the BOS does not provide yet. Connect a source by implementing
 * it here; the screens already handle real values. Return null while there is nothing to show: never sample data.
 * See docs/marketing-connections.md.
 */
export type Range = { from: Date; to: Date; days: number };
export type Channel = "instagram" | "linkedin" | "email" | "other";
export type Format = "cartoon" | "carousel" | "clip" | "blog";
export type Metric = { value: number; previous: number | null };

export type SocialMetrics = {
  views?: Metric;
  /** A percentage, such as 5.2 for 5.2%. */
  engagement?: Metric;
  followers?: Metric;
  viewsByDate?: { date: string; instagram?: number; linkedin?: number; email?: number }[];
  formats?: { format: Format; views: number }[];
  /** day 0 is Monday. */
  postingTimes?: { day: number; hour: number; score: number }[];
  topPosts?: { id: string; title: string; format: Format; views: number; url?: string }[];
};

export async function getSocialMetrics(_range: Range): Promise<SocialMetrics | null> {
  return null;
}

/** The five agents. One lights up when an enabled agent with the same key is returned by GET /api/v1/agents. */
export const MARKETING_AGENTS = [
  { key: "market-researcher", name: "Market Researcher", does: "Audience, competitors, gaps", tasks: ["Research our audience", "Compare three competitors", "Find gaps in our content"] },
  { key: "campaign-strategist", name: "Campaign Strategist", does: "Plan, message, budget", tasks: ["Write a campaign plan", "Suggest channels and a budget", "Turn the plan into a slide deck"] },
  { key: "content-creator", name: "Content Creator", does: "Posts, blogs, landing pages", tasks: ["Draft this week's posts", "Write a blog outline", "Write landing page copy"] },
  { key: "creative-designer", name: "Creative Designer", does: "Graphics, video, captions", tasks: ["Design a carousel", "Storyboard a short video", "Write captions"] },
  { key: "data-analyst", name: "Data Analyst", does: "Results and reports", tasks: ["Summarise the last 30 days", "Report on our best posts", "Report on our leads"] },
] as const;

/** The existing agent that takes messages until the five above are built. */
export const DEFAULT_AGENT_KEY = "marketing";

export type AgentState = { status: "done" | "needs-you" | "waiting" | "ready"; work: { title: string; note: string; href?: string }[] };

/** Where each agent has got to on a campaign. */
export async function getCampaignAgentState(_campaignId: string): Promise<Partial<Record<(typeof MARKETING_AGENTS)[number]["key"], AgentState>> | null> {
  return null;
}

/** Switch on once the endpoints exist. */
export const ATTACHMENTS_CONNECTED = false;
export const REQUEST_CHANGES_CONNECTED = false;
