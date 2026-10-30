#!/usr/bin/env node
// Links the fake demo church's leader (Sam) to one real sign-in, so that person can use the sample
// board with an emailed code. Usage, from mcp-server/:
//   node scripts/link-demo-leader.mjs <email>
// Prompts for the service role key unless SUPABASE_SERVICE_ROLE_KEY is set, and never prints it.
//
// It writes one column, twohats.memberships.user_id, on the demo leader's row. It reads the sign-in
// through the Auth admin API and creates nothing there. No personal data goes into the demo church.
import { stdin, stderr } from "node:process";
import { createInterface } from "node:readline/promises";
import { Writable } from "node:stream";
import { createClient } from "@supabase/supabase-js";

// The ids match supabase/seed/demo.sql.
const DEMO_CHURCH_ID = "00000000-0000-4000-8000-000000000001";
const DEMO_LEADER_ID = "00000000-0000-4000-8000-000000000010";
const DEMO_CHURCH_NAME = "Grace Fellowship (sample)";
const DEFAULT_URL = "https://twbunmbzyqcqzgffdrib.supabase.co";

async function promptHidden(question) {
  stderr.write(question);
  const silent = new Writable({ write: (_chunk, _encoding, done) => done() });
  const prompt = createInterface({ input: stdin, output: silent, terminal: true });
  const answer = await prompt.question("");
  prompt.close();
  stderr.write("\n");
  return answer.trim();
}

async function findUser(client, email) {
  for (let page = 1; ; page++) {
    const { data, error } = await client.auth.admin.listUsers({ page, perPage: 200 });
    if (error) throw new Error(`Couldn't read Supabase sign-ins (${error.status ?? "no status"}). Check the key.`);
    const match = data.users.find((u) => u.email?.toLowerCase() === email);
    if (match) return match;
    if (!data.nextPage) return null;
  }
}

function must({ data, error }, doing) {
  if (error) throw new Error(`Couldn't ${doing} (${error.code ?? "no code"}).`);
  return data;
}

async function link(client, email) {
  const church = must(await client.from("churches").select("name").eq("id", DEMO_CHURCH_ID).maybeSingle(), "read the demo church");
  if (church?.name !== DEMO_CHURCH_NAME) throw new Error("The demo church isn't there, so nothing was changed. Run supabase/seed/demo.sql first.");

  const user = await findUser(client, email);
  if (!user) throw new Error(`No sign-in exists for ${email}, so nothing was changed. Add it under Authentication → Users, then run this again.`);

  const leader = must(
    await client.from("memberships").select("id, user_id, role").eq("church_id", DEMO_CHURCH_ID).eq("person_id", DEMO_LEADER_ID).maybeSingle(),
    "read the demo leader",
  );
  if (leader?.role !== "leader") throw new Error("The demo leader's membership isn't there, so nothing was changed.");
  if (leader.user_id === user.id) return `${email} was already linked to the demo leader. Nothing changed.`;
  if (leader.user_id) throw new Error("The demo leader is already linked to a different sign-in, so nothing was changed.");

  const existing = must(await client.from("memberships").select("church_id").eq("user_id", user.id).maybeSingle(), "check existing memberships");
  if (existing) throw new Error("That sign-in already belongs to a church in Two Hats, so nothing was changed.");

  const updated = must(
    await client.from("memberships").update({ user_id: user.id }).eq("id", leader.id).eq("church_id", DEMO_CHURCH_ID).is("user_id", null).select("id"),
    "link the demo leader",
  );
  if (updated.length !== 1) throw new Error("The demo leader changed while linking, so nothing was changed. Run this again.");
  return `Linked ${email} to the demo leader of ${DEMO_CHURCH_NAME}.`;
}

const email = process.argv[2]?.trim().toLowerCase();
if (!email?.includes("@")) {
  console.error("Usage: node scripts/link-demo-leader.mjs <email>");
  process.exit(2);
}
const url = process.env.SUPABASE_URL || DEFAULT_URL;
const key = process.env.SUPABASE_SERVICE_ROLE_KEY || (await promptHidden("Supabase service role key (hidden): "));
const client = createClient(url, key, {
  db: { schema: "twohats" },
  auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
});
try {
  console.log(await link(client, email));
} catch (error) {
  console.error(error.message);
  process.exit(1);
}
