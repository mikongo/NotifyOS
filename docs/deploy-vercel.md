# Deploying to Vercel

Vercel runs the web app. It cannot run the background worker, so plan for both.

## Steps
1. Sign in at vercel.com, choose Add New → Project and import `mikongo/NotifyOS`. `vercel.json` sets the framework and the region (`fra1`, next to the Supabase database in `eu-central-1`). The `vercel-build` script generates the Prisma client and builds.
2. Add these environment variables for **Production**: `DATABASE_URL` (pooled, port 6543), `DIRECT_URL`, `AUTH_SECRET`, `AUTH_URL` (the final https address), `ENCRYPTION_KEY` and `REDIS_URL`. Use the same `ENCRYPTION_KEY` as today, or the keys saved in Admin → Integrations cannot be read. Other keys can be entered in Admin → Integrations.
3. Do not give **Preview** deployments the production database. Use a separate one, or leave them without it.
4. From your own machine, run `npx prisma migrate deploy` and then `npm run db:seed` against the production database. The build does not change the database.
5. Deploy, then open `/api/v1/health`.
6. For the Deployments agent, create a token at vercel.com/account/tokens and save it with the Project ID in Admin → Integrations → Vercel.

## Connecting a domain
1. In the Vercel project, open Settings → Domains and add the address, for example `os.example.com`. A subdomain leaves an existing website and email alone.
2. Vercel shows the exact DNS record to create: usually a CNAME for a subdomain, or an A record for the bare domain. Copy it into the DNS settings where the domain is managed. Values differ per project, so use the ones shown.
3. If the domain is on Cloudflare, set the record to "DNS only". Change only the record Vercel names, and never the MX records, which carry email.
4. When Vercel shows the domain as valid, set `AUTH_URL` to `https://` plus the address and redeploy. Until then the app refuses changes made from the new address.
5. Update any addresses registered with other services: Google sign-in (`<AUTH_URL>/api/auth/callback/google`), Paystack (`<AUTH_URL>/api/v1/webhooks/paystack`) and the M-Pesa callback.

## Limits
- **Worker:** `npm run worker` needs a machine that stays on (the `worker` image in `Dockerfile`). Without it, notifications by email, scheduled reports and other workflows queue and do not run. The Workflows screen says so. Phone notifications do not need the worker, but they can only announce what has been created: anything that waits for the worker, such as "Deal won" or "Invoice overdue", waits for them too.
- **Uploads:** Vercel refuses request bodies over about 4.5 MB, and the app allows 10 MB. Larger documents will fail.
- **Time:** Vercel stops a request after 300 seconds by default. The app stops an agent before that, so leave this setting alone.
- **Plan:** Vercel's free Hobby plan is for personal, non-commercial use. A business needs a paid plan; check the current price.
- **If the app is down, so is its agent.** It can explain a failed build while an earlier version is still live, which is the usual case. If production itself will not load, roll back in the Vercel dashboard.

## Features waiting for the database update

Fundraising, HR checklists and assets, deal playbooks, team activity, department leads and Sekani's messages (with "sir" or "miss") phone notifications and [email](email.md) are live before their tables exist. Until then their screens open empty with a notice and refuse to save; everything else works as before.

To switch them on:

1. Back up the live database.
2. From `main`, with `DATABASE_URL` and `DIRECT_URL` set to the live database, run `npx prisma migrate deploy`. It runs ten migrations. They only add tables, columns, roles and permissions; nothing is removed or rewritten.
3. Wait 30 seconds and reload. No new release is needed. Sign-in times are recorded from each person's next sign-in.
4. Set `CRON_SECRET` in Vercel and redeploy, so the daily fundraising reminders and Sekani's three daily checks run. The Sekani times in `vercel.json` are 08:00, 13:00 and 17:00 Nairobi; if you change them on the page, change them there too.
