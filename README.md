# Two Hats

Two Hats is a ministry assistant for pastors who also work another job, and for the unpaid or part-time staff pastors who serve beside them. It is built so they do not have to learn a new app: they can call or text one phone number, listen to a private team podcast in the app they already use, and open a simple web page when they want to.

This repository is the AI for Church Hackathon 2026 entry. The official build window is October 30 through November 27, 2026. Every commit here was made in that window. Reused databases, teaching libraries, and accounts that predate the window are listed in [PRE-EXISTING.md](./PRE-EXISTING.md).

## Demo

The public demo uses fictional data only:

https://two-hats-web.chris-386.workers.dev/demo/rdelgado

Do not use a live church login, real member data, or real prayer requests in a demo, screenshot, or video.

## What it does

- An Almost Analog phone and text line: church calendar, Sunday service details, directory lookup, theology and Bible study answers, an emailed meeting guide, a longer recorded message to the pastor, and photo texts.
- A podcast planner on the pastor's board, with premade teaching segments and a private team feed.
- A home page for each man, with a typed assistant, sermon-prep request, and study path.

## Stack

Cloudflare Workers, Preact, Supabase, Twilio, ElevenLabs, and Anthropic Claude. Details of what was new in the window versus reused are in [PRE-EXISTING.md](./PRE-EXISTING.md).

## License

No license file has been added to this repository yet.
