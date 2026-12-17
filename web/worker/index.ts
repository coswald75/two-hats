// The web board's Worker. Static files come from dist/; everything under /api lands here. It uses the
// same sign-in, data layer and tool logic as the MCP server, so the church always comes from the
// signed-in leader, and only the approve route publishes.
import { CALL_ANNOUNCEMENT_MAX, callAnnouncementConfigured, getCallAnnouncement, setCallAnnouncement, type CallAnnouncementEnv } from "@two-hats/shared/call-announcement";
import {
  authMode,
  clearFailures,
  demoLeaderProps,
  demoPasscodeMatches,
  hasPasscode,
  isDemoLeaderEmail,
  isLeaderEmail,
  isLockedOut,
  isManEmail,
  leaderProps,
  manPasscodeMatches,
  manSignInOpen,
  demoChurchId,
  demoOpen,
  isOpenDemo,
  openDemoLeaderProps,
  mockLeaderProps,
  mockManProps,
  normalizeEmail,
  passcodeLeaderProps,
  passcodeMatches,
  recordFailure,
  sendEmailCode,
  stillLeader,
  stillMan,
  verifyEmailCode,
  type IdentityEnv,
  type Props,
} from "@two-hats/shared/identity";
import type { HouseholdEdit } from "@two-hats/shared/elder-prayer";
import { DEMO_HOUSEHOLD, MAX_TOOL_USES_PER_MAN, SAMPLE_AUDIO_PATH, checkedInHousehold, householdView, manEpisodes, manNeeds, manPeople, manPrayerList, manStudy, type ManTool } from "@two-hats/shared/man";
import { aaView, BotInputError, saveAa, saveWeb, webView } from "./bots";
import { PROVBOT_INVENTORY } from "../src/bots/provbot-inventory";
import { MockChurchStore as BaseMockStore } from "@two-hats/shared/mock-store";
import { operations } from "@two-hats/shared/operations";
import { applyPlannerAction, currentPlanner, plannerNow, plannerView, publishDue, type PlannerAction, type PlannerState, type PlannerStore } from "@two-hats/shared/planner";
import { audienceSchema, draftEditsSchema, manHouseholdSchema, manSignInSchema, manToolSchema, plannerActionSchema } from "@two-hats/shared/schemas";
import { DEMO_CHURCH_ID, seedBoardDemo, seedFor } from "@two-hats/shared/seed";
import { supabaseConfigured } from "@two-hats/shared/supabase";
import { SupabaseStore } from "@two-hats/shared/supabase-store";
import type { BoardData, Store } from "@two-hats/shared/types";
import { z } from "zod";
import type { CrmPerson as PcoPerson } from "../src/onboarding/crm";
import { PCO_PEOPLE_URL, PCO_TOKEN_URL, peopleFromPlanningCenter } from "../src/onboarding/planning-center";
import { endManSession, endMemberSession, endSession, readManSession, readMemberSession, readSession, startManSession, startMemberSession, startSession } from "./session";
import { ConnectorError, connectorList, disconnect, finishConnect, isProvider, startConnect, thisWeekCalendar, weekEvents, type ConnectorEnv } from "./connectors";
import { decorateElevenLabs, forgetElevenLabs, saveElevenLabsKey, setElevenLabsVoice, testElevenLabsVoice } from "./elevenlabs";
import { currentWeekStart, decorateIcal, forgetIcal, internalCalendar, refreshIcal, sampleCalendarResponse, saveIcalUrl, setIcalMain } from "./ical";
import { podcastPlan, saveWeek, shipDay, type PodcastEnv } from "./podcast";
import { BYO_CHARS_MAX, BYO_PROMPT_MAX, byoAudio, byoScript, byoSend, byoSendTest, byoView, byoVoice, type ByoEnv } from "./byo-podcast";
import { browseCatalog } from "./sermon-browse";
import { AUDIO, feedRoute, newTeamFeed, ownerTestFeedAllowed, ownerTestFeedFor, ownerTestFeedItems, ownerTestFeedRoute, publicPltRoute, streamAudio, teamFeedFor, teamFeedItems, type AudioEnv } from "./audio";
import { pltPageRoute } from "./plt";
import { examFeedback, type StudyEnv } from "./study-extras";
import { archiveNote, CONTENT, discardDraft, editProfile, publishDraft, hidePost, homeView, leadView, logCare, markStudy, removeCare, noteAction, postToWall, prayed, sendNote, type HomeEnv } from "./home";
import { activityView, recordPlayed } from "./activity";
import { DEMO_CAPS, demoCallAnnouncement, demoLeft, demoConnectorNote, demoDraftNote, DEMO_PREPKING, DEMO_READ_ONLY, DEMO_VOICE_CHARS_MAX, DemoCapReached, demoSpend, demoTeamPost, demoVisitor, validDemoEmail } from "./demo-open";
import type { ByoScope } from "./byo-podcast";
import { teamChurches, chat, currentMember, memberChurches, prepKing, leaderViewer, meView, rosterPaths, pageMan, pageView, signInTeam, teamSignInOpen, TeamRefusal, type TeamEnv, type Viewer } from "./team";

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

  // The men's app. Each call takes the person from the session, so a man reads and changes only his own.
  private async episodes(churchId: string, audioUrl: string) {
    const now = this.now();
    return manEpisodes(await this.currentPlan(churchId, now), now, audioUrl);
  }

  async manToday(churchId: string, personId: string, audioUrl: string) {
    const db = await this.read(churchId);
    const person = db.people.find((p) => p.id === personId);
    return { church: db.church.name, first_name: person?.first_name ?? "", episodes: await this.episodes(churchId, audioUrl) };
  }

  async manPrayerList(churchId: string, audioUrl: string) {
    return { entries: manPrayerList(await this.episodes(churchId, audioUrl)) };
  }

  async manPeople(churchId: string, audioUrl: string) {
    return manPeople(await this.read(churchId), await this.episodes(churchId, audioUrl));
  }

  async manStudy(churchId: string, personId: string) {
    return manStudy(await this.read(churchId), personId);
  }

  async manHousehold(churchId: string, personId: string) {
    const db = await this.read(churchId);
    return householdView(db.households?.[personId] ?? DEMO_HOUSEHOLD, this.now());
  }

  async checkIn(churchId: string, personId: string, edit: HouseholdEdit) {
    const now = this.now();
    return this.write(churchId, (db) => {
      const profile = checkedInHousehold(db.households?.[personId] ?? DEMO_HOUSEHOLD, edit, now, db.church.timezone);
      db.households = { ...db.households, [personId]: profile };
      return householdView(profile, now);
    });
  }

  async logTool(churchId: string, personId: string, tool: ManTool) {
    const at = new Date().toISOString();
    await this.write(churchId, (db) => {
      const mine = (db.tool_uses ?? []).filter((u) => u.person_id === personId).sort((a, b) => b.at.localeCompare(a.at));
      const dropped = new Set(mine.slice(MAX_TOOL_USES_PER_MAN - 1));
      db.tool_uses = [...(db.tool_uses ?? []).filter((u) => !dropped.has(u)), { person_id: personId, tool, at }];
    });
    return { logged: true, tool, at };
  }
}

interface Env extends IdentityEnv, CallAnnouncementEnv, TeamEnv, HomeEnv, StudyEnv, AudioEnv, PodcastEnv, ByoEnv, ConnectorEnv {
  MOCK_STORE: DurableObjectNamespace<MockChurchStore>;
  ASSETS: Fetcher;
  /** Public OAuth client id. Absent until Planning Center is set up, and the intake then stays on sample data. */
  PCO_CLIENT_ID?: string;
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

function json(body: unknown, status = 200, setCookie?: string, cache = "no-store") {
  const headers = new Headers({ "content-type": "application/json; charset=utf-8", "cache-control": cache, "x-content-type-options": "nosniff" });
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
  if (isDemoLeaderEmail(env, normalizeEmail(raw))) return demoSignIn(request, env, normalizeEmail(raw), passcode);
  const email = await checkEmail(env, raw);
  if (!hasPasscode(env) || !(await passcodeMatches(env, passcode))) {
    await recordFailure(env, email);
    throw new Refusal(401, PASSCODE_FAILED);
  }
  await clearFailures(env, email);
  const props = await checkingLeader(() => passcodeLeaderProps(env, email));
  if (!props) throw new Refusal(403, NOT_A_LEADER);
  return signedIn(env, request, props);
}

/** The made-up demo church's leader: his own passcode, and only the demo church. */
async function demoSignIn(request: Request, env: Env, email: string, passcode: string) {
  if (await isLockedOut(env, email)) throw new Refusal(429, LOCKED);
  if (!(await demoPasscodeMatches(env, passcode))) {
    await recordFailure(env, email);
    throw new Refusal(401, PASSCODE_FAILED);
  }
  await clearFailures(env, email);
  const props = await checkingLeader(() => demoLeaderProps(env, email));
  if (!props) throw new Refusal(403, NOT_A_LEADER);
  return signedIn(env, request, props);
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

// Public demo: AUTH_MODE=open signs every visitor in as the sample leader. Refused whenever the
// Supabase service key is set, so it can only ever show the fake demo church.
const DEMO_LEADER = "leader@example.com";
const openMode = (env: Env) => (env as Env & { AUTH_MODE?: string }).AUTH_MODE === "open" && !supabaseConfigured(env);

function sessionInfo(env: Env, props: Props | null) {
  if (openMode(env)) return { signed_in: true, email: DEMO_LEADER, demo: true, sign_in: { email_code: false, passcode: false } };
  const mode = authMode(env);
  return { signed_in: !!props, email: props?.email ?? null, ...(isOpenDemo(props) ? { demo: true } : {}), sign_in: { email_code: mode === "supabase", passcode: mode !== "unconfigured" && hasPasscode(env), team: teamSignInOpen(env) } };
}

/** The signed-in leader, checked on every call, so removing a leader cuts access straight away. */
async function requireLeader(request: Request, env: Env) {
  if (openMode(env)) return mockLeaderProps(DEMO_LEADER);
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

async function callLine<T>(run: () => Promise<T>) {
  try {
    return await run();
  } catch (error) {
    throw new Refusal(502, error instanceof Error ? error.message : "Couldn't reach the call line.");
  }
}

async function botsCall<T>(run: () => Promise<T>) {
  try {
    return await run();
  } catch (error) {
    if (error instanceof BotInputError) throw new Refusal(400, error.message);
    console.error("bots failed", error instanceof Error ? error.message.slice(0, 80) : "unknown");
    throw new Refusal(502, "Couldn't reach the bot settings just now. Try again.");
  }
}

/** Who is looking at a home page: a team man first, then a signed-in leader. */
async function teamViewer(request: Request, env: Env): Promise<Viewer> {
  const member = await readMemberSession(env, request);
  if (member) {
    const current = await checkingLeader(() => currentMember(env, member));
    if (current) return { kind: "member", ...current };
    await endMemberSession(env, request);
  }
  const props = openMode(env) ? mockLeaderProps(DEMO_LEADER) : await readSession(env, request);
  if (props && (openMode(env) || (await checkingLeader(() => stillLeader(env, props))))) return checkingLeader(() => leaderViewer(env, props));
  throw new Refusal(401, "Please sign in.");
}

const teamSignInSchema = z.object({ email: z.string().max(320), password: z.string().max(500) });
const prepKingSchema = z.object({ passage: z.string().max(200), sunday: z.string().max(20).optional(), notes: z.string().max(2_000).optional(), email: z.string().max(254).optional() });
const noteSchema = z.object({ item_id: z.string().uuid(), kind: z.enum(["seen", "done", "undone", "reply"]), body: z.string().max(4_000).optional() });
const playedSchema = z.object({ item_id: z.string().min(1).max(80) });
const wallSchema = z.object({ kind: z.enum(["cheer", "prayer", "win"]), body: z.string().max(2_000), about_person_id: z.string().uuid().nullable().optional(), pastor_only: z.boolean().optional() });
const postIdSchema = z.object({ post_id: z.string().uuid(), on: z.boolean().optional() });
const feedbackSchema = z.object({ week: z.number().int().min(1).max(104), answer: z.string().max(6_000) });
const studySchema = z.object({ key: z.string().max(40), status: z.enum(["done", "known", "again", "answer", "clear"]), body: z.string().max(8_000).optional(), shared: z.boolean().optional() });
const sendSchema = z.object({ type: z.enum(["assignment", "devotional", "announcement", "todo"]), title: z.string().max(400), body: z.string().max(10_000).optional(), scripture_ref: z.string().max(400).optional(), media_url: z.string().max(600).optional(), due_on: z.string().max(20).optional(), to: z.string().max(64), draft: z.boolean().optional() });
const itemIdSchema = z.object({ item_id: z.string().uuid() });
const profileSchema = z.object({ person_id: z.string().uuid(), role_title: z.string().max(200).nullable().optional(), path_week: z.number().int().nullable().optional(), brother_id: z.string().uuid().nullable().optional() });
const podcastWeekSchema = z.object({ week_start: z.string().max(10), greeting: z.string().max(4_000).optional(), notes: z.string().max(4_000).optional(), farewell: z.string().max(4_000).optional() });
const podcastShipSchema = z.object({ week_start: z.string().max(10), day: z.enum(["mon", "wed", "fri"]) });
const byoScriptSchema = z.object({ prompt: z.string().max(BYO_PROMPT_MAX + 200) });
const voiceForSchema = z.object({ kind: z.enum(["team", "men"]), person_ids: z.array(z.string().uuid()).max(40).optional() }).optional();
const voiceTargetsSchema = z.object({ weeks: z.array(z.string().max(10)).max(8).optional(), once: z.string().max(80).optional() }).optional();
const byoVoiceSchema = z.object({
  script: z.string().max(BYO_CHARS_MAX + 2_000).optional().default(""),
  for: voiceForSchema,
  targets: voiceTargetsSchema,
  pieces: z.array(z.object({
    title: z.string().max(160),
    kind: z.enum(["team", "men"]).optional(),
    person_ids: z.array(z.string().uuid()).max(40).optional(),
    weeks: z.array(z.string().max(10)).max(8).optional(),
    once: z.string().max(80).optional(),
  })).max(24).optional(),
  rundown: z.object({
    intro: z.string().max(4_000).optional(),
    script: z.string().max(BYO_CHARS_MAX + 2_000).optional(),
    another: z.string().max(4_000).optional(),
    outro: z.string().max(4_000).optional(),
    include_script: z.boolean().optional(),
    pieces: z.array(z.object({
      key: z.string().max(120).optional(),
      title: z.string().max(160),
      source: z.enum(["library", "sermon", "text", "series"]).optional(),
      audio: z.string().max(400).nullable().optional(),
      segment_id: z.string().max(80).nullable().optional(),
      blurb: z.string().max(2_000).optional(),
      detail: z.string().max(200).optional(),
    })).max(24).optional(),
  }).optional(),
});
const byoSendSchema = z.object({ id: z.string().regex(/^byo-[0-9a-f]{12}$/) });
const careSchema = z.object({ who: z.string().max(100), note: z.string().max(1_000).optional() });
const careIdSchema = z.object({ id: z.string().uuid() });
const chatSchema = z.object({ messages: z.array(z.object({ role: z.string().max(20), content: z.string().max(10_000) })).max(80) });

async function teamRoute(request: Request, env: Env, url: URL) {
  const refund: { run?: () => Promise<void> } = {};
  try {
    return await teamRouteInner(request, env, url, refund);
  } catch (error) {
    // A demo visitor's call that failed gives his turn back.
    if (refund.run) await refund.run().catch(() => undefined);
    throw error;
  }
}

async function teamRouteInner(request: Request, env: Env, url: URL, refund: { run?: () => Promise<void> }) {
  const { pathname } = url;
  const isPost = request.method === "POST";
  try {
    if (pathname === "/api/team/sign-in" && isPost) {
      const { email, password } = await bodyOf(request, teamSignInSchema);
      const { props, path } = await signInTeam(env, email, password);
      return json({ signed_in: true, path }, 200, await startMemberSession(env, request, props));
    }
    if (pathname === "/api/team/sign-out" && isPost) return json({ signed_in: false }, 200, await endMemberSession(env, request));
    const viewer = await teamViewer(request, env);
    // An open demo visitor: AI tools under tight caps, his own short-lived Build your own drafts, no other writes.
    let scope: ByoScope | undefined;
    if (viewer.kind === "leader" && isOpenDemo(viewer.props)) {
      const visitor = await demoVisitor(request);
      scope = { visitor, maxChars: DEMO_VOICE_CHARS_MAX, keepSeconds: 24 * 3600 };
      if (isPost && pathname === "/api/team/prep-king") {
        const ask = await bodyOf(request, prepKingSchema);
        if (!validDemoEmail(ask.email)) throw new Refusal(400, "Enter the email address where the brief should go.");
        throw new Refusal(403, DEMO_PREPKING);
      }
      if (isPost) {
        const rule = demoTeamPost(pathname);
        if (rule.kind === "refuse") throw new Refusal(403, rule.message);
        try {
          refund.run = await demoSpend(env, visitor, rule.spend);
        } catch (error) {
          if (error instanceof DemoCapReached) throw new Refusal(429, error.message);
          throw error;
        }
      }
    }
    if (pathname === "/api/team/me" && request.method === "GET") return json(meView(viewer));
    if (pathname === "/api/team/paths" && request.method === "GET") return json(await rosterPaths(env, viewer));
    if (pathname === "/api/team/page" && request.method === "GET") return json(pageView(viewer, url.searchParams.get("path") ?? ""));
    if (pathname === "/api/team/prep-king" && isPost) return json(await prepKing(env, viewer, await bodyOf(request, prepKingSchema)));
    if (pathname === "/api/team/chat" && isPost) return json(await chat(env, viewer, (await bodyOf(request, chatSchema)).messages, scope?.visitor ? { visitor: scope.visitor } : undefined));
    const get = request.method === "GET";
    if (pathname === "/api/team/content" && get) return json({ ...CONTENT, audio: AUDIO.map(({ id, kind, title, week, seconds }) => ({ id, kind, title, week, seconds })) }, 200, undefined, "private, max-age=600");
    if (pathname === "/api/team/home" && get) return json(await homeView(env, viewer, pageMan(viewer, url.searchParams.get("path") ?? "")));
    if (pathname === "/api/team/note" && isPost) return json(await noteAction(env, viewer, await bodyOf(request, noteSchema)));
    if (pathname === "/api/team/played" && isPost) return json(await recordPlayed(env, viewer, (await bodyOf(request, playedSchema)).item_id));
    if (pathname === "/api/team/activity" && get) return json(await activityView(env, viewer, url.searchParams.get("path") ?? ""));
    if (pathname === "/api/team/wall" && isPost) return json(await postToWall(env, viewer, await bodyOf(request, wallSchema)));
    if (pathname === "/api/team/wall/pray" && isPost) {
      const { post_id, on } = await bodyOf(request, postIdSchema);
      return json(await prayed(env, viewer, post_id, on !== false));
    }
    if (pathname === "/api/team/wall/hide" && isPost) return json(await hidePost(env, viewer, (await bodyOf(request, postIdSchema)).post_id));
    if (pathname === "/api/team/care" && isPost) return json(await logCare(env, viewer, await bodyOf(request, careSchema)));
    if (pathname === "/api/team/care/delete" && isPost) return json(await removeCare(env, viewer, (await bodyOf(request, careIdSchema)).id));
    if (pathname === "/api/team/study" && isPost) return json(await markStudy(env, viewer, await bodyOf(request, studySchema)));
    if (pathname === "/api/team/study/feedback" && isPost) return json(await examFeedback(env, viewer, await bodyOf(request, feedbackSchema)));
    if (pathname === "/api/team/lead" && get) return json(await leadView(env, viewer));
    if (pathname === "/api/team/lead/send" && isPost) return json(await sendNote(env, viewer, await bodyOf(request, sendSchema)));
    if (pathname === "/api/team/lead/publish" && isPost) return json(await publishDraft(env, viewer, (await bodyOf(request, itemIdSchema)).item_id));
    if (pathname === "/api/team/lead/discard" && isPost) return json(await discardDraft(env, viewer, (await bodyOf(request, itemIdSchema)).item_id));
    if (pathname === "/api/team/lead/archive" && isPost) return json(await archiveNote(env, viewer, (await bodyOf(request, itemIdSchema)).item_id));
    const audio = pathname.match(/^\/api\/team\/audio\/([a-z0-9-]{1,60})$/);
    if (audio && (get || request.method === "HEAD")) return streamAudio(env, request, audio[1]!, viewer.r.church_id);
    if (pathname === "/api/team/podcast" && get) return json(await podcastPlan(env, viewer, url.searchParams.get("from")));
    if (pathname === "/api/team/podcast/browse" && get) return json(await browseCatalog(env, viewer, url.searchParams.get("q") ?? ""));
    if (pathname === "/api/team/podcast/week" && isPost) return json(await saveWeek(env, viewer, await bodyOf(request, podcastWeekSchema)));
    if (pathname === "/api/team/podcast/ship" && isPost) {
      const { week_start, day } = await bodyOf(request, podcastShipSchema);
      return json(await shipDay(env, viewer, week_start, day));
    }
    // Build your own: leader only. Voicing saves a private draft; send is a separate step onto the feed.
    if (pathname === "/api/team/podcast/byo" && get) {
      const view = await byoView(env, viewer, scope);
      if (!scope) return json(view);
      // The open demo counts per visitor and for the whole demo; the counter shows the visitor's own turns.
      const left = await demoLeft(env, scope.visitor, "byo-voice");
      return json({
        ...view,
        voicings_left: Math.min(left.mine, left.all),
        demo: { voice_chars: DEMO_VOICE_CHARS_MAX, voicings_per_visitor: DEMO_CAPS["byo-voice"].visitor, voicings_per_day: DEMO_CAPS["byo-voice"].total, scripts_per_visitor: DEMO_CAPS["byo-script"].visitor, voicings_left_mine: left.mine, voicings_left_all: left.all },
      });
    }
    if (pathname === "/api/team/podcast/byo/script" && isPost) return json(await byoScript(env, viewer, (await bodyOf(request, byoScriptSchema)).prompt));
    if (pathname === "/api/team/podcast/byo/voice" && isPost) {
      const body = await bodyOf(request, byoVoiceSchema);
      return json(await byoVoice(env, viewer, body.script, scope, body.for || body.targets || body.pieces ? { for: body.for, targets: body.targets, pieces: body.pieces } : undefined, body.rundown));
    }
    if (pathname === "/api/team/podcast/byo/send" && isPost) return json(await byoSend(env, viewer, (await bodyOf(request, byoSendSchema)).id, scope));
    if (pathname === "/api/team/podcast/byo/send-test" && isPost) return json(await byoSendTest(env, viewer, (await bodyOf(request, byoSendSchema)).id, scope));
    const byo = pathname.match(/^\/api\/team\/podcast\/byo\/audio\/(byo-[0-9a-f]{12})$/);
    if (byo && (get || request.method === "HEAD")) return streamAudio(env, request, byo[1]!, viewer.r.church_id, await byoAudio(env, viewer, byo[1]!, scope));
    if (pathname === "/api/team/feed" && (get || isPost)) {
      // The team's one private feed: every man on the team sees the link; only a leader makes or replaces it.
      const church = viewer.r.church_id;
      if (!memberChurches(env).includes(church)) return json({ url: null, items: [], can_manage: false });
      if (isPost && viewer.kind !== "leader") throw new TeamRefusal(403, "Only the pastor can make a new feed link.");
      const link = isPost ? await newTeamFeed(env, url.origin, church) : await teamFeedFor(env, url.origin, church);
      const items = (await teamFeedItems(env, church)).map(({ id, title, seconds, at }) => ({ id, title, seconds, at }));
      return json({ url: link, items, can_manage: viewer.kind === "leader" });
    }
    if (pathname === "/api/team/test-feed" && get) {
      // The pastor's private test feed: owner only, and only when its token is set.
      if (!(await ownerTestFeedAllowed(env, viewer))) return json({ available: false, url: null, items: [] });
      const items = (await ownerTestFeedItems(env, viewer.r.church_id)).map(({ id, title, seconds, at }) => ({ id, title, seconds, at }));
      return json({ available: true, url: await ownerTestFeedFor(env, url.origin), items });
    }
    if (pathname === "/api/team/lead/profile" && isPost) return json(await editProfile(env, viewer, await bodyOf(request, profileSchema)));
    return json({ error: "Not found." }, 404);
  } catch (error) {
    if (error instanceof TeamRefusal) throw new Refusal(error.status, error.message);
    throw error;
  }
}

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
  if (pathname.startsWith("/api/team/")) return teamRoute(request, env, url);

  if (pathname === "/api/demo/sample-calendar.ics" && request.method === "GET") return sampleCalendarResponse();
  if (pathname === "/api/internal/calendar" && request.method === "GET") return internalCalendarRoute(request, env, url);

  const props = await requireLeader(request, env);
  // The open demo reads everything; its writes are simulated or refused (demo-open.ts).
  if (isOpenDemo(props) && isPost) {
    const draft = pathname.match(DRAFT_ROUTE);
    if (draft) return json({ message: demoDraftNote(draft[2]), board: await boardOf(operations(storeFor(env, props.church_id), props)), demo: true });
    const demoConnector = pathname.match(/^\/api\/connectors\/([a-z-]+)\/([a-z]+)$/);
    if (demoConnector) throw new Refusal(403, demoConnectorNote(demoConnector[1], demoConnector[2]));
    throw new Refusal(403, DEMO_READ_ONLY);
  }
  const connector = pathname.match(/^\/api\/connectors(?:\/([a-z-]+)\/(connect|disconnect|events|voice|test|refresh|main))?$/);
  if (connector) return connectorRoute(request, env, url, props, connector[1], connector[2]);
  if (pathname === "/api/this-week/calendar" && request.method === "GET") {
    try {
      return json(await thisWeekCalendar(env, props, url.searchParams.get("week_start") ?? "", { sampleChurchIds: [demoChurchId(env), DEMO_CHURCH_ID] }));
    } catch (error) {
      if (error instanceof ConnectorError) throw new Refusal(error.status, error.message);
      throw error;
    }
  }
  const actions = operations(storeFor(env, props.church_id), props);

  if (pathname === "/api/onboarding/config" && request.method === "GET") return json({ pco_client_id: pcoClientId(env) });
  if (pathname === "/api/onboarding/planning-center/token" && isPost) return planningCenterToken(request, env);
  if (pathname === "/api/onboarding/planning-center/people" && isPost) return planningCenterPeople(request, env);
  if (pathname === "/api/onboarding/sheet" && isPost) return readGoogleSheet(request);

  if (pathname === "/api/board" && request.method === "GET") {
    const weekOf = z.iso.date().optional().safeParse(url.searchParams.get("week_of") ?? undefined);
    if (!weekOf.success) throw new Refusal(400, "That week wasn't valid.");
    return json(await boardOf(actions, weekOf.data));
  }

  // The phone line's announcement for this leader's church. The church comes from the session only.
  if (pathname === "/api/call-announcement" && (request.method === "GET" || isPost)) {
    if (!callAnnouncementConfigured(env)) {
      if (isPost) throw new Refusal(503, "The call line isn't connected to this board yet.");
      return json({ configured: false });
    }
    if (!isPost) {
      const current = await callLine(() => getCallAnnouncement(env, props));
      return json(isOpenDemo(props) ? demoCallAnnouncement(current) : current);
    }
    const edit = await bodyOf(request, z.object({ body: z.string().max(CALL_ANNOUNCEMENT_MAX).nullable() }));
    return json(await callLine(() => setCallAnnouncement(env, props, edit.body, "dashboard")));
  }

  // Bots pages: settings for the signed-in leader's church only.
  if (pathname === "/api/bots/aa" && (request.method === "GET" || isPost)) {
    if (!isPost) return json(await botsCall(() => aaView(env, props)));
    const change = await bodyOf(request, z.object({
      settings: z.record(z.string(), z.unknown()).optional(),
      elder: z.object({ person_id: z.uuid(), phone: z.string().max(40).optional(), email: z.string().max(320).optional() }).optional(),
    }));
    return json(await botsCall(() => saveAa(env, props, change)));
  }
  // Providence's data inventory for the Web Bot page. Never sent to the demo church.
  if (pathname === "/api/bots/web/inventory" && request.method === "GET") {
    if (isOpenDemo(props) || props.church_id === demoChurchId(env)) return json({ error: "Not found." }, 404);
    return json(PROVBOT_INVENTORY);
  }
  if (pathname === "/api/bots/web" && (request.method === "GET" || isPost)) {
    if (!isPost) return json(await botsCall(() => webView(env, props)));
    const change = await bodyOf(request, z.object({ resources: z.record(z.string().max(120), z.object({ enabled: z.boolean(), level: z.string().max(20) })) }));
    return json(await botsCall(() => saveWeb(env, props, change.resources)));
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

function tokenOk(env: Env, header: string | null) {
  const expected = env.ANNOUNCE_TOKEN?.trim();
  const got = header?.replace(/^Bearer\s+/i, "").trim();
  if (!expected || !got || expected.length !== got.length) return false;
  const a = new TextEncoder().encode(expected);
  const b = new TextEncoder().encode(got);
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a[i]! ^ b[i]!;
  return diff === 0;
}

async function internalCalendarRoute(request: Request, env: Env, url: URL) {
  if (!tokenOk(env, request.headers.get("authorization"))) return json({ error: "Not found." }, 404);
  const churchId = url.searchParams.get("church_id") ?? "";
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(churchId)) {
    return json({ error: "Pick a church." }, 400);
  }
  const weekStart = url.searchParams.get("week_start") || currentWeekStart();
  return json(await internalCalendar(env, churchId, weekStart));
}

async function connectorRoute(request: Request, env: Env, url: URL, props: Props, provider?: string, action?: string) {
  try {
    if (!provider && request.method === "GET") return json(await decorateIcal(env, props, await decorateElevenLabs(env, props, await connectorList(env, props))));
    if (!provider || !isProvider(provider)) return json({ error: "Not found." }, 404);
    if (action === "connect" && request.method === "POST") {
      if (provider === "elevenlabs") {
        const body = await bodyOf(request, z.object({ api_key: z.string().min(1).max(512) }));
        return json(await saveElevenLabsKey(env, props, body.api_key));
      }
      if (provider === "ical") {
        const body = await bodyOf(request, z.object({ feed_url: z.string().min(1).max(2000) }));
        return json(await saveIcalUrl(env, props, body.feed_url, url.origin));
      }
      return json(await startConnect(env, props, provider, url.origin));
    }
    if (action === "disconnect" && request.method === "POST") {
      const result = await disconnect(env, props, provider);
      if (provider === "elevenlabs") await forgetElevenLabs(env, props.church_id);
      if (provider === "ical") await forgetIcal(env, props.church_id);
      return json(result);
    }
    if (action === "voice" && request.method === "POST") {
      if (provider !== "elevenlabs") return json({ error: "Not found." }, 404);
      const body = await bodyOf(request, z.object({ voice_id: z.string().min(1).max(80) }));
      return json(await setElevenLabsVoice(env, props, body.voice_id));
    }
    if (action === "test" && request.method === "POST") {
      if (provider !== "elevenlabs") return json({ error: "Not found." }, 404);
      const body = await bodyOf(request, z.object({ voice_id: z.string().min(1).max(80).optional() }));
      return testElevenLabsVoice(env, props, body.voice_id);
    }
    if (action === "events" && request.method === "GET") return json(await weekEvents(env, props, provider, url.searchParams.get("week_start") ?? ""));
    if (action === "refresh" && request.method === "POST") {
      if (provider !== "ical") return json({ error: "Not found." }, 404);
      return json(await refreshIcal(env, props));
    }
    if (action === "main" && request.method === "POST") {
      if (provider !== "ical") return json({ error: "Not found." }, 404);
      const body = await bodyOf(request, z.object({ main: z.boolean() }));
      return json(await setIcalMain(env, props, body.main));
    }
    return json({ error: "Not found." }, 404);
  } catch (error) {
    if (error instanceof ConnectorError) throw new Refusal(error.status, error.message);
    throw error;
  }
}

/** Google or Planning Center sends the leader back here after he says yes. */
async function connectorCallback(request: Request, env: Env, url: URL): Promise<Response> {
  const provider = url.pathname.slice("/connectors/callback/".length);
  if (!isProvider(provider) || request.method !== "GET") return new Response("Not found", { status: 404 });
  let props: Props | null = null;
  try {
    props = await requireLeader(request, env);
  } catch {
    props = null;
  }
  // The board's session cookie is SameSite=Strict, so the browser leaves it off when Google or Planning
  // Center redirects back here (a cross-site navigation). Without it this looked like a stranger and the
  // sign-in was refused. Bounce once through a page of our own: a navigation that starts on this site
  // carries the Strict cookie. The state is untouched until the second visit, and a real stranger still
  // gets "error=state" there.
  if (!props && request.headers.get("sec-fetch-site") === "cross-site" && !url.searchParams.has("bounced")) {
    return bouncePage(url);
  }
  const to = await finishConnect(env, props, provider, url);
  return new Response(null, { status: 302, headers: { location: to, "cache-control": "no-store", "referrer-policy": "no-referrer" } });
}

const html = (text: string) => text.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

/** A tiny same-site hop back to the same callback. Only our own path and the provider's query go in it. */
function bouncePage(url: URL): Response {
  const next = new URL(url.pathname, url.origin);
  for (const [k, v] of url.searchParams) next.searchParams.set(k, v);
  next.searchParams.set("bounced", "1");
  const to = html(`${next.pathname}${next.search}`);
  const body = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="referrer" content="no-referrer"><meta http-equiv="refresh" content="0;url=${to}"><title>Connecting</title></head><body><p>Finishing the connection. <a href="${to}">Continue</a></p></body></html>`;
  return new Response(body, {
    status: 200,
    headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-store", "referrer-policy": "no-referrer", "x-frame-options": "DENY", "content-security-policy": "default-src 'none'; frame-ancestors 'none'" },
  });
}

function pcoClientId(env: Env): string | null {
  const id = env.PCO_CLIENT_ID?.trim();
  return id || null;
}

const PCO_NOT_SET_UP = "Planning Center isn't set up on this board yet.";
const SHEET_UNREADABLE = "We could not read that sheet. Download it as CSV and upload it here.";

const pcoTokenBody = z.object({
  grant: z.enum(["authorization_code", "refresh_token"]),
  code: z.string().max(2048).optional(),
  redirect_uri: z.string().max(500).optional(),
  code_verifier: z.string().max(256).optional(),
  refresh_token: z.string().max(4096).optional(),
});

const pcoPeopleBody = z.object({
  access_token: z.string().min(1).max(4096),
  refresh_token: z.string().max(4096).optional(),
  expires_at: z.number().optional(),
  names: z.array(z.string().max(120)).max(24),
});

const sheetBody = z.object({ url: z.string().max(1000) });

async function planningCenterToken(request: Request, env: Env) {
  const clientId = pcoClientId(env);
  if (!clientId) throw new Refusal(501, PCO_NOT_SET_UP);
  const body = await bodyOf(request, pcoTokenBody);
  const form = new URLSearchParams({ client_id: clientId });
  if (body.grant === "authorization_code") {
    if (!body.code || !body.code_verifier || !body.redirect_uri) throw new Refusal(400, "That request wasn't valid.");
    let redirect: URL;
    try {
      redirect = new URL(body.redirect_uri);
    } catch {
      throw new Refusal(400, "That return address wasn't allowed.");
    }
    if (redirect.origin !== new URL(request.url).origin || redirect.pathname !== "/onboarding") throw new Refusal(400, "That return address wasn't allowed.");
    form.set("grant_type", "authorization_code");
    form.set("code", body.code);
    form.set("redirect_uri", body.redirect_uri);
    form.set("code_verifier", body.code_verifier);
  } else {
    if (!body.refresh_token) throw new Refusal(400, "That request wasn't valid.");
    form.set("grant_type", "refresh_token");
    form.set("refresh_token", body.refresh_token);
  }
  return json(await tokenResponse(form, body.refresh_token ?? ""));
}

async function tokenResponse(form: URLSearchParams, previousRefresh: string) {
  const response = await fetch(PCO_TOKEN_URL, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded", accept: "application/json" },
    body: form,
  });
  const payload = (await response.json().catch(() => null)) as { access_token?: string; refresh_token?: string; expires_in?: number } | null;
  if (!response.ok || !payload?.access_token) throw new Refusal(502, "Planning Center did not sign you in. Try again.");
  return {
    access_token: payload.access_token,
    refresh_token: payload.refresh_token || previousRefresh,
    expires_at: Date.now() + (payload.expires_in ?? 7200) * 1000,
  };
}

async function pcoJson(token: string, url: string): Promise<unknown> {
  const response = await fetch(url, { headers: { authorization: `Bearer ${token}`, accept: "application/json" } });
  if (response.status === 401) throw new Refusal(401, "Planning Center asked you to sign in again.");
  if (!response.ok) throw new Refusal(502, "Planning Center did not answer. Try the lookup again.");
  return response.json();
}

function householdIds(payload: unknown): string[] {
  const data = (payload as { data?: { relationships?: { households?: { data?: { id?: string } | { id?: string }[] } } }[] }).data;
  if (!Array.isArray(data)) return [];
  return data.flatMap((person) => {
    const related = person.relationships?.households?.data;
    const list = Array.isArray(related) ? related : related ? [related] : [];
    return list.flatMap((item) => (item.id ? [item.id] : []));
  });
}

async function planningCenterPeople(request: Request, env: Env) {
  if (!pcoClientId(env)) throw new Refusal(501, PCO_NOT_SET_UP);
  const body = await bodyOf(request, pcoPeopleBody);
  let access = body.access_token;
  let refresh = body.refresh_token ?? "";
  let expiresAt = body.expires_at ?? Date.now() + 3_600_000;
  if (refresh && expiresAt < Date.now() + 30_000) {
    const next = await tokenResponse(new URLSearchParams({ grant_type: "refresh_token", refresh_token: refresh, client_id: pcoClientId(env)! }), refresh);
    access = next.access_token;
    refresh = next.refresh_token;
    expiresAt = next.expires_at;
  }
  const people: PcoPerson[] = [];
  const seen = new Set<string>();
  for (const name of body.names) {
    const query = name.trim();
    if (!query) continue;
    const found = await pcoJson(access, `${PCO_PEOPLE_URL}/people?where[search_name]=${encodeURIComponent(query)}&per_page=5`);
    const members: Record<string, unknown> = {};
    for (const id of [...new Set(householdIds(found))]) {
      members[id] = await pcoJson(access, `${PCO_PEOPLE_URL}/households/${encodeURIComponent(id)}/people`);
    }
    for (const person of peopleFromPlanningCenter(found, members)) {
      if (seen.has(person.id)) continue;
      seen.add(person.id);
      people.push(person);
    }
  }
  return json({ access_token: access, refresh_token: refresh, expires_at: expiresAt, people });
}

function googleSheetExport(raw: string): string | null {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return null;
  }
  if (url.protocol !== "https:" || url.hostname !== "docs.google.com") return null;
  const id = url.pathname.match(/\/spreadsheets\/d\/([a-zA-Z0-9-_]+)/)?.[1];
  return id ? `https://docs.google.com/spreadsheets/d/${id}/export?format=csv` : null;
}

async function readGoogleSheet(request: Request) {
  const exportUrl = googleSheetExport((await bodyOf(request, sheetBody)).url);
  if (!exportUrl) throw new Refusal(400, "Paste a Google Sheets link, or upload the file instead.");
  const response = await fetch(exportUrl, { redirect: "manual" });
  if (response.status >= 300) throw new Refusal(502, SHEET_UNREADABLE);
  const csv = await response.text();
  if (csv.length > 1_000_000 || csv.trimStart().startsWith("<")) throw new Refusal(502, SHEET_UNREADABLE);
  return json({ csv });
}

const MAN_SIGN_IN_FAILED = "That email or passcode didn't match.";

/** A wrong address and a wrong passcode read the same, so the form can't be used to find the address. */
async function signInMan(request: Request, env: Env) {
  if (!manSignInOpen(env)) throw new Refusal(503, NOT_SET_UP);
  const { email: raw, passcode } = await bodyOf(request, manSignInSchema);
  const email = normalizeEmail(raw);
  if (!isManEmail(env, email)) throw new Refusal(401, MAN_SIGN_IN_FAILED);
  if (await isLockedOut(env, email)) throw new Refusal(429, LOCKED);
  if (!(await manPasscodeMatches(env, passcode))) {
    await recordFailure(env, email);
    throw new Refusal(401, MAN_SIGN_IN_FAILED);
  }
  await clearFailures(env, email);
  return json({ token: await startManSession(env, mockManProps(email)), email });
}

/** The men's app, always on the mock store: the session can only ever name the fake demo church. */
async function manRoute(request: Request, env: Env) {
  const { pathname } = new URL(request.url);
  const isPost = request.method === "POST";
  if (pathname === "/api/man/sign-in" && isPost) return signInMan(request, env);

  const props = await readManSession(env, request);
  if (!props || !stillMan(env, props)) throw new Refusal(401, "Please sign in.");
  const { church_id: churchId, person_id: personId } = props;
  const store = env.MOCK_STORE.get(env.MOCK_STORE.idFromName(churchId)) as unknown as MockChurchStore;
  const audio = new URL(SAMPLE_AUDIO_PATH, request.url).href;

  if (pathname === "/api/man/sign-out" && isPost) {
    await endManSession(env, request);
    return json({ signed_in: false });
  }
  if (pathname === "/api/man/tools" && isPost) return json(await store.logTool(churchId, personId, (await bodyOf(request, manToolSchema)).tool));
  if (pathname === "/api/man/household" && isPost) return json(await store.checkIn(churchId, personId, (await bodyOf(request, manHouseholdSchema)) as HouseholdEdit));
  if (request.method === "GET") {
    if (pathname === "/api/man/today") return json(await store.manToday(churchId, personId, audio));
    if (pathname === "/api/man/prayer-list") return json(await store.manPrayerList(churchId, audio));
    if (pathname === "/api/man/people") return json(await store.manPeople(churchId, audio));
    if (pathname === "/api/man/needs") return json({ needs: manNeeds() });
    if (pathname === "/api/man/study") return json(await store.manStudy(churchId, personId));
    if (pathname === "/api/man/household") return json(await store.manHousehold(churchId, personId));
  }
  return json({ error: "Not found." }, 404);
}

/**
 * The open demo's front door. /demo (and any demo man's page link, like /demo/rdelgado) signs the visitor
 * in as the demo church's leader with no password, then /demo lands on his This Week board. A visitor
 * already in the demo keeps his session. Any other session (a real church's leader, or a man) is ended
 * first, so a demo link can never carry anyone into a real church, and a demo session can never be one.
 */
const DEMO_ENTRY = /^\/demo(?:\/([a-z0-9-]{1,60}))?\/?$/;

async function demoEntry(request: Request, env: Env, url: URL): Promise<Response | null> {
  const match = url.pathname.match(DEMO_ENTRY);
  if (!match || match[1] === "avatars" || (request.method !== "GET" && request.method !== "HEAD")) return null;
  const church = demoChurchId(env);
  if (!demoOpen(env) || !church || teamChurches(env).includes(church)) return null;
  const landing = () => (match[1] ? env.ASSETS.fetch(new Request(new URL("/", url), request)) : Promise.resolve(new Response(null, { status: 302, headers: { location: "/" } })));
  const current = await readSession(env, request);
  const member = await readMemberSession(env, request);
  if (current && isOpenDemo(current) && !member && (await checkingLeader(() => stillLeader(env, current)))) {
    const page = await landing();
    return new Response(page.body, { status: page.status, headers: noStore(page.headers) });
  }
  const props = await checkingLeader(() => openDemoLeaderProps(env));
  if (!props || props.church_id !== church) return null;
  const headers = new Headers({ "cache-control": "no-store" });
  if (current) headers.append("set-cookie", await endSession(env, request));
  if (member) headers.append("set-cookie", await endMemberSession(env, request));
  headers.append("set-cookie", await startSession(env, request, props));
  const page = await landing();
  for (const [name, value] of page.headers) if (name !== "set-cookie" && name !== "cache-control") headers.set(name, value);
  return new Response(page.body, { status: page.status, headers });
}

function noStore(from: Headers) {
  const headers = new Headers(from);
  headers.set("cache-control", "no-store");
  return headers;
}

/** Any origin may call these: they need a token in a header, and no cookie or other ambient sign-in opens them. */
const MAN_CORS = {
  "access-control-allow-origin": "*",
  "access-control-allow-methods": "GET, POST, OPTIONS",
  "access-control-allow-headers": "authorization, content-type",
  "access-control-max-age": "86400",
};

export default {
  async fetch(request: Request, env: Env) {
    // No audio is hosted here (it streams from the library preview), so a missing file is a real 404,
    // not the app shell.
    if (new URL(request.url).pathname.startsWith("/library/audio/")) return new Response("Not found", { status: 404 });
    if (new URL(request.url).pathname.startsWith("/demo")) {
      try {
        const entered = await demoEntry(request, env, new URL(request.url));
        if (entered) return entered;
      } catch (error) {
        console.error("demo entry failed", error instanceof Error ? error.message.slice(0, 80) : "unknown");
      }
      return env.ASSETS.fetch(request);
    }
    if (new URL(request.url).pathname.startsWith("/connectors/callback/")) {
      try {
        return await connectorCallback(request, env, new URL(request.url));
      } catch (error) {
        console.error("connector callback failed", error instanceof Error ? error.message.slice(0, 80) : "unknown");
        return new Response(null, { status: 302, headers: { location: "/connectors?error=token" } });
      }
    }
    // /plt and /plt/ are the public show page: subscribe links and episodes, with no sign-in.
    const pltUrl = new URL(request.url);
    if (pltUrl.pathname === "/plt" || pltUrl.pathname.startsWith("/plt/")) {
      try {
        return await pltPageRoute(env, request, pltUrl);
      } catch (error) {
        console.error("plt page failed", error instanceof Error ? error.message.slice(0, 80) : "unknown");
        return new Response("Try again in a minute.", { status: 503 });
      }
    }
    // /feed/plt/ is the public leadership podcast. /feed/mine/ is the pastor's test feed.
    // /feed/<token>/ is a church link; the leadership team's token link stays public too.
    if (new URL(request.url).pathname.startsWith("/feed/")) {
      try {
        const url = new URL(request.url);
        const path = url.pathname;
        const handler = path.startsWith("/feed/mine/") ? ownerTestFeedRoute : path.startsWith("/feed/plt/") ? publicPltRoute : feedRoute;
        return await handler(env, request, url);
      } catch (error) {
        console.error("feed failed", error instanceof Error ? error.message.slice(0, 80) : "unknown");
        return new Response("Try again in a minute.", { status: 503 });
      }
    }
    const isMan = new URL(request.url).pathname.startsWith("/api/man/");
    if (isMan && request.method === "OPTIONS") return new Response(null, { status: 204, headers: MAN_CORS });
    let response: Response;
    try {
      response = await (isMan ? manRoute : route)(request, env);
    } catch (error) {
      if (error instanceof Refusal) response = json({ error: error.message }, error.status);
      // The stores' own messages are written for the pastor and carry no database detail.
      else response = json({ error: error instanceof Error ? error.message : "Something went wrong." }, 409);
    }
    if (isMan) for (const [name, value] of Object.entries(MAN_CORS)) response.headers.set(name, value);
    return response;
  },
} satisfies ExportedHandler<Env>;
