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
| The five agents | Done, see "The marketing agents" below | The cards read the audit log through `getCampaignAgentState` |
| Attach file in the chat panel | The runs endpoint accepting document ids; files stored through `documents.ts`, read by agents only with `forAgent: true` | Set `ATTACHMENTS_CONNECTED`, then send the ids from `sekani-panel.tsx` |
| Instagram and LinkedIn on Integrations | Entries in `integrations.ts` | The empty states already link there |

## Rules that still apply

- Return `null` when there is no data. Never return a sample or a zero that means "unknown".
- A new table needs a migration with row level security.
- An agent tool that publishes, sends or spends is level 3, so it goes through approval.

## Approving posts

A Draft with a channel and a publish date can be sent for approval (`content.publish`). The request keeps an exact copy of
the title, final text, channel, date, campaign and attachments. Someone else with both `approvals.decide` and
`marketing.approve` decides it. Approving sets the item to Scheduled; nothing is posted. Request changes is a rejection
whose note starts `Changes requested: `. A later change to the item returns it to Draft. Marketing Lead has
`marketing.approve` but not `approvals.decide` or `documents.read`, so cannot decide.

## The marketing agents

The five agents run in their own Claude Code project, not on OpenAI, and are not in `AGENT_DEFINITIONS`. They connect to
the MCP server at `/api/v1/mcp`.

1. In Admin → Integrations → Marketing agents, press Generate key and copy it. It is shown once.
2. Put it in an environment variable named `NOTIFY_MCP_KEY` on the computer that runs the project. In PowerShell, then
   restart Claude Code: `[Environment]::SetEnvironmentVariable("NOTIFY_MCP_KEY", (Read-Host "Key"), "User")`
3. In the Marketing folder, add `.mcp.json`. It holds the variable's name, never the key:

```json
{
  "mcpServers": {
    "notify-os": {
      "type": "http",
      "url": "https://notify-os.vercel.app/api/v1/mcp",
      "headers": { "Authorization": "Bearer ${NOTIFY_MCP_KEY}" }
    }
  }
}
```

Tools: `list_launched_campaigns`, `campaign_results`, `save_document`, `save_draft_content`, `request_content_approval`,
`approval_status`. None can approve, publish, schedule, send, spend, delete or change settings.

- Files the agents save are listed under Marketing → Agents, not on the Documents page.
- Documents are limited to Marketing, Marketing Lead and Founder Director (Super Admins see all) and are not approved
  for AI. Like every upload, their text is embedded with OpenAI when a key is set.
- Files sent by the agents can be 3 MB at most. Keep larger ones in the shared folder, set its link on the card, and name
  them when asking for approval. Notify OS records only the names, so it cannot tell if such a file changes later.
- A calendar item has no field for the post's text. It is stored with the approval request.

## The team inside Notify OS

The same five agents also run inside Notify OS on Claude, from the Sekani sidebar on the Marketing pages (**Agent**;
**Assistant** is the OpenAI Sekani). Save an Anthropic API key in Admin → Integrations to turn them on. It is billed
per use, separately from a claude.ai plan.

- What they save belongs to the "Marketing agents" user, so the person who asked can approve it. Suspending that user
  stops them.
- **Request changes** on a post the team wrote has the Content Creator revise it and ask again.
- They cannot approve, publish, schedule or send anything, and cannot make images. The Market Researcher can search
  the web.
- To put a PNG, JPEG or WebP design next to its caption, upload it (up to 4 MB) with the same key, then pass the
  returned `documentId` in `documentIds` when asking for approval:

```
curl -X POST "https://notify-os.vercel.app/api/v1/mcp/upload?agent=creative-designer&campaignId=<id>&title=Poster&filename=poster.png" -H "Authorization: Bearer $NOTIFY_MARKETING_KEY" --data-binary @poster.png
```

## Known limits today

- A person with `marketing.write` can still set an item to Scheduled by hand. It shows no "Approved by".
- A lead's channel comes from the free-text `source` field.
- Sekani runs on OpenAI. With no key the panel says agents are not connected and Send stays off.
- Messages from the five cards' task buttons go to the existing `marketing` agent.
