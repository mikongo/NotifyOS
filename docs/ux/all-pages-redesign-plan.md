# All-pages redesign: plan for approval

Source brief: `BOS_All_Pages_Prompt.md` and its ten images. No files in the app have been changed yet.

One change to the brief, at your request: **Home is removed**, and the Executive Dashboard is the main landing page.

## 1. Decisions I need

| # | Question | My recommendation |
|---|---|---|
| 1 | "Needs attention" moves to Finance, but Business Development, Project Manager and Marketing see it today and have no Finance access. | Show it in Finance and keep it on the Executive Dashboard, so nobody loses it. |
| 2 | Directors should "see every page", but `FOUNDER_DIRECTOR` has no HR permission today. | Leave HR closed to directors unless you want `hr.read` added. |
| 3 | The Marketing Lead needs a new role (section 4). | Approve the rows in section 4. |
| 4 | Content can be set to Published by anyone with `marketing.write`. | Add one check: Published needs `marketing.approve`. Super Admins hold every permission, so they can publish too. |
| 5 | The Marketing Lead has no CRM access, so the Leads card would be empty. | Read campaign lead counts (numbers only) under `marketing.read`. |
| 6 | Some cards have no data (section 3). | Use the substitutes I suggest. |
| 7 | Sales targets can cover any date range. | Draw the monthly target line only where a target covers exactly one month. |

## 2. What exists today, and what stays

Everything below is **Keep** unless marked.

| Section | Tabs and pages | Forms, tables and actions |
|---|---|---|
| Home (`/`) | One page: module cards and your role names | **Removed (your request).** The cards repeat the left menu; role names are also in the user menu. |
| Executive Dashboard | One page | Finance stats, four charts, overdue invoices, Needs attention, Sales this quarter, project and campaign counts. Moves as in section 3. |
| Sekani (`/ai`) | Chat, Agents, History | Chat, agent settings, run history, forget conversations, voice |
| Approvals | One page | Approve, reject, note |
| CRM | Organisations, Contacts, Leads, Activities, Duplicates, Pipeline (link), organisation page | Search, create and edit forms, merge. **Pipeline link: possibly redundant.** |
| Sales | Pipeline, Proposals, Quotations, Forecast & targets, deal page | Kanban board, forms, status buttons, targets |
| Finance | Reports, Invoices, Payments, Expenses, Vendors, Journals, Accounts, Bank, Budgets, Settings, detail pages | Reports and export, forms, submit, post, reverse, void, lock, bank match |
| Projects | List, project page | Forms, task board, delete |
| Marketing | Already redesigned | Unchanged except section 4 |
| Partnerships | List, partner page | Forms, notes, agreements, archive |
| People | Employees, Leave, person page | Forms, leave decisions, HR document upload |
| Documents | List, document page | Upload, search inside, archive, embedding retry |
| Tasks & Calendar | My tasks, All, Calendar | Task board, forms, events |
| Users & Permissions, Integrations, Workflows, Audit Logs, System Settings, Component Library, Account | One page each | All forms and actions. Restyle only. |

### Possible redundancy (nothing is removed without your yes)

| Repeated | Where | Keep | Lost if removed |
|---|---|---|---|
| Link to the sales pipeline | CRM "Pipeline" tab and the Sales menu item | Sales menu | A shortcut only |
| Chat with Sekani | Top-bar "Ask Sekani" button and the new side panel | Side panel | Possibly features of the top-bar panel. I will compare them before asking you to remove it. |

## 3. Cards and their data

"Existing" means the BOS already stores it, read through the current permission checks.

### Executive Dashboard

| Card | Data |
|---|---|
| Greeting line | Existing: change in won sales and the top owner |
| Sales | Existing: won deals by close date, each currency separate |
| Pipeline | Existing: open deals by stage |
| Team | Existing: won deals by owner, goal from per-person sales targets |
| Waiting for you | Existing approval requests. Leave requests show "Review" for HR only. Expense claims and campaign plans are not approval types today. |
| Where sales come from | Partly: the source of the lead a deal came from; other deals show "Not recorded" |
| Calls this week | Partly: calls per day from activities. **No data source** for reached or no answer. |
| Sales against target | Existing: won deals and company targets (decision 7) |
| Across the business | Existing for Finance, Marketing, Projects, Partnerships, People, Tasks |

### Finance Overview

All figures come from the current dashboard calculations. "Where money goes" uses the expense accounts already in the profit and loss report. The cash chart, ageing chart, largest overdue invoices, draft-journal note and target progress all move too, though the image omits them.

`/finance` becomes Overview. Reports moves to `/finance/reports`, and old `/finance?report=...` links will redirect there.

### Section landing pages

| Section | Existing data | No data source, and my substitute |
|---|---|---|
| CRM | Contacts, Organisations, New leads, Follow-ups due, contacts by month, lead sources, Follow up today | Types of organisation: use industry |
| Sales | Won, Open pipeline, Weighted, Win rate, by month, by stage, Closing soon, sources (partly) | None |
| Projects | Active, Due this week, Overdue, tasks finished, progress (done out of all tasks), milestones | Health is not stored. Derive: Late = past due date; At risk = overdue task or milestone; otherwise On track |
| Partnerships | Active partners, Renewals due (agreement end dates), partners by status, next follow-ups, types; "In talks" = Prospect | Leads from partners (card and chart): use Overdue follow-ups and Partners added by quarter |
| People | Team, Away today, Open requests, team size by quarter, by department, upcoming leave | Reviews due: use Joined this quarter. Onboarding: use Recent joiners |
| Documents | Documents, added each month, Recent, by category | To sign: Added this month. Expiring soon: Could not be read. Shared with me: My uploads. Most used folders: Most updated documents |
| Tasks & Calendar | My tasks, Due today, Meetings today, Overdue, finished this week, Today, by priority | My work by section: by project |

## 4. Who sees what

### Today (from the seed file; your live database may differ)

| Role | Pages it can open (besides Account) |
|---|---|
| Super Admin | All |
| Founder / Director | All except People |
| Business Development | Dashboard, Sekani, CRM, Sales, Partnerships, Documents, Tasks |
| Finance | Dashboard, Sekani, Approvals, CRM, Sales, Finance, Projects, Documents, Tasks |
| Project Manager | Dashboard, Sekani, CRM, Projects, Documents, Tasks |
| Marketing | Dashboard, Sekani, CRM, Marketing, Documents, Tasks |
| HR | People, Documents, Tasks |
| Team Member | Projects, Documents, Tasks |
| AI Service | None |

**Possibly more access than needed (I will not change it):** Business Development, Project Manager and Marketing all hold `dashboard.read`, so they will see the new directors' dashboard, including per-person sales if they can read Sales.

### Landing page after Home is removed

`/` stops being a page and forwards to the first page you may open: the Executive Dashboard for anyone with `dashboard.read`, People for HR, Projects for a Team Member, Marketing for the Marketing Lead. A user with no role sees "ask an administrator".

### Rows for the Marketing Lead (needs your approval)

| Table | Row |
|---|---|
| Permission | `marketing.approve` (new key, added in `permissions.ts`; no schema change) |
| Role | `MARKETING_LEAD` |
| RolePermission | `MARKETING_LEAD` with `marketing.read`, `marketing.write`, `marketing.approve`, `agents.use` |

`agents.use` is needed for the Sekani panel but would also open the `/ai` page, so I will block that page for someone whose only section is Marketing. Without `approvals.decide`, the Lead approves content in the Marketing Approvals tab only.

## 5. Files I plan to change

| Step | Files |
|---|---|
| 1. Shared components and frame | `src/app/theme.css`, `chart-theme.css`, `globals.css`, `(app)/layout.tsx`, `components/shell/*`, `components/section-nav.tsx`, `components/forms.tsx`, new `components/landing/*`; Marketing components move there |
| 2. Access and landing | `lib/navigation.ts`, `lib/server/session.ts`, `(app)/page.tsx`, `forbidden/page.tsx`, `permissions.ts`, `prisma/seed.ts` (data only), `feature-guide.ts`, `marketing.ts` (one check), tests |
| 3. Finance Overview | `(app)/finance/*`, a read-only addition to `dashboard.ts`, tests |
| 4. Executive Dashboard | `(app)/dashboard/*`, read-only queries, tests |
| 5 to 7. Section landing pages | Each section's `page.tsx` and `layout.tsx`, read-only queries |
| 8. Restyle the rest | Sekani, Approvals, admin pages |

No changes to `prisma/schema.prisma`, migrations, or existing API inputs and outputs. No new dependencies.

Work goes on a new branch from `feat/marketing-redesign`, one commit per step, and I show you each step before the next.
