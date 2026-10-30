# Supabase
Schema, RLS and seeds for Two Hats (spec §4). No cloud project exists yet, and nothing here has run on real Supabase.

- `migrations/`: tables, RLS helpers and policies, realtime, and the private `audio` bucket.
- `seed/demo.sql`: Grace Fellowship (sample), one leader, four men. All fake.
- `seed/prod-bootstrap.sql`: a template for one church and one leader. Fill it in the SQL editor; never commit the values.

**Tests:** `pnpm test:rls` runs the migrations and demo seed in PGlite (Postgres in WASM), with small stand-ins for Supabase's `auth` and `storage` schemas, then checks the policies as member, leader and anonymous users. No Docker or cloud account needed. The `audio` bucket policy isn't exercised.

**Later:** `shepherd_signals` arrives with its Nov 16 milestone. Linking a member's sign-in to their `memberships` row comes with the mobile sign-in work.
