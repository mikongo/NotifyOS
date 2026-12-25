# Connecting the Marketing page

The page is built. Parts with no data show an empty state. Nothing below exists in the backend yet, and none of it was
added. All switches are in `src/app/(app)/marketing/_data/connections.ts`.

## How to connect each part

| Part of the page | What the backend needs | Where to plug it in |
|---|---|---|
| Views, engagement, followers, views chart | OAuth connection to Instagram and LinkedIn (keys through `integration-config.ts`), an email provider's statistics, a `SocialMetricDaily` table (date, channel, views, engagements, followers), and a scheduled workflow that fills it | `getSocialMetrics` returns `views`, `engagement`, `followers`, `viewsByDate` |
| What people view | A `format` field on `ContentItem`, plus views for each published item | `getSocialMetrics` returns `formats` |
| Best time to post | Publish time and views for each post | `getSocialMetrics` returns `postingTimes` (day 0 is Monday; hours 6, 9, 12, 15, 18, 21) |
| Top posts | Views for each published item, linked to `ContentItem` | `getSocialMetrics` returns `topPosts` |
| The five agents | An entry in `AGENT_DEFINITIONS` for each, with these keys: `market-researcher`, `campaign-strategist`, `content-creator`, `creative-designer`, `data-analyst`; typed tools in `agent-tools.ts`; then seed | Nothing to change. Each lights up when `GET /api/v1/agents` returns it as enabled |
| Agent status and work so far | A table linking a campaign, an agent run and its output, with a status | `getCampaignAgentState` |
| Attach file | The runs endpoint accepting document ids; files stored through `documents.ts`, read by agents only with `forAgent: true` | Set `ATTACHMENTS_CONNECTED`, then send the ids from `sekani-panel.tsx` |
| Request changes | A `CHANGES_REQUESTED` approval status and a handler in `approvals.ts` | Set `REQUEST_CHANGES_CONNECTED`, then call it from `approval-actions.tsx` |
| Publishing needs the Marketing Lead | A Marketing Lead permission, a `content.publish` approval handler, and `updateContent` refusing `PUBLISHED` without it | Items then appear in Marketing Approvals if raised as a marketing agent action, otherwise widen `isMarketingApproval` |
| Instagram and LinkedIn on Integrations | Entries in `integrations.ts` | The empty states already link there |

## Rules that still apply

- Return `null` when there is no data. Never return a sample or a zero that means "unknown".
- A new table needs a migration with row level security.
- An agent tool that publishes, sends or spends is level 3, so it goes through approval.

## Known limits today

- Anyone with `marketing.write` can mark content published. No approval is enforced.
- A lead's channel comes from the free-text `source` field.
- Sekani runs on OpenAI. With no key the panel says agents are not connected and Send stays off.
- Until the five agents exist, messages go to the existing `marketing` agent.
