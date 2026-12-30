import type { Permission } from "./permissions";
import { hasPermission, type AuthUser } from "./rbac";

/**
 * What each part of Notify OS is for, in plain words. Sekani's Guide agent explains the system from this, so the
 * explanation is the same for everyone and never invented. Keep it in step with src/lib/navigation.ts.
 */
export type Feature = {
  key: string;
  name: string;
  /** The page it lives on, and the pages under it. */
  path: string;
  /** Who can open it. "authenticated" means anyone signed in. */
  permission: Permission | "authenticated";
  what: string;
  howTo?: string[];
  /** Sub-pages people ask about, by path suffix. */
  pages?: Record<string, string>;
  goodToKnow?: string[];
};

export const FEATURES: Feature[] = [
  { key: "home", name: "Home", path: "/", permission: "authenticated",
    what: "Your starting point. It shows the modules your role can open.",
    howTo: ["Pick a module from the cards or the sidebar on the left.", "Use the search box at the top to jump to a record or page."] },
  { key: "dashboard", name: "Executive Dashboard", path: "/dashboard", permission: "dashboard.read",
    what: "Company performance at a glance: revenue, costs, cash, receivables, pipeline and delivery, limited to what your role can see.",
    howTo: ["Choose the period (this month, quarter, year or the last 12 months) at the top.", "Click a figure's module to see the detail behind it."],
    goodToKnow: ["Every financial figure comes from posted journals in Finance, never from draft invoices, so it matches the books."] },
  { key: "ai", name: "Sekani", path: "/ai", permission: "agents.use",
    what: "Sekani watches the business, the team and the agents, and tells you what is behind. Talk to it or type, and it reads or acts in Notify OS for you, within your own permissions.",
    howTo: ["On the Sekani page, press Talk, or Brief me for a spoken summary. Switch on \"Hi Sekani\" to start it with your voice from any page.", "On other pages, open it from the Sekani strip at the side, or \"Ask Sekani\" in the top bar. Talking is on the Sekani page.", "Pick an agent: the Guide explains the system and checks in on you; the specialists (Finance, CRM, Sales, Projects and others) handle their area.", "Ask in plain words, such as \"what is overdue for me?\" or \"draft an invoice for Acme\"."],
    pages: { "/ai/agents": "Agents: each agent's job, tools and limits. Admins can change instructions, model, level and monthly budget.", "/ai/runs": "History: your past conversations, the tools used and what each cost." },
    goodToKnow: ["It checks on tasks at the start of the day, when they are almost due and at the end of the day, and leaves a private message for anyone who is behind. A notification says when there is one.", "Pause stops it on your screen only. Directors can change the check times or switch the checks off for everyone.", "You only see the agents of your own department, plus the Guide. Directors see them all.", "Sekani can never do more than you could. Financial or external actions wait for someone else to approve them.", "It remembers your own past conversations so it can follow up. Nobody else sees them, and you can clear them from the Sekani page."] },
  { key: "approvals", name: "Approvals", path: "/approvals", permission: "approvals.decide",
    what: "Decisions waiting for someone, such as issuing an invoice, recording a payment or marking a deal won.",
    howTo: ["Open a request, read its summary, then approve or reject it with an optional note."],
    goodToKnow: ["The person who asked can never decide their own request. That applies to Super Admins too."] },
  { key: "crm", name: "CRM", path: "/crm", permission: "crm.read",
    what: "Everyone the company deals with: organisations, the contacts at them, leads, and activities such as calls, meetings and follow-ups.",
    howTo: ["Add an organisation first, then its contacts.", "Log a call, meeting or note as an activity, with a due date when it is a follow-up.", "Turn a promising lead into a deal in Sales."],
    pages: { "/crm/contacts": "Contacts: the people at each organisation.", "/crm/leads": "Leads: possible work that is not yet a deal.", "/crm/activities": "Activities: calls, meetings, notes and follow-ups, with what is due.", "/crm/duplicates": "Duplicates: records that look like the same company or person, to merge. Merging archives the duplicate; nothing is deleted." } },
  { key: "sales", name: "Sales", path: "/sales", permission: "sales.read",
    what: "The deal pipeline: move each deal from first contact to signed work, with quotations, proposals and a forecast.",
    howTo: ["Drag a deal between stages on the board.", "Add a quotation or proposal to a deal.", "Marking a deal won needs approval; it then turns the organisation into a client and creates the project and a draft invoice."],
    pages: { "/sales/forecast": "Forecast: this quarter against targets. Each currency is kept separate.", "/sales/quotations": "Quotations: priced offers sent to clients.", "/sales/proposals": "Proposals: written proposals and their status." } },
  { key: "finance", name: "Finance", path: "/finance", permission: "finance.read",
    what: "The company's accounting, double-entry in KES: invoices, payments, expenses, vendors, bank, budgets and reports.",
    howTo: ["Create an invoice as a draft; issuing it needs someone else's approval.", "Record money received against an issued invoice; that also needs approval.", "Enter expenses against a vendor and an expense account.", "Reconcile the bank account against your statement in Bank."],
    pages: { "/finance/invoices": "Invoices: drafts, issued, part-paid and paid.", "/finance/payments": "Payments: money received, and from where.", "/finance/expenses": "Expenses: what the company spends, by vendor and account.", "/finance/vendors": "Vendors: suppliers the company pays.", "/finance/accounts": "Chart of accounts: where every amount is posted.", "/finance/journals": "Journals: every posting. A posted journal is never edited, only reversed.", "/finance/bank": "Bank: import a statement and match it to the books.", "/finance/budgets": "Budgets: planned against actual spending.", "/finance/settings": "Finance settings: tax rates and currencies." },
    goodToKnow: ["Money is always exact; figures are never rounded or added across currencies."] },
  { key: "projects", name: "Projects", path: "/projects", permission: "projects.read",
    what: "Client work from start to finish: milestones, tasks, time and cost, and whether each project is profitable.",
    howTo: ["Open a project to see its milestones and tasks.", "Assign each task an owner and a due date so nothing sits unowned.", "Check the project's margin against what was invoiced."] },
  { key: "fundraising", name: "Fundraising & Events", path: "/fundraising", permission: "fundraising.read",
    what: "Finds grants, competitions, accelerators, events and calls, prepares applications with a team of agents, and tracks them to a result.",
    howTo: ["Add an opportunity by pasting its link, or ask the Opportunity Scout to search.", "Choose whether to pursue it and who owns it; dates are worked out from the deadline and their hours.", "The owner approves one exact version, sends it themselves and records the proof."],
    pages: { "/fundraising": "The year at a glance: target, amount raised, what is being applied for and what needs you.", "/fundraising/opportunities": "Every opportunity, the one to start soonest first.", "/fundraising/agents": "The five agents and what each is doing.", "/fundraising/about": "The company facts and proof the agents are allowed to use." } },
  { key: "marketing", name: "Marketing", path: "/marketing", permission: "marketing.read",
    what: "Campaigns and the content plan, and what each campaign actually returned.",
    howTo: ["Create a campaign with its budget and dates.", "Plan content items for it. Approved Instagram items can be posted from the Content calendar by someone who approves marketing content. Everything else is published on its own channel and recorded here."],
    pages: { "/marketing/content": "Content plan: the posts and pieces planned for each campaign." } },
  { key: "partnerships", name: "Partnerships", path: "/partnerships", permission: "partnerships.read",
    what: "Partners, their agreements, notes and the next follow-up with each.",
    howTo: ["Add a partner, then keep notes after each conversation.", "Set the next follow-up date so it shows when it is due."] },
  { key: "people", name: "People", path: "/people", permission: "hr.read",
    what: "Restricted HR records: staff details, contracts and leave. Only HR roles can open it.",
    howTo: ["Open a person to see their record.", "Request and approve leave from the Leave page."],
    pages: { "/people/leave": "Leave: requests and balances." },
    goodToKnow: ["Sekani and the other agents can never see HR records, pay or leave."] },
  { key: "documents", name: "Documents", path: "/documents", permission: "documents.read",
    what: "Secure company files and a searchable knowledge base.",
    howTo: ["Upload a file (Word, PDF or text) and give it a category.", "Mark a document approved for AI so Sekani can search and quote it."],
    goodToKnow: ["Sekani only reads documents marked approved for AI. HR documents are never approved for AI."] },
  { key: "tasks", name: "Tasks & Calendar", path: "/tasks", permission: "tasks.read",
    what: "Your own work and schedule: tasks assigned to you, what is overdue, and a calendar.",
    howTo: ["Tick a task when it is done.", "Ask Sekani to create a follow-up task with a due date."],
    pages: { "/tasks/all": "All tasks: everyone's tasks you are allowed to see.", "/tasks/calendar": "Calendar: tasks and follow-ups by date." } },
  { key: "email", name: "Email", path: "/email", permission: "email.read",
    what: "The company mailbox, sorted by priority, with drafted replies. Nothing is sent until a person approves it.",
    howTo: ["Start with Urgent, open an email and read the draft reply.", "Change anything, attach files from Notify OS, then press Check and approve.", "Add a new contact with Add to CRM."],
    pages: { "/email/drafts": "To approve: emails that are written but not sent.", "/email/sent": "Sent: emails sent from Notify OS, and who approved each.", "/email/settings": "Template: the sign-off, details and picture on every email, and the switch for reading the mailbox." } },
  { key: "account", name: "My account", path: "/account", permission: "authenticated",
    what: "Your own settings: name, password, two-step sign-in, and email and phone notifications.",
    howTo: ["Turn on two-step sign-in with an authenticator app for extra security."] },
  { key: "activity", name: "Team activity", path: "/activity", permission: "dashboard.read",
    what: "Who is in the BOS now, and when people signed in and signed out.",
    howTo: ["Open Team activity to see who is active and the last 14 days of sign-ins."],
    goodToKnow: ["Only directors and Super Admins see it. Closing the browser is not a sign-out, so the last seen time is shown instead."] },
  { key: "users", name: "Users & Permissions", path: "/admin/users", permission: "users.manage",
    what: "Invite people, give them roles and manage their access.",
    howTo: ["Invite someone by email and choose their roles. They get a one-time link to set a password.", "Suspend an account to block it at once."] },
  { key: "integrations", name: "Integrations", path: "/admin/integrations", permission: "integrations.manage",
    what: "Keys for OpenAI, email, file storage, payments (Paystack, M-Pesa), Google sign-in and Vercel.",
    howTo: ["Paste a key and save it. It is stored encrypted, takes effect at once, and is never shown again."] },
  { key: "workflows", name: "Workflows", path: "/admin/workflows", permission: "workflows.manage",
    what: "Background automation such as notification emails and scheduled reports, with retries and failure alerts.",
    howTo: ["Check here whether the background worker is running and retry anything that failed."],
    goodToKnow: ["Without the background worker running, scheduled reports and notification emails wait in the queue."] },
  { key: "audit", name: "Audit Logs", path: "/admin/audit", permission: "audit.read",
    what: "A permanent record of who did what, and when.",
    howTo: ["Filter by action or record to trace a change."] },
  { key: "settings", name: "System Settings", path: "/admin/settings", permission: "settings.manage",
    what: "Company details, currency and tax defaults, and how long old data is kept.",
    howTo: ["Set how many days to keep read notifications, Sekani conversation text and finished workflow runs."] },
  { key: "components", name: "Component Library", path: "/admin/components", permission: "settings.manage",
    what: "A gallery of every shared interface component in the Notify theme, for whoever works on the app's design." },
];

const canOpen = (user: AuthUser, feature: Feature) => feature.permission === "authenticated" || hasPermission(user, feature.permission);

/** The feature a path belongs to, by longest match, plus the description of the exact sub-page if there is one. */
export function featureForPath(path: string) {
  const clean = path.split(/[?#]/)[0].replace(/\/+$/, "") || "/";
  const feature = [...FEATURES].sort((a, b) => b.path.length - a.path.length)
    .find((item) => item.path === clean || (item.path !== "/" && clean.startsWith(`${item.path}/`)));
  if (!feature) return null;
  const page = Object.entries(feature.pages ?? {}).sort(([a], [b]) => b.length - a.length).find(([suffix]) => clean === suffix || clean.startsWith(`${suffix}/`));
  return { feature, page: page?.[1] ?? null };
}

/** One line for the model about where the person is, so "what does this page do?" has an answer. */
export function pageContextLine(path: string | undefined) {
  if (!path) return "";
  const found = featureForPath(path);
  if (!found) return "";
  return `The person is on the ${found.feature.name} page (${path.slice(0, 120)})${found.page ? `, specifically: ${found.page}` : ""}. If they say "this page" or "here", they mean it.`;
}

const words = (text: string) => text.toLowerCase().split(/[^a-z0-9]+/).filter((word) => word.length > 2);

/** Matching features, with whether this person can open each. With no query, a short list of everything they can open. */
export function explainFeatures(user: AuthUser, query?: string) {
  const present = (feature: Feature) => ({ ...feature, canOpen: canOpen(user, feature), howTo: feature.howTo ?? [] });
  const q = query?.trim();
  if (!q) {
    return { overview: true, features: FEATURES.filter((item) => canOpen(user, item)).map((item) => ({ name: item.name, path: item.path, what: item.what })) };
  }
  const byPath = q.startsWith("/") ? featureForPath(q) : null;
  if (byPath) return { overview: false, features: [present(byPath.feature)], page: byPath.page };
  const terms = words(q);
  const scored = FEATURES.map((feature) => {
    const name = feature.name.toLowerCase();
    const haystack = [feature.key, name, feature.what, ...Object.values(feature.pages ?? {}), ...(feature.howTo ?? [])].join(" ").toLowerCase();
    const score = (name === q.toLowerCase() || feature.key === q.toLowerCase() ? 10 : 0)
      + terms.reduce((sum, term) => sum + (name.includes(term) ? 3 : 0) + (haystack.includes(term) ? 1 : 0), 0);
    return { feature, score };
  }).filter((item) => item.score > 0).sort((a, b) => b.score - a.score).slice(0, 3);
  return { overview: false, features: scored.map((item) => present(item.feature)) };
}
