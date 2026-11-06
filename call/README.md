# Phone call-in

A pastor calls the Twilio number, hears his next sample meeting, describes the conversation he is about to have, and gets a DRIVER plan by email.

This is its own Worker, `two-hats-call`, in `/call`. The MCP Worker (`two-hats-mcp`) is the Claude connector. The web Worker (`two-hats-web`) is the board and the men's app API. A voice webhook has its own signature check, its own secrets, and a TwiML response, so it stays off both of those surfaces.

It still uses the sample church. Names and ids come from `packages/shared/src/seed.ts` (Grace Fellowship (sample)). Phones are the reserved 555-01xx numbers in `supabase/seed/demo.sql`. Upcoming meetings live in `src/directory.ts`, because the mock store has no calendar yet. Every person and meeting is fake. An unknown number is treated as Sam Whitfield, the demo leader.

## What a call does

1. Twilio sends `POST /voice`. The Worker checks `X-Twilio-Signature` with `TWILIO_AUTH_TOKEN` and rejects anything else.
2. The caller is matched on `From`. The reply names his next meeting: who, when, and the topic. Right before `<Gather input="speech">`, it says there is no beep and to start talking: "There's no beep, so just start talking whenever you're ready. Tell me who you're meeting and what it's about."
3. His answer comes back as `SpeechResult` on `POST /voice?step=heard`. The Worker answers at once, in TwiML, that the plan is on its way. The model and the email run after that response, on `ctx.waitUntil`, so Twilio does not time out.
4. The plan follows DRIVER: Data (Prov 18:13) invites him to ask plenty of questions and understand what is going on, Relationship (Rom 12:9-10), Identify the need (Gal 6:2), Verses (2 Tim 3:16-17), Encouragement as a hope dealer (1 Thess 5:11), and Resourcing as one small next step (1 John 3:17). The model lists ESV references only. The worker fetches each passage from the Crossway ESV API and prints it in full. If a lookup fails, that line stays a reference. When a passage is included, one ESV copyright line is added at the end of the email. The plan also includes a short counseling note and points him back to the local church and its elders.
5. If the words suggest imminent danger or self-harm, the voice line tells him to call 911 or 988 before it mentions the email. If they suggest abuse of a minor, it says mandatory reporting may apply and to involve the elders. The same flags are given to the model.
6. The plan is emailed only to `TEST_EMAIL_TO`. The transcript is not written to the logs.

The spoken lines and the email are plain sentences. An em dash in the model text is replaced before the email is sent, and the words "Sovereign Grace" are replaced if the model writes them. The voice line does not repeat what he said.

## Secrets

Copy `call/.dev.vars.example` to `call/.dev.vars` for local dev. That file is gitignored. Production values are Worker secrets, set from the repo root:

```sh
pnpm --filter @two-hats/call exec wrangler secret put TWILIO_AUTH_TOKEN
pnpm --filter @two-hats/call exec wrangler secret put ANTHROPIC_API_KEY
pnpm --filter @two-hats/call exec wrangler secret put AGENTMAIL_API_KEY
pnpm --filter @two-hats/call exec wrangler secret put AGENTMAIL_INBOX_ID
pnpm --filter @two-hats/call exec wrangler secret put TEST_EMAIL_TO
pnpm --filter @two-hats/call exec wrangler secret put ESV_API_KEY
```

| Name | Required | Purpose |
| --- | --- | --- |
| `TWILIO_AUTH_TOKEN` | yes | Validates `X-Twilio-Signature`. Requests fail closed when it is missing. |
| `ANTHROPIC_API_KEY` | one LLM key | Preferred model provider. |
| `OPENAI_API_KEY` | one LLM key | Used when Anthropic is unset, or when `LLM_PROVIDER=openai`. |
| `AGENTMAIL_API_KEY` | yes, to send | AgentMail API key. |
| `AGENTMAIL_INBOX_ID` | yes, to send | Inbox the message is sent from. |
| `TEST_EMAIL_TO` | yes, to send | The only address a plan may go to while the data is the sample church. |
| `LLM_PROVIDER` | no | `anthropic` or `openai`. When both keys exist and this is unset, Anthropic is used. |
| `ANTHROPIC_MODEL` | no | Default `claude-sonnet-5-5`. |
| `OPENAI_MODEL` | no | Default `gpt-5.6-terra`. |
| `ESV_API_KEY` | no, for full verse text | Crossway ESV API token. Without it, the Verses section stays reference-only. |

`wrangler secret put` reads the value from your terminal. Do not paste it into the repo, a commit, or a chat.

The greeting still plays with only `TWILIO_AUTH_TOKEN` set. The plan step needs a model key, both AgentMail values, and `TEST_EMAIL_TO`. If those are missing, the caller is told the written plan cannot be sent yet, and a crisis line is still spoken when the words call for it.

## Which model

Anthropic is the default because the pastors already work in Claude. The request uses `claude-sonnet-5-5` at medium effort, which is the current Sonnet model and does not send a temperature (that model rejects sampling parameters). The Messages API version header is `anthropic-version: 2026-10-21`.

OpenAI is the fallback. The request uses `gpt-5.6-terra` on chat completions with `store: false`, so the pastoral text is not kept for distillation or evals. Set `LLM_PROVIDER=openai` when both keys are present and you want that path. Either model id can be replaced with the matching `*_MODEL` secret, without a code change.

## Email

Sending goes through the `Mailer` interface in `src/mail.ts`. `AgentMailMailer` posts to `https://api.agentmail.to/v0/inboxes/{inbox_id}/messages/send`. `FixedAddressMailer` and `deliverToFixedAddress` refuse any recipient other than `TEST_EMAIL_TO`, so a later provider still cannot mail an address taken from the call. Swap the provider by writing another `Mailer` and returning it from `createMailer`.

## Deploy

Do this from a machine that is already logged in to the Cloudflare account (`wrangler login`). This does not add a custom domain.

```sh
pnpm install
pnpm --filter @two-hats/call exec wrangler deploy
```

The command prints the workers.dev host. The voice endpoint is:

```text
https://<that-host>/voice
```

Set the secrets above before the first real call, or set them and deploy again. `wrangler secret put` publishes a new version on its own.

## Point the Twilio number at it

1. Open the Twilio console, then Phone Numbers, then Manage, then Active numbers, and choose the Two Hats number.
2. Under Voice configuration, find "A call comes in".
3. Choose Webhook, HTTP POST, and paste the voice URL, including `/voice`.
4. Save.

Twilio signs that exact URL. The Gather callback is the same path with `?step=heard`, and the Worker checks the signature on that request too. Leave the URL as the public workers.dev URL the deploy printed. A proxy that rewrites the host or the path will fail the signature check, which is what we want.

Local `pnpm --filter @two-hats/call dev` answers on your machine only. Twilio cannot reach it unless you put a tunnel in front of it. The number should point at the deployed `/voice` URL.

## Tests

```sh
pnpm test:call
pnpm --filter @two-hats/call typecheck
```

The tests cover signature validation, the TwiML the caller hears, the DRIVER prompt, the ESV passage lookup, and the rule that mail goes only to `TEST_EMAIL_TO`.
