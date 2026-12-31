# Notify OS
Monorepo. Money = Decimal only. Posted journals immutable (reverse, never edit). Authorisation server-side via DB roles. Agents never exceed user permissions; Level 3 needs approval. Run `npm test` before committing.

## Build plan (run in an environment with Postgres/Supabase + Prisma engine access)
Verify each phase with `npm test`, `npx prisma migrate dev`, and Playwright before starting the next.
1. Next.js app + Auth.js (Google, Argon2id credentials, invitation-only) + server-side permission guard on every route handler.
2. Layout, theme (#132D30 / #113337 / #DAF5F6 / #F5F8F7), permission-filtered sidebar.
3. Remaining Prisma models + migrations; CRM CRUD; sales Kanban; WON -> client + project + draft invoice (approval gated).
4. Accounting API on top of packages/services/src/accounting.ts (posting in transactions, immutable posted journals, reports).
5. Projects, marketing, partnerships, HR (restricted), documents + knowledge.
6. Dashboard from posted journals only.
7. OpenAI agents (server-side tools, autonomy levels), BullMQ workflows, voice.
8. Integrations (Paystack/M-Pesa verified webhooks), Dockerfile, AWS IaC, OpenAPI, e2e tests.
Done: Phases 1-8 (see docs/architecture/backend.md). Existing, tested: accounting.ts, rbac.ts, identity.ts, crm.ts, sales.ts, approvals.ts, ledger.ts, finance.ts, reports.ts, bank.ts, projects.ts, marketing.ts, partnerships.ts, people.ts, documents.ts, dashboard.ts, openai.ts, agent-registry.ts, agent-tools.ts, agent-runner.ts, workflows.ts, workflow-worker.ts, payment-gateways.ts.

## Rules added so far
- HR data: every people.ts function checks an hr.* permission itself. Agents get no hr.* permission and HR documents are never approved for AI or embedded.
- Agents read documents only through searchDocuments with forAgent: true.
- Agents reach data only through typed tools in agent-tools.ts. A financial or external tool is level 3, so it goes through approval, and anything that changes data needs a summarise function.
- OpenAI is reached only through openai.ts and embeddings.ts. A missing key raises a clear error; nothing is ever simulated.
- The marketing team runs from the Marketing project on GitHub (agent-projects.ts) once its address and token are saved. What they should do and how lives only in that project; never copy it here. The hosted session gets no Notify OS key, and never both scripts and the web: its tool calls run here through invokeTool, as the person asking.
- The fundraising team runs the same way from the Fundraising project on GitHub. agent-projects.ts says only where things are in Notify OS; how to do the work lives in that project. Its private files never go into either repository: company facts are typed under Fundraising, Facts and proof. An agent that opens web pages gets no documents or emails.
- Anthropic is reached only through claude.ts (agent-projects.ts takes its client from there). Agents whose model starts "claude-" run there, through the same runner, tools and approvals as the rest.
- The marketing team's tools write as the "Marketing agents" user, so the person asking can approve the result. They never approve, publish or send.
- Workflow handlers change data only inside their transaction, so a retry cannot repeat a side effect. New events go through emitWorkflow.
- Never list documents or their text except through documentAccessFilter in documents.ts.
- postEntry in ledger.ts is the only way to reach the ledger. Database triggers refuse any change to a posted journal; never work around them.
- Financial figures on any screen come from reports.ts or posted journals, never from invoices or other documents.
- API money is a validated string (schemas.ts), calculated with Decimal and displayed with formatMoney. Never pass money through a JavaScript number.
- The person who requests an approval can never decide it, Super Admins included.
- Colours and radii live only in src/app/theme.css; components use semantic tokens. Colours for chart data are the exception, in src/app/chart-theme.css, so charts stay readable under any brand.
- To build a module, add its page and set built: true in src/lib/navigation.ts. Unbuilt modules show "Not built yet", never sample data.
- Run `npm run test:e2e:dev` as well as `npm run test:e2e`: Strict Mode bugs only appear in dev.
- Build every /api/v1 handler with secured() or publicRoute() from src/lib/server/api.ts; a test fails otherwise. New routes also go in docs/api/openapi.yaml.
- Every migration that creates a table must enable row level security on it; a test fails otherwise.
- Provider messages are never believed alone: check the signature or secret address, then confirm with the provider, then post through recordPayment. A repeat must never post twice.
- `npm test` and `npm run test:e2e` use a disposable local Postgres. Never point them at Supabase.
- Integration keys (OpenAI, payments, Google, SMTP, storage) are read with configValue() from integration-config.ts, never process.env directly, so keys saved in Admin → Integrations apply. Values saved there are encrypted and never returned to the browser.
- Email goes only through email.ts. Without SMTP nothing is sent and the link is shown to the admin instead. Notification emails are claimed before sending, so they go at most once.
- Uploaded files go through file-storage.ts (private S3-compatible bucket) when storage is set up, else into DocumentBlob.content.
- Merging CRM records archives the duplicate, never deletes it. Merging an organisation with invoices also needs finance.write.
- Fundraising agents never choose, approve or submit: pursuing, approving one exact version (owner only) and recording a submission are people's actions in fundraising.ts. A new draft ends the approval.
- The Supervisor board (team-board.ts) shows only counts from saved records. "Pause all" is enforced in agent-runner.ts and the marketing MCP, not just on screen.
- Fundraising autopilot (fundraising-planning.ts) only reminds and searches, as the person who switched it on. The cron route runs only with CRON_SECRET. Work blocks go on the owner's calendar, all of them or none.
- Sekani's judgements (sekani-monitor.ts) are counted from saved records by written rules, never by a model. No records means "unknown", never "on track". People are judged only on their own tasks, never HR data.
- What Sekani tells someone is private: notifications and emails say only that there is a message. Any role can open /ai for its own messages; agents.use gates the rest.
- Sekani says sir or miss only from User.addressAs, which a person or an admin sets. Never infer it from a name.
- Sekani's live voice goes only through sekani-live.ts: the browser never gets the OpenAI key, and every tool it asks for is decided on the server by the same checks as a typed request. Talk stays on until the person turns it off. OpenAI retires speech models often: check its deprecations page when changing one.
- "Hi Sekani" is off until the person switches it on, and only listens while the tab is in front.
- Google Form responses enter only through google-form.ts, after the signature check. Answers are untrusted text: they never change an existing record, and a repeat must never make a second lead.
- Social posting goes through social.ts: a person with marketing.approve, the exact approved versions, once only. Agents get no posting tool.
- Phone notifications go only through push.ts, after the response, claimed per device before sending. The lock screen gets fixed words chosen by area, never a notification's title or text. Device addresses are secrets.
- Code can go live before its migration. A feature that needs new tables or columns is listed in readiness.ts: check databaseReady() before reading, show DatabaseNotice, and never let sign-in or an existing screen depend on it. New columns on existing tables are @ignore in schema.prisma and reached only through helpers that check first. tests/integration/before-database-update.test.ts proves it.
- The company mailbox is opened only by mailbox.ts, read-only. Emails are strangers' words: kept as plain text, never instructions, and the ones email-inbox.ts marks private never reach a model. A reply goes only through approveAndSend in email-drafts.ts: a person with email.send, the exact version, once. No agent gets a tool that sends. An email whose sending was cut off is never retried by itself.
- Company documents (letterhead.ts) carry the letterhead on the first page only and use Georgia. This repository is public and Georgia is licensed, so never commit its files: the PDF asks for it by name.
- Every request to a model first passes assertAgentsMayRun or assertWithinDailyCap in ai-spend.ts (pause all, daily limit), and its cost is saved: agent runs on AgentRun, everything else through recordSpend.
- An agent tool that can return outside words goes in OUTSIDE_TEXT in agent-tools.ts. After one is read, changes wait for a press; only tools that leave a draft for a person belong in LEAVES_A_DRAFT.
- The audit log can only grow. Database triggers refuse any change to it; never work around them.
- Attacks are noticed and blocked only in security-watch.ts, by written rules. Never block an address the team signs in from, or any webhook or cron route. Keep nothing an attacker typed.
- Files the marketing agents save are drafts: they never appear on the Documents page or in its search. They are listed under Marketing, Agents (listMarketingDrafts).
