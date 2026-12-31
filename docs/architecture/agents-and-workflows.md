# Agents, workflows and voice

## Agents
`agent-registry.ts` defines the eleven agents. Whichever one answers, it speaks as Sekani. Instructions, model, level, tool limit, budget and on/off are editable by `agents.manage` and audited. Tool lists are code, so nobody can widen them from a screen.

| Level | Meaning | How it runs |
|---|---|---|
| 1 | Read | At once |
| 2 | Change internal records | At once, audited. By voice, or once the conversation has read outside text, after a press |
| 3 | Financial or external | Becomes an approval request. By voice, a press first and then approval |

### Why an agent cannot exceed the person asking
1. `toolsFor` offers the model only tools that are on the agent's list, within its level, and allowed by the person's permissions.
2. Every call is checked again with `authoriseAgentAction`, so a tool the model invents or names anyway is refused and logged.
3. Tools call the same services as the screens, as that person. There is no SQL tool and no tool that reads secrets or configuration.
4. An approved action runs as the person who asked, and is re-checked then: if they were suspended, or the agent was lowered or switched off, it fails and the decider is told.
5. The decider needs `approvals.decide` and the action's own permission, and can never be the person who asked.

Text in records and documents can try to instruct a model. The rules above hold whatever it says, because they are in code and not in the prompt.

6. Once a conversation has read text that could carry instructions (`OUTSIDE_TEXT` in `agent-tools.ts`: documents, emails, leads, build logs, web pages), any change waits for the person to press Confirm. Tools in `LEAVES_A_DRAFT` are exempt, because a person looks at what they leave. A new tool needs a press until it is named there. Past conversations the agent was reminded of count too.

### Limits for all agents
`ai-spend.ts` holds both, and an admin sets them on Agents and usage.

- **Pause all.** Stops every agent at its next step: chat, voice, mailbox sorting, approved actions and the outside marketing team. Sekani's scheduled checks use no AI and carry on.
- **Daily limit.** USD 1.00 for the company unless changed, midnight to midnight in Nairobi. It is checked before each request to a model and counts agent runs, reading aloud, transcription, search text and Claude web searches. A model with no known price counts at the dearest price we know. Requests already under way can go slightly over. A new online marketing session gets at most what is left of the day; one continued from earlier keeps the allowance it started with.
- **Live voice is the weak spot:** its token counts come from the person's own browser, so a changed browser could under-report. OpenAI's own monthly limit is the backstop.
- **Interrupted runs** are marked failed after 15 minutes, when run history or the Sekani page is next opened.

### Attack watch
`security-watch.ts` counts wrong passwords, scanning, wrong invitation links, wrong keys and cross-site requests by address and hour. It uses written rules, never a model, and keeps nothing the attacker typed. People with `audit.read` are told, and it shows on Audit Logs and in Sekani's checks.

- Wrong passwords (20 in an hour), scanning (5) and wrong invitation links (10) block the address for an hour, or a day if it comes back. A block stops password sign-in and invitations. People already signed in are not affected.
- An address the team signed in from with a password in the last 14 days is reported, never blocked, because phones and offices share addresses.
- Webhooks and scheduled jobs are never blocked, so a payment message is never lost.
- It cannot stop a flood of traffic. That is the job of the firewall in Vercel, in front of the app.

An agent that asks for exactly the same thing a fourth time is stopped and has to answer.

The audit log can only grow: database triggers refuse to change, delete or empty it.

### HR
Agents hold no `hr.*` permission, and no tool touches `people.ts`. The **HR agent therefore answers only from approved policy documents**, and cannot see employees, pay or leave, even for a Super Admin. HR documents can never be approved for AI.

### Deployments
The Deployments agent reads this app's own Vercel project: recent deployments, failure details and build logs. It explains what broke. `redeploy` and `rollback_production` are level 3 with `deployments.manage`, so someone else must approve them.

- The Vercel token, project and team are set in Admin → Integrations. `vercel.ts` refuses any deployment from another project.
- Build logs are written by the code being built. They are treated as data, and anything that looks like a key or password is masked before the model or a person sees it. Masking works on known patterns, so it can miss an unusual secret.
- It answers when asked. It does not watch in the background or alert anyone by itself.
- Run `npm run db:seed` once after upgrading: it adds the agent and the `deployments.*` permissions.

### Guide, memory and check-ins
The **Guide** is the agent Sekani opens on. It explains any part of Notify OS from `feature-guide.ts`, which lists every module and page in plain words; a unit test fails if a sidebar module has no entry. It also checks in, recalls past conversations, asks specialists, and offers to create a follow-up task (level 2, only when the person agrees).

- **Page awareness.** The chat sends the page path (never a full URL), and the model is told which feature and sub-page that is, so "what does this page do?" works.
- **Check-in.** `GET /api/v1/sekani/check-in` builds the opening message from the database, with no model call: overdue and due-soon tasks, approvals waiting for the person (never their own), unread notifications and the last conversation.
- **Memory.** After each finished top-level chat or voice turn, `agent-memory.ts` stores a short "asked / answered" note with an embedding in `AgentMemory`. Before a turn, up to three related notes from the person's *other* conversations are added to the instructions, marked as notes and not instructions. The `recall_conversations` tool searches on request. Every read and write is scoped to the person: nobody, Super Admins included, can recall someone else's conversations. Work done for another agent (`ask_agent`) and workflow runs are not remembered.
- **pgvector.** The embedding is a `Float[]` so any Postgres works. Where pgvector can be installed (Supabase can), the migration adds a generated `embeddingVector vector(1536)` column with an HNSW index, and recall is an index search; elsewhere, such as the test database, the app compares the person's latest 500 notes itself. Prisma cannot describe that column, so delete any `DROP` of it from future generated migrations.
- **Command centre.** `/ai` is the Sekani page (`src/components/sekani`). `sekani-monitor.ts` judges each area the person can open as on track, watch, behind or unknown, by rules written in that file. Directors (`dashboard.read`) also see who has overdue tasks and can have Sekani message them, once a day each.
- **Scheduled checks.** `sekani-schedule.ts` runs the start-of-day, almost-due and end-of-day checks, Monday to Friday, Nairobi time. The worker calls it every five minutes. On Vercel, `vercel.json` calls `/api/v1/cron/sekani` at 08:00, 13:00 and 17:00 (on the Hobby plan, some time within that hour), and an open Sekani page catches up a missed one. A check more than three hours late is skipped. If the times are changed on the page, change `vercel.json` to match.
- **Voice.** "Hi Sekani" uses the browser's speech recognition, on the device where the browser supports it and otherwise its online service. It is opt-in per browser. The conversation itself is recorded only after the phrase or a press, and goes to OpenAI for transcription.
- **Off switch and clearing.** Memory needs OpenAI embeddings: with no key or `OPENAI_EMBEDDINGS=off`, Sekani works without it. A person can clear their own memory from the Sekani page (`DELETE /api/v1/sekani/memory`, audited). The retention setting for Sekani conversation text clears memory of the same age.
- Run `npx prisma migrate deploy` and `npm run db:seed` once after upgrading: the first creates the table (and turns pgvector on), the second adds the Guide.

### Welcome intro
After a successful sign-in, the login form sets a one-time `sessionStorage` flag and `sekani-welcome.tsx` plays the Notify Labs intro, then offers "Talk to Sekani", which opens the panel. It plays once per sign-in, respects reduced motion, and is skipped in automated browsers unless a test sets `window.__SEKANI_WELCOME_FORCE`.

### Coordination
The Executive and Guide agents' `ask_agent` tool runs a specialist as a child run: level 1 only, the same person's permissions, and it cannot ask further agents.

### Run history and cost
Each run records its words, tool calls, tokens and cost. Results of reads are not stored again. People see their own runs in full. `agents.manage` sees who ran what and the cost, but not other people's words, because those could hold data outside that role. Prices in `openai.ts` come from OpenAI's pricing page on 2026-11-03. A model not listed records an unknown cost rather than a guess, and cached input is not discounted, so a figure can be slightly high.

Requests use `store: false`, so conversations are not kept on OpenAI's side for later retrieval.

## Workflows
```
business transaction -> WorkflowRun row (the outbox) -> worker dispatch -> BullMQ -> executeRun -> handler in a transaction
```
Saving a lead never depends on Redis. If Redis is down, runs wait in the database.

| Workflow | Started by | What it does |
|---|---|---|
| New lead | Lead created | Follow-up due tomorrow, tells the owner |
| Opportunity won | Deal won | Kick-off task, tells the owner and finance |
| Overdue invoice | Daily scan, once a week per invoice | Tells finance. No message goes to the client |
| Project deadline | Daily scan, 3 days ahead | Tells the owner |
| Marketing campaign | Daily scan | Tells the owner before the start and after the end |
| Partnership follow-up | Daily scan, once a week | Tells the owner |
| Weekly executive report | Mondays 07:00 Nairobi | A notification per person, limited to their role. Figures from posted journals, plus Executive agent commentary if OpenAI is on |

| Requirement | How |
|---|---|
| Retries | Five attempts, exponential backoff from 30 seconds |
| Deduplication | Unique `dedupeKey`, and each run is claimed before it starts |
| No repeated side effects | A handler changes data only inside its transaction, with the success mark |
| Timeouts | 60 seconds by default, 4 minutes for the weekly report |
| Dead letters | Status DEAD on the run, as the record people see, plus the `notify-workflows-dead` queue |
| Failure notifications | Everyone with `workflows.manage` |
| Manual retry | Workflows screen, audited |
| Audit | Success, death and retry |
| Worker died | Runs stuck for 15 minutes are recovered |

The worker is `npm run worker`. The Workflows screen says when it has not been seen for a minute.

## Voice
On the Sekani page, for anyone with `agents.use`. Other pages have the typed chat only.

- Talk starts with a press, or "Hi Sekani" if the person switched that on, and stays on until they turn it off, leave the page or pause. The microphone is released then.
- **Live voice.** `sekani-live.ts` opens an OpenAI Realtime call (`gpt-realtime-2.1`). The browser sends its WebRTC offer to `/voice/live`, our server adds the instructions, tools and key, and the sound then goes straight between the browser and OpenAI. The key never reaches the browser.
- **Actions.** When the voice wants a tool, the browser passes the request to `/voice/live/{id}/tool`. The server decides what is allowed, exactly as for typed requests, so a changed browser gains nothing beyond the person's own role.
- **Record.** One conversation is one agent run, whose transcript and cost grow through `/voice/live/{id}/turn`. The browser reports both, so treat a live run's words and cost as the person's own account.
- **Fallback.** If the live voice cannot connect, each thing said is recorded, transcribed (`gpt-transcribe`), answered by the agent and read aloud, then it listens again. This is slower, and the screen says so.
- **Reading aloud** (briefings and fallback replies) uses `gpt-realtime-2.1-mini`, because OpenAI retires `/audio/speech` on 2027-01-06. Sound whose words do not match the text is refused.
- **Character.** `SEKANI_CHARACTER` in `sekani-voice.ts` applies to the Guide agent when typed to and when spoken to. Company facts still come only from tools.
- Audio is not stored here. The transcript is.
- Any change waits for a press of Confirm, and level 3 then still needs approval.
- Spoken replies have stop, replay and mute. Typing works throughout, and is the fallback if the microphone is blocked.

## Known limits
- **The live voice has only been tested against a stand-in**, with a real WebRTC connection in the browser. How it sounds, how fast it answers and how well it hears people have to be tried with a real key.
- **Real OpenAI calls were checked by hand on 2026-12-15**, with sample data: every agent answered and used its tools. Voice and vector search were not part of that. The automated tests still use a stand-in, so they cannot notice a change on OpenAI's side.
- **BullMQ has not run against a real Redis here**, because none is installed. The test exists and runs when `TEST_REDIS_URL` is set.
- Workflows notify people inside the app. No agent or workflow sends email to clients: the Inbox agent only drafts, and a person approves and sends each one ([email](../email.md)).
- The voice-activity threshold has only run with a browser's fake microphone, so it may need tuning on real ones.
