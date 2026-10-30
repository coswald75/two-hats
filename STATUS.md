# Two Hats: Status (Milestone 1)
Written Fri Oct 30, 2026 (CT).

## Not committed: decision needed
**Nothing is committed.** You asked for local commits, but this work was done on the morning of Oct 30 (started 8:21 AM CT). `CLAUDE.md` says to commit only work done on or after 11:00 PM CT tonight, so a commit now would put pre-window code in the history. Committing it after 11 PM wouldn't fix that, because the code would still predate the window. I also didn't backdate anything or schedule a later commit. All the files are in the working tree, and `main` still has no commits.

**This scaffold counts as pre-existing code under your rules, even once it's committed.** Your options after 11 PM CT:
1. **Recommended:** import it into `/vendor` in the "pre-existing import" commit, disclose it, and rebuild `/mcp-server` and `/mobile` as new work in dated commits, using it as a reference. This is the cleanest for the rules and should go quickly, because the version and CSP problems below are already solved.
2. Commit it at its current paths and disclose it in `PRE-EXISTING.md`. This is less work, but it breaks the `CLAUDE.md` rule as written, so check the hackathon rules first. I haven't seen them; I only have the plan's summary.

## What works
Checked locally with `pnpm test:hello` against `wrangler dev`: all 10 checks pass.
- **MCP server:** `/mcp` on `:8787` runs on `McpAgent` and answers initialize, `tools/list`, `resources/read` and `tools/call`.
- **`show_board`:** it points at `ui://two-hats/board` and returns the hello card as a single HTML file.
- **Card rendering:** in a sandboxed iframe, the card completes the MCP Apps handshake and shows the tool result in light and dark with no console errors. Screenshots are in `tests/out/`.
- **Styling:** teal eyebrow, rust rule, serif heading and generous whitespace, on Claude's host tokens with the Fidelis palette as the fallback.
- **Mobile:** `/mobile` is a blank Expo SDK 58 TypeScript app with a Fidelis-styled hello screen. It typechecks and bundles for iOS.
- **Other folders:** `/supabase` has only a README, and `/vendor` is empty apart from a `.gitkeep`. `.env.example` and `.dev.vars.example` hold names only.

## What doesn't work or isn't verified
- **Not tested in real Claude.** The test host is a small stand-in I wrote, and its CSP is the MCP Apps default as I remember it, not checked against the spec. Real rendering needs a tunnel and a custom connector (the Oct 31 milestone).
- **Source Serif 4 isn't loading.** That CSP blocks inlined fonts, so headings use Georgia for now. The likely fix is to serve the font from the Worker and declare it in `_meta.ui.csp` once there's a public URL. Inter isn't bundled either; in Claude, body text uses the host font.
- **Not tested on an iPhone.** The Expo app has only been bundled, not opened in Expo Go.
- **`/mcp` has no auth.** OAuth is a later step, so don't tunnel this for longer than a test. It serves no data.
- **gitleaks isn't installed or run.** The install needed an approval this session couldn't get, so there's no pre-commit hook yet. Run it before the first commit.
- **Not started:** Expo Router, migrations and RLS, `/packages/shared`, `README.md` and `PRE-EXISTING.md`.

## How to run it
```sh
npm install -g pnpm          # not installed on this Mac; I ran it through npx
pnpm install
pnpm dev:mcp                 # builds the card, then wrangler dev on :8787
```
In a second terminal:
```sh
pnpm exec playwright install chromium-headless-shell   # first time only
pnpm test:hello
```
- **Card preview:** open http://localhost:8787/ in a browser.
- **Phone:** `pnpm dev:mobile`, then scan the QR code in Expo Go.

## Choices to know about
- **MCP SDK versions:** ext-apps is on 1.7.5 with `@modelcontextprotocol/sdk` 1.32.2, not ext-apps 2.x, because `McpAgent` rejects v2 servers. The `agents` package still imports the v2 packages, so those are installed too.
- **Package age check:** pnpm added `agents`, `wrangler` and `miniflare` to `minimumReleaseAgeExclude` because I pinned recent versions. That skips its age check for those three, so remove the entries once those versions have aged past the limit.
- **Install scripts:** only `esbuild` and `workerd` may run them.
- **Extra dev tool:** I added Playwright, whose browser sits in `~/Library/Caches/ms-playwright`.
- **Expo template files:** `mobile/AGENTS.md`, `mobile/LICENSE` and `mobile/.claude/settings.json` came with the template and are unchanged.

## What I need from Chris
1. **Commit decision:** option 1 or 2 above, after 11 PM CT tonight.
2. **Git identity:** none is set, so commits will fail until you set `user.name` and `user.email`.
3. **gitleaks:** run `brew install gitleaks`.
4. **Accounts, when ready for the next milestones:** which Cloudflare account to use (spec §13), the Supabase demo and prod projects, and `cloudflared` for the tunnel. None of these were created.
