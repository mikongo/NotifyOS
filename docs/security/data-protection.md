# Data protection notes (Kenya)

**These are engineering notes, not legal advice.** Have your advocate or data protection officer confirm them against the Data Protection Act, 2019 and its regulations before relying on them.

## Data Notify OS holds
| Data | Where | Protection |
|---|---|---|
| Staff accounts | `User` | Argon2id passwords, optional MFA, server-side roles |
| Client and lead contacts | `Contact`, `Lead` | Role-based access |
| Employee records | `Employee` | `hr.read` only |
| National ID, KRA PIN, statutory numbers, bank details, salary | `Employee.sensitive` | Encrypted, `hr.sensitive` only, reads audited |
| HR documents | `Document` with `isHr` | `hr.read` only, never sent to AI or embedding |
| Phones and computers that get notifications | `PushDevice` | Address and keys encrypted, seen only by their owner, removed at sign-out and suspension |
| Other documents | `Document` | Role-based access; AI access only by explicit approval |

## How the code supports the Act's principles
- **Access limited by role:** checked on the server on every request, with HR behind its own permissions.
- **Accountability:** admin actions, HR access and document downloads are written to the audit log, without sensitive values.
- **Security safeguards:** encryption of the most sensitive fields, row level security on every table, and no secrets in code or logs.
- **Third parties:** document text goes to OpenAI for embedding only when `OPENAI_API_KEY` is set, and never for HR documents. See below.

## Things you must decide or do
These cannot be solved in code:
1. **Register** as a data controller or processor with the Office of the Data Protection Commissioner, if required.
2. **Lawful basis and notices:** tell staff, clients and leads what you hold and why.
3. **Cross-border transfer:** Supabase, OpenAI and AWS may store or process data outside Kenya. Check your Supabase and AWS regions, and whether the Act's transfer conditions are met.
4. **A retention schedule:** this is not set yet. A starting point for your advocate to review:

| Data | Suggested starting point |
|---|---|
| Accounting records | 7 years, to meet tax record-keeping |
| Employee records | Length of employment plus a period set by your advocate |
| Unconverted leads | Review after 24 months |
| Audit logs | Keep at least as long as the records they cover |

## Not built yet
- **Automatic retention:** nothing is deleted on a schedule. Records are archived, not erased.
- **Data subject requests:** there is no tool to export or erase one person's data. Today this means manual database work. Erasure also has to respect posted journals, which are immutable by design.
- **Breach detection and alerts:** there is no error reporting service. Errors go to the logs only.
- **Virus scanning of uploads.**
- **Rotation of `ENCRYPTION_KEY`.**

## Payments
- Payment requests store the customer's email or phone number, so include them in your notices and retention schedule. Card details never reach Notify OS: customers pay on Paystack's page.
- Webhook bodies are not logged or stored. Only the provider and event id are kept.

## Google Form
- Responses hold names, emails, phone numbers and free text, kept as leads and activities. Include them in the notice and retention schedule. Google keeps its own copy, so an erasure request covers both.
- Answers are untrusted text. They are stored and shown as plain text, never change an existing record, and never decide who is notified.
- An agent used by someone with CRM access can read leads and activities, including these answers. What an agent may do is still limited by that person's permissions, and financial or external actions still need approval.

## Phone notifications
- A lock screen can be read by anyone nearby, so a push never carries the notification's title, text, names, amounts or record. It says at most which area it is about, from fixed words in `push.ts`. HR, finance, admin and anything new say only "You have a new notification."
- Messages pass through the phone or browser maker's push service: Google, Apple, Mozilla or Microsoft. They are encrypted for the one device, so the service cannot read them, but it does learn that a device was contacted and when. This is a transfer outside Kenya to record with the others.
- Each device is turned on by its owner. We keep its encrypted address, a short label such as "Android phone, Chrome", and when it was added and last used. Turning it off, signing out, suspension or an expired address deletes them. A password change or two-step reset stops them until that person signs in on the device again.
- If a phone is lost, change the password or suspend the account: both stop notifications to it.
- Addresses are accepted, and sent to, only when they belong to those four companies' services, so a stored address cannot be used to reach an internal system.

## AI agents and voice
- Text sent to an agent, and what its tools return, goes to OpenAI, which is a transfer of personal data out of Kenya when records name people. Check OpenAI's data processing terms and record this transfer before turning agents on.
- HR records never go to OpenAI: no agent has a tool that reads them, and HR documents can never be approved for AI.
- Requests use `store: false`. While Talk is on, the microphone's sound goes straight from the browser to OpenAI until it is turned off, including anyone else who can be heard. Tell people nearby. If the live voice cannot connect, recordings pass through the server instead. Neither is stored here. Transcripts are kept as run history.
- Agent run history and workflow runs have no automatic deletion yet. Set a retention period for them in the retention policy, then have someone remove older rows.

## Company email

- The inbox copies hold senders' names, addresses and what they wrote. Include them in your notice and retention schedule. Turning reading off, or deleting an email in the mailbox, does not delete the copy here.
- The AI provider receives the text of each email it sorts, except ones a word rule marks as HR, bank or sign-in details. That rule can miss some, so limit `email.read` and tell people not to send such details to this address.
