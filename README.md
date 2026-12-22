# OpportunityOS — personal opportunity tracker

A private, phone-installable Progressive Web App for tracking Indian government recruitment, PSU openings, PG entrance exams, open-source programmes, internships, full-time roles, scholarships and research opportunities.

## What is included

- Mobile-first dashboard with Overview, Opportunities, Timeline and Settings.
- PWA manifest, app icon and service worker. Install it on Android or iPhone and subscribe to Web Push.
- Private password gate with an HTTP-only signed session cookie.
- Daily official-source discovery at **08:00 Asia/Kolkata** (Vercel schedule configured as `02:30 UTC`).
- Official-source allowlist. Search result snippets are never enough to publish an opportunity.
- Fetches the official page, asks the configured model to extract dates, then checks that each date has a matching verbatim quote from the fetched page. An official opportunity with no published date may still be tracked as **Dates awaited**; it is excluded from reminders until an explicit date is verified.
- Date-change detection with immediate alerts.
- Personal eligibility filter for a 2027 B.Tech ECE graduate; target areas include government technical roles, PSU, PG, research, open source, software/AI/ML/data/ECE. Full-time roles below ₹10 LPA and internships below ₹15,000/month are excluded when the notice states compensation; undisclosed pay is marked as not disclosed. Eligibility must have a supporting quote from the official page.
- Independent reminders for application opening/deadline, exam and result dates:
  - More than 30 days away: every 3 days.
  - 8–30 days away: every 2 days.
  - 0–7 days away: daily.
- Web Push, email (Resend) and Telegram notification adapters.
- Manual scan button for testing.

## Important accuracy boundary

This is a working starter implementation, not a guarantee that every opportunity across every Indian authority will be discovered. The initial official-domain registry includes the 28 State Public Service Commission hosts listed in the UPSC directory, plus central recruitment, PSU, exam, institution and employer career sites. It can be expanded as you add state-level boards and institution-specific portals. A web search provider may miss notices. Some official notices are PDF/image scans; this version deliberately does **not** auto-publish those, because it cannot safely verify their dates yet. Always open the linked official notice before applying or making travel/payment plans.

The app stores only records where the official host and the user's eligibility evidence both pass validation. Any dates shown must also pass the independent date-evidence check; when the official notice has not announced a date, the record is clearly marked Dates awaited and receives no date reminder until a date is confirmed. An AI model is used for extraction, but the code rejects any extracted date whose quoted evidence is not present in the fetched official page text. The model is not treated as the source of truth.

## Stack

- Next.js App Router + React + TypeScript
- Supabase Postgres
- Serper search API for discovery
- OpenAI API for structured extraction (evidence is validated by the application)
- Vercel scheduled function
- Web Push / Resend / Telegram Bot API

## Setup

### 1. Create the database

1. Create a private Supabase project.
2. Open **SQL Editor**.
3. Run all of `supabase/schema.sql`.
4. Copy the project URL and the **service role** key from Project Settings → API. Keep the service-role key private; do not put it in a `NEXT_PUBLIC_` variable.

### 2. Configure the app locally

Install Node.js 20.9 or later, then:

```bash
npm install
cp .env.example .env.local
npm run generate-vapid
```

Copy the generated VAPID public/private keys into `.env.local`. Set:

- `APP_ACCESS_PASSWORD`: your private login password.
- `AUTH_SECRET`: long random secret (32+ characters).
- `CRON_SECRET`: a different long random secret.
- Supabase URL and service role key.
- `SERPER_API_KEY` and `OPENAI_API_KEY` for discovery.
- VAPID keys for web push.
- Email and Telegram values if you want those channels.

Generate secrets on macOS/Linux with `openssl rand -hex 32`; on Windows PowerShell use `[Convert]::ToHexString([Security.Cryptography.RandomNumberGenerator]::GetBytes(32))`.

Then run:

```bash
npm run dev
```

Open `http://localhost:3000`. Sign in using `APP_ACCESS_PASSWORD`. The app needs HTTPS for push notifications on a real phone (localhost is an exception); use a deployed HTTPS URL for phone installation.

### 3. Configure notifications

**Web Push**

- Keep the VAPID public key in `NEXT_PUBLIC_VAPID_PUBLIC_KEY` and the private key in `VAPID_PRIVATE_KEY`.
- On your phone, install the PWA first, open the installed app, then tap **Enable phone notifications**.
- iPhone: iOS 16.4+ supports Web Push for web apps added to the Home Screen. Open this site in Safari → Share → Add to Home Screen, then launch it and allow notifications.
- Android: open in Chrome → menu → Install app / Add to Home screen, then allow notifications.

**Email**

- Create a Resend account and verify the sending domain/address.
- Set `RESEND_API_KEY`, `NOTIFICATION_EMAIL_TO`, and `NOTIFICATION_EMAIL_FROM`.

**Telegram**

- Create a private bot with `@BotFather` and copy its token to `TELEGRAM_BOT_TOKEN`.
- Open your bot in Telegram and press Start (or send `/start`).
- Obtain your private chat ID (e.g. using Telegram's `getUpdates` API) and set `TELEGRAM_CHAT_ID`.
- Never share the bot token or commit it to Git.

### 4. Deploy and install on phone

1. Push this folder to a private GitHub repository.
2. Import that repository in Vercel.
3. Add all values from `.env.local` to Vercel Project → Settings → Environment Variables. Do not add `.env.local` to Git.
4. Deploy to production.
5. Add `APP_BASE_URL` in Vercel (for example your deployed `https://...vercel.app` URL) and redeploy.
6. Open the deployed URL on your phone and install it using the platform instructions above.

`vercel.json` schedules `/api/cron/daily` at `02:30 UTC`, which is 08:00 IST. The endpoint requires `Authorization: Bearer $CRON_SECRET`; Vercel sends the configured cron request, so set `CRON_SECRET` in the production environment. On Vercel Hobby, cron execution is daily but may run within the scheduled UTC hour rather than at the exact minute. If exact 08:00 delivery matters, use a scheduler that supports timezone-aware, minute-precise execution.

### 5. Verify it

- Visit `/` and sign in.
- Use **Run a scan**. If credentials are missing, the scan reports which configuration is absent.
- Check that an opportunity is saved only when a date quote is present in the official source.
- In Settings, verify each channel reports **Configured**.
- Install the PWA and enable push on each phone/browser you want to notify.
- Trigger the cron endpoint from a trusted scheduler with `Authorization: Bearer <CRON_SECRET>` to test the scheduled route.

The state-PSC host list was cross-checked against the [official UPSC State Public Service Commissions directory](https://cms.upsc.gov.in/state-public-service-commissions/) (page observed 22 December 2026).

## Adding more official sources

Edit `lib/sources.ts`:

1. Add the official host to the correct category in `OFFICIAL_DOMAINS`.
2. Keep it to the institution's own domain or a verified official recruitment portal.
3. Avoid coaching sites, job aggregators, social posts and third-party deadline lists.
4. Deploy again. The scanner will search the new host in the next daily run.

## Privacy and security notes

- This is a single-user private deployment. Use a long `APP_ACCESS_PASSWORD` and unique `AUTH_SECRET` / `CRON_SECRET` values.
- Supabase service-role, Telegram, Resend, VAPID private and OpenAI/Serper keys are server-only secrets.
- Keep the GitHub repository private.
- The login layer is intentionally small; if you later expose this to multiple users, replace it with a full auth provider and per-user database policies.
