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

`POST /voice` is unchanged. It is the rollback path. Point the Twilio number back at `/voice` and the one-turn DRIVER call returns.

## The live assistant

`POST /agent` is a second voice webhook on the same Worker. It checks `X-Twilio-Signature` the same way `/voice` does.

1. The caller hears a greeting in the same voice as the rest of the call, ending with: "Press 1 for a report, press 2 to leave a longer message, or just ask."
2. Press 1 for an emailed report (the same `/voice` DRIVER path as today). Press 2 records a longer message, up to ten minutes, finished with pound or a hang-up. The recording is saved right away, with a reference on the Lead tab (leader only). If `DEEPGRAM_API_KEY` is set, the audio is sent to Deepgram nova-3 in the background (pre-recorded, about $0.0043 per minute as of November 2026), including messages longer than two minutes. If that key is missing or Deepgram fails, Twilio transcribes recordings between 2 and 120 seconds (US Programmable Voice transcription, $0.05 per minute as of October 2026). If a transcript is not ready, Lead shows "Long message, transcript not ready." Prayer needs stay on that leader view. Usage is counted on Activity as "Long message," with no transcript.
3. No key, a timeout, or any other speech connects the call to Twilio ConversationRelay at `wss://<host>/relay/<CallSid>`. A Durable Object (`CallSession`) holds that call. Text tokens stream back as the model writes them. If he talks over the reply, the object keeps only the words he had already heard. Time to the first token is logged as `agent_first_token` with a millisecond count and the provider name. The token text is not logged.
4. Simple lookups use Anthropic `claude-haiku-5-5` (set `AGENT_FAST_MODEL` to change it). If the first token is not back in about one second, or the fast call fails, the turn falls back to `claude-sonnet-5-5` (set `AGENT_MODEL` to change it). Theology and Bible study questions stay on Sonnet. Both use effort `low`. If `LLM_PROVIDER=openai` and `OPENAI_API_KEY` is set, the call uses the same OpenAI fallback as the DRIVER plan, with `store: false`. If that key is missing, the call stays on Anthropic when its key is present, instead of failing. When the call connects, this week's calendar and the service times are loaded so those answers can be spoken without another lookup. If a lookup is still going after about 1.5 seconds with no answer ready, a short line like "Let me pull that up." is spoken. Quick answers, such as the calendar, service times, a directory lookup, or small talk, are spoken directly. Teaching questions are answered live from `search_teaching`, then the line offers to email a fuller outline. A request for a Bible study outline is still emailed. Prompt caching is set on the system prompt and the tool list.

The assistant is for Providence's pastors. It says it is an AI assistant, not a counselor. Danger goes to 911 and 988. Suspicion of abuse of a minor gets a mandatory-reporting line and a push back to the elders. Quoted Scripture is supposed to be the ESV, and a reference is used when the wording is not certain. The spoken form of bivocational is "Bye-vocational". The words "Sovereign Grace" are not spoken. Worker logs stay event names only. When the socket has been idle, the object writes one row to `twohats.call_logs` (channel `call_it_in`, status `draft`, no transcript) and then deletes its copy of the conversation.

### Exam practice (voice only)

A man on the team list can say "practice my exam question." `exam_question` reads his path week (the pastor's setting, else his first week not marked done) and returns that week's theology question with the five-move outline from the lesson. The model asks the question, listens, gives two or three sentences of feedback, and calls `save_exam_attempt`, which upserts `twohats.study_marks` key `oral:<week>` (private, `shared` false) for his own church and person only. The questions are generated from the web curriculum by `node call/scripts/exam-questions.mjs`; a test fails if they drift. These two tools are not in the text or Web Bot tool lists.

### Tools

The tools sit behind `PastoralData` in `src/agent/data.ts`. `SupabasePastoralData` is the live source. `SamplePastoralData` is the fake Grace Fellowship church. The fallback uses the sample only when Supabase is not configured, or when the table or RPC is missing. An empty result from a live directory is a real empty result.

| Tool | Who can use it | What it reads |
| --- | --- | --- |
| `search_teaching` | any caller | Allowlisted RPCs only: `search_library_text` and `semantic_search` (Prep King library) plus `match_sermon_units` after a Voyage `voyage-3.5` query embedding. If nothing matches, a standard doctrine question is still answered live from the model's knowledge, without naming a source that was not retrieved. A Bible study outline is still emailed. |
| `lookup_person` | allowlisted caller, and the PIN when one is set | `twohats.people` and `twohats.households` |
| `meeting_prep` | same | family, birthdays, anniversaries, kids, roles, last contact, next follow-up |
| `team_prayer_needs` | same | `people.prayer_need`, or the sample week's shareable needs |
| `driver_plan` | allowlisted caller, no PIN | `driver.ts`, emailed only to `TEST_EMAIL_TO` |
| `send_summary` | allowlisted caller, and the PIN when one is set | AgentMail, to the email on that caller's row and no other address |

A number that is not on `twohats.agent_callers` gets `search_teaching` only. When `pin_hash` is set, person tools wait for a 4-digit PIN keyed on the keypad. The digits are checked in the Worker and are not given to the model. The hash format is `pbkdf2-sha256$iterations$salt$hash`, from `hashPin` in `src/agent/pin.ts`. Leave `pin_hash` null to skip the PIN. Do not commit a PIN or a hash.

Phone numbers for real callers are inserted in the database, not in this repo. The demo seed only links the fake 555 numbers already on `twohats.people`. Until `SUPABASE_URL` and `SUPABASE_AGENT_KEY` are set, or if `agent_callers` is not in the API yet, the sample 555 numbers are the allowlist so the demo still runs. Once the table answers and a number is not on it, that caller is public-only even if the number is one of the sample phones.

### Migration

`supabase/migrations/20261123000100_agent.sql` adds `twohats.households`, a few nullable columns on `twohats.people` (birthday, last contact, next follow-up, prayer need, household), and `twohats.agent_callers`. Households are leader-only under RLS. `agent_callers` is service role only, because it holds phone numbers and PIN hashes. Apply it in the Supabase SQL editor for project `twbunmbzyqcqzgffdrib`. This repo does not apply it for you.

```sql
insert into twohats.agent_callers (church_id, phone, person_id, email)
values ('<church uuid>', '<E.164 phone>', '<person uuid>', '<email on file>');
```

## Secrets

Copy `call/.dev.vars.example` to `call/.dev.vars` for local dev. That file is gitignored. Production values are Worker secrets, set from the repo root:

```sh
pnpm --filter @two-hats/call exec wrangler secret put TWILIO_AUTH_TOKEN
pnpm --filter @two-hats/call exec wrangler secret put ANTHROPIC_API_KEY
pnpm --filter @two-hats/call exec wrangler secret put AGENTMAIL_API_KEY
pnpm --filter @two-hats/call exec wrangler secret put AGENTMAIL_INBOX_ID
pnpm --filter @two-hats/call exec wrangler secret put TEST_EMAIL_TO
pnpm --filter @two-hats/call exec wrangler secret put ESV_API_KEY
pnpm --filter @two-hats/call exec wrangler secret put SUPABASE_URL
pnpm --filter @two-hats/call exec wrangler secret put SUPABASE_AGENT_KEY
pnpm --filter @two-hats/call exec wrangler secret put VOYAGE_API_KEY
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
| `AGENT_MODEL` | no | Live assistant only, for theology and as the fallback. Default `claude-sonnet-5-5`. The DRIVER plan still uses `ANTHROPIC_MODEL`. |
| `AGENT_FAST_MODEL` | no | Fast model for simple live lookups. Default `claude-haiku-5-5`. Falls back to `AGENT_MODEL` after about one second. |
| `SUPABASE_URL` | no, for live data | PostgREST origin, `https://<project-ref>.supabase.co`. |
| `SUPABASE_AGENT_KEY` | no, for live data | Server key for `twohats` reads and the public search RPCs. Not the anon key. |
| `SERMON_SEARCH_RPC` | no | Default `bot_search_sermons`, the RPC ProvBot's `chat` function calls after it embeds the question. |
| `BOOK_SEARCH_RPC` | no | Default `book_semantic_search_text`. |
| `VOYAGE_API_KEY` | no, for sermon units | Same embedding as ProvBot: `voyage-3.5`, 1024 dimensions, `input_type` `query`. Used for `match_sermon_units`. Library search embeds in the database and still runs without this key. |
| `AGENT_CHURCH_ID` | no | Church id written on `call_logs` for a caller who is not on the allowlist. |

`wrangler secret put` reads the value from your terminal. Do not paste it into the repo, a commit, or a chat.

The greeting still plays with only `TWILIO_AUTH_TOKEN` set. The plan step needs a model key, both AgentMail values, and `TEST_EMAIL_TO`. If those are missing, the caller is told the written plan cannot be sent yet, and a crisis line is still spoken when the words call for it.

## Which model

Anthropic is the default because the pastors already work in Claude. The request uses `claude-sonnet-5-5` at medium effort, which is the current Sonnet model and does not send a temperature (that model rejects sampling parameters). The Messages API version header is `anthropic-version: 2026-10-21`.

OpenAI is the fallback when its key is present. The request uses `gpt-5.6-terra` on chat completions with `store: false`, so the pastoral text is not kept for distillation or evals. Set `LLM_PROVIDER=openai` when both keys are present and you want that path. If `LLM_PROVIDER=openai` is set and the OpenAI key is missing, the call uses Anthropic instead of crashing. Either model id can be replaced with the matching `*_MODEL` secret, without a code change.

The live assistant uses the same provider choice and the same version header. Its Anthropic request sets `output_config.effort` to `low` and `stream` to true, and marks the system prompt and tool list for prompt caching. Simple turns use `AGENT_FAST_MODEL` (default `claude-haiku-5-5`) with a one-second first-token deadline, then fall back to `AGENT_MODEL` (default `claude-sonnet-5-5`). Teaching turns use Sonnet from the start.

## Email

Sending goes through the `Mailer` interface in `src/mail.ts`. `AgentMailMailer` posts to `https://api.agentmail.to/v0/inboxes/{inbox_id}/messages/send`. `FixedAddressMailer` and `deliverToFixedAddress` refuse any recipient other than `TEST_EMAIL_TO`, so a DRIVER plan still cannot mail an address taken from the call. Swap the provider by writing another `Mailer` and returning it from `createMailer`.

`send_summary` is the exception. It uses `createCallerMailer` and `sendCallerNote`, and the only address it will send to is the email already stored on the caller row. A different address in the tool arguments is ignored.

## Deploy

Do this from a machine that is already logged in to the Cloudflare account (`wrangler login`). This does not add a custom domain.

```sh
pnpm install
pnpm --filter @two-hats/call exec wrangler deploy
```

The command prints the workers.dev host. The two voice endpoints are:

```text
https://<that-host>/voice
https://<that-host>/agent
```

The Durable Object binding `CALL_SESSION` is in `wrangler.jsonc`. The first deploy that includes it creates the `v1-call-session` migration. Set the secrets above before the first real call, or set them and deploy again. `wrangler secret put` publishes a new version on its own.

## Point the Twilio number at /voice

Leave the number here if you want the one-turn DRIVER call, or to roll back from `/agent`.

1. Open the Twilio console, then Phone Numbers, then Manage, then Active numbers, and choose the Two Hats number.
2. Under Voice configuration, find "A call comes in".
3. Choose Webhook, HTTP POST, and paste the voice URL, including `/voice`.
4. Save.

Twilio signs that exact URL. The Gather callback is the same path with `?step=heard`, and the Worker checks the signature on that request too. Leave the URL as the public workers.dev URL the deploy printed. A proxy that rewrites the host or the path will fail the signature check, which is what we want.

Local `pnpm --filter @two-hats/call dev` answers on your machine only. Twilio cannot reach it unless you put a tunnel in front of it.

## Point a number at /agent

ConversationRelay will not connect until the account has accepted Twilio's AI terms. In the Twilio Console, open the ConversationRelay onboarding guide and accept the Predictive and Generative AI/ML Features Addendum. That agreement covers ConversationRelay. This repo does not change any Twilio setting for you.

1. Deploy the Worker and copy the host it prints.
2. Open Twilio Console, then Phone Numbers, then Manage, then Active numbers, and choose the number that should reach the assistant. Use a different number if the current one should stay on `/voice`.
3. Under Voice configuration, find "A call comes in".
4. Choose Webhook, HTTP POST, and paste `https://<that-host>/agent`.
5. Save.

Twilio signs `POST /agent` and the gather callback `POST /agent?step=menu`. It also signs the WebSocket handshake to `wss://<that-host>/relay/<CallSid>`. The Worker checks all three. Press 1 on the menu is a redirect to `/voice` on the same host, so that path has to stay deployed.

To roll back, set "A call comes in" back to `https://<that-host>/voice` and save. `/voice` itself does not need a code change.

## Judge demo line

With `DEMO_LINE` set to `"on"` (wrangler.jsonc), any number that is not on `twohats.agent_callers`
gets the demo: Demo Community Church, a made-up church. Team callers are unchanged.

- Calendar, Sunday info, directory, prayer list, team and exam questions are static, made-up data in
  `src/agent/demo.ts`. A demo caller never reads Providence people, notes, inbox or prayer data.
- Theology answers use the same public teaching search as everyone else.
- Press 1 or "email me a report": the bot asks for an email (or takes one from a text) and sends it
  through AgentMail with a "[Two Hats demo]" subject.
- Press 2: the message is filed to the demo church's Lead tab under "Demo line caller".
- Caps (DemoGate Durable Object, one per Chicago day): 5 minute calls with a spoken wrap-up and a
  Twilio TimeLimit backstop, 3 calls / 20 texts / 5 emails per number, 60 call minutes / 300 texts /
  100 emails in all. Override with the `DEMO_*` vars in `env.ts`. Usage is logged as `demo_usage`.
- Turn it off: set `DEMO_LINE` to `"off"` and deploy. Unknown numbers go back to the public ProvBot answers.
- Self-test: `POST /demo-test` with `Authorization: Bearer $DEMO_TEST_TOKEN` (ops: numbers, call,
  call_result, sms, inbox, sms_dry, route_check, stats). It is off unless that secret is set; delete
  the secret after testing.

## Tests

```sh
pnpm test:call
pnpm --filter @two-hats/call typecheck
```

The tests cover signature validation, the TwiML the caller hears, the DRIVER prompt, the ESV passage lookup, the rule that a DRIVER plan goes only to `TEST_EMAIL_TO`, the `/agent` menu, the tool gates, and the streamed reply.

### Web Bot (Nov 27)

`POST /webchat` answers the Web Bot on each man's home page. It keeps up to 40 turns of 8,000 characters each, asks for up to 4,000 output tokens, and allows six tool rounds, so a Bible study or church-admin conversation can run long. Cost guards sit on the dashboard worker: 60 questions per man per hour, 150 per man per day, and 800 per church per day.

`leader_handbook` is a Web Bot-only tool for Providence. It reads the PCC Leader Handbook from the `CHURCH_DOCS` KV namespace (key `handbook:<church id>`), with phones and private emails stripped before upload. The handbook is never in this repo, never offered to the demo church, and not on the phone line or texts. To refresh it, strip contact details and run `npx wrangler kv key put "handbook:<church id>" --path <file> --namespace-id d6891732c0c648308c33dec26a06a595 --remote`, then delete the local copy.
