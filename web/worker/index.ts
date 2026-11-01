// The web board's Worker. Static files come from dist/; everything under /api lands here. It uses the
// same sign-in, data layer and tool logic as the MCP server, so the church always comes from the
// signed-in leader, and only the approve route publishes.
import {
  authMode,
  clearFailures,
  hasPasscode,
  isLeaderEmail,
  isLockedOut,
  leaderProps,
  mockLeaderProps,
  normalizeEmail,
  passcodeMatches,
  recordFailure,
  sendEmailCode,
  stillLeader,
  verifyEmailCode,
  type IdentityEnv,
  type Props,
} from "@two-hats/shared/identity";
import { MockChurchStore as BaseMockStore } from "@two-hats/shared/mock-store";
import { operations } from "@two-hats/shared/operations";
import { applyPlannerAction, currentPlanner, plannerNow, plannerView, publishDue, type PlannerAction, type PlannerState, type PlannerStore } from "@two-hats/shared/planner";
import { audienceSchema, draftEditsSchema, plannerActionSchema } from "@two-hats/shared/schemas";
import { DEMO_CHURCH_ID, seedBoardDemo, seedFor } from "@two-hats/shared/seed";
import { supabaseConfigured } from "@two-hats/shared/supabase";
import { SupabaseStore } from "@two-hats/shared/supabase-store";
import type { BoardData, Store } from "@two-hats/shared/types";
import { z } from "zod";
import { endSession, readSession, startSession } from "./session";

/** The demo church here also has episodes and the Pathway. */
export class MockChurchStore extends BaseMockStore implements PlannerStore {
  protected override seed(churchId: string) {
    return seedFor(churchId, Date.now(), seedBoardDemo);
  }

  private now() {
    return plannerNow((this.env as { PLANNER_NOW?: string }).PLANNER_NOW);
  }

  private async currentPlan(churchId: string, now: number) {
    return currentPlanner(await this.ctx.storage.get<PlannerState>("planner"), now, await this.timezone(churchId));
  }

  async planner(churchId: string) {
    const now = this.now();
    return plannerView(await this.currentPlan(churchId, now), now);
  }

  async changePlanner(churchId: string, action: PlannerAction) {
    const now = this.now();
    const plan = publishDue(applyPlannerAction(await this.currentPlan(churchId, now), action, now), now);
    await this.ctx.storage.put("planner", plan);
    return plannerView(plan, now);
  }
}

interface Env extends IdentityEnv {
  MOCK_STORE: DurableObjectNamespace<MockChurchStore>;
  ASSETS: Fetcher;
}

const NOT_A_LEADER = "This board is for church leaders.";
const LOCKED = "Too many failed attempts. Wait 15 minutes, then try again.";
const CODE_FAILED = "That code didn't match. Check it and try again.";
const PASSCODE_FAILED = "That passcode didn't match.";
const NOT_SET_UP = "Sign-in hasn't been set up on this board.";

class Refusal extends Error {
  constructor(readonly status: number, message: string) {
    super(message);
  }
}

function json(body: unknown, status = 200, setCookie?: string) {
  const headers = new Headers({ "content-type": "application/json; charset=utf-8", "cache-control": "no-store", "x-content-type-options": "nosniff" });
  if (setCookie) headers.set("set-cookie", setCookie);
  return new Response(JSON.stringify(body), { status, headers });
}

/** A JSON content type and a matching Origin: another site's page can send neither. */
function assertSameOrigin(request: Request) {
  const origin = request.headers.get("origin");
  const contentType = request.headers.get("content-type") ?? "";
  if (origin !== new URL(request.url).origin || !contentType.startsWith("application/json")) throw new Refusal(403, "That request wasn't allowed.");
}

async function bodyOf<S extends z.ZodType>(request: Request, schema: S): Promise<z.output<S>> {
  const parsed = schema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) throw new Refusal(400, "That request wasn't valid.");
  return parsed.data;
}

const storeFor = (env: Env, churchId: string): Store =>
  supabaseConfigured(env) ? new SupabaseStore(env) : (env.MOCK_STORE.get(env.MOCK_STORE.idFromName(churchId)) as unknown as Store);

const emailOnly = z.object({ email: z.string().max(320) });

async function checkEmail(env: Env, raw: string) {
  const email = normalizeEmail(raw);
  if (authMode(env) === "unconfigured") throw new Refusal(503, NOT_SET_UP);
  if (!isLeaderEmail(env, email)) throw new Refusal(403, NOT_A_LEADER);
  if (await isLockedOut(env, email)) throw new Refusal(429, LOCKED);
  return email;
}

/** A lookup that fails isn't a refusal, so it keeps the session, and its detail stays in the log. */
async function checkingLeader<T>(check: () => Promise<T>) {
  try {
    return await check();
  } catch (error) {
    console.error("leader check failed", error instanceof Error ? error.message : "unknown");
    throw new Refusal(503, "Couldn't check your sign-in just now. Please try again.");
  }
}

async function signedIn(env: Env, request: Request, props: Props) {
  return json({ signed_in: true, email: props.email }, 200, await startSession(env, request, props));
}

async function signInWithPasscode(request: Request, env: Env) {
  const { email: raw, passcode } = await bodyOf(request, emailOnly.extend({ passcode: z.string().max(500) }));
  const email = await checkEmail(env, raw);
  if (!hasPasscode(env) || !(await passcodeMatches(env, passcode))) {
    await recordFailure(env, email);
    throw new Refusal(401, PASSCODE_FAILED);
  }
  await clearFailures(env, email);
  return signedIn(env, request, mockLeaderProps(email));
}

async function requestCode(request: Request, env: Env) {
  const email = await checkEmail(env, (await bodyOf(request, emailOnly)).email);
  if (authMode(env) !== "supabase") throw new Refusal(400, "Email codes aren't available here. Use the passcode.");
  try {
    await sendEmailCode(env, email);
  } catch (error) {
    console.error("email code failed", error instanceof Error ? error.message : "unknown");
    throw new Refusal(502, "We couldn't email a code just now. Try again in a few minutes.");
  }
  return json({ sent: true });
}

async function verifyCode(request: Request, env: Env) {
  const { email: raw, code } = await bodyOf(request, emailOnly.extend({ code: z.string().max(20) }));
  const email = await checkEmail(env, raw);
  if (authMode(env) !== "supabase") throw new Refusal(400, "Email codes aren't available here. Use the passcode.");
  const userId = await verifyEmailCode(env, email, code.trim());
  if (!userId) {
    await recordFailure(env, email);
    throw new Refusal(401, CODE_FAILED);
  }
  await clearFailures(env, email);
  const props = await checkingLeader(() => leaderProps(env, userId, email));
  if (!props) throw new Refusal(403, NOT_A_LEADER);
  return signedIn(env, request, props);
}

function sessionInfo(env: Env, props: Props | null) {
  const mode = authMode(env);
  return { signed_in: !!props, email: props?.email ?? null, sign_in: { email_code: mode === "supabase", passcode: mode !== "unconfigured" && hasPasscode(env) } };
}

/** The signed-in leader, checked on every call, so removing a leader cuts access straight away. */
async function requireLeader(request: Request, env: Env) {
  const props = await readSession(env, request);
  if (!props) throw new Refusal(401, "Please sign in.");
  if (!(await checkingLeader(() => stillLeader(env, props)))) {
    await endSession(env, request);
    throw new Refusal(401, NOT_A_LEADER);
  }
  return props;
}

const boardOf = async (actions: ReturnType<typeof operations>, weekOf?: string) => {
  const { card } = await actions.showBoard({ view: "full", week_of: weekOf });
  return card as { view: "full" } & BoardData;
};

const DRAFT_ROUTE = /^\/api\/drafts\/([^/]+)\/(approve|discard|edit|audience)$/;

async function route(request: Request, env: Env) {
  const url = new URL(request.url);
  const { pathname } = url;
  const isPost = request.method === "POST";
  if (isPost) assertSameOrigin(request);

  if (pathname === "/api/session" && request.method === "GET") return json(sessionInfo(env, await readSession(env, request)));
  if (pathname === "/api/sign-in/passcode" && isPost) return signInWithPasscode(request, env);
  if (pathname === "/api/sign-in/code/request" && isPost) return requestCode(request, env);
  if (pathname === "/api/sign-in/code/verify" && isPost) return verifyCode(request, env);
  if (pathname === "/api/sign-out" && isPost) return json({ signed_in: false }, 200, await endSession(env, request));

  const props = await requireLeader(request, env);
  const actions = operations(storeFor(env, props.church_id), props);

  if (pathname === "/api/board" && request.method === "GET") {
    const weekOf = z.iso.date().optional().safeParse(url.searchParams.get("week_of") ?? undefined);
    if (!weekOf.success) throw new Refusal(400, "That week wasn't valid.");
    return json(await boardOf(actions, weekOf.data));
  }

  if (pathname === "/api/planner" && (request.method === "GET" || isPost)) {
    const change = isPost ? await bodyOf(request, plannerActionSchema) : null;
    // Sample data for the demo church only, even with Supabase connected: a real church sees no made-up plan.
    if (props.church_id !== DEMO_CHURCH_ID) {
      if (change) throw new Refusal(404, "The podcast planner isn't set up for this church yet.");
      return json({ planner: null });
    }
    const store = env.MOCK_STORE.get(env.MOCK_STORE.idFromName(props.church_id)) as unknown as PlannerStore;
    return json({ planner: await (change ? store.changePlanner(props.church_id, change) : store.planner(props.church_id)) });
  }

  const draft = isPost ? pathname.match(DRAFT_ROUTE) : null;
  if (draft) {
    const [, item_id, action] = draft as unknown as [string, string, string];
    let result;
    if (action === "approve") result = await actions.approveDraft({ item_id });
    else if (action === "discard") result = await actions.discardDraft({ item_id });
    else if (action === "edit") result = await actions.editDraft({ item_id, edits: await bodyOf(request, draftEditsSchema) });
    else result = await actions.setAudience({ item_id, audience: await bodyOf(request, audienceSchema) });
    return json({ message: result.text, board: await boardOf(actions) });
  }

  return json({ error: "Not found." }, 404);
}

export default {
  async fetch(request: Request, env: Env) {
    try {
      return await route(request, env);
    } catch (error) {
      if (error instanceof Refusal) return json({ error: error.message }, error.status);
      // The stores' own messages are written for the pastor and carry no database detail.
      return json({ error: error instanceof Error ? error.message : "Something went wrong." }, 409);
    }
  },
} satisfies ExportedHandler<Env>;
