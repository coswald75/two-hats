# Two Hats: Final Build Plan
*Behind the Scenes, Before the Lord.*
Updated Fri Oct 30, 2026 (CT), based on Chris's new direction; the leader face is now an MCP App inside Claude (8 AM update). The Oct 29 version is kept as `Final-Build-Plan.2026-10-29.bak.md`.
Build window: Oct 30 to Nov 27, 11:59 PM ET. **Target submit: Wed Nov 25.** **Feature lock: Wed Nov 18.**

## 1. Goals
1. **A real product for Providence Community Church (Lenexa, KS)** that Chris and Dov use with their bivocational men by Nov 25 and keep using after the hackathon.
2. **A hackathon submission** built from an anonymized **demo clone**: the same code with a separate Supabase project and fake data only. No real Providence person, note, or recording appears in the video, the description, or anything a judge can reach.
3. **One loop people trust:** leaders push content, a man receives it on his iPhone and acts on it, and the leaders see that he did. A person approves every AI output.

## 2. The two faces
**A. Leader control board: an MCP App inside Claude (Chris and Dov only).** *Architecture changed Oct 30, 8 AM; the build spec is `MCP-App-Spec.md`.* This is a remote MCP server on Cloudflare Workers that serves `ui://` board resources, which Claude renders inline or fullscreen on web, desktop and iOS. Claude reads the pastor's own connectors (Notion, Drive, Gmail, Calendar, Planning Center MCP), drafts content, and calls Two Hats tools (`create_item`, `dispatch_item`, `approve_draft`, `build_podcast_episode`, `import_people`…). The board is a clean dashboard in Claude's styling showing team, This Week, completion and Drafts. Two Hats needs no LLM key, because the pastors' Claude Pro plans do the drafting.
- **Slots:** assignment, to-do, devotional, podcast, Leader Feeder episode, announcement. They go to one man, a team, or all.
- **Leader Feeder** becomes the `build_podcast_episode` tool: Claude writes the blocks, ElevenLabs renders them, and the result is a Draft with a player that the pastor approves.
- **People:** `import_people` takes rows Claude pulls through the PCO MCP or from Sheets/CSV, with a dry-run preview first.

**B. Mobile app (iPhone, for the bivocational men).** Expo / React Native, specced and tested for iPhone only.
- **This Week:** the home feed of everything pushed to him, grouped by due date, with Done, Reply, and Listen buttons.
- **My Podcast:** an in-app player for Leader Feeder episodes and linked podcasts, with background audio and lock-screen controls.
- **Call It In:** an in-app button plus the phone line. His voicemail comes back as a Draft log he approves, edits, or discards.
- **Meeting Coach (light):** describe a meeting in one line and get a DRIVER Draft.
- **Silver Surfer:** no app needed. Call (913) 513-2698 and get a text back.

**Distribution:** Expo Go during the window. Each man installs Expo Go from the App Store and opens a link or QR code to an EAS Update channel. TestFlight and then the App Store follow once Ozwell LLC has its D-U-N-S number and Apple Developer enrollment. Android builds from the same code but is not tested or promised. Expo Go limits: no custom native modules, so we use only Expo SDK modules (expo-av/expo-audio, expo-notifications in Expo Go only as far as iOS allows, expo-secure-store). If push notifications don't work reliably in Expo Go, the fallback is an SMS nudge from Twilio ("New in This Week").

## 3. iPhone-first MVP scope (ranked)
1. **Auth + church tenancy:** Supabase magic-link or SMS OTP sign-in, roles (leader / member), and RLS by church.
2. **Claude (MCP App) creates a Draft → pastor approves → This Week feed on iPhone** (week-1 slice).
3. **Done / Reply on items**, with completion visible to leaders.
4. **My Podcast player + Leader Feeder** (ElevenLabs generation in an edge function or on the DigitalOcean job box, audio stored in Supabase Storage).
5. **Call It In** (Twilio voicemail → transcript → Draft → approve), plus an in-app record button.
6. **People/CRM layer:** CSV/Google Sheets import first, then the Planning Center adapter (Personal Access Token, read-only People + Groups).
7. **Pastoral memory + shepherd signals** on the leader dashboard.
8. **Silver Surfer** text-back (recording notice, under 5 options, STOP, crisis routing).
9. **Meeting Coach (light)**, DRIVER Draft.
10. **Demo clone + anonymized seed** (see §7). *Must be done; it is ranked by build order, not importance.*

**Cut or later:** full Life & Doctrine Check port, Study library, App Store / TestFlight builds, multiple churches in production, PCO write-back, Pushpay/Realm/Breeze/Rock adapters (CSV covers them), hype video.

**Rule everywhere:** every AI output (transcript summary, Leader Feeder script and audio, Meeting Coach, Silver Surfer reply, shepherd-signal suggestion) carries a **Draft** label with **Approve / Edit / Discard**. Nothing reaches another person without a tap.

### Week-1 slice (Oct 30 to Nov 5): done means Chris posts from his desk and the men see it on their iPhones
- Repo with README, PRE-EXISTING.md, and Expo app (iPhone + web targets). Pre-existing code imported into `/vendor` in one commit labeled "pre-existing import."
- Two Supabase projects: `two-hats-prod` (Providence) and `two-hats-demo` (fake data). Schema: `churches, people, memberships, items, item_targets, item_events`, with RLS by `church_id` and role.
- Sign-in by SMS OTP or magic link. Chris and Dov are leaders; the men are invited by phone or email.
- MCP server on Cloudflare Workers, with OAuth that only lets leaders in. Tools `create_item`, `dispatch_item`, `list_drafts`, `approve_draft` and `show_board` (inline card + fullscreen), added to Chris's Claude as a custom connector.
- iPhone: a This Week feed (realtime subscription) with item detail and **Done**. The board in Claude shows who marked each item Done.
- Published as an EAS Update; Chris opens it on his own iPhone in Expo Go, then 1 or 2 of the men do.
- **Milestone, Thu Nov 5:** Chris asks Claude for a devotional, approves the Draft card, and it shows up on a man's iPhone within 10 seconds; his Done shows on the dashboard.

## 4. Data model (Supabase Postgres; every table has `church_id`, RLS on)
| Table | Key fields | Notes |
|---|---|---|
| `churches` | id, name, slug, timezone | Prod has one row (Providence). Demo has "Grace Fellowship (sample)." |
| `people` | id, church_id, first/last, phone, email, source (`pco`/`csv`/`manual`), external_id, status | Native CRM record. PCO and CSV upsert on `(church_id, source, external_id)`. |
| `memberships` | person_id, user_id (auth), role (`leader`/`member`), team_id | Connects a sign-in account to a person. |
| `teams` | id, church_id, name | e.g. "Bivo men." |
| `items` | id, church_id, type, title, body, scripture_ref, media_url, due_at, status (`draft`/`published`), created_by, ai_generated | Slot content. `ai_generated` items must be approved before publishing. |
| `item_targets` | item_id, person_id or team_id | Audience. |
| `item_events` | item_id, person_id, kind (`seen`/`done`/`reply`/`played`), body, at | Feeds shepherd signals. |
| `episodes` | id, item_id, blocks jsonb, script, audio_path, voice_id, status | Leader Feeder. |
| `call_logs` | id, person_id or from_phone, channel (`call_it_in`/`silver_surfer`), recording_path, transcript, summary, status (`draft`/`approved`/`discarded`), shared_with_leaders bool | Audio deleted on approval or after 30 days. |
| `pastoral_notes` | id, person_id (subject), author_id, body, visibility (`author`/`leaders`) | Pastoral memory. **Leaders only; never readable by members.** |
| `shepherd_signals` | person_id, kind (e.g. `quiet_14d`, `missed_3_items`, `asked_for_prayer`), score, computed_at, dismissed_by | Computed nightly from `item_events`, `call_logs`, and PCO attendance. They are suggestions, not judgments. |
| `imports` | id, source, file/sheet ref, row_count, errors, run_by, at | Audit trail for PCO and CSV runs. |
| `audit_log` | actor, action, table, row_id, at | Reads and exports of notes and recordings. |

MCP server (Cloudflare Worker) holds the ElevenLabs key and the Supabase service role key as Worker secrets and scopes every query by the token's `church_id`. Supabase edge functions: `twilio-voice`, `twilio-recording`, `twilio-sms` (validate the Twilio signature), `generate-episode`, `draft-summary`, `import-csv`, `sync-pco` (scheduled), `compute-signals` (scheduled). API keys live only in Supabase secrets, never in the repo or the app bundle.

## 5. Integrations
- **Planning Center:** Chris creates a Personal Access Token for Providence at https://api.planningcenteronline.com/oauth/applications and stores it as a Supabase secret, never in the repo. The adapter is read-only: People (name, phone, email, household), Groups (memberships), optional Check-Ins attendance. It respects 100 requests per 20 seconds and honors 429 / Retry-After. A nightly sync plus a "Sync now" button. OAuth is only needed later for multiple churches.
- **Google Sheets / CSV:** upload a CSV or paste a Sheet link → map columns → preview → import. This also covers churches on Realm, Breeze, CCB, and others.
- **ElevenLabs:** two voices (a warm host and a Scripture reader). Chris's recorded intro is optional.
- **Twilio (913) 513-2698:** the voice webhook points at the `twilio-voice` edge function. Keep it separate from Levered Workout's (913) 361-5176. A2P 10DLC registration starts week 1; if it's not approved, replies show in the app instead of by SMS.

## 6. Privacy for real church data
- **Separate projects:** prod (Providence) and demo are different Supabase projects with different keys. No data is copied from prod to demo, ever. Demo seed data is generated, not anonymized from real rows.
- **RLS:** every row is filtered by `church_id`. Members see only items targeted to them and their own logs. `pastoral_notes` and `shepherd_signals` are leader-only. A man's Call It In log reaches leaders only after he approves it and leaves "share with leaders" on.
- **Minimum data:** names, phone, email, team, attendance. No giving, no PCO notes, no birthdates, no household children.
- **Recordings:** a notice plays at the start of every call. Audio is deleted on approval or after 30 days; the transcript stays until the man or a leader deletes it. Callers are asked not to use names of third parties.
- **AI processing:** only the minimum text is sent to the LLM, with a no-training/zero-retention setting where the provider offers it. No real data goes into prompts used for demo recording.
- **Access:** leaders sign in with SMS OTP or magic link. Sessions are stored in expo-secure-store. Reads and exports of notes are recorded in the audit log. Members get a "Delete my data" option.
- **Safety:** crisis words trigger "Call 988 / 911 now" and alert Chris and Dov. Meeting Coach and Silver Surfer are preparation, not counsel.
- **Secrets:** stored in Supabase/EAS secrets only. Never committed, printed, or saved in notes.

## 7. Demo clone and anonymization
- The same repo and the same build. `EXPO_PUBLIC_ENV=demo` points to `two-hats-demo`, and the app shows a "Sample data" ribbon.
- `seed/demo.sql`: "Grace Fellowship (sample)," a senior pastor, an executive pastor, and 4 bivocational men (e.g. "Dave," HVAC tech) with invented phones (555-01xx). Includes 3 weeks of invented items, events, episodes, notes, and signals.
- The demo has its own Twilio path: either a second number, or the (913) line in demo mode with an allow-list (3 calls a day per caller, 2 minutes max, a spending cap). **Decision for Chris (#3).**
- A pre-recording checklist: demo project selected, no real names in any screen, notifications from prod silenced on the recording phone, and the recording phone signed in only to demo.
- In the submission, describe the Providence pilot only in aggregate words ("used by our church's bivocational men during November"). No names or quotes without written consent.

## 8. Milestones (all CT)
| Date | Milestone |
|---|---|
| Fri Oct 30 | First commit after 11:00 PM CT (midnight ET), `/vendor` import commit, both Supabase projects, schema + RLS, demo seed. Start 10DLC. |
| Sat Oct 31 | Hello `ui://` card renders in Claude through a tunnel. |
| Tue Nov 3 | Draft → approve tools + This Week feed in Expo Go on Chris's iPhone. |
| **Thu Nov 5** | **Week-1 slice live:** Chris/Dov post → men see on iPhone → Done shows on dashboard. 2 men onboarded. |
| Mon Nov 9 | My Podcast player + Leader Feeder Generate → Draft → Publish. |
| Thu Nov 12 | Call It In (phone + in-app) → Draft → approve → Inbox. CSV/Sheets import working. |
| Mon Nov 16 | Planning Center sync, pastoral memory, shepherd signals v1. Silver Surfer text-back. All bivo men onboarded. |
| **Wed Nov 18** | **Feature lock.** Meeting Coach light. Only bug fixes after this. |
| Thu Nov 19 to Fri Nov 20 | Real use at Providence; fix what the men trip over. Rewrite the pitch for an outsider. |
| Sat Nov 21 to Sun Nov 22 | Record the demo on the clone. |
| Mon Nov 23 to Tue Nov 24 | Edit the video, write the description and the pre-existing/new section, upload. |
| **Wed Nov 25** | **Submit.** Providence keeps running on prod. |
| Nov 26 to Nov 27 | Thanksgiving; Nov 27 is emergency buffer only. |
| After Dec 1 | D-U-N-S → Apple Developer → TestFlight → App Store. |

## 9. Demo video (5:00 or less, demo clone only)
0:00 hook (Dave, title card *Behind the Scenes, Before the Lord*) · 0:25 the senior pastor posts a devotional and an assignment on the dashboard · 1:00 they appear on Dave's iPhone in This Week; he marks Done · 1:30 Leader Feeder builds an episode, Draft preview, Publish, then it plays in his truck · 2:30 Call It In from the truck → Draft → approve → leader Inbox · 3:20 shepherd signal: "Mike has been quiet for 14 days," Draft check-in text, leader edits and sends · 3:50 Silver Surfer flip-phone text-back · 4:20 Faithfulness & Privacy card · 4:45 "Built Oct 30–Nov 25 and used at a real church" · tagline.

## 10. Pre-existing vs. new
**Pre-existing (disclosed):** the Vespers / Levered Workout audio engine (in `/vendor`), the DRIVER framework, the Self Sabotage Stopper questions, SGC ordination standards, the Twilio account and number, and the research and spec docs. **New, Oct 30 or later, in dated commits:** everything else. Note: `/vendor` did not exist on the agent box as of Oct 30; the cloud agent creates it from the engine repo in the import commit.

## 11. Risks
| Risk | Mitigation |
|---|---|
| Expo Go limits (push notifications, background audio) | Use only Expo SDK modules; SMS nudge fallback; TestFlight after D-U-N-S. |
| Real data leaks into the demo | Separate projects, generated seed data, recording checklist, "Sample data" ribbon. |
| Scope (it's a real product now) | Ranked list; feature lock Nov 18; items 7 to 9 can slip without hurting the loop. |
| PCO token scope is too broad | Read-only use, minimum fields, token stored only as a secret, revoke after the pilot if needed. |
| 10DLC delay | In-app replies instead of SMS. |
| Chris's time | Cloud agents build; Chris reviews about 30 minutes, 3 times a week. |

## 12. Open decisions for Chris (default in bold)
1. **Dov's role:** **a leader with the same rights as Chris, including pastoral notes.**
2. **Planning Center:** **Chris creates a read-only-use Personal Access Token by Nov 10; we sync People + Groups only.**
3. **Demo phone line:** **the (913) number with demo mode and an allow-list during recording; no second number.**
4. **Tagline:** **"Behind the Scenes, Before the Lord."** (confirm it replaces "For the pastor who clocks in Monday").
5. **Telling the men:** **Chris tells them it's a pilot, what leaders can see, and that recordings are deleted after 30 days, before Nov 5.**
6. **Hosting:** **Cloudflare Workers for the MCP server** (pick which Cloudflare account). **Dov needs his own Claude Pro seat** to use the board.
7. **Carry-overs still open:** DRIVER/SGC permission and credit line, LLM provider, track (**Open**), USPTO check, registration OK.
