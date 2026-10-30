# Supabase
Schema, RLS and seeds for Two Hats (spec §4). Everything lives in the `twohats` schema of a shared project, which also hosts other apps. Never touch other schemas from here.

- `migrations/`: tables, RLS helpers and policies, realtime, and the private `twohats-audio` bucket.
- `seed/demo.sql`: Grace Fellowship (sample), one leader, four men. All fake.
- `seed/prod-bootstrap.sql`: a template for one church and one leader. Fill it in the SQL editor; never commit the values.
- `mcp-server/scripts/link-demo-leader.mjs`: links the demo leader's membership to one sign-in by email, so that person can use the sample board with an emailed code.

**Tests:** `pnpm test:rls` runs the migrations and demo seed in PGlite (Postgres in WASM), with small stand-ins for Supabase's `auth` and `storage` schemas, then checks the policies as member, leader and anonymous users. `pnpm test:supabase` runs the Worker's data layer against the same database through a fake PostgREST. No Docker or cloud account needed. The `twohats-audio` bucket policy isn't exercised.

**Later:** `shepherd_signals` arrives with its Nov 16 milestone. Linking a member's sign-in to their `memberships` row comes with the mobile sign-in work.
