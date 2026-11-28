# Pre-existing work and the build window

This file is for the AI for Church Hackathon 2026. Judges score only work completed in the official build window: October 30, 2026, 12:00 AM ET through November 27, 2026, 11:59 PM ET (October 29, 2026, 11:00 PM CT through November 27, 2026, 10:59 PM CT).

The aim is to be precise. Dates and hashes below come from this repository's git history, plus the GitHub repository metadata. If something cannot be dated from that history, this file says so instead of guessing.

## The dividing line

This repository holds a new application, started in the build window. Every commit on `main` is dated on or after Friday, October 30, 2026, 9:30 AM CT.

What predates the window is not a prior version of this app. It is reused infrastructure and teaching material that Two Hats reads, calls, or voices: an existing shared database and sermon search, a sermon-prep service, teaching and audio content whose earlier authorship is not dated here, and accounts for phone, voice, and calendar tools the church already used. The wiring, the product, and the in-window features listed below were built on or after October 30.

## What this repository's history shows

- First commit: `7772e91` on October 30, 2026, 9:30:08 AM CT, message "Milestone 1: monorepo scaffold, hello Two Hats MCP App card (build window, Oct 30 2026)". That commit already includes `docs/Final-Build-Plan.md`, `docs/MCP-App-Spec.md`, `CLAUDE.md`, and an empty `vendor/.gitkeep`.
- There are no commits in this repository before that first commit. A search of the history with an end date of October 30, 2026, 12:00 AM CT returns nothing.
- GitHub lists [coswald75/two-hats](https://github.com/coswald75/two-hats) as created on November 5, 2026, at 4:08 PM CT (`2026-11-05T22:08:55Z`). The October 30 through November 5 history was created before that GitHub timestamp and later pushed. The GitHub created date is not the start of the work.
- The October 30 plan (`docs/Final-Build-Plan.md` in `7772e91`, section 10) listed a planned disclosure: a Vespers / Levered Workout audio engine imported into `/vendor`, the DRIVER framework, Self Sabotage Stopper questions, ordination standards, a Twilio account and number, and research and spec docs. That plan is a contemporaneous note, not proof that each item was imported. The sections below check each item against the later history.

## Planned import that did not happen

The plan and `CLAUDE.md` (both in `7772e91`) called for pre-existing audio-engine code to be imported into `/vendor` in one commit titled "pre-existing import."

That import commit is not in this history. `vendor/` still contains only `.gitkeep` from `7772e91`. This repository does not contain a Vespers or Levered Workout audio engine. Mentions of Levered Workout later in the repo are planner copy and test labels, not an imported engine.

## Reused infrastructure (outside this repository)

These systems already existed as services or data stores that Two Hats connects to. This repository records when Two Hats first mentioned or wired them. It does not contain the creation dates of those systems unless a commit says so.

### Shared database, church facts, and sermon search

Commit `9929a13` (October 30, 2026, 11:03 AM CT) moved the new `twohats` schema into an existing shared Supabase project, applied that day. Follow-up `f7017df` (October 30, 2026, 11:03 AM CT) notes that the same project already hosted a sermon corpus and ProvBot (the church website bot), and that other schemas must not be changed.

Two Hats later reads, in a read-only way, church-facts and teaching search already used by that bot, including sermon search RPCs. Those reads were wired into the call line in November (see `e7388a7` on November 23, 2026, and theology search work in `56ebd6c` and `62089ea` on November 25, 2026). The underlying facts, sermons, and RPC definitions live in that existing project. Their original creation dates are not recorded in this repository.

### Prep King

Prep King is an existing sermon-prep service. This repository first mentions it in `89af51a` (November 23, 2026, 4:50 PM CT). A request form that posts to Prep King's report endpoint was added in `7658b05` (November 23, 2026, 6:59 PM CT). The call line also searches a teaching library in that shared database (November 25, 2026, `56ebd6c` and `62089ea`). Prep King's own product history is not in this repository.

### Twilio

The October 30 plan in `7772e91` already lists a Twilio account and the Two Hats number, (913) 513-2698, as existing, and distinguishes that number from another number on the same account. This file treats that contemporaneous disclosure as the evidence that the account and number were not created in the window.

The call Worker that uses Twilio was added in `cff3879` (November 5, 2026, 5:21 PM CT). Inbound SMS and MMS were added in `6ac475b` (November 23, 2026, 10:54 AM CT). The public site used for text registration was added in `a7d178e` (November 23, 2026, 10:24 AM CT). The twohats.app home was later rebuilt in `f51a68d` (November 27, 2026, 10:20 AM CT) on the `two-hats-site` Worker; the SMS and legal pages were kept.

### ElevenLabs

ElevenLabs is listed as a planned voice integration in the same October 30 plan (`7772e91`). This repository does not record when the ElevenLabs account was opened.

The live call path began using ElevenLabs Brian on v4 Turbo in `0d75c0f` (November 23, 2026, 11:31 AM CT). The per-church ElevenLabs connector and Ship it voicing were added in `9cf72e4` (November 25, 2026, 9:01 AM CT).

### Basecamp and other calendars

The church's Basecamp account is not dated in this repository. Two Hats' calendar connectors were built in the window: Google Calendar and Planning Center in `1f66af7` (November 24, 2026, 10:14 AM CT), and a pasted calendar subscribe link (the path used for a Basecamp Schedule feed) in `8191ae3` (November 25, 2026, 10:26 AM CT).

### DRIVER planning framework

The October 30 plan in `7772e91` lists the DRIVER framework as pre-existing. The first implementation in this repository is the call Worker that writes and emails a DRIVER plan, added in `cff3879` (November 5, 2026, 5:21 PM CT), with ESV passage fill-in in `b75b378` (November 6, 2026, 9:08 AM CT). An earlier standalone DRIVER codebase, if one exists, is not in this history.

### Self Sabotage Stopper

The October 30 plan lists Self Sabotage Stopper questions as pre-existing. This repository does not contain an imported question set. The tool itself lives outside this repository, and this history does not date when it was created.

What was built in the window is a weekly check in the Study path (`cf185ec`, November 27, 2026, 8:26 AM CT). On weeks that call for it, Take this week's check opens the existing external tool in a new tab, and an I took it tick is stored as a private Activity event (Self check, Completed, not shared). Scores never enter Two Hats. On the demo church, the live tool link is replaced by a note, and the tick still works (`a50baba`, November 27, 2026, 8:28 AM CT). The name also appears in an inventory note about an existing ProvBot function (`web/src/bots/provbot-inventory.ts`, added in `89af51a` on November 23, 2026). That function is not wired up here.

### Ordination and teaching standards

The October 30 plan lists ordination standards as pre-existing. Bible-fact curriculum first appears in this repository in `e1b6df1` (October 31, 2026, 6:03 PM CT). The Study path, including an ordination path, memory palace, and lessons, was added in `50d81ce` (November 23, 2026, 8:14 PM CT), which also added `web/worker/content/curriculum.json`. The original writing dates of those standards and lessons are not recorded in this repository.

## Content added in the window whose earlier authorship is not dated here

These files first appear in this repository on the dates below. Some of the audio and teaching may have been written or recorded earlier. This history cannot prove or disprove that.

- Content library (listed as 276 pieces in the commit message): `0777f8c`, November 3, 2026, 11:16 AM CT.
- Drive-time audio index: `27afd02`, November 23, 2026, 8:23 PM CT (`web/worker/content/audio.json`).
- Aristoi premade podcast segments: `feb3215`, November 24, 2026, 9:40 AM CT (`web/worker/content/aristoi-content.json`).
- Approved premade Episode 1 in the private team feed: `abcc07f`, November 25, 2026, 8:45 AM CT.

Research and spec documents (`docs/Final-Build-Plan.md` and `docs/MCP-App-Spec.md`) also first appear in `7772e91` on October 30, 2026, 9:30 AM CT, after the window had opened. An authoring date earlier than that commit is not recorded here.

## What was built in the window

All application code in this repository was committed on or after October 30, 2026. In outline, that work includes:

- October 30, 2026: the monorepo, a first deployed hello card, the `twohats` schema in the shared database, a mock church store, and the start of the leader board (`7772e91` and the same-day commits that follow it).
- October 31 to November 3, 2026: early podcast planning and curriculum, a men's iPhone dev app, and the content library.
- November 5 and 6, 2026: the phone call Worker and emailed DRIVER plans, then onboarding intake on the board.
- November 23, 2026: the public site, the Almost Analog voice agent, SMS and photo texts, church calendar and directory tools, emailed reports, the Bots dashboard, team home pages, the Web Bot, a Prep King request form, the pastor Lead tab, in-app drive-time audio, and exam practice on the call.
- November 24, 2026: Podcast Planning with premade segments, Google Calendar and Planning Center connectors, and the current board design.
- November 25, 2026: the private team podcast feed, the ElevenLabs connector and Ship it, the Basecamp-style calendar link for the board and the call line, leader Activity and usage counts, press 2 for a longer message, and live theology search over sermons and the teaching library.
- November 26, 2026: text replies through the registered messaging service, synthesized text answers with a ranked source email (`34aac88`), and longer press-2 transcripts (`74e87c5`). Later the same day: a README and this disclosure file (`56a5a52`), a capped demo call line for unknown numbers (`4837e39`), a silence check-in and demo-line diagnostics with no speech text (`6b8617c` and `2bfc7e1`), and Build your own in Podcast Planning, which drafts a script and can voice a private draft that is not added to the feed (`28276a0`).
- November 27, 2026: review-round edits on the Web Bot, a leader handbook tool, and related board copy (`bbc9080`); private study exam feedback (five points, one ESV verse, 10 a day, nothing stored) and the weekly self-sabotage check (`cf185ec`, with the demo-church note in `a50baba` and the view-as Study tile in `d336cca`); the board v2 redesign (`2b13535`) and follow-up gap fixes (`d925f7e`); an open `/demo` path that signs a visitor in as the demo church's pastor with no password, while Providence stays gated, AI calls are capped, and demo writes and sends are simulated or refused (`39d9226` and `21f0585`); a new twohats.app home on the `two-hats-site` Worker, with Try the demo pointing at that `/demo` path (`f51a68d`); demo email capture for Web Bot reports, Bots moved under Podcasts, and AA Bot copy (`f51b44d`); and demo Prep King notice copy that names no real church, with the send button left disabled (`12035ef`).

Demo and sample data used for judging should come from the open `/demo` path (the fictional Demo Community Church, with no sign-in), not from a live church login.

## November 27, 2026 (in the window)

Work committed on November 27 is in the official build window and is entered for judging. That day's pull requests (#70–#108) added the open public demo at /demo, a new twohats.app landing, board design updates, study exam feedback, and demo-line report changes, plus later QA, podcast voicing, and landing copy work. Pull requests #84 and #93 were opened that day and closed unmerged.

### Self Sabotage Stopper (update)

The October 30 plan listed Self Sabotage Stopper questions as pre-existing. Those questions and the original tool were not imported into this repository. What was added on November 27 is a weekly self-sabotage check button on the Study path and a private "I took it" tick on Activity (cf185ece, PR #71, Nov 27 8:26 AM CT). The demo church does not link the real self-sabotage tool; it shows a note instead, and the "I took it" tick still works (a50babad, PR #72, Nov 27 8:28 AM CT).

## How to verify

```sh
git log --reverse --format='%h %ci %s'
git log --until='2026-10-30 00:00:00 -0500'
git ls-tree -r --name-only 7772e91 -- vendor
```

The first command should start at `7772e91` on October 30, 2026. The second should print nothing. The third should show only `vendor/.gitkeep`.
