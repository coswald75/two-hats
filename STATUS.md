# Two Hats: Status (Milestone 3)
Written Fri Oct 30, 2026 (CT). The work is on branch `milestone-3`, off `milestone-2`, and isn't merged. Nothing was deployed, no secret was set, and I wrote nothing to the Supabase project.

## What works
Checked locally: `pnpm test` runs 18 RLS, 31 mock board and 32 Supabase tests, and all pass. The Worker typechecks. All of this ran against a local stand-in, **not your real Supabase project** (see "What isn't verified").

- **Live data layer.** With `SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY` set, every tool reads and writes the `twohats` schema. Without them, the Worker uses the mock layer as before.
- **Church scoping.** The church comes from the signed-in leader's membership, then the token, and never from tool input. Tests check this three ways: another church's leader and items, an audit of every request the Worker sends, and a scan of the source (spec §12.4). I removed one scope on purpose and all three caught it.
- **Drafts.** Everything Claude creates is a draft. Only `approve_draft` publishes, and it records who approved and writes `audit_log`. Discards are logged too.
- **Sign-in.** The page offers an emailed 6-digit code first. "Use the passcode instead" stays available while `LEADER_PASSCODE` is set.
- **The passcode only reaches the fake demo church,** even with Supabase connected, so it can't open a real church. Deleting the secret also ends the sessions it started.
- **Link script.** `mcp-server/scripts/link-demo-leader.mjs` links the demo leader's membership to your sign-in. It changes that one `user_id` and creates no users. It refuses if the demo church is missing, if your sign-in doesn't exist or already belongs to a church, or if the demo leader is linked to someone else.

## Bugs found and fixed
- **All 18 RLS tests were failing on `milestone-2`.** The move to the `twohats` schema left them querying `public.*`.
- **`seed/prod-bootstrap.sql` wrote to `public.*`.** Run on the shared project, it would have targeted the wrong schema.
- **The sign-in membership lookup also used `public`.** See the warning in step 1.
- **Local sign-in broke when the custom domain was pinned.** Tokens failed their audience check under `wrangler dev`, in the tests and in `pnpm dev:mcp`. Both now pass `--local-upstream`.

## What Chris must do
Run the commands from `mcp-server/`, on branch `milestone-3`, after `pnpm install`.

**1. Deploy this branch first, before setting the key.**
```sh
pnpm build:ui && pnpm exec wrangler deploy
```
It stays on the passcode and mock data until step 2. **The order matters:** a `secret put` applies to whatever is already live. The `milestone-2` code would turn off your passcode and look up memberships in `public`, so you'd be locked out.

**2. Set the service role key.** Copy it from https://supabase.com/dashboard/project/twbunmbzyqcqzgffdrib/settings/api-keys and paste it only at the prompt, not into a chat or a file:
```sh
npx wrangler secret put SUPABASE_SERVICE_ROLE_KEY
```
The board now reads live demo data. Anything you made on the mock board doesn't carry over.

**3. Add the code to the email template, without removing the link.** Go to Authentication → Email Templates → Magic Link and add this line:
```
Your Two Hats code: {{ .Token }}
```
**Keep `{{ .ConfirmationURL }}` in the template.** The template applies to the whole shared project, so replacing the link could break sign-in for Sermon Steward or ProvBot if they use it. Those emails will show the code as well. This replaces step 5 of the old instructions, which said to swap the link out.

**4. Check your sign-in exists.** Look under Authentication → Users for your email. If it's missing, add it. Two Hats never creates one.

**5. Link your sign-in to the demo leader.** It prompts for the same key, hidden:
```sh
node scripts/link-demo-leader.mjs <your email>
```

**6. Test it in Claude.** In Settings → Connectors, reconnect Two Hats and choose **Email me a code**. You should see Grace Fellowship (sample), and approvals will read "Approved by Sam". Then send a test draft through Approve & send.

**7. Tell me whether the email code worked.** If it did, turn off the passcode:
```sh
npx wrangler secret delete LEADER_PASSCODE
```
If it didn't, sign in with the passcode, which reaches the same demo data, and tell me what you saw.

## What isn't verified
- **Nothing has run against the real project.** The tests use the real migrations and seed in PGlite, with a fake PostgREST and fake email sign-in that I wrote. They can't catch a difference between my fake and the real service.
- **The live database wasn't checked.** My read-only query was denied this session, so I don't know that the demo seed is applied or that `service_role` has its grants in the live project. If the seed is missing, the link script says so and changes nothing.
- **Supabase's online docs were unavailable** (access denied), so the calls follow the installed `supabase-js` package. Three things to watch in step 6:
  - If the API keys page offers both a new secret key and a legacy `service_role` key, I couldn't confirm the new format works here. If the new one fails, try the legacy one.
  - As far as I recall, Supabase's built-in email sender has a low hourly limit and may only deliver to your project's team members. A failed send shows "No code sent".
  - The code length is a project setting, which I recall defaulting to 6 digits. The form accepts any length.
- **Still untested in real Claude:** fullscreen, the font CSP and the email-code connector sign-in.

## Known limits
- **Approve and discard aren't one transaction.** If the audit write fails after publishing, the item stays published and the tool reports that the audit entry is missing. A database function would fix this, but needs a new migration, so I left it for you to decide.
- **Changing an audience isn't one transaction either.** It clears the old audience, then saves the new one. A failure in between leaves no audience, which can't be approved, rather than a wider one.
- **The demo data will age.** Its dates were set when the seed ran, so its items leave This Week next week. The seed also has fewer events than the mock, so "quiet 9 days" doesn't appear on it.
- **Last active only looks back 90 days.** Past that, a man shows no last-active date and no "quiet" signal.
- **`LEADER_EMAIL` still limits sign-in to one address,** on top of the membership check.
- **Not started:** `/mobile` beyond the hello screen, `/packages/shared`, gitleaks, and the Dispatch and Settings tabs.

## How to test
```sh
pnpm install
pnpm exec playwright install chromium-headless-shell   # first time only
pnpm test              # uses throwaway secrets and local stand-ins; touches no cloud
```
