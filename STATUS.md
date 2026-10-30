# Two Hats: Status (Milestone 2)
Written Fri Oct 30, 2026 (CT). The work is on branch `milestone-2`, not merged to `main`. Nothing was deployed, and no cloud project or account was created.

## What works
Checked locally: `pnpm test` runs 18 RLS tests and 37 OAuth, tool and card tests, and all pass. The Worker typechecks and bundles with `wrangler deploy --dry-run`.

**OAuth (leader only)**
- `/mcp` returns 401 without a valid token. Claude can register itself and sign in with PKCE.
- Only the address in `LEADER_EMAIL` can sign in. Anyone else gets "This connector is for church leaders." and no token.
- There are two sign-in modes. Before Supabase, it's your email plus a long passcode. With Supabase, it's your email plus an emailed 6-digit code, and your `memberships` row must say `leader`.
- With no sign-in configured, the page shows "Not set up yet", so it can't end up open.
- Tokens only go to `https://claude.ai`, even though anyone can register a client. Five failed attempts lock the address for 15 minutes.
- The leader check repeats on every tool call, so removing your leader access stops the next call even if the token is still valid.

**Supabase (`/supabase`)**
- Migrations cover the spec's tables, RLS on all of them, the `my_church()` and `is_leader()` helpers, realtime and a private audio bucket.
- `seed/demo.sql` is all fake: Grace Fellowship (sample), one leader, four men.
- The tests run on PGlite (Postgres in WASM) with stand-ins for Supabase's `auth` and `storage`. They cover spec §12.1, except the audio bucket policy.

**Board and tools**
- `show_board` has a summary card and a full board with This Week, Team and Drafts tabs, in the Fidelis style, in light and dark.
- Working tools: `create_item`, `list_drafts`, `approve_draft`, `discard_draft` and `dispatch_item`.
- Everything Claude creates starts as a draft. Approve & send publishes it and records who approved it; a draft with no audience can't be approved.
- A `church_id` in tool input is ignored; it always comes from the token.
- Data comes from the mock layer: one Durable Object per church, seeded with the fake church.

## What isn't verified or finished
- **Not tried in real Claude.** The card was tested in a stand-in host I wrote, so fullscreen, the font CSP and the real connector sign-in are all untested in Claude.
- **Not tried on real Supabase.** Email-code sign-in was tested against a fake Supabase server. I couldn't read the online Supabase docs this session (access was denied), so those calls follow the `supabase-js` package's own docs. The migrations have only run on PGlite.
- **Tools still use mock data after Supabase is connected.** Supabase sign-in works, but a real church would see an empty board until the Supabase data layer is written. That's the next step once a project exists.
- **`/` is public on purpose.** It's a preview of the cards with fake seed data, and never reads live data.
- **Not started:** `/mobile` beyond the hello screen, `/packages/shared`, gitleaks, and the Dispatch and Settings tabs.
- **The live site is unchanged.** https://mcp.twohats.app still runs Milestone 1, and it has no auth, though it serves no data.

## How to test
```sh
npm install -g pnpm    # not installed on this Mac; npx --yes pnpm@12.16.1 also works
pnpm install
pnpm exec playwright install chromium-headless-shell   # first time only
pnpm test              # uses throwaway secrets and a fake Supabase; touches no cloud
```
Screenshots land in `tests/out/`.

**See the cards:** run `pnpm dev:mcp`, then open http://localhost:8787/ (also `/?view=summary`, `/?view=draft`, `/?view=drafts`). Buttons don't send anything in the preview.

**Sign in locally:** run `cp mcp-server/.dev.vars.example mcp-server/.dev.vars`, then set `LEADER_EMAIL` and `LEADER_PASSCODE` (`openssl rand -hex 24`).

## What I need from Chris
**To put the mock board in Claude (no Supabase needed):**
1. Run these from `mcp-server/`. Each `secret put` prompts for the value, so nothing lands in a file:
   ```sh
   pnpm exec wrangler secret put LEADER_EMAIL      # your email
   pnpm exec wrangler secret put LEADER_PASSCODE   # paste the output of: openssl rand -hex 24
   pnpm build:ui && pnpm exec wrangler deploy
   ```
   The first deploy should create the `OAUTH_KV` namespace (wrangler 4.156 supports this, but I didn't run it). If it asks, say yes.
2. Check https://mcp.twohats.app/ still loads afterward. The custom domain isn't in `wrangler.jsonc` and I don't know how it was set up, so I left it alone.
3. In Claude → Settings → Connectors, remove Two Hats and add `https://mcp.twohats.app/mcp` again, because it now needs a sign-in. Sign in with your email and passcode. You'll see the fake church, and approvals will read "Approved by Sam".

**To connect Supabase:**
4. Create a Supabase project and run the three migrations, then `seed/demo.sql` if it's the demo project. I haven't checked whether the free tier is enough, so look at the limits before paying for anything.
5. Under Authentication → Email Templates → Magic Link, use `{{ .Token }}` in place of the link. Sign-in uses a 6-digit code because a link can open in a different browser from the one Claude started, and that breaks sign-in.
6. Under Authentication → Users, add your email, then fill in `seed/prod-bootstrap.sql` in the SQL editor. Don't commit the filled-in copy.
7. Set the secrets. Setting them turns off the passcode:
   ```sh
   pnpm exec wrangler secret put SUPABASE_URL
   pnpm exec wrangler secret put SUPABASE_SERVICE_ROLE_KEY
   ```
   Don't paste either value into a chat or a file. Once these are set, tell me so I can write the Supabase data layer. Until then the board shows empty for your real church.

**Also:**
8. Run `brew install gitleaks`. I scanned the tracked files for key patterns and your name and email and found none, but gitleaks itself hasn't run.
9. Merge `milestone-2` into `main` when you're happy with it.

## Choices to know about
- **Email code instead of magic link.** The spec allows either. See step 5 for why.
- **One leader in the seed.** Your note that Dov is out of scope overrides "2 leaders" in the build list.
- **Two tools beyond the ask.** I added `dispatch_item` because otherwise a draft with no audience could never be approved, and `discard_draft` because the card's Discard button needs it.
- **Stricter than "leaders get full CRUD" in three places.** Leaders can't edit `audit_log`, can't read a man's call log until he approves and shares it (Final-Build-Plan §6), and can't read another leader's `author`-only notes.
- **New dependencies:** `@cloudflare/workers-oauth-provider`, `@supabase/supabase-js`, `preact`, `@fontsource/source-serif-4`, and `@electric-sql/pglite` for tests. pnpm also lists an unapproved "agent skill" that ships with the OAuth package. I didn't approve it, and it isn't needed.
- **Card size:** the single-file card is 478 KB (120 KB gzipped), mostly the ext-apps SDK and its validation library.
- **Removed:** `tests/hello-mcp.mjs` and the hello card, replaced by the new tests and board.
