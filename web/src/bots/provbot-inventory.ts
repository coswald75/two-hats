// Read-only inventory from ProvBot's access dashboard handoff (Nov 23, 2026).
// Counts, table names and column names only. No row contents, emails or secrets.
import type { Inventory } from "./permissions";

/* Inventory snapshot for the ProvBot access dashboard.
   Built 2026-11-23 10:28 AM CST from a read-only catalog of project twbunmbzyqcqzgffdrib.
   Row counts are live counts or catalog estimates as noted. No row contents, emails, or secrets. */
export const PROVBOT_INVENTORY: Inventory = {
  generatedAt: "2026-11-23 10:28 AM CST",
  timezone: "America/Chicago",
  projectId: "twbunmbzyqcqzgffdrib",
  projectName: "coswald75's Project",
  church: "Providence Community Church",
  chatFunction: { name: "chat", version: 24 },
  counts: {
    publicTables: 63,
    publicViews: 11,
    schedulerTables: 6,
    twohatsTables: 13,
    twohatsViews: 2,
    pastoralragTables: 4,
    storageBuckets: 1,
    storageObjects: 0,
    edgeFunctions: 18,
    authUsers: 10
  },
  advisories: [
    "Four empty tables in the pastoralrag schema have Row Level Security turned off (sermons, units, citations, bt_moves). They are not used by ProvBot. Enabling RLS should be a separate, approved change."
  ],
  groups: [
    {
      id: "faq",
      title: "Church FAQ answers",
      blurb: "What the chat reads when a visitor asks about the church. Sourced from public.faq_content via the get_faq tool. Currently 13 published answers.",
      owner: "ProvBot",
      items: [
        {
          id: "table:faq_content",
          label: "faq_content (whole table)",
          kind: "table",
          resource: "public.faq_content",
          rows: 13,
          rls: true,
          current: "read",
          currentNote: "chat selects title, body, ordered by slug",
          level: "public",
          columns: "id, slug, title, body, updated_at",
          sensitive: [{ id: "faq_content.body", label: "Answer body", current: true, note: "Full FAQ text is sent to the model." }]
        },
        { id: "faq:accessibility", label: "Accessibility & Parking", kind: "faq-item", resource: "slug:accessibility", rows: 1, current: "read", level: "public" },
        { id: "faq:announcements", label: "This Week's Announcements & Events", kind: "faq-item", resource: "slug:announcements", rows: 1, current: "read", level: "public" },
        { id: "faq:community-groups", label: "Community Groups", kind: "faq-item", resource: "slug:community-groups", rows: 1, current: "read", level: "public" },
        { id: "faq:contact", label: "Contact Us", kind: "faq-item", resource: "slug:contact", rows: 1, current: "read", level: "public" },
        { id: "faq:giving", label: "Giving", kind: "faq-item", resource: "slug:giving", rows: 1, current: "read", level: "public" },
        { id: "faq:kids-ministry", label: "Children & Ministries", kind: "faq-item", resource: "slug:kids-ministry", rows: 1, current: "read", level: "public" },
        { id: "faq:leadership", label: "Church Leadership", kind: "faq-item", resource: "slug:leadership", rows: 1, current: "read", level: "public" },
        { id: "faq:location", label: "Location", kind: "faq-item", resource: "slug:location", rows: 1, current: "read", level: "public" },
        { id: "faq:mens-ministry", label: "Men's Ministry", kind: "faq-item", resource: "slug:mens-ministry", rows: 1, current: "read", level: "public" },
        { id: "faq:service-times", label: "Service Times", kind: "faq-item", resource: "slug:service-times", rows: 1, current: "read", level: "public" },
        { id: "faq:visiting-first-time", label: "Planning Your First Visit", kind: "faq-item", resource: "slug:visiting-first-time", rows: 1, current: "read", level: "public" },
        { id: "faq:what-to-expect", label: "What to Expect", kind: "faq-item", resource: "slug:what-to-expect", rows: 1, current: "read", level: "public" },
        { id: "faq:what-we-believe", label: "What We Believe", kind: "faq-item", resource: "slug:what-we-believe", rows: 1, current: "read", level: "public" }
      ]
    },
    {
      id: "topics",
      title: "Felt-need teaching pages",
      blurb: "bot_topics holds cached pages the chat fetches for deeper pastoral topics (get_topic). 9 rows live, even though catalog stats still showed 0.",
      owner: "ProvBot",
      items: [
        {
          id: "table:bot_topics",
          label: "bot_topics (whole table)",
          kind: "table",
          resource: "public.bot_topics",
          rows: 9,
          rls: true,
          current: "readwrite",
          currentNote: "Reads title, url, body, fetched_at. May refresh body and fetched_at from the source URL.",
          level: "public",
          columns: "slug, title, url, body, fetched_at"
        },
        { id: "topic:anxiety", label: "Anxiety, Fear & Worry", kind: "topic-item", resource: "slug:anxiety", rows: 1, current: "read", level: "public" },
        { id: "topic:community", label: "Community & Belonging", kind: "topic-item", resource: "slug:community", rows: 1, current: "read", level: "public" },
        { id: "topic:envy", label: "Envy & Comparison", kind: "topic-item", resource: "slug:envy", rows: 1, current: "read", level: "public" },
        { id: "topic:forgiveness", label: "Forgiveness", kind: "topic-item", resource: "slug:forgiveness", rows: 1, current: "read", level: "public" },
        { id: "topic:generosity", label: "Generosity & Money", kind: "topic-item", resource: "slug:generosity", rows: 1, current: "read", level: "public" },
        { id: "topic:marriage", label: "Marriage", kind: "topic-item", resource: "slug:marriage", rows: 1, current: "read", level: "public" },
        { id: "topic:parenting", label: "Parenting", kind: "topic-item", resource: "slug:parenting", rows: 1, current: "read", level: "public" },
        { id: "topic:prayer", label: "Prayer", kind: "topic-item", resource: "slug:prayer", rows: 1, current: "read", level: "public" },
        { id: "topic:suffering", label: "Suffering & Hardship", kind: "topic-item", resource: "slug:suffering", rows: 1, current: "read", level: "public" }
      ]
    },
    {
      id: "sermons",
      title: "Sermon corpus",
      blurb: "The chat never queries these tables directly. It calls two security-definer RPCs, which search published Providence sermons plus a few classic public-domain voices.",
      owner: "ProvBot (via RPC)",
      items: [
        {
          id: "rpc:bot_search_sermons",
          label: "bot_search_sermons()",
          kind: "rpc",
          resource: "public.bot_search_sermons",
          current: "read",
          currentNote: "search_resources tool. Uses Voyage embeddings, then this RPC.",
          level: "public"
        },
        {
          id: "rpc:bot_recent_sermons",
          label: "bot_recent_sermons()",
          kind: "rpc",
          resource: "public.bot_recent_sermons",
          current: "read",
          currentNote: "recent_sermons tool. Returns title, date, series, slug for Providence sermons, newest first.",
          level: "public"
        },
        {
          id: "corpus:providence-sermons",
          label: "Providence sermons (published metadata + excerpts)",
          kind: "corpus",
          resource: "public.sermons + public.units + public.preachers + public.churches",
          rows: 2001,
          current: "read",
          currentNote: "RPC filters to church slug providence-community-church, skips unlisted, returns title/date/slug and a 320-character excerpt. Shared corpus has 2,001 sermons and 72,944 units across all churches; only Providence rows are searched.",
          level: "public",
          sensitive: [
            { id: "sermons.metadata", label: "Title, date, series, slug", current: true },
            { id: "units.excerpt", label: "Unit summary / 320-char excerpt", current: true },
            { id: "sermons.raw_transcript", label: "Full raw transcript", current: false, note: "Not returned by the RPC." },
            { id: "churches.upload_token", label: "Church upload token and ingest config", current: false }
          ]
        },
        {
          id: "corpus:historical",
          label: "Classic voices in sermons (Spurgeon, Watson, Morgan)",
          kind: "corpus",
          resource: "public.sermons / public.units (historical preachers)",
          current: "read",
          currentNote: "bot_search_sermons may add up to 2 historical hits, labeled separately from Providence teaching.",
          level: "public"
        },
        {
          id: "table:reference_units",
          label: "reference_units (A. W. Pink)",
          kind: "table",
          resource: "public.reference_units",
          rows: 99368,
          rls: true,
          current: "read",
          currentNote: "Only rows where work = 'Pink' are searched; short snippets returned.",
          level: "public",
          columns: "id, work, subject, content, attribution, source_ref, meta, embedding, created_at"
        }
      ]
    },
    {
      id: "meetings",
      title: "Meeting requests",
      blurb: "The chat can show open slots and email a meeting request to the church. It never books the slot itself.",
      owner: "ProvBot",
      items: [
        {
          id: "table:availability_slots",
          label: "availability_slots",
          kind: "table",
          resource: "public.availability_slots",
          rows: 53,
          rls: true,
          current: "read",
          currentNote: "Read to offer open times. Columns: starts_at, ends_at, slot_type, status.",
          level: "public",
          columns: "id, starts_at, ends_at, slot_type, status, created_at"
        },
        {
          id: "table:appointment_requests",
          label: "appointment_requests",
          kind: "table",
          resource: "public.appointment_requests",
          rows: 0,
          rls: true,
          current: "write",
          currentNote: "Inserts a row when a visitor requests a meeting.",
          level: "leaders",
          columns: "id, slot_id, requester_name, requester_email, requester_phone, topic, status, created_at",
          sensitive: [
            { id: "appointment_requests.requester_name", label: "Requester name", current: true },
            { id: "appointment_requests.requester_email", label: "Requester email", current: true },
            { id: "appointment_requests.requester_phone", label: "Requester phone", current: true },
            { id: "appointment_requests.topic", label: "Requested topic", current: true }
          ]
        },
        {
          id: "api:resend-meetings",
          label: "Resend: meeting-request email",
          kind: "api",
          resource: "https://api.resend.com/emails",
          current: "write",
          currentNote: "Sends the request to the church. Env: RESEND_API_KEY, RESEND_MEETING_FROM.",
          level: "public"
        }
      ]
    },
    {
      id: "logs",
      title: "Conversation logs & rate limits",
      blurb: "Written on every successful turn. Message content and IP hashes are personal data: keep these leaders-only if you later wire this page up.",
      owner: "ProvBot",
      items: [
        {
          id: "table:chat_sessions",
          label: "chat_sessions",
          kind: "table",
          resource: "public.chat_sessions",
          rows: 52,
          rls: true,
          current: "write",
          currentNote: "Upserts id and ip_hash at the end of a turn.",
          level: "leaders",
          columns: "id, ip_hash, input_tokens, output_tokens, started_at",
          sensitive: [{ id: "chat_sessions.ip_hash", label: "IP hash", current: true }]
        },
        {
          id: "table:chat_messages",
          label: "chat_messages",
          kind: "table",
          resource: "public.chat_messages",
          rows: 176,
          rls: true,
          current: "readwrite",
          currentNote: "Reads prior turns for history; inserts the new user and assistant messages (content capped at 4,000 characters).",
          level: "leaders",
          columns: "id, session_id, role, content, created_at",
          sensitive: [{ id: "chat_messages.content", label: "Message content", current: true, note: "Visitor and assistant text. Never export this from the dashboard." }]
        },
        {
          id: "table:chat_rate_events",
          label: "chat_rate_events",
          kind: "table",
          resource: "public.chat_rate_events",
          rows: 2,
          rls: true,
          current: "write",
          currentNote: "Written only through the chat_rate_hit() RPC (per-IP and global caps).",
          level: "leaders",
          columns: "id, ip_hash, session_id, kind, created_at",
          sensitive: [{ id: "chat_rate_events.ip_hash", label: "IP hash", current: true }]
        },
        {
          id: "rpc:chat_rate_hit",
          label: "chat_rate_hit()",
          kind: "rpc",
          resource: "public.chat_rate_hit",
          current: "write",
          currentNote: "Inserts a rate-limit event and returns hour/day/global/session counts.",
          level: "leaders"
        }
      ]
    },
    {
      id: "apis",
      title: "External services the chat uses",
      blurb: "Keys live only as edge-function secrets. This page does not show or store them.",
      owner: "ProvBot",
      items: [
        {
          id: "api:anthropic",
          label: "Anthropic Messages API (claude-haiku-4-5)",
          kind: "api",
          resource: "https://api.anthropic.com/v1/messages",
          current: "readwrite",
          currentNote: "Generates the reply. Env: ANTHROPIC_API_KEY.",
          level: "public"
        },
        {
          id: "api:voyage",
          label: "Voyage AI embeddings (voyage-3.5, 1024-dim)",
          kind: "api",
          resource: "https://api.voyageai.com/v1/embeddings",
          current: "read",
          currentNote: "Embeds the visitor's search query before bot_search_sermons. Env: VOYAGE_API_KEY.",
          level: "public"
        },
        {
          id: "api:topic-fetch",
          label: "Fetch topic page URLs",
          kind: "api",
          resource: "outbound HTTP to bot_topics.url",
          current: "read",
          currentNote: "Refreshes a cached topic body when it is missing or stale.",
          level: "public"
        },
        {
          id: "api:sermonsteward-links",
          label: "Sermon Steward sermon links (citation only)",
          kind: "api",
          resource: "https://sermonsteward.com/ProvidenceLenexa/sermons/{slug}.html",
          current: "read",
          currentNote: "The chat includes these public links in replies. It does not scrape the pages.",
          level: "public"
        }
      ]
    },
    {
      id: "provbot-related",
      title: "Related ProvBot pieces (not used by chat today)",
      blurb: "These belong to the same assistant, but the chat function does not read or write them.",
      owner: "ProvBot-related",
      items: [
        {
          id: "table:chat_feedback",
          label: "chat_feedback",
          kind: "table",
          resource: "public.chat_feedback",
          rows: 0,
          rls: true,
          current: "none",
          currentNote: "Written by the record-feedback edge function, not by chat.",
          level: "leaders",
          columns: "id, session_id, feedback, path, created_at"
        },
        {
          id: "fn:record-feedback",
          label: "Edge function: record-feedback",
          kind: "function",
          resource: "record-feedback",
          current: "none",
          currentNote: "Separate function. Not controlled by chat.",
          level: "leaders"
        },
        {
          id: "rpc:chat_usage",
          label: "chat_usage()",
          kind: "rpc",
          resource: "public.chat_usage",
          current: "none",
          currentNote: "Exists in the database. The current chat function does not call it (it uses chat_rate_hit instead).",
          level: "leaders"
        },
        {
          id: "rpc:sgkc_bot_book_slot",
          label: "sgkc_bot_book_slot()",
          kind: "rpc",
          resource: "public.sgkc_bot_book_slot",
          current: "none",
          currentNote: "Legacy helper. Current chat inserts appointment_requests itself and never books a slot.",
          level: "leaders"
        }
      ]
    },
    {
      id: "shared-functions",
      title: "Other edge functions on this project",
      blurb: "They share the Supabase project with ProvBot. ministry-interest, duty-delight, and worksheet-share do not use any database tables: they only email through Resend.",
      owner: "Shared project: not ProvBot",
      items: [
        { id: "fn:ministry-interest", label: "ministry-interest (v4)", kind: "function", resource: "ministry-interest", current: "none", level: "members", currentNote: "Emails ministry-interest submissions. No tables." },
        { id: "fn:duty-delight", label: "duty-delight (v5)", kind: "function", resource: "duty-delight", current: "none", level: "leaders", currentNote: "Emails a completed worksheet. Stores nothing." },
        { id: "fn:worksheet-share", label: "worksheet-share (v4)", kind: "function", resource: "worksheet-share", current: "none", level: "leaders", currentNote: "Emails a completed worksheet. Stores nothing." },
        { id: "fn:guest-connect", label: "guest-connect (v4)", kind: "function", resource: "guest-connect", current: "none", level: "public", currentNote: "Writes guest_connections." },
        { id: "fn:scheduler-api", label: "scheduler-api (v6)", kind: "function", resource: "scheduler-api", current: "none", level: "leaders", currentNote: "Volunteer scheduler API." },
        { id: "fn:self-sabotage", label: "self-sabotage (v6)", kind: "function", resource: "self-sabotage", current: "none", level: "leaders" },
        { id: "fn:bible-exam", label: "bible-exam (v6)", kind: "function", resource: "bible-exam", current: "none", level: "leaders" },
        { id: "fn:corpus-query", label: "corpus-query (v7)", kind: "function", resource: "corpus-query", current: "none", level: "leaders" },
        { id: "fn:suffering-sheets", label: "suffering-sheets (v4)", kind: "function", resource: "suffering-sheets", current: "none", level: "leaders" },
        { id: "fn:sermon-suggest", label: "sermon-suggest (v4)", kind: "function", resource: "sermon-suggest", current: "none", level: "public" },
        { id: "fn:preflight-check", label: "preflight-check (v10)", kind: "function", resource: "preflight-check", current: "none", level: "leaders" },
        { id: "fn:onboarding-notify", label: "onboarding-notify (v4)", kind: "function", resource: "onboarding-notify", current: "none", level: "leaders" },
        { id: "fn:philosophy-of-change", label: "philosophy-of-change (v4)", kind: "function", resource: "philosophy-of-change", current: "none", level: "leaders" },
        { id: "fn:marriage-intake", label: "marriage-intake (v4)", kind: "function", resource: "marriage-intake", current: "none", level: "leaders" },
        { id: "fn:sermon-chat", label: "sermon-chat (v3)", kind: "function", resource: "sermon-chat", current: "none", level: "public" },
        { id: "fn:commonplace-chat", label: "commonplace-chat (v4)", kind: "function", resource: "commonplace-chat", current: "none", level: "leaders" }
      ]
    },
    {
      id: "church-forms",
      title: "Church website form tables",
      blurb: "Used by the church site (and guest-connect), not by the ProvBot chat function. Several hold visitor names and emails: shown as counts and column names only.",
      owner: "Church website: not ProvBot",
      items: [
        { id: "table:guest_connections", label: "guest_connections", kind: "table", resource: "public.guest_connections", rows: 5, rls: true, current: "none", level: "leaders", columns: "id, created_at, name, email, wants_info, prayer_request, source", currentNote: "Connect-card submissions. Written by guest-connect.", sensitive: [{ id: "guest_connections.pii", label: "Name, email, prayer request", current: false }] },
        { id: "table:form_community_group", label: "form_community_group", kind: "table", resource: "public.form_community_group", rows: 0, rls: true, current: "none", level: "members", columns: "id, created_at, name, email, phone, area, zip, household, notes, routed_group, status, contacted_at", sensitive: [{ id: "form_community_group.pii", label: "Name, email, phone, notes", current: false }] },
        { id: "table:form_huddle_signup", label: "form_huddle_signup", kind: "table", resource: "public.form_huddle_signup", rows: 0, rls: true, current: "none", level: "members", columns: "id, created_at, name, email, phone, gender, area, days, times, notes, status, huddle_label", sensitive: [{ id: "form_huddle_signup.pii", label: "Name, email, phone, notes", current: false }] },
        { id: "table:form_huddle_checkin", label: "form_huddle_checkin", kind: "table", resource: "public.form_huddle_checkin", rows: 0, rls: true, current: "none", level: "members", columns: "id, created_at, name, huddle, going, frequency, helpful, helpful_comment, better, topics, wants_help" },
        { id: "table:form_child_dedication", label: "form_child_dedication", kind: "table", resource: "public.form_child_dedication", rows: 0, rls: true, current: "none", level: "leaders", columns: "id, created_at, service_year, parents, email, phone, membership, child_name, child_dob, notes, status", sensitive: [{ id: "form_child_dedication.pii", label: "Family name, email, phone, child name and DOB", current: false }] },
        { id: "table:form_potluck_events", label: "form_potluck_events", kind: "table", resource: "public.form_potluck_events", rows: 0, rls: true, current: "none", level: "members", columns: "id, created_at, slug, title, event_date, caps, is_open, coordinator_email" },
        { id: "table:form_potluck_signup", label: "form_potluck_signup", kind: "table", resource: "public.form_potluck_signup", rows: 0, rls: true, current: "none", level: "members", columns: "id, created_at, event_id, name, category, dish, serves, allergens" },
        { id: "table:form_sermon_eval", label: "form_sermon_eval", kind: "table", resource: "public.form_sermon_eval", rows: 6, rls: true, current: "none", level: "leaders", columns: "id, created_at, form, ratings, main_point, helped, stronger, unclear, emailed, is_test", currentNote: "Anonymous sermon listening feedback. No names or emails stored." },
        { id: "table:visit_clicks", label: "visit_clicks", kind: "table", resource: "public.visit_clicks", rows: 10, rls: true, current: "none", level: "public", columns: "id, created_at, action, location, path", currentNote: "Anonymous plan-a-visit click counter. No PII." },
        { id: "table:sermon_suggestions", label: "sermon_suggestions", kind: "table", resource: "public.sermon_suggestions", rows: 1, rls: true, current: "none", level: "leaders", columns: "id, created_at, sermon_id, sermon_slug, page_path, item_location, item_label, current_text, suggested_text, submitter_name, submitter_email, ip_hash, user_agent, status, reviewed_at, review_note", sensitive: [{ id: "sermon_suggestions.pii", label: "Submitter name, email, IP hash", current: false }] }
      ]
    },
    {
      id: "steward",
      title: "Sermon Steward and other corpus tables",
      blurb: "Shared project data for sermon pages, prep tools, and related products. ProvBot chat does not access these, except the Providence slice already listed under Sermon corpus.",
      owner: "Sermon Steward: not ProvBot",
      items: [
        { id: "table:churches", label: "churches", kind: "table", resource: "public.churches", rows: 69, rls: true, current: "none", level: "public", columns: "id, name, slug, domain, address, service_times, about_short, brand, upload_token, ingest_config, …", currentNote: "Chat only joins churches.slug inside bot_* RPCs. Direct table access is off.", sensitive: [{ id: "churches.upload_token", label: "upload_token, ingest_config, deploy_target", current: false }] },
        { id: "table:preachers", label: "preachers", kind: "table", resource: "public.preachers", rows: 160, rls: true, current: "none", level: "public", columns: "id, church_id, name, is_canonical, is_public, bio, auth_user_id, slug, publish_hold", currentNote: "Names are read only inside the sermon RPCs." },
        { id: "table:sermons", label: "sermons (full table)", kind: "table", resource: "public.sermons", rows: 2001, rls: true, current: "none", level: "public", columns: "id, preacher_id, title, date, slug, raw_transcript, abstract, is_public, unlisted, …", currentNote: "Direct access off. Published Providence metadata is covered under Sermon corpus.", sensitive: [{ id: "sermons.raw_transcript", label: "raw_transcript and processing fields", current: false }] },
        { id: "table:units", label: "units (full table)", kind: "table", resource: "public.units", rows: 72944, rls: true, current: "none", level: "public", columns: "id, sermon_id, unit_index, content, summary, key_claim, embedding, …" },
        { id: "table:citations", label: "citations", kind: "table", resource: "public.citations", rows: 45649, rls: true, current: "none", level: "public", columns: "id, unit_id, tier, reference, mode, function, supports_claim, created_at" },
        { id: "table:quotations", label: "quotations", kind: "table", resource: "public.quotations", rows: 9157, rls: true, current: "none", level: "public", columns: "id, unit_id, text, attribution, source, function, created_at" },
        { id: "table:bt_moves", label: "bt_moves", kind: "table", resource: "public.bt_moves", rows: 10025, rls: true, current: "none", level: "leaders", columns: "id, unit_id, type, source_text, target_text, pastor_framing, created_at" },
        { id: "table:sermon_artifacts", label: "sermon_artifacts", kind: "table", resource: "public.sermon_artifacts", rows: 6439, rls: true, current: "none", level: "public", columns: "id, sermon_id, artifact_type, body, status, generation_model, …" },
        { id: "table:hymns", label: "hymns", kind: "table", resource: "public.hymns", rows: 0, rls: true, current: "none", level: "public", columns: "id, source, book, number, author, meter, theme, scripture_anchor, title, full_text, embedding, …" },
        { id: "table:illustration_rewrites", label: "illustration_rewrites", kind: "table", resource: "public.illustration_rewrites", rows: 0, rls: true, current: "none", level: "leaders", columns: "unit_id, sermon_id, title, scripture, themes, body, author, created_at" },
        { id: "table:preacher_analysis", label: "preacher_analysis", kind: "table", resource: "public.preacher_analysis", rows: 0, rls: true, current: "none", level: "leaders", columns: "id, preacher_id, stats, exemplar_matches, hall_distinction, growth_areas, …" },
        { id: "table:fidelis_scores", label: "fidelis_scores", kind: "table", resource: "public.fidelis_scores", rows: 56, rls: true, current: "none", level: "leaders", columns: "id, sermon_id, church_id, preacher_id, sg_overall, mega_weighted, detail, …" },
        { id: "table:fidelis_preacher_summaries", label: "fidelis_preacher_summaries", kind: "table", resource: "public.fidelis_preacher_summaries", rows: 55, rls: true, current: "none", level: "leaders", columns: "preacher_id, church_id, sermon_count, summary_md, model, version, …" },
        { id: "table:prepking_library", label: "prepking_library", kind: "table", resource: "public.prepking_library", rows: 124481, rls: true, current: "none", level: "leaders", columns: "id, work, subject, content, attribution, source_ref, meta, embedding, created_at" },
        { id: "table:prepking_library_fts", label: "prepking_library_fts", kind: "table", resource: "public.prepking_library_fts", rows: 124481, rls: true, current: "none", level: "leaders", columns: "id, work, tsv" },
        { id: "table:prepking_journal_index", label: "prepking_journal_index", kind: "table", resource: "public.prepking_journal_index", rows: 938, rls: true, current: "none", level: "leaders", columns: "id, journal, title, authors, volume, issue, abstract, …" },
        { id: "table:sg_authors", label: "sg_authors", kind: "table", resource: "public.sg_authors", rows: 322, rls: true, current: "none", level: "public", columns: "slug, name, aliases, created_at" },
        { id: "table:sg_quotes", label: "sg_quotes", kind: "table", resource: "public.sg_quotes", rows: 1840, rls: true, current: "none", level: "public", columns: "id, quote_key, text, author, work, topics, …" },
        { id: "table:sg_quote_embeddings", label: "sg_quote_embeddings", kind: "table", resource: "public.sg_quote_embeddings", rows: 1840, rls: true, current: "none", level: "public", columns: "quote_id, model, embedding, created_at" },
        { id: "table:guildhall_preacher_affiliation", label: "guildhall_preacher_affiliation", kind: "table", resource: "public.guildhall_preacher_affiliation", rows: 14, rls: true, current: "none", level: "public", columns: "preacher_id, preacher_name, church_name, church_city, church_state, note, source, created_at" },
        { id: "table:guildhall_scripture_refs", label: "guildhall_scripture_refs", kind: "table", resource: "public.guildhall_scripture_refs", rows: 575, rls: true, current: "none", level: "public", columns: "id, sermon_id, book, chap_start, verse_start, ref_osis, …" },
        { id: "table:book_works", label: "book_works (BOOK corpus)", kind: "table", resource: "public.book_works", rows: 4, rls: true, current: "none", level: "leaders", columns: "id, slug, author, title, edition, source, license, word_count, chunk_count, created_at", currentNote: "Treatises, not sermons. Service-role only. Must not appear on public sermon pages." },
        { id: "table:book_chunks", label: "book_chunks", kind: "table", resource: "public.book_chunks", rows: 68, rls: true, current: "none", level: "leaders", columns: "id, work_id, chunk_index, section_label, text, title, abstract, …" },
        { id: "table:book_units", label: "book_units", kind: "table", resource: "public.book_units", rows: 2318, rls: true, current: "none", level: "leaders", columns: "id, chunk_id, work_id, content, summary, embedding, …" },
        { id: "table:private_study_chunks", label: "private_study_chunks", kind: "table", resource: "public.private_study_chunks", rows: 738, rls: true, current: "none", level: "leaders", columns: "id, source, author, title, content, embedding, personal_use, third_party, …", currentNote: "Private third-party study store. Must not be exposed to the chat, Prep King, or public sites." },
        { id: "table:booklet_selections", label: "booklet_selections", kind: "table", resource: "public.booklet_selections", rows: 44, rls: true, current: "none", level: "leaders", columns: "project, item_id, shard, decision, note, reviewer, updated_at" },
        { id: "table:onboarding_leads", label: "onboarding_leads", kind: "table", resource: "public.onboarding_leads", rows: 4, rls: true, current: "none", level: "leaders", columns: "id, email, name, church_name, organization, sermon_count, …", sensitive: [{ id: "onboarding_leads.pii", label: "Email, name, church name", current: false }] },
        { id: "table:self_serve_jobs", label: "self_serve_jobs", kind: "table", resource: "public.self_serve_jobs", rows: 6, rls: true, current: "none", level: "leaders", columns: "id, name, church_name, email, audio_key, status, …", sensitive: [{ id: "self_serve_jobs.pii", label: "Name, email, audio paths", current: false }] },
        { id: "table:preflight_usage", label: "preflight_usage", kind: "table", resource: "public.preflight_usage", rows: 1, rls: true, current: "none", level: "leaders", columns: "preacher_id, usage_date, count" },
        { id: "table:intake_forms", label: "intake_forms", kind: "table", resource: "public.intake_forms", rows: 7, rls: true, current: "none", level: "leaders", columns: "id, email, name, pass_hash, salt, answers, status, …", sensitive: [{ id: "intake_forms.pii", label: "Email, name, answers, password hash", current: false }] },
        { id: "table:exam_attempts", label: "exam_attempts", kind: "table", resource: "public.exam_attempts", rows: 7, rls: true, current: "none", level: "leaders", columns: "id, name, email, status, answers, score, access_token_hash, …", sensitive: [{ id: "exam_attempts.pii", label: "Name, email, answers, token hash", current: false }] },
        { id: "table:exam_login_tokens", label: "exam_login_tokens", kind: "table", resource: "public.exam_login_tokens", rows: 0, rls: true, current: "none", level: "leaders", columns: "id, email, kind, token_hash, ip, expires_at, used_at, created_at", sensitive: [{ id: "exam_login_tokens.secrets", label: "Email, token hash, IP", current: false }] },
        { id: "table:integrity_scores", label: "integrity_scores", kind: "table", resource: "public.integrity_scores", rows: 7, rls: true, current: "none", level: "leaders", columns: "id, email, name, test, overall, band, categories, created_at", sensitive: [{ id: "integrity_scores.pii", label: "Email, name, scores", current: false }] },
        { id: "table:integrity_login_tokens", label: "integrity_login_tokens", kind: "table", resource: "public.integrity_login_tokens", rows: 0, rls: true, current: "none", level: "leaders", columns: "id, email, kind, token_hash, ip, expires_at, used_at, created_at", sensitive: [{ id: "integrity_login_tokens.secrets", label: "Email, token hash, IP", current: false }] },
        { id: "table:mcp_tokens", label: "mcp_tokens", kind: "table", resource: "public.mcp_tokens", rows: 0, rls: true, current: "none", level: "leaders", columns: "id, token_hash, preacher_id, name, created_at, last_used_at, revoked_at, issued_by", currentNote: "SHA-256 hashes only. Raw tokens are not stored." },
        { id: "table:oauth_clients", label: "oauth_clients", kind: "table", resource: "public.oauth_clients", rows: 5, rls: true, current: "none", level: "leaders", columns: "id, client_id, client_secret_hash, client_name, redirect_uris, …" },
        { id: "table:oauth_authorization_codes", label: "oauth_authorization_codes", kind: "table", resource: "public.oauth_authorization_codes", rows: 0, rls: true, current: "none", level: "leaders", columns: "code_hash, client_id, preacher_id, redirect_uri, scope, …" },
        { id: "table:oauth_access_tokens", label: "oauth_access_tokens", kind: "table", resource: "public.oauth_access_tokens", rows: 4, rls: true, current: "none", level: "leaders", columns: "token_hash, client_id, preacher_id, scope, expires_at, refresh_token_hash, …" },
        { id: "table:oauth_login_states", label: "oauth_login_states", kind: "table", resource: "public.oauth_login_states", rows: 1, rls: true, current: "none", level: "leaders", columns: "state_hash, client_id, redirect_uri, scope, email, expires_at, …", sensitive: [{ id: "oauth_login_states.email", label: "Email on login state", current: false }] },
        { id: "table:qr_admins", label: "qr_admins", kind: "table", resource: "public.qr_admins", rows: 0, rls: true, current: "none", level: "leaders", columns: "user_id, created_at" },
        { id: "table:qr_curated_items", label: "qr_curated_items", kind: "table", resource: "public.qr_curated_items", rows: 0, rls: true, current: "none", level: "members", columns: "id, title, body, category, published_at, created_by, created_at" },
        { id: "table:qr_readings", label: "qr_readings", kind: "table", resource: "public.qr_readings", rows: 38, rls: true, current: "none", level: "members", columns: "id, user_id, title, body, parse_mode, position, total, source_kind, …" },
        { id: "table:qr_saved_passages", label: "qr_saved_passages", kind: "table", resource: "public.qr_saved_passages", rows: 0, rls: true, current: "none", level: "members", columns: "id, user_id, reading_id, ref, text, created_at" },
        { id: "table:qr_trivia", label: "qr_trivia", kind: "table", resource: "public.qr_trivia", rows: 0, rls: true, current: "none", level: "public", columns: "id, category, question, answer, created_at" }
      ]
    },
    {
      id: "views",
      title: "Public views",
      blurb: "Convenience views over the sermon corpus. Not queried by chat.",
      owner: "Sermon Steward: not ProvBot",
      items: [
        { id: "view:illustrations", label: "illustrations", kind: "view", resource: "public.illustrations", current: "none", level: "public" },
        { id: "view:preacher_profile_stats", label: "preacher_profile_stats", kind: "view", resource: "public.preacher_profile_stats", current: "none", level: "leaders" },
        { id: "view:sermon_cross_references", label: "sermon_cross_references", kind: "view", resource: "public.sermon_cross_references", current: "none", level: "public" },
        { id: "view:sermon_quotations", label: "sermon_quotations", kind: "view", resource: "public.sermon_quotations", current: "none", level: "public" },
        { id: "view:guildhall_sermons_v", label: "guildhall_sermons_v", kind: "view", resource: "public.guildhall_sermons_v", current: "none", level: "public" },
        { id: "view:guildhall_units_v", label: "guildhall_units_v", kind: "view", resource: "public.guildhall_units_v", current: "none", level: "public" },
        { id: "view:guildhall_quotes_v", label: "guildhall_quotes_v", kind: "view", resource: "public.guildhall_quotes_v", current: "none", level: "public" },
        { id: "view:guildhall_transcripts_v", label: "guildhall_transcripts_v", kind: "view", resource: "public.guildhall_transcripts_v", current: "none", level: "leaders", currentNote: "Includes raw_transcript." },
        { id: "view:guildhall_passage_v", label: "guildhall_passage_v", kind: "view", resource: "public.guildhall_passage_v", current: "none", level: "public" },
        { id: "view:applications", label: "applications", kind: "view", resource: "public.applications", current: "none", level: "leaders" },
        { id: "view:child_dedication_service_list", label: "child_dedication_service_list", kind: "view", resource: "public.child_dedication_service_list", current: "none", level: "leaders" }
      ]
    },
    {
      id: "scheduler",
      title: "Volunteer scheduler",
      blurb: "scheduler schema: people, roles, and Sunday assignments. 364 people rows include emails. Not used by ProvBot.",
      owner: "Scheduler: not ProvBot",
      items: [
        { id: "table:scheduler.ministries", label: "scheduler.ministries", kind: "table", resource: "scheduler.ministries", rows: 7, rls: true, current: "none", level: "leaders", columns: "id, name, sort_order, source, created_at" },
        { id: "table:scheduler.roles", label: "scheduler.roles", kind: "table", resource: "scheduler.roles", rows: 13, rls: true, current: "none", level: "leaders", columns: "id, ministry_id, name, needed_count, required, sort_order" },
        { id: "table:scheduler.people", label: "scheduler.people", kind: "table", resource: "scheduler.people", rows: 364, rls: true, current: "none", level: "leaders", columns: "id, pco_id, first_name, last_name, nickname, email, bc_person_id, source, is_free_text, created_at", sensitive: [{ id: "scheduler.people.pii", label: "Name, email, Planning Center id", current: false }] },
        { id: "table:scheduler.services", label: "scheduler.services", kind: "table", resource: "scheduler.services", rows: 17, rls: true, current: "none", level: "leaders", columns: "id, service_date, title, starts_at, ends_at, status, bc_schedule_entry_id, created_at" },
        { id: "table:scheduler.assignments", label: "scheduler.assignments", kind: "table", resource: "scheduler.assignments", rows: 412, rls: true, current: "none", level: "leaders", columns: "id, service_id, role_id, slot_index, person_id, status, bc_todo_id" },
        { id: "table:scheduler.config", label: "scheduler.config", kind: "table", resource: "scheduler.config", rows: 11, rls: true, current: "none", level: "leaders", columns: "key, value, updated_at" }
      ]
    },
    {
      id: "twohats",
      title: "Two Hats",
      blurb: "Pastoral care / team-follow-up schema. Includes people contact fields and pastoral notes. Not used by ProvBot. Storage bucket twohats-audio is private and empty.",
      owner: "Two Hats: not ProvBot",
      items: [
        { id: "table:twohats.churches", label: "twohats.churches", kind: "table", resource: "twohats.churches", rows: 1, rls: true, current: "none", level: "leaders", columns: "id, name, slug, timezone, created_at" },
        { id: "table:twohats.people", label: "twohats.people", kind: "table", resource: "twohats.people", rows: 5, rls: true, current: "none", level: "leaders", columns: "id, church_id, first_name, last_name, phone, email, photo_url, source, external_id, status, created_at", sensitive: [{ id: "twohats.people.pii", label: "Name, phone, email", current: false }] },
        { id: "table:twohats.teams", label: "twohats.teams", kind: "table", resource: "twohats.teams", rows: 2, rls: true, current: "none", level: "leaders", columns: "id, church_id, name" },
        { id: "table:twohats.team_members", label: "twohats.team_members", kind: "table", resource: "twohats.team_members", rows: 6, rls: true, current: "none", level: "leaders", columns: "team_id, person_id" },
        { id: "table:twohats.memberships", label: "twohats.memberships", kind: "table", resource: "twohats.memberships", rows: 5, rls: true, current: "none", level: "leaders", columns: "id, church_id, person_id, user_id, role" },
        { id: "table:twohats.episodes", label: "twohats.episodes", kind: "table", resource: "twohats.episodes", rows: 0, rls: true, current: "none", level: "leaders", columns: "id, church_id, title, blocks, script, voice_ids, audio_path, duration_s, status, created_by, created_at" },
        { id: "table:twohats.items", label: "twohats.items", kind: "table", resource: "twohats.items", rows: 4, rls: true, current: "none", level: "leaders", columns: "id, church_id, type, title, body, scripture_ref, media_url, episode_id, due_at, status, …" },
        { id: "table:twohats.item_targets", label: "twohats.item_targets", kind: "table", resource: "twohats.item_targets", rows: 3, rls: true, current: "none", level: "leaders", columns: "id, item_id, person_id, team_id, all_members" },
        { id: "table:twohats.item_events", label: "twohats.item_events", kind: "table", resource: "twohats.item_events", rows: 4, rls: true, current: "none", level: "leaders", columns: "id, church_id, item_id, person_id, kind, body, at" },
        { id: "table:twohats.call_logs", label: "twohats.call_logs", kind: "table", resource: "twohats.call_logs", rows: 0, rls: true, current: "none", level: "leaders", columns: "(pastoral call log fields)", currentNote: "Empty. Treat as leaders-only if ever enabled." },
        { id: "table:twohats.pastoral_notes", label: "twohats.pastoral_notes", kind: "table", resource: "twohats.pastoral_notes", rows: 0, rls: true, current: "none", level: "leaders", columns: "id, church_id, person_id, author_id, body, visibility, created_at", sensitive: [{ id: "twohats.pastoral_notes.body", label: "Note body", current: false }] },
        { id: "table:twohats.imports", label: "twohats.imports", kind: "table", resource: "twohats.imports", rows: 0, rls: true, current: "none", level: "leaders", columns: "id, church_id, source, row_count, errors, run_by, at" },
        { id: "table:twohats.audit_log", label: "twohats.audit_log", kind: "table", resource: "twohats.audit_log", rows: 0, rls: true, current: "none", level: "leaders", columns: "(audit fields)" },
        { id: "view:twohats.v_directory", label: "twohats.v_directory", kind: "view", resource: "twohats.v_directory", current: "none", level: "leaders", columns: "id, church_id, first_name, last_name, photo_url" },
        { id: "view:twohats.v_item_people", label: "twohats.v_item_people", kind: "view", resource: "twohats.v_item_people", current: "none", level: "leaders", columns: "item_id, person_id" },
        { id: "storage:twohats-audio", label: "Storage bucket: twohats-audio", kind: "storage", resource: "storage.buckets / twohats-audio", rows: 0, rls: true, current: "none", level: "leaders", currentNote: "Private bucket, 0 objects. Not used by chat." }
      ]
    },
    {
      id: "pastoralrag",
      title: "pastoralrag schema (empty, legacy)",
      blurb: "Four empty tables. Row Level Security is off on all of them. They are not used by ProvBot. Do not enable access, and consider turning RLS on as a separate approved change.",
      owner: "Legacy: not ProvBot",
      warning: true,
      items: [
        { id: "table:pastoralrag.sermons", label: "pastoralrag.sermons", kind: "table", resource: "pastoralrag.sermons", rows: 0, rls: false, current: "none", level: "leaders", columns: "id, title, preacher, sermon_date, primary_text, abstract, …" },
        { id: "table:pastoralrag.units", label: "pastoralrag.units", kind: "table", resource: "pastoralrag.units", rows: 0, rls: false, current: "none", level: "leaders", columns: "id, sermon_id, unit_index, content, summary, embedding, …" },
        { id: "table:pastoralrag.citations", label: "pastoralrag.citations", kind: "table", resource: "pastoralrag.citations", rows: 0, rls: false, current: "none", level: "leaders", columns: "id, unit_id, sermon_id, tier, reference, quote_text, …" },
        { id: "table:pastoralrag.bt_moves", label: "pastoralrag.bt_moves", kind: "table", resource: "pastoralrag.bt_moves", rows: 0, rls: false, current: "none", level: "leaders", columns: "id, unit_id, sermon_id, move_type, source_text, target_text, pastor_framing, created_at" }
      ]
    },
    {
      id: "infra",
      title: "Auth, vault, and platform",
      blurb: "Platform catalogs. Shown as counts only. ProvBot uses the service-role client inside the chat function; it does not read auth.users or vault.secrets, and this page never displays secret values.",
      owner: "Platform: not ProvBot content",
      items: [
        { id: "auth:users", label: "auth.users", kind: "auth", resource: "auth.users", rows: 10, rls: true, current: "none", level: "leaders", currentNote: "10 auth users. No emails or identities are listed here." },
        { id: "vault:secrets", label: "vault.secrets", kind: "auth", resource: "vault.secrets", rows: 1, rls: false, current: "none", level: "leaders", currentNote: "1 vault row exists. Its name and value are not shown." },
        { id: "env:supabase-service", label: "Chat service-role client", kind: "api", resource: "Supabase URL and service-role key", current: "readwrite", currentNote: "How chat talks to the database. The key is an edge-function secret, not shown here.", level: "leaders" },
        { id: "env:ip-hash-secret", label: "IP_HASH_SECRET", kind: "api", resource: "edge function env", current: "read", currentNote: "Used to hash visitor IPs before writing chat_sessions / rate events. Value not shown.", level: "leaders" }
      ]
    }
  ]
};
