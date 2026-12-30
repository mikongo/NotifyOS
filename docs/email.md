# Company email in Notify OS

Notify OS copies new email from the company mailbox, sorts it by priority, drafts replies, and sends a reply only when a person approves it. Nothing in the mailbox itself is moved, deleted or marked as read.

## Turn it on

1. **Email details.** Admin → Integrations → Email. For info@notify-labs.com, hosted in cPanel:

   | Field | Value |
   |---|---|
   | Server | `fuji-lon.cloudhosting.uk` |
   | Port | `465` |
   | Username | `info@notify-labs.com` |
   | Password | The mailbox's own password, not the cPanel sign-in |
   | From | `Notify OS <info@notify-labs.com>` |
   | Incoming server | Leave empty: it is the same server |

   Do not use `mail.notify-labs.com`: it points to the website, not to the mail server.
2. **Database update.** Email needs its own update, like the other features in [deploy-vercel.md](deploy-vercel.md). Until it runs, the Email pages open empty with a notice.
3. **Start reading.** A Super Admin opens Email → Template and presses **Turn on**. The first time, it looks back 14 days.
4. **Check while nobody is signed in.** New email is looked for every five minutes while someone who may read it has Notify OS open, and at Sekani's daily checks. To check all day and night, add a cron job in cPanel (Cron Jobs, every 5 minutes), with the `CRON_SECRET` set in Vercel in place of `SECRET`:

   ```
   curl -s -o /dev/null -H "Authorization: Bearer SECRET" https://notify-os.vercel.app/api/v1/cron/email
   ```

## How it works

- **Groups.** Urgent, Needs a reply, For information, Can be ignored. The Inbox agent chooses; a person can change it. Without an AI key, or with the agent turned off, email waits under Not sorted yet.
- **Applications.** Email about an application is linked to it and its owner is told. The fundraising agents can read the short summary. Only a person records a result.
- **Leads.** A possible lead is marked. A person adds it with **Add to CRM**.
- **Replies.** The agent drafts one for Urgent and Needs a reply. `[CHECK: ...]` marks something a person must decide, and the email cannot be sent while one is left.
- **Attachments.** Documents, issued invoices, quotations and proposals. Never HR or confidential documents. 15 MB together at most.
- **Template.** Email → Template sets the sign-off, company details and the picture at the bottom of every email.

## Who can do what

| Permission | Allows | Starts with |
|---|---|---|
| `email.read` | Read the inbox, drafts and sent email | Super Admins, Founder/Director |
| `email.write` | Write drafts, change groups | Super Admins, Founder/Director |
| `email.send` | Approve and send; change the template | Super Admins, Founder/Director |

## Safety

- Emails are kept as plain text. Pictures, links and files from strangers are never loaded.
- An email that looks like it holds HR, bank or sign-in details is never given to the AI. The rule looks for words, so it can miss some and catch harmless ones.
- The agent that reads an email can only sort and draft for that one email. No agent can send.
- An approval counts for the exact version that was read. If the mail server goes silent while sending, the email is marked "may have been sent" and is never sent again by itself.
