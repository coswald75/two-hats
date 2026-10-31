# Two Hats: MCP App Spec (build-ready)
*Behind the Scenes, Before the Lord.* · Written Fri Oct 30, 2026 (CT) for Claude Code on Chris's Mac Studio.
Sources: `Final-Build-Plan.md`, `Visual-Harness-Research.md`. MCP Apps spec 2026-01-26 (Stable): https://github.com/modelcontextprotocol/ext-apps · Claude guides: https://claude.com/docs/connectors/building/mcp-apps/quickstart and https://claude.com/docs/connectors/building/mcp-apps/design-guidelines. **Re-check the SDK API names against the current docs before coding.**

## 1. Goals
1. **Leader control board inside Claude.** Chris (senior pastor) and Dov (executive pastor) use it only in their own Claude (web, desktop, iOS). It's a remote MCP server whose tools return `ui://` HTML resources. The board is a clean ministry dashboard styled with Claude's host CSS tokens, not a pixel office.
2. **Claude does the orchestrating.** It reads the pastor's own connectors (Notion, Drive, Gmail, Calendar, Planning Center MCP), drafts content, and then calls Two Hats tools to save or dispatch it. Two Hats has no LLM key.
3. **Members never touch Claude.** Bivocational men use the Two Hats Expo iPhone app (Expo Go during the window), which reads the same Supabase.
4. **Drafts first.** Anything created through the MCP server starts as `status='draft'`. Only `approve_draft` (a leader's explicit action) publishes it, except that a podcast episode with auto-publish on is approved: it publishes at its deadline with no further step. Auto-publish is the leader's own switch and counts as their approval, so Claude never turns it on. Turning it off, or asking for a change to the episode, takes that approval back until the leader approves again. `approve_draft` is never called on Claude's own initiative: the tool description says so, and the board's Approve button is the main path.
5. **Nov 5 first slice:** Chris says "send the men Monday's devotional" in Claude → the Draft card shows → he taps Approve → it appears in This Week on a man's iPhone → the man taps Done → the board shows ✓.

## 2. Components
| Part | Tech | Role |
|---|---|---|
| `/mcp-server` | TypeScript, Cloudflare Workers, `@modelcontextprotocol/sdk` + `@modelcontextprotocol/ext-apps`, `agents` (McpAgent) + `@cloudflare/workers-oauth-provider` | Streamable HTTP MCP endpoint `/mcp`, OAuth, tools, UI resources |
| `/mcp-server/ui` | Vite + React (or Preact), built into **single-file HTML** (vite-plugin-singlefile), assets inlined | Board screens |
| `/mobile` | Expo (SDK current), expo-router, supabase-js, expo-secure-store, expo-audio | iPhone app for members |
| `/supabase` | migrations, seed, edge functions (`twilio-*`, `generate-episode` worker if needed) | DB, RLS, auth, storage |
| `/vendor` | pre-existing audio engine code, one "pre-existing import" commit | Disclosed reuse |

### Hosting decision: **Cloudflare Workers** for the MCP server (Supabase remains DB/auth/storage)
- Cloudflare has first-party remote-MCP support: `McpAgent` on Durable Objects handles streamable HTTP sessions, and `workers-oauth-provider` implements the OAuth 2.1 + dynamic client registration flow that Claude custom connectors expect. On Supabase Edge Functions we'd have to write that OAuth server ourselves.
- No cold-start or wall-clock issues on long sessions. `wrangler dev` plus a tunnel is easy to develop with. The free/paid tier is plenty.
- Twilio webhooks and the phone app stay on Supabase (edge functions + supabase-js), so the Worker only talks to Supabase over HTTPS with the **service role key held as a Worker secret**, always scoping queries by the caller's `church_id`.
- Alternative if Chris wants one vendor: Supabase Edge Functions with the MCP TS SDK and hand-rolled OAuth. That's about 2–3 extra days. Not recommended.

## 3. Auth
- **Claude connector → MCP server:** OAuth 2.1 via `workers-oauth-provider` (DCR enabled, PKCE). The `/authorize` page is our own small page: the leader enters an email → Supabase magic link (or OTP) → callback verifies the Supabase user → looks up `memberships` → **rejects anyone whose role isn't `leader`**. The Worker issues its own access token whose props carry `{user_id, person_id, church_id, role}`. Every tool reads `church_id` from those props, **never from tool input**.
- **iPhone app → Supabase:** Supabase Auth with SMS OTP (Twilio) or email magic link. Sessions are stored in expo-secure-store. RLS enforces access. Members are invited by a leader, either through `import_people` or the board, which creates the `people` row; the first sign-in links `auth.uid()` to the membership by matching phone/email.
- **Revocation:** the board's Settings tab lists active connector grants. Deleting a membership kills access on the next call.

## 4. Supabase schema (migrations in `/supabase/migrations`)
```sql
create table churches (id uuid pk default gen_random_uuid(), name text, slug text unique, timezone text default 'America/Chicago', created_at timestamptz default now());
create table people (id uuid pk, church_id uuid references churches not null, first_name text, last_name text, phone text, email text,
  photo_url text, source text check (source in ('manual','pco','csv','sheet')), external_id text, status text default 'active',
  unique (church_id, source, external_id));
create table teams (id uuid pk, church_id uuid not null, name text);
create table team_members (team_id uuid references teams, person_id uuid references people, primary key (team_id, person_id));
create table memberships (id uuid pk, church_id uuid not null, person_id uuid references people, user_id uuid references auth.users,
  role text check (role in ('leader','member')) not null, unique (church_id, person_id));
create table items (id uuid pk, church_id uuid not null, type text check (type in ('assignment','todo','devotional','podcast','announcement')),
  title text not null, body text, scripture_ref text, media_url text, episode_id uuid, due_at timestamptz,
  status text check (status in ('draft','published','archived','discarded')) default 'draft',
  ai_generated bool default true, source_note text,  -- e.g. "drafted in Claude from Notion page X"
  created_by uuid references people, approved_by uuid references people, approved_at timestamptz, created_at timestamptz default now());
create table item_targets (item_id uuid references items on delete cascade, person_id uuid references people, team_id uuid references teams, all_members bool default false);
create table item_events (id uuid pk, church_id uuid not null, item_id uuid references items, person_id uuid references people,
  kind text check (kind in ('seen','done','undone','reply','played')), body text, at timestamptz default now());
create table episodes (id uuid pk, church_id uuid not null, title text, blocks jsonb, script text, voice_ids text[], audio_path text,
  duration_s int, status text check (status in ('draft','rendering','ready','failed','published')) default 'draft', created_by uuid);
create table call_logs (...as Final-Build-Plan §4...);
create table pastoral_notes (id uuid pk, church_id uuid not null, person_id uuid, author_id uuid, body text, visibility text default 'leaders', created_at timestamptz default now());
create table imports (id uuid pk, church_id uuid not null, source text, row_count int, errors jsonb, run_by uuid, at timestamptz default now());
create table audit_log (id bigserial pk, church_id uuid, actor uuid, action text, target text, at timestamptz default now());
-- view: v_item_people = expansion of item_targets to person_id (team + all_members)
```
**RLS (enable on every table):**
- Helpers: `my_church()` and `is_leader()` are `security definer` functions over `memberships where user_id = auth.uid()`.
- Leaders get full CRUD where `church_id = my_church()`.
- Members:
  - `people`: select self, plus leaders' name/photo only, via view `v_directory`.
  - `items`: select only where `status='published'` and they're in `v_item_people`.
  - `item_events`: insert/select their own rows.
  - `call_logs`: their own rows.
  - **No access** to `pastoral_notes`, `imports`, `audit_log`, or drafts.
- Storage bucket `audio` (private): members get signed URLs only for published items targeted to them.
- Realtime is on for `items` and `item_events`.
- The Worker uses the service role, so **every Worker query must include `.eq('church_id', props.church_id)`**. A lint/test checks this.

## 5. Tools (all require a leader; `church_id` comes from the token)
Annotations: read tools get `readOnlyHint: true`; `approve_draft`, `dispatch_item`, and `import_people` get `destructiveHint: false, openWorldHint: true` and a description that says "only when the pastor explicitly says to." Tools with UI declare `_meta.ui.resourceUri`.

| Tool | Input JSON Schema (abridged) | Returns / UI |
|---|---|---|
| `show_board` | `{"type":"object","properties":{"view":{"enum":["summary","full"],"default":"summary"},"week_of":{"type":"string","format":"date"}}}` | `ui://two-hats/board` (summary = inline card, full = requests fullscreen) |
| `list_team` | `{"properties":{"team_id":{"type":"string"},"include_signals":{"type":"boolean","default":true}}}` | people with initials/photo, last activity, open items, done this week. UI: `ui://two-hats/team` |
| `create_item` | `{"required":["type","title"],"properties":{"type":{"enum":["assignment","todo","devotional","podcast","announcement"]},"title":{"type":"string","maxLength":120},"body":{"type":"string","maxLength":8000},"scripture_ref":{"type":"string"},"media_url":{"type":"string","format":"uri"},"due_at":{"type":"string","format":"date-time"},"audience":{"$ref":"#/$defs/audience"},"source_note":{"type":"string"}}}` | creates a **draft**, returns item + `ui://two-hats/draft` card (Approve / Edit in chat / Discard) |
| `dispatch_item` | `{"required":["item_id","audience"],"properties":{"item_id":{"type":"string"},"audience":{"$ref":"#/$defs/audience"}}}` where `audience = {"oneOf":[{"properties":{"all_members":{"const":true}}},{"properties":{"team_ids":{"type":"array","items":{"type":"string"}}}},{"properties":{"person_ids":{"type":"array","items":{"type":"string"}}}}]}` | sets targets. If the item is a draft, it **stays a draft** and returns the draft card ("Approve to send to 4 men") |
| `list_drafts` | `{"properties":{"type":{"type":"string"},"limit":{"type":"integer","default":20}}}` | `ui://two-hats/drafts` |
| `approve_draft` | `{"required":["item_id"],"properties":{"item_id":{"type":"string"},"edits":{"type":"object","properties":{"title":{},"body":{},"scripture_ref":{},"due_at":{}}}}}` | publishes (`approved_by`, `approved_at`), logs to audit_log, returns the updated card. Refuses if there's no audience |
| `discard_draft` | `{"required":["item_id"],"properties":{"item_id":{"type":"string"}}}` | status=discarded |
| `item_status` | `{"properties":{"item_id":{"type":"string"},"week_of":{"type":"string","format":"date"}}}` | per-person seen/done/reply grid. UI: `ui://two-hats/item` |
| `build_podcast_episode` | `{"required":["title","blocks"],"properties":{"title":{"type":"string"},"blocks":{"type":"array","maxItems":12,"items":{"type":"object","required":["kind","text"],"properties":{"kind":{"enum":["intro","scripture","teaching","application","prayer","outro"]},"text":{"type":"string","maxLength":4000},"voice":{"enum":["host","reader"]}}}},"audience":{"$ref":"#/$defs/audience"}}}` | Claude writes the script blocks (it's a Draft). The tool calls ElevenLabs TTS per block (key in Worker secret), concatenates, stores in Supabase Storage, creates a `podcast` item draft linked to the episode, and returns a draft card with a player. If the leader has auto-publish on for the episode, it publishes at its deadline (§1.4). Long renders: return `rendering`, and the UI polls `episode_status` |
| `episode_status` | `{"required":["episode_id"]}` | status + signed preview URL (UI-only use is fine) |
| `import_people` | `{"required":["source"],"properties":{"source":{"enum":["rows","csv_text","pco"]},"rows":{"type":"array","maxItems":500,"items":{"type":"object","properties":{"first_name":{},"last_name":{},"phone":{},"email":{},"team":{},"external_id":{}}}},"csv_text":{"type":"string","maxLength":200000},"dry_run":{"type":"boolean","default":true}}}` | dry run first returns a preview card (adds / updates / skips). Claude may pass rows it got from the pastor's Planning Center MCP or Drive/Sheets. A second call with `dry_run:false` writes. `pco` is server-side sync using a PAT (later milestone) |
| `add_pastoral_note` | `{"required":["person_id","body"]}` | leader-only note (week 3) |

UI-only helper tools (hidden from the model via `_meta.ui.visibility: ["app"]` if supported; otherwise prefixed `ui_`): `ui_board_data`, `ui_toggle_target`.

**Chat round-trip pattern:** board buttons like "Draft a devotional from Sunday's sermon notes" send a chat message (`app.sendMessage` / `ui/message`). Claude then uses Notion/Drive, calls `create_item`, and the draft card renders.

## 6. UI resources, display modes, screens, states
All UI uses host CSS variables (`--color-background-*`, `--color-text-*`, `--font-*`, `--border-radius-*`), supports light/dark, uses tap targets of 44pt or more, respects `safeAreaInsets`, and makes no external origins (declare a Supabase storage origin in `_meta.ui.csp` for audio/photos, or proxy them). Free-text entry belongs in the Claude chat, not in the UI.

| Resource | Mode | Content | Max actions |
|---|---|---|---|
| `ui://two-hats/board` summary | **inline card** | "This Week: 3 items · 9/12 done · 2 drafts waiting" + 4 avatars with ✓ rings | 2: **Open board** (requests fullscreen), **Review drafts** |
| `ui://two-hats/board` full | **fullscreen** | Tabs: **This Week** (items × people grid, done ✓, seen •, reply 💬) · **Team** (cards: photo/initials, last active, open items, signal chip e.g. "quiet 9 days") · **Drafts** (list + preview + Approve/Discard) · **Dispatch** (quick templates: Devotional, Assignment, To-do, Podcast → sends a chat prompt) · **Settings** (church, connector grants, import) | tabs, no floating panels |
| `ui://two-hats/draft` | inline card | **DRAFT** badge, type, title, 2-line body, audience, due | **Approve & send**, **Discard** (edit = "tell Claude what to change") |
| `ui://two-hats/drafts` | inline (≤3) / "See all" → fullscreen Drafts tab | | 2 |
| `ui://two-hats/item` | inline | title + avatar row with status | 1: Open in board |
| `ui://two-hats/team` | inline carousel or fullscreen Team tab | | |
| `ui://two-hats/import` | inline | preview counts + first 5 rows | **Import**, **Cancel** |

**States per screen:** loading (skeleton), empty ("No items this week. Ask Claude: *send the men a devotional*"), error (plain message + Retry), unauthorized (re-connect hint), stale (refetch on visibility/focus; poll every 15 seconds in fullscreen). Every AI-made item shows a "Draft · made with Claude" label until approved, then "Approved by Chris · Tue 8:12 AM". A podcast episode with auto-publish on counts as approved and shows when it will publish.

## 7. iPhone app (`/mobile`), minimal for Nov 5
- Sign-in (SMS OTP or email link).
- **This Week** list (published items for me, realtime): type icon, title, due, **Done** toggle. Writes `item_events`.
- Item detail (body, Scripture ref, link, audio player for podcasts) with **Reply**.
- Later: My Podcast tab, Call It In button, Meeting Coach.
- iPhone only, tested in Expo Go. Push notifications only if Expo Go allows; otherwise a Twilio SMS nudge from an edge function on publish (week 2).

## 8. Repo layout
```
two-hats/
  CLAUDE.md               # from CLAUDE-HANDOFF.md
  README.md  PRE-EXISTING.md  .gitignore (.env*, .dev.vars, *.p8, *.pem)
  mcp-server/  src/index.ts (Worker + OAuthProvider + McpAgent)  src/tools/*.ts  src/auth/*.ts  src/db.ts
               ui/ (vite single-file builds per resource)  wrangler.jsonc  .dev.vars.example
  mobile/      app/ (expo-router)  lib/supabase.ts  .env.example
  supabase/    migrations/  seed/demo.sql  seed/prod-bootstrap.sql (church + 2 leaders only, no members)  functions/
  vendor/      (pre-existing import commit)
  tests/       rls.test.ts  tools.test.ts  e2e-slice.md
```
pnpm workspaces. `packages/shared` holds zod schemas and types shared by the server and mobile.

## 9. Local dev
1. `supabase start` (local) or use the `two-hats-demo` cloud project; `supabase db push`; seed demo.
2. `cd mcp-server && cp .dev.vars.example .dev.vars` (fill locally; never commit) → `pnpm dev` (wrangler on :8787).
3. Tunnel: `cloudflared tunnel --url http://localhost:8787` (or ngrok) → https URL.
4. Test first with MCP Inspector / `basic-host` from ext-apps, then add it in Claude **web or desktop**: Settings → Connectors → **Add custom connector** → `https://<tunnel>/mcp` → complete the OAuth sign-in. It then appears in Claude iOS too. Pro plan supports custom connectors. Claude Code is text-only, so test the UI in Claude web/desktop.
5. Mobile: `cd mobile && npx expo start --tunnel` → scan the QR code in Expo Go on an iPhone.
6. Deploy: `wrangler deploy` → `https://two-hats-mcp.<account>.workers.dev/mcp` (custom domain later). Re-add the connector with the stable URL.

## 10. Secrets
Stored only in env: Worker secrets via `wrangler secret put` (SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, ELEVENLABS_API_KEY, COOKIE/OAuth signing key), `.dev.vars` locally (gitignored), Expo `EXPO_PUBLIC_SUPABASE_URL` + anon key only (never the service role key in mobile), Supabase function secrets for Twilio. The `*.example` files hold names only. Add a pre-commit secret scan (gitleaks). Never paste keys into chat, CLAUDE.md, or Obsidian.

## 11. Milestones (CT)
| Date | Deliverable |
|---|---|
| Fri Oct 30 (after 11 PM CT) | Repo, first commit, `/vendor` import commit, Supabase demo + prod projects, migrations + RLS + demo seed |
| Sat Oct 31 | Worker MCP server with a hello tool + one `ui://` card rendering in Claude via tunnel (OAuth stubbed in dev) |
| Mon Nov 2 | OAuth with Supabase leader check. `create_item`, `list_drafts`, `approve_draft`, `dispatch_item`, draft card |
| Tue Nov 3 | Expo This Week + Done in Expo Go. `show_board` inline + fullscreen This Week tab |
| **Thu Nov 5** | **Slice:** devotional from Claude → Approve → iPhone → Done → ✓ on board. Deployed to workers.dev, connector added on Chris's Claude |
| Nov 9 | `build_podcast_episode` + player (web card + mobile) |
| Nov 12 | `import_people` (rows/CSV, via Claude + PCO MCP), Team tab, `item_status` |
| Nov 16 | Shepherd signals, pastoral notes, Call It In / Silver Surfer per Final-Build-Plan |
| **Nov 18** | Feature lock |
| Nov 21–25 | Demo recorded on `two-hats-demo` (fake church), submit Nov 25 |

## 12. Acceptance tests
1. **RLS:** a member JWT can't read drafts, other men's events, `pastoral_notes`, or another church's rows. A leader from church A can't read church B (pgTAP or supabase-js tests).
2. **Auth:** a non-leader completing OAuth gets "This connector is for church leaders" and no token. Tools without a token return 401.
3. **Draft rule:** `create_item` and `build_podcast_episode` always produce `draft`. The iPhone sees nothing until `approve_draft` or, for a podcast episode with auto-publish on, its publish deadline. A change request turns that episode's auto-publish off, so it doesn't publish at its deadline until the leader approves again. `approve_draft` and a publish at the deadline both write `audit_log`.
4. **Tenant scoping:** a `church_id` passed in tool input is ignored. A unit test greps every query for the church scope.
5. **Slice e2e (manual, recorded):** in Claude iOS or web, "Send the men a devotional on Psalm 23 for Monday" → draft card → Approve → within 10 seconds on the Expo Go iPhone → Done → board ✓ within 15 seconds.
6. **UI:** renders in light and dark, inline card has 2 actions or fewer, fullscreen works on Claude iOS, no console CSP errors.
7. **Secrets:** gitleaks passes. The mobile bundle contains no service key.
8. **Episode:** a 3-block episode renders under 60 seconds, plays in the card and on iPhone, and ElevenLabs errors show the "failed" state.

## 13. Decisions for Chris
1. **Hosting:** Cloudflare Workers for the MCP server (recommended), and which Cloudflare account to use.
2. **Plan name:** "Claude Plus" is presumably **Claude Pro**. Dov also needs Pro (or the same login) to use the board. One seat each?
3. **Leader sign-in for the connector:** email magic link (default) vs SMS code.
4. **Board name in Claude:** "Two Hats" (default).
5. Carry-overs: PCO token timing, demo phone line, DRIVER/SGC permission (see Final-Build-Plan §12).
