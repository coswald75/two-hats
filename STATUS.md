# Two Hats: Status

# Men's iPhone app, dev version
Written Mon Nov 2, 2026 (CT), on branch `podcast-planner`. Nothing was committed or deployed. All the data is fake. **`Spec.md` and the online Expo docs couldn't be read this session,** so this follows Chris's instructions and `docs/`, and Expo names come from the installed packages.

## See it
`pnpm dev:web` prints a local-only email and passcode for the app. Put `EXPO_PUBLIC_API_URL=http://localhost:8788` in `mobile/.env.local`, then run `npx expo start` in `mobile/`. The default API URL is the dev Worker, which needs a deploy and the `MAN_EMAIL` and `MAN_PASSCODE` secrets (`--env dev`) before sign-in works there.

## Choices I made
- **The demo man is Dave Turner, an existing sample man,** with no new person in the seed.
- **This week's four episodes are a sample edition treated as approved,** because the planner only holds the coming week. From that plan, a man sees only what's published. A draft never reaches him.
- **A household check-in stays out of the podcast scripts.** The prayer rotation uses `ELDER_PROFILES`, and the consent gap in the privacy notes below is still open.
- **His sign-in is off beside Supabase,** because it only reaches the fake church.
- **A man's tool log keeps his newest 50 rows.**
- **The Team tab's wording changed for the Claude card too,** because they share a view, so the MCP server needs a deploy to show it.

## Checked
`pnpm test` passes all 248 tests: 18 RLS, 93 shared, 33 mock board, 32 Supabase and 72 web. `pnpm typecheck` and `npx tsc --noEmit` in `mobile/` pass, and `npx expo export --platform web` builds. A scratch Chromium script, not part of `pnpm test`, drove the exported app against a throwaway local Worker, including playing audio and seeing the log on the Team tab. **Not tested:** a real iPhone, Expo Go, Safari, or the deployed dev Worker. `npx expo lint` wasn't run, because no lint config is set up.

## Not built
A check-in can't confirm "nothing changed": an unchanged field keeps its date and goes out of date at 90 days. A man can't add to his prayer list. The player has no seek bar. Real audio, SMS or email sign-in, and Supabase tables for any of this.

# Real segment library, and the kickoff and household prayer checked against the spec
Written Sun Nov 1, 2026 (CT), on branch `podcast-planner`. Nothing was pushed or deployed. This replaces the next section wherever they differ. Voice cloning wasn't built.

## Real segment library
- **The seed:** `packages/shared/src/data/segment-library.json` holds 19 segments from 19 sermon corpus passages, none skipped: 7 Leadership, 6 Devotional and 6 Brotherhood. The same text is in `Segment Library.md` in the Sermon Vault. The elders and households stay fake.
- **Quotations are checked.** Each segment keeps its source passage, and a test requires every double-quoted span in a script to be verbatim from it, apart from punctuation and capitals. Scripture outside the passage is paraphrased, without quotation marks.
- **Tags follow the passage, not the topic it was pulled under.** The Moses passage is tagged humility, not team dynamics. `scripture_basis` says whether a Scripture tag came from the source row, the passage, or an editor. `adaptation_note` records each segment's limits.
- **Scripts admit a source's limits out loud:** Baucham's reading of Ephesians 5:21 isn't mutual submission, The Local Church passage is about elders across churches, and the Galatians passage is about the consequences of sin rather than a heavy calendar.
- **New issue tags:** faithfulness, envy, forgiveness, peacemaking and love one another. "Overwork" became "Weariness", and the same words still match it.
- **Length:** minutes are words divided by 150, not a voiced timing.

## Gaps fixed against `Spec.md`
- **Focus areas:** exactly the spec's 8, with Thanksgiving last whenever it's drawn.
- **As-of dates:** on every field, including the wife's name and each child. A stale or blank name isn't spoken.
- **Prayer script:** opens by naming the family with thanks, gives each prompt its own silence, gives the wife and the children separate silences, and closes in thanksgiving. A child's prayer fits the child's age on the air date.
- **Editable in the grid row:** "✎ Edit Elder Household Prayer" covers the wife, children and that episode's areas, showing each as-of date. Only what changes gets today's date. Saving takes back that episode's approval.
- **Kickoff:** uses the spec's questions, and takes one optional household detail per man. Those details are the only typed words that reach a script. Priorities and issues still don't.

## Not built
- **Voice answers in the kickoff.** It's text only, though phone dictation works in its fields.
- **The monthly check-in from each man.** It needs his own sign-in and a message to him.
- **Pink, Charnock and Plurality Playbook segments.** The spec lists them as sources, but this seed is sermons only.
- **Household changes lasting past the week.** The sample saves them with the plan, which is replaced each week.

## Checked
`pnpm test` passes all 227 tests: 18 RLS, 90 shared, 33 mock board, 32 Supabase and 54 web. All three packages typecheck. I looked at the desk kickoff, phone kickoff and household screenshots. A search of the built browser files found no script text. **Not tested:** Safari or a real iPhone, and the Scripture paraphrases and tags, which are from memory, against a Bible text.

# Segment library, weekly kickoff and Elder Household Prayer
Written Sun Nov 1, 2026 (CT), on branch `podcast-planner`. Nothing was pushed or deployed, and no network service was called. All the people, households and sources are made up.

**Not checked against the written spec.** This session had no permission to read `Spec.md` in the Sermon Vault, so this was built from Chris's instructions alone. The section above covers that comparison.

## See it
Run `pnpm dev:web`, sign in, and open Podcasts, then "Start the weekly kickoff", or go straight to `/podcasts/kickoff`. If a plan saved earlier doesn't show the new rows, `PLANNER_VERSION` was raised to replace it, so reload.

## What's there
- **Segment library:** `packages/shared/src/segment-library.ts` has 18 segments, 6 per row, each tagged with issues, Scripture, length, row and source. The kickoff screen lists them.
- **Weekly kickoff:** `/podcasts/kickoff` has its own address and asks for priorities and issues. Keywords in the answers become tags, and matching segments go into Leadership, Devotional and Brotherhood, each marked "Matched from your priorities". Answers also appear on the fresh content list, prefixed "Priorities:" or "Issues:". The words themselves never reach a script.
- **Skipping:** "Skip this week" puts rows the kickoff placed back on their defaults. A kickoff that matches nothing does the same.
- **Editing in the grid:** each of those three rows has "✎ Edit", which offers a library segment, the default, or changes to the title and script.
- **Elder Household Prayer:** `packages/shared/src/elder-prayer.ts` adds a 3-minute row right after Prayer in every episode, rotating through 5 fake elders by overall episode number. The areas shift with each episode, so the days of a week differ. Each man gets 3 areas on one turn and 4 on the next, so he can't get the same combination twice in a row. Each area is followed by 20 seconds of silence with 3 areas, or 15 with 4.
- **Stale or empty details:** a detail is used only if it has words and a valid "as of" date within 90 days of the air date. Otherwise the area gets a general prayer that assumes nothing about his home. Unused details never leave the server.
- **Runtime:** every episode stays at 25 to 30 minutes. Defaults went down a minute each for Leadership (3), Theology (5) and Devotional (4), so the seed still runs 29, 29, 28 and 30. If library segments run long, `fitRuntime` trims Theology to 3, then Our People to 2, and gives the time back when they go. A test checks all 216 row combinations in all 4 episodes.

## Choices I made
- **The focus areas, the 90-day limit and the general prayers are mine,** because the spec's rotating set wasn't readable: `FOCUS_AREAS` and `STALE_AFTER_DAYS` in `elder-prayer.ts`.
- **A kickoff, or an edit, turns Auto off on each episode it changes,** the same as a change request, so nothing the leader approved changes and then publishes itself. Episodes it doesn't change stay approved. This means a broad kickoff turns Tue, Wed and Thu back to Drafted.
- **A published episode is never changed. A row edited by hand survives later kickoffs and skips.** Choosing the default in the editor hands the row back to the kickoff.
- **Carry the Load is never replaced by a kickoff,** so the week's shared needs aren't dropped. The leader can still swap it by hand.
- **Each library segment is used once a week.** If fewer match than there are episodes, the earliest open episodes get them and later ones stay on the default.
- **A matched Devotional isn't tied to that day's Theology,** though the row label still says it is.

## Checked
`pnpm test` passes all 211 tests: 18 RLS, 75 shared, 33 mock board, 32 Supabase and 53 web. All three packages typecheck. I looked at the desk and phone kickoff screenshots and the matched grid in `tests/out/web/`. **A date-related test was also fixed:** `show_board reads the demo church from the database` failed every Sunday, including on the previous commit, because the seed's item due "tomorrow" falls in next week's board. It now asks for tomorrow's week. **Not tested:** Safari or a real iPhone.

## Open questions
- **Compare with `Spec.md`,** especially the focus areas, the stale limit and how many segments a kickoff places.
- **Keyword matching is simple.** It ignores negation, so "no pride issue" still tags humility. A model could read the answers later.

## Privacy notes
These are now in `Security Log.md` in the Sermon Vault, under "Nov 1 2026 (run 9)", with the new ones.
- **Household details are read to all the men, with no consent flag.** Carry the Load requires `shareable: true`, but household profiles have only an "as of" date, so a health or marriage detail would air unless it's stale. Real profiles should need the elder's explicit agreement.
- **Kickoff answers may name people or pastoral matters.** They're saved with the plan and shown on the fresh content list. The screen asks the leader to describe the issue rather than the man, but nothing enforces it. Fresh content that later feeds real scripts needs a check here.
- **A plan's saved answers have no separate deletion.** They last until the plan is replaced for a new week, or until skipped or re-answered.

# Podcast planner
Written Sat Oct 31, 2026 (CT). The work is on branch `podcast-planner`, off `web-board`, and isn't merged. Nothing was deployed, no DNS or secret was changed, nothing touched the Supabase project, and no voice service was called.

The planner follows the approved mockup in `_export/mock/`. That folder is gitignored and stays out of the repo.

**Bible Facts no longer use the exam.** They are a shared curriculum seed written as general knowledge, described in `docs/bible-knowledge-curriculum.md`. Exam results drive each man's own study plan, not the podcast. Nothing in the code loads an exam key or sends its content to the browser or API. The earlier exam-derived facts remain in this branch's git history, in commit `3fb4c4b`.

**Auto-publish now counts as approval,** and `CLAUDE.md` and `docs/MCP-App-Spec.md` both say so. An episode with Auto on shows "Approved", has no Publish button, and publishes itself at its deadline. Turning Auto off or asking for a change takes the approval back.

## Where it differs from the mockup, on purpose
- **Theology:** the chips cite Pink and Charnock as instructed, so the topics and the theme ("The God Who Does Not Change") differ from the mockup's.
- **People:** the names are the sample church's, in the mockup's format.
- **Bible Facts:** the curriculum seed with room chips, not the mockup's four examples.
- **Air days:** Mon, Tue, Wed and Thu, as Chris decided, not the mockup's Mon, Tue, Thu and Sat.
- **Brotherhood and Closing Prayer:** added at Chris's request. The mockup has neither row.
- **Additions the mockup doesn't show:** a Publish button when auto is off, an editable turnaround inside the "Voicing takes about 12 hours" line, the "Sample plan" note, and the player cards under the plan.
- **Scripts start closed.** The mockup shows one open, which I took as an illustration of the expander.
- **On switches stay visible.** The mockup's are teal on the teal header, so only the knob shows. Mine use a lighter blue there.

## See it on your Mac
Run `pnpm dev:web` and sign in as described under "Web board" below, then open Podcasts. To get the sample plan back, stop the server and delete `web/.wrangler`.

## What's there
- **The plan:** a grid with row labels down the side and the coming week's 4 episodes as columns, about 29 minutes each, under one theme. The rows are Our People (a different topic in each column), Prayer, Bible Fact, Leadership, Theology, a Devotional that ends in prayer, Brotherhood and a Closing Prayer.
- **Brotherhood:** about 3 minutes, on the relational welds between the men. Mon names a brother, with thanks to God and one way to encourage him. Tue is a private weld check on score-keeping, gossip and contempt, and names no one. Wed is who's carrying a heavy load and one way to share it. Thu is one small shared action and a hesed line. It has the same View script, Make a change and auto-publish rules as the other rows. The men named are the sample church's.
- **Carry the Load (Wed):** built from `MOCK_NEEDS` in `planner-content.ts` by `carryTheLoad`. Only a need with `shareable: true` is read out. A need marked false or with no flag appears nowhere in the plan or the API. If nothing is shareable, the row names no one. The list is new: until now this row was one hard-coded script. Its needs are all made up, and two are unflagged on purpose so the tests can check them.
- **Closing Prayer:** the final row, about 1 minute, after Brotherhood. Each day has its own, and none names anyone, so it can't reveal a need.
- **Each segment:** "▸ View script · 3 min", which opens the script and changes to "▾ Hide script".
- **Each column header:** "Ep 1 · Mon", runtime, status, an Auto toggle and the deadline banner.
- **Top of the page:** "Auto-publish all", and the turnaround in hours (default 12, limit 72).
- **Changes:** "✎ Make a change" opens a textarea in each column. Regenerating turns that episode's Auto off, so it reads "Drafted" and won't publish itself until the leader approves again by turning Auto on, using "Auto-publish all" or pressing Publish. "Add fresh content for the week" adds announcements and updates to a list for the week, and changes no episode.
- **On a phone:** one episode at a time, by tabs or swipe.
- **The deadline:** `publishWindow` in `packages/shared/src/planner.ts` is a pure, unit-tested function.
- **The memory palace:** ten ordinary house rooms, such as Room 3, the Kitchen. Each Bible Fact sits at a spot in its room, the script walks there, and the cell shows a chip like "Room 3 · Kitchen". The rooms are placeholders in `PALACE_ROOMS`.
- **The Bible Facts:** 8 facts in my own words, one each in rooms 1 to 8: the canon, how the books are grouped, the five books of Moses, the patriarchs, Moses and Sinai, the kings and the split, exile and return, and the risen Christ and the sent church. Rooms 9 and 10 are empty for now.
- **The palace refresher:** on episode 1 and every 10th episode, the Bible Fact script opens with a short reminder of the method and why we use it, and the cell shows a "Palace refresher" chip. The rule is `needsPalaceRefresher`, used by `bibleFactScript`.
- **Team tab:** "Tools accessed" replaces the "Active today" labels. It lists each tool with its date and time in Central time, most recent first, showing 3 with an expander for the rest. The tool names and times are sample data.
- **The older player cards** stay under the plan.

## What's only a stub
- **Publish** marks the sample episode as published. It creates no item, sends nothing and can't be undone until the sample resets.
- **Regenerate** keeps your note, adds a revision, rotates the Bible Fact and turns Auto off. It rewrites no script.
- **Auto-publish** only changes the sample. Past the deadline, the episode is marked published the next time the plan is read or changed. No timer runs, and nothing is sent.
- **Scripts are short placeholders,** so they run well under their minute estimates. The estimates are targets, not counts from the text.

## Choices I made
- **Air times:** Mon, Tue, Wed and Thu at 6 AM church time, in `PLANNED_EPISODES`.
- **A longer turnaround can publish at once.** It moves deadlines earlier, so an approved episode whose new deadline has passed publishes straight away.
- **"Auto-publish all" counts as re-approving,** including an episode with a change request, since the leader is choosing it on purpose.
- **Each new week's sample starts again at Room 1.** It doesn't carry on from the previous week's room yet.
- **Runtime:** the mockup's segment minutes add up to 22, but its headers say ~24 to ~26. I kept both by adding 2 to 4 minutes per episode for a welcome and sign-off, which has no row of its own. Brotherhood's 3 minutes and the Closing Prayer's 1 bring the segments to 26 and the episodes to ~28 to ~30.
- **Overall episode numbers:** counted at 4 a week from a placeholder start, `SERIES_START` (Mon Nov 2, 2026), so the column headers now show the series number. That puts the second refresher on the Tuesday of the week of Nov 16.
- **Tools accessed outside the web demo:** Supabase has no table for this, and the Claude card's mock has no sample uses, so both show "None recorded yet" rather than made-up history. The "quiet 9 days" signal stays, and still comes from item events rather than tool use.
- **Older saved samples:** `PLANNER_VERSION` replaces a plan saved before this change, so the old facts can't come back from a local server's saved data. Any changes saved to that plan are lost. The Team tab's sample still needs `web/.wrangler` deleted to pick up its tools.
- **Which week:** always the Monday after today. Saved changes last for that week, then a new sample replaces them.
- **A banner the spec didn't ask for:** past the deadline, a draft reads "Past the … publish time · may not be ready …" in rust, because "Publish by" a time already gone would be wrong. A published episode reads "Published · ready …".
- **Demo church only:** another church gets no plan and no made-up people, even with Supabase connected.
- **Theology citations:** Pink's chapter numbers are from memory, and Charnock is cited by book title only. Editions may number differently, so check them before real scripts are written. The text is my placeholder summary, not quotation.

## Checked
`pnpm test` passes all 185 tests on the final code: 18 RLS, 52 shared, 33 mock board, 32 Supabase and 50 web. All three packages typecheck. After adding the Closing Prayer I looked at the desk screenshot in `tests/out/web/`. Phone layout was checked at phone size in Chromium, with synthetic touch events for the swipe. **Not tested:** Safari or a real iPhone.

**The Sunday evening false failure is fixed.** The web tests pin the sample planner's clock to Sat Oct 31, 2026, noon CT through a `PLANNER_NOW` Worker variable. It's read only by the sample planner, and without it the planner uses the real clock. It must stay unset in production. To check the pin reaches the Worker, I temporarily set it to Sunday 7 PM CT, and the same planner test failed as expected.

## Open questions
- **Thursday's Urgent Needs doesn't use the flag.** That row and its prayer are still fixed text, and they name Walt's surgery and Lena's job loss. The `shareable` rule only covers Wednesday's Carry the Load, as instructed.
- **`docs/Final-Build-Plan.md` still says "Nothing reaches another person without a tap."** That conflicts with auto-publish. I changed only the spec, as instructed.
- **Spec wording I added beyond the rule:** Claude never turns auto-publish on, and a publish at the deadline writes `audit_log`. The sample doesn't do either yet, because it has no Claude tool for auto-publish and no audit log.
- **The sample starts with Auto on for Tue, Wed and Thu.** That follows the mockup, but it means they start out approved. Real episodes should probably start with it off.

# Web board
Written Fri Oct 30, 2026 (CT). The work is on branch `web-board`, off `milestone-3`, and isn't merged. Nothing was deployed, no DNS or secret was changed, and nothing touched the Supabase project.

## See it on your Mac
```sh
pnpm install
pnpm dev:web
```
Open http://localhost:8788 and sign in with the details the command prints:
- **Email:** `sam@example.com`
- **Passcode:** `local-preview-only-grace-fellowship`

These only work on this local server, which has fake data and no Supabase key. Stop it with Ctrl-C. Your approvals and edits survive a restart; to get the sample data back, delete `web/.wrangler` while it's stopped. The podcast players play 30 seconds of quiet synthesized tones, not a voice.

## What's there
- **`/web`:** its own product in the Fidelis style, with its own sign-in, a sidebar on a desk and a tab bar on a phone. Each tab has its own address.
- **This Week and Team:** the same information as the Claude board.
- **Drafts:** edit in place, choose who it goes to, Approve & send, or Discard (which asks first). I took "send" to mean choosing the audience and then approving. Only the approve route publishes, so a draft can't be sent any other way. There's no "new draft" button: Claude stays the one that drafts.
- **Podcasts:** player cards showing who has played each episode. One episode plays at a time.
- **Pathway:** a placeholder, labeled as one, with fake Bible exam scores, stages and next assignments. The stage names are my own stand-ins, so tell me the real ones.
- **`/packages/shared`:** the data layer, tool logic, sign-in and board views now live here. The MCP tools and the web API call the same functions, and the Claude card renders the same views. Inside Claude, Podcasts and Pathway tabs appear only once there's data for them, and editing stays in the chat.
- **Sign-in:** the same email code and passcode rules as the connector, including the lockout, the leader check on every request, and a passcode that only reaches the fake church. The church always comes from the session, never from a request.

## Checked
`pnpm test` passes all 139 tests: 18 RLS, 13 shared, 33 mock board, 32 Supabase and 43 web. All three packages typecheck. The web tests run the real Worker in Chromium, and I looked at the screenshots in `tests/out/web/`. I also ran `pnpm dev:web` itself and signed in with the details above.

## What to watch for
- **Mock data isn't shared between Claude and the web board.** Each Worker has its own mock store, so a draft Claude makes won't show on the web board until both use Supabase. Even then, the web board isn't deployed yet.
- **Not tested:** the real Supabase project, real email codes, Safari or a real iPhone (phone layout was checked at phone size in Chromium), and the shared views inside real Claude.
- **Audio inside Claude won't play yet.** The card's security policy only allows its own origin, so real episodes need their storage origin declared there first (spec §6).
- **Live data has no episodes or Pathway yet.** With Supabase, Podcasts lists any published or draft `podcast` items. There's no Pathway table, so that tab shows no records rather than made-up progress.
- **The MCP server changed too, and needs a deploy to pick it up.** The move to the shared package kept every existing MCP test passing. Visible changes: the board's tool result has three more fields, and the no-audience refusal now says "Choose who should get it first."
- **"Tell Claude what to change" is still limited.** Claude can only change a draft's text when approving it, because there's no edit tool in MCP. It can only make a new draft otherwise. The web board's Edit doesn't have this limit. Adding a tool is a small change, but I left it out of this milestone.
- **Before deploying:** `web/wrangler.jsonc` has no route yet. `app.twohats.app` and the Worker secrets (`.dev.vars.example` lists the names) still need adding.

# Milestone 3
Written Fri Oct 30, 2026 (CT). This work is on branch `milestone-3`, off `milestone-2`, and isn't merged. Nothing was deployed, no secret was set, and I wrote nothing to the Supabase project. Everything below still stands, except that the Worker's shared code now lives in `/packages/shared`.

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
- **Not started:** `/mobile` beyond the hello screen, gitleaks, and the Dispatch and Settings tabs.

## How to test
```sh
pnpm install
pnpm exec playwright install chromium-headless-shell   # first time only
pnpm test              # uses throwaway secrets and local stand-ins; touches no cloud
```
