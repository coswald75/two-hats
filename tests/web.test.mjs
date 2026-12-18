// The standalone web board, end to end: the real Worker under wrangler dev, with the real browser app
// in Chromium on the mock data, then the sign-in and tenant rules on the real migrations through the
// fake PostgREST. Nothing here touches a cloud project.
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { spawnSync } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { after, before, describe, mock, test } from "node:test";
import { chromium } from "playwright";
import { publishWindow } from "../packages/shared/src/planner.ts";
import { centralTime } from "../packages/shared/src/dates.ts";
import { buildBoard, localDate, weekRange } from "../packages/shared/src/views.ts";
import { startFakeSupabase } from "./fake-supabase.mjs";
import { startWorker, stopWorkers } from "./helpers.mjs";

const OUT = new URL("./out/web/", import.meta.url).pathname;
const LEADER = "sam@example.com";
const DEMO_CHURCH = "00000000-0000-4000-8000-000000000001";
const SETUP_CREW = "00000000-0000-4000-8000-000000000021";
const DAVE = "00000000-0000-4000-8000-000000000011";
const SEEDED_DRAFT = "00000000-0000-4000-8000-000000000032";
const NO_AUDIENCE_DRAFT = "00000000-0000-4000-8000-000000000033";
const OTHER_CHURCH = "00000000-0000-4000-8000-0000000000b1";
// The sample planner's clock in these tests: Sat Oct 31, 2026, noon in Chicago, so Monday's deadline is
// always ahead and the week can't roll over during a run.
const PLANNER_NOW = "2026-10-31T17:00:00.000Z";

/** A stored (uncompressed) zip, enough for the spreadsheet reader to open a one-sheet workbook. */
function storedZip(files) {
  const parts = [];
  const central = [];
  let offset = 0;
  for (const [name, text] of Object.entries(files)) {
    const data = Buffer.from(text);
    const nameBytes = Buffer.from(name);
    let crc = 0xffffffff;
    for (const byte of data) {
      crc ^= byte;
      for (let bit = 0; bit < 8; bit++) crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0);
    }
    crc = (crc ^ 0xffffffff) >>> 0;
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0, 8);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(data.length, 18);
    local.writeUInt32LE(data.length, 22);
    local.writeUInt16LE(nameBytes.length, 26);
    parts.push(Buffer.concat([local, nameBytes, data]));
    const header = Buffer.alloc(46);
    header.writeUInt32LE(0x02014b50, 0);
    header.writeUInt16LE(20, 4);
    header.writeUInt16LE(20, 6);
    header.writeUInt32LE(crc, 16);
    header.writeUInt32LE(data.length, 20);
    header.writeUInt32LE(data.length, 24);
    header.writeUInt16LE(nameBytes.length, 28);
    header.writeUInt32LE(offset, 42);
    central.push(Buffer.concat([header, nameBytes]));
    offset += parts[parts.length - 1].length;
  }
  const directory = Buffer.concat(central);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(central.length, 8);
  end.writeUInt16LE(central.length, 10);
  end.writeUInt32LE(directory.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...parts, directory, end]);
}

after(stopWorkers);

/** A browser's request: same origin, JSON, with the session cookie if there is one. */
function client(base) {
  let cookie = "";
  const send = async (path, init = {}) => {
    const headers = new Headers(init.headers);
    if (cookie) headers.set("cookie", cookie);
    const response = await fetch(`${base}${path}`, { ...init, headers, redirect: "manual" });
    const set = response.headers.get("set-cookie");
    if (set) cookie = set.split(";")[0];
    return response;
  };
  return {
    get: (path) => send(path),
    fetch: (path, init) => send(path, init),
    post: (path, body = {}, headers = {}) =>
      send(path, { method: "POST", headers: { origin: base, "content-type": "application/json", ...headers }, body: JSON.stringify(body) }),
    cookie: () => cookie,
    setCookie: (value) => (cookie = value),
  };
}

describe("This Week's dates", () => {
  // The board's week is the Monday-to-Sunday week of today in the church's own time zone.
  const board = (now) => {
    mock.timers.enable({ apis: ["Date"], now: Date.parse(now) });
    try {
      return buildBoard({ church: { id: "c", name: "Test", slug: "t", timezone: "America/Chicago" }, people: [], teams: [], items: [], events: [], targets: [], tool_uses: [], pathway: [] });
    } finally {
      mock.timers.reset();
    }
  };
  test("pinned today: Tue Nov 24, 2026 shows the week of Monday Nov 23", () => {
    assert.equal(board("2026-11-24T23:20:00-06:00").week_of, "2026-11-23");
  });
  test("late Sunday night in Chicago is still that week, though it's Monday in UTC", () => {
    assert.equal(board("2026-11-29T23:30:00-06:00").week_of, "2026-11-23");
    assert.equal(board("2026-11-30T00:30:00-06:00").week_of, "2026-11-30");
  });
});

describe("on mock data", () => {
  const passcode = randomBytes(24).toString("hex");
  let base;
  let leader;

  const signIn = async (who = client(base)) => {
    const response = await who.post("/api/sign-in/passcode", { email: LEADER, passcode });
    assert.equal(response.status, 200);
    return who;
  };
  const board = async (who = leader) => (await who.get("/api/board")).json();

  before(async () => {
    base = await startWorker(8801, { LEADER_EMAIL: LEADER, LEADER_PASSCODE: passcode, PLANNER_NOW }, "web");
    leader = await signIn();
  }, { timeout: 120_000 });

  test("Connectors with nothing set up: Needs setup, under Library in the sidebar", async () => {
    const list = await (await leader.get("/api/connectors")).json();
    assert.deepEqual(list.connectors.map((c) => [c.provider, c.status]), [["ical", "needs_setup"], ["google-calendar", "needs_setup"], ["planning-center", "needs_setup"], ["elevenlabs", "needs_setup"]]);
    assert.ok(list.connectors[0].missing.includes("CONNECTOR_KEY"));
    assert.ok(list.connectors[1].missing.includes("GOOGLE_CLIENT_ID"));
    assert.ok(list.connectors[2].missing.includes("PCO_CLIENT_ID"));
    assert.ok(list.connectors[2].missing.includes("PCO_CLIENT_SECRET"), "Planning Center needs its secret too");
    assert.ok(list.connectors[3].missing.includes("CONNECTOR_KEY"));
    assert.equal((await leader.post("/api/connectors/planning-center/connect", {})).status, 501);
    const [name, value] = leader.cookie().split("=");
    const browser = await chromium.launch();
    try {
      const ctx = await browser.newContext({ baseURL: base, viewport: { width: 1440, height: 1000 } });
      await ctx.addCookies([{ name, value, url: base }]);
      const page = await ctx.newPage();
      await page.goto("/connectors");
      await page.getByRole("heading", { name: "Connectors", level: 1 }).waitFor();
      await page.getByText("Needs setup", { exact: true }).first().waitFor();
      assert.equal(await page.getByText("Needs setup", { exact: true }).count(), 4);
      await page.getByText(`${base}/connectors/callback/planning-center`).waitFor();
      await page.screenshot({ path: `${OUT}connectors-needs-setup.png`, fullPage: true });
    } finally {
      await browser.close();
    }
  });

  describe("the API", () => {
    test("says how to sign in, and that nobody is signed in yet", async () => {
      const session = await (await client(base).get("/api/session")).json();
      assert.deepEqual(session, { signed_in: false, email: null, sign_in: { email_code: false, passcode: true, team: false } });
    });

    test("nothing is readable or changeable without a session", async () => {
      const stranger = client(base);
      assert.equal((await stranger.get("/api/board")).status, 401);
      for (const action of ["approve", "discard", "edit", "audience"]) {
        assert.equal((await stranger.post(`/api/drafts/${SEEDED_DRAFT}/${action}`)).status, 401, action);
      }
    });

    test("a made-up session cookie gets nothing", async () => {
      const stranger = client(base);
      stranger.setCookie(`th_session=${"a".repeat(64)}`);
      assert.equal((await stranger.get("/api/board")).status, 401);
    });

    test("a non-leader email and a wrong passcode are both refused, with no session", async () => {
      const stranger = client(base);
      assert.equal((await stranger.post("/api/sign-in/passcode", { email: "someone@example.com", passcode })).status, 403);
      assert.equal((await stranger.post("/api/sign-in/passcode", { email: LEADER, passcode: "wrong" })).status, 401);
      assert.equal(stranger.cookie(), "");
    });

    test("email codes are refused when Supabase isn't set up", async () => {
      assert.equal((await client(base).post("/api/sign-in/code/request", { email: LEADER })).status, 400);
    });

    test("the session cookie can't be read by scripts or sent from other sites", async () => {
      const response = await client(base).post("/api/sign-in/passcode", { email: LEADER, passcode });
      const set = response.headers.get("set-cookie");
      assert.match(set, /HttpOnly/);
      assert.match(set, /SameSite=Strict/);
      assert.ok(!set.includes(passcode));
    });

    test("another site's page can't post, even with the cookie", async () => {
      const url = `/api/drafts/${SEEDED_DRAFT}/discard`;
      assert.equal((await leader.post(url, {}, { origin: "https://attacker.example" })).status, 403);
      assert.equal((await leader.post(url, {}, { "content-type": "text/plain" })).status, 403);
      const noOrigin = await fetch(`${base}${url}`, { method: "POST", headers: { cookie: leader.cookie(), "content-type": "application/json" }, body: "{}" });
      assert.equal(noOrigin.status, 403);
      assert.ok((await board()).drafts.some((d) => d.id === SEEDED_DRAFT));
    });

    test("the board is the fake church, with episodes and the Pathway", async () => {
      const data = await board();
      assert.equal(data.church.name, "Grace Fellowship (sample)");
      assert.equal(data.team.length, 4);
      assert.equal(data.podcasts.length, 3);
      assert.equal(data.pathway.length, 4);
      assert.ok(data.pathway.some((p) => p.bible_exam_score === 94 && p.stage === "Candidate"));
      assert.ok(!JSON.stringify(data).includes(passcode));
    });

    test("the planner needs a session, checks its input, and ignores a church in the request", async () => {
      const stranger = client(base);
      assert.equal((await stranger.get("/api/planner")).status, 401);
      assert.equal((await stranger.post("/api/planner", { action: "set_auto_all", on: true })).status, 401);
      assert.equal((await leader.post("/api/planner", { action: "set_turnaround", hours: 73 })).status, 400);
      assert.equal((await leader.post("/api/planner", { action: "publish", episode_id: "nope" })).status, 409);
      assert.equal((await stranger.post("/api/planner", { action: "kickoff", priorities: "Humility", issues: "" })).status, 401);
      assert.equal((await leader.post("/api/planner", { action: "kickoff", priorities: "x".repeat(2001), issues: "" })).status, 400);
      assert.equal((await leader.post("/api/planner", { action: "kickoff", priorities: "  ", issues: "" })).status, 409);
      assert.equal((await leader.post("/api/planner", { action: "set_segment", episode_id: "episode-1", kind: "elder_prayer", library_id: null })).status, 400);
      assert.equal((await leader.post("/api/planner", { action: "skip_kickoff" }, { origin: "https://attacker.example" })).status, 403);
      assert.equal((await leader.post("/api/planner", { action: "set_auto_all", on: false }, { origin: "https://attacker.example" })).status, 403);
      const { planner } = await (await leader.post("/api/planner", { action: "set_turnaround", hours: 12, church_id: OTHER_CHURCH })).json();
      assert.equal(planner.episodes.length, 4);
      assert.equal(planner.turnaround_hours, 12);
      assert.ok(!("church_id" in planner));
    });

    test("the planner runs on the pinned clock, and a need not flagged shareable never reaches the browser", async () => {
      const { planner } = await (await leader.get("/api/planner")).json();
      assert.equal(planner.week_of, "2026-11-02");
      assert.deepEqual(planner.episodes.map((e) => e.number), [1, 2, 3, 4]);
      assert.equal(planner.episodes[2].segments.find((s) => s.topic === "Carry the Load").title, "Walt B.: one way to share it");
      const everything = JSON.stringify(planner);
      for (const name of ["Greg Novak", "Greg N.", "Paul Dunn", "Paul D."]) assert.ok(!everything.includes(name), name);
    });

    test("a bad week is refused, and a good one is honored", async () => {
      assert.equal((await leader.get("/api/board?week_of=soon")).status, 400);
      const { week_of } = await (await leader.get("/api/board?week_of=2026-11-04")).json();
      assert.equal(week_of, "2026-11-02");
    });

    test("church_id and status in a request are ignored", async () => {
      const response = await leader.post(`/api/drafts/${SEEDED_DRAFT}/edit`, { title: "Walking through the valley", church_id: OTHER_CHURCH, status: "published", approved_by: "x" });
      assert.equal(response.status, 200);
      const data = (await response.json()).board;
      assert.equal(data.church.name, "Grace Fellowship (sample)");
      assert.equal(data.drafts.find((d) => d.id === SEEDED_DRAFT).status, "draft");
      assert.ok(!data.this_week.some((i) => i.id === SEEDED_DRAFT));
    });

    test("editing validates, and an edit never publishes", async () => {
      const url = `/api/drafts/${NO_AUDIENCE_DRAFT}/edit`;
      assert.equal((await leader.post(url, { title: "" })).status, 400);
      assert.equal((await leader.post(url, { due_at: "whenever" })).status, 400);
      const { board: data } = await (await leader.post(url, { body: "Same place, 8 AM sharp.", scripture_ref: null })).json();
      const draft = data.drafts.find((d) => d.id === NO_AUDIENCE_DRAFT);
      assert.equal(draft.body, "Same place, 8 AM sharp.");
      assert.equal(draft.status, "draft");
    });

    test("approving needs an audience, and an outside audience is refused", async () => {
      const response = await leader.post(`/api/drafts/${NO_AUDIENCE_DRAFT}/approve`);
      assert.equal(response.status, 409);
      assert.match((await response.json()).error, /no audience/);
      assert.equal((await leader.post(`/api/drafts/${NO_AUDIENCE_DRAFT}/audience`, { team_ids: [OTHER_CHURCH] })).status, 409);
      assert.equal((await leader.post(`/api/drafts/${NO_AUDIENCE_DRAFT}/audience`, { nobody: true })).status, 400);
    });

    test("a made-up draft id is a plain refusal", async () => {
      const response = await leader.post("/api/drafts/nope/approve");
      assert.equal(response.status, 409);
      assert.match((await response.json()).error, /not found/);
    });

    test("signing out ends the session on the server, not just in the browser", async () => {
      const second = await signIn();
      const old = second.cookie();
      assert.equal((await second.post("/api/sign-out")).status, 200);
      const replay = client(base);
      replay.setCookie(old);
      assert.equal((await replay.get("/api/board")).status, 401);
    });

    test("the app's pages get security headers, and deep links load the app", async () => {
      for (const path of ["/", "/drafts", "/pathway", "/onboarding", "/onboarding/team", "/onboarding/matches", "/onboarding/elders", "/onboarding/season", "/onboarding/review"]) {
        const response = await fetch(`${base}${path}`);
        assert.equal(response.status, 200, path);
        assert.match(await response.text(), /<div id="root">/);
        assert.match(response.headers.get("content-security-policy"), /frame-ancestors 'none'/);
        assert.equal(response.headers.get("x-frame-options"), "DENY");
      }
    });

    test("the church database routes stay closed, and a sheet link has to be Google Sheets", async () => {
      assert.equal((await client(base).get("/api/onboarding/config")).status, 401);
      const config = await (await leader.get("/api/onboarding/config")).json();
      assert.deepEqual(config, { pco_client_id: null });
      const token = await leader.post("/api/onboarding/planning-center/token", { grant: "refresh_token", refresh_token: "not-a-token" });
      assert.equal(token.status, 501);
      assert.match((await token.json()).error, /isn't set up/);
      assert.equal((await leader.post("/api/onboarding/sheet", { url: "https://example.com/sheet" })).status, 400);
      const template = await (await fetch(`${base}/onboarding/church-database-template.csv`)).text();
      assert.match(template, /^First Name,Last Name,Birthdate,Anniversary,Household,Spouse,Children/);
      assert.doesNotMatch(template, /\u2014|Sovereign Grace/);
    });

    test("an unknown API path is a 404 for a leader, and never the app's page", async () => {
      const response = await leader.get("/api/nope");
      assert.equal(response.status, 404);
      assert.match(response.headers.get("content-type"), /json/);
    });
  });

  describe("in a browser", () => {
    let chrome;
    before(async () => {
      mkdirSync(OUT, { recursive: true });
      chrome = await chromium.launch();
    });
    after(() => chrome?.close());

    async function open({ width = 1280, height = 900 } = {}) {
      const context = await chrome.newContext({ viewport: { width, height }, deviceScaleFactor: 2 });
      const page = await context.newPage();
      const problems = [];
      // A refused sign-in is a 401 the browser logs by itself; the tests that expect one check the screen.
      page.on("console", (m) => m.type() === "error" && !/status of 40[13]/.test(m.text()) && problems.push(m.text()));
      page.on("pageerror", (e) => problems.push(e.message));
      await page.goto(base);
      return { page, context, problems };
    }

    async function signInOnPage(page) {
      await page.getByLabel("Email").fill(LEADER);
      await page.getByLabel("Passcode").fill(passcode);
      await page.getByRole("button", { name: "Sign in" }).click();
      await page.getByRole("link", { name: "Team" }).waitFor();
    }

    const nav = (page, name) => page.getByRole("navigation", { name: "Board" }).getByRole("link", { name });
    const goDrafts = async (page) => {
      await page.goto(new URL("/drafts", page.url()).href);
      await page.getByRole("heading", { name: "Drafts", level: 1 }).waitFor();
    };

    // These ask the tested function what a banner should say at the pinned time.
    const planned = async () => (await (await leader.get("/api/planner")).json()).planner;
    const banner = (plan, index, over = {}) =>
      publishWindow({ air_at: plan.episodes[index].air_at, turnaround_hours: 12, auto_publish: false, published: false, now: Date.parse(PLANNER_NOW), timezone: plan.timezone, ...over }).text;

    test("the sign-in screen is its own, in the Fidelis style", async () => {
      const { page, context, problems } = await open();
      await page.getByRole("heading", { name: "Sign in to your board" }).waitFor();
      assert.equal(await page.getByRole("navigation").count(), 0, "no app furniture before signing in");
      await page.screenshot({ path: `${OUT}sign-in.png` });

      const style = await page.evaluate(async () => {
        await document.fonts.ready;
        const body = getComputedStyle(document.body);
        const heading = getComputedStyle(document.querySelector("h1"));
        const button = getComputedStyle(document.querySelector("button.primary"));
        return {
          paper: body.backgroundColor,
          text: body.color,
          bodyFont: body.fontFamily,
          headingFont: heading.fontFamily,
          teal: button.backgroundColor,
          serifLoaded: document.fonts.check('500 30px "Source Serif 4"'),
          interLoaded: document.fonts.check('400 16px Inter'),
          hostTokens: getComputedStyle(document.documentElement).getPropertyValue("--color-background-primary"),
        };
      });
      assert.equal(style.paper, "rgb(251, 248, 241)");
      assert.equal(style.text, "rgb(34, 39, 43)");
      assert.equal(style.teal, "rgb(20, 84, 111)");
      assert.match(style.bodyFont, /^Inter/);
      assert.match(style.headingFont, /Source Serif 4/);
      assert.ok(style.serifLoaded && style.interLoaded, "fonts load from the app itself under the CSP");
      assert.equal(style.hostTokens, "", "no Claude host tokens");
      assert.deepEqual(problems, []);
      await context.close();
    });

    test("a wrong passcode says so and stays on the sign-in screen", async () => {
      const { page, context } = await open();
      await page.getByLabel("Email").fill(LEADER);
      await page.getByLabel("Passcode").fill("wrong");
      await page.getByRole("button", { name: "Sign in" }).click();
      await page.getByRole("alert").filter({ hasText: "didn't match" }).waitFor();
      assert.equal(await page.getByRole("navigation").count(), 0);
      await context.close();
      // Clears the failure count this test added.
      await signIn();
    });

    test("signing in opens the board, and each tab has its own screen and address", async () => {
      const { page, context, problems } = await open();
      await signInOnPage(page);

      await page.getByRole("heading", { name: "This Week", level: 1 }).waitFor();
      await page.getByText("The Lord is my shepherd").first().waitFor();
      await page.getByText(/items? this week/).waitFor();
      // The demo church's calendar is made up: a row per day, Monday to Sunday, one line per event.
      const cal = page.getByRole("region", { name: "On the calendar" });
      await cal.getByText("Sample events · Google Calendar and Planning Center").waitFor();
      assert.equal(await cal.locator(".cal-day").count(), 7);
      assert.match(await cal.locator(".cal-date").first().textContent(), /^Mon, /);
      assert.match(await cal.locator(".cal-date").last().textContent(), /^Sun, /);
      // On both calendars, shown once with both tags.
      const breakfast = cal.locator(".cal-ev li", { hasText: /Men's prayer breakfast/i });
      assert.equal(await breakfast.count(), 1);
      assert.deepEqual(await breakfast.locator(".tag").allTextContents(), ["Google", "Planning Center"]);
      await cal.getByText("6:00 AM").first().waitFor();
      assert.equal(await cal.locator(".cal-day.today").count(), 1, "today is marked");
      await page.screenshot({ path: `${OUT}this-week.png` });

      await nav(page, "Team").click();
      assert.match(page.url(), /\/team$/);
      await page.getByText("quiet 9 days").waitFor();
      assert.equal(await page.locator(".person").count(), 4);
      await page.screenshot({ path: `${OUT}team.png` });

      assert.equal(await nav(page, "Drafts").count(), 1, "Drafts is back in the sidebar");
      await goDrafts(page);
      assert.match(page.url(), /\/drafts$/);
      await page.screenshot({ path: `${OUT}drafts.png` });

      await nav(page, "Podcasts").click();
      await page.locator(".episode").first().waitFor();
      assert.equal(await page.locator(".episode").count(), 3);
      await page.getByText(/played by 3 of 4/).waitFor();
      await page.screenshot({ path: `${OUT}podcasts.png` });

      // Pathway left the sidebar; an old link lands on This Week.
      assert.equal(await nav(page, "Pathway").count(), 0);
      await page.goto(new URL("/pathway", page.url()).href);
      await page.getByRole("heading", { name: "This Week", level: 1 }).waitFor();
      assert.match(page.url(), /\/this-week$/);
      await nav(page, "Podcasts").click();
      await page.locator(".episode").first().waitFor();
      await goDrafts(page);

      await page.goBack();
      await page.getByRole("heading", { name: "Podcasts", level: 1 }).waitFor();
      await page.reload();
      await page.getByRole("heading", { name: "Podcasts", level: 1 }).waitFor();
      await page.waitForFunction(() => document.title === "Podcasts · Two Hats");

      assert.deepEqual(problems, []);
      await context.close();
    });

    test("a player card plays the episode, and one starting pauses the other", async () => {
      const { page, context, problems } = await open();
      await signInOnPage(page);
      await nav(page, "Podcasts").click();
      const cards = page.locator(".episode");
      const first = cards.nth(1);
      const second = cards.nth(2);
      await first.getByText("0:30").waitFor();

      await first.getByRole("button", { name: /^Play/ }).click();
      await first.getByRole("button", { name: /^Pause/ }).waitFor();
      await page.waitForFunction((el) => el.currentTime > 0.2, await first.locator("audio").elementHandle());

      await second.getByRole("button", { name: /^Play/ }).click();
      await second.getByRole("button", { name: /^Pause/ }).waitFor();
      await first.getByRole("button", { name: /^Play/ }).waitFor();
      assert.equal(await first.locator("audio").evaluate((el) => el.paused), true);

      await second.getByRole("slider").fill("20");
      assert.ok((await second.locator("audio").evaluate((el) => el.currentTime)) >= 19.9);
      await second.getByRole("button", { name: /^Pause/ }).click();
      assert.deepEqual(problems, []);
      await context.close();
    });

    test("a draft can be edited, sent to someone, approved, and shows up in This Week", async () => {
      const { page, context, problems } = await open();
      await signInOnPage(page);
      await goDrafts(page);
      const draft = page.locator(".draft").filter({ hasText: "Men's breakfast moves to 8 AM" });
      await draft.waitFor();
      assert.equal(await draft.getByRole("button", { name: "Approve & send" }).isDisabled(), true, "no audience yet");

      await draft.getByRole("button", { name: "Edit" }).click();
      const form = page.locator("form.editor");
      await form.getByLabel("Title").fill("Men's breakfast moves to 9 AM");
      await form.getByLabel("Body").fill("Same place, two hours later this Saturday.");
      await form.getByLabel("Due").fill("2026-11-02T08:00");
      await form.getByRole("button", { name: "Save changes" }).click();
      const edited = page.locator(".draft").filter({ hasText: "Men's breakfast moves to 9 AM" });
      await edited.getByText("two hours later").waitFor();
      await edited.getByText(/Due Mon 8:00 AM/).waitFor();
      await page.screenshot({ path: `${OUT}drafts-edited.png` });

      await edited.getByLabel("Goes to").selectOption({ label: "Setup crew (2)" });
      await page.waitForFunction(() => [...document.querySelectorAll(".draft button.primary")].some((b) => !b.disabled && b.closest(".draft").textContent.includes("9 AM")));

      const reloaded = (await board()).drafts.find((d) => d.title === "Men's breakfast moves to 9 AM");
      assert.deepEqual(reloaded.audience, { team_ids: [SETUP_CREW] });
      assert.equal(reloaded.recipient_count, 2);
      assert.equal(reloaded.due_at, "2026-11-02T14:00:00.000Z", "the field means Chicago time");

      await edited.getByRole("button", { name: "Approve & send" }).click();
      await edited.waitFor({ state: "detached" });
      const after = await board();
      assert.equal(after.drafts.some((d) => d.id === reloaded.id), false);
      assert.equal(await page.locator(".draft").count(), after.drafts.length);
      assert.deepEqual(problems, []);
      await context.close();
    });

    test("cancelling an edit changes nothing, and discarding asks first", async () => {
      const { page, context } = await open();
      await signInOnPage(page);
      await goDrafts(page);
      const draft = page.locator(".draft").filter({ hasText: "Walking through the valley" }).filter({ hasText: "Devotional" });
      await draft.waitFor();
      await draft.getByText("Psalm 23:4 (ESV)", { exact: true }).waitFor();

      await draft.getByRole("button", { name: "Edit" }).click();
      await page.locator("form.editor").getByLabel("Title").fill("Should not stick");
      await page.locator("form.editor").getByRole("button", { name: "Cancel" }).click();
      await draft.getByRole("heading", { name: "Walking through the valley" }).waitFor();
      assert.ok(!(await board()).drafts.some((d) => d.title === "Should not stick"));

      await draft.getByRole("button", { name: "Discard" }).click();
      await draft.getByRole("button", { name: "Keep it" }).click();
      assert.ok((await board()).drafts.some((d) => d.id === SEEDED_DRAFT), "nothing happens until it's confirmed");

      await draft.getByRole("button", { name: "Discard" }).click();
      await draft.getByRole("button", { name: "Yes, discard it" }).click();
      await draft.waitFor({ state: "detached" });
      assert.ok(!(await board()).drafts.some((d) => d.id === SEEDED_DRAFT));
      await context.close();
    });

    test("drafted text can't inject markup", async () => {
      const title = '<img src=x onerror="document.title=1">';
      const { drafts } = await board();
      const target = drafts.find((d) => d.type === "podcast");
      await leader.post(`/api/drafts/${target.id}/edit`, { title, body: '<script>document.title="2"</script>' });
      const { page, context } = await open();
      await signInOnPage(page);
      await goDrafts(page);
      await page.getByRole("heading", { name: title }).waitFor();
      assert.equal(await page.locator(".draft img").count(), 0);
      assert.equal(await page.locator(".draft script").count(), 0);
      await page.waitForFunction(() => document.title === "Drafts · Two Hats");
      await context.close();
    });

    test("on a phone, the tabs sit along the bottom and nothing overflows", async () => {
      const { page, context, problems } = await open({ width: 390, height: 844 });
      await page.screenshot({ path: `${OUT}phone-sign-in.png` });
      await signInOnPage(page);
      for (const [name, file] of [["This Week", "phone-week"], ["Drafts", "phone-drafts"], ["Podcasts", "phone-podcasts"], ["Team", "phone-team"]]) {
        if (name === "Drafts") await goDrafts(page);
        else await nav(page, name).click();
        await page.getByRole("heading", { name, level: 1 }).waitFor();
        const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
        assert.equal(overflow, 0, `${name} scrolls sideways`);
        await page.screenshot({ path: `${OUT}${file}.png` });
      }
      const bar = await page.getByRole("navigation", { name: "Board" }).boundingBox();
      assert.ok(bar.y + bar.height >= 843 && bar.width === 390, "a full-width bar on the bottom edge");
      const link = await nav(page, "Team").boundingBox();
      assert.ok(link.height >= 44, "tap targets are at least 44pt");
      assert.deepEqual(problems, []);
      await context.close();
    });

    test("a session that ends goes back to sign-in, and Sign out does too", async () => {
      const { page, context } = await open();
      await signInOnPage(page);
      await page.getByRole("button", { name: "Sign out" }).click();
      await page.getByRole("heading", { name: "Sign in to your board" }).waitFor();
      await page.reload();
      await page.getByRole("heading", { name: "Sign in to your board" }).waitFor();

      await signInOnPage(page);
      await context.clearCookies();
      await page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
      await page.getByRole("heading", { name: "Sign in to your board" }).waitFor();
      await context.close();
    });

    test("board v2 navigation: the lockup goes home from every route, Library sits in the shell, sub-views have back links", async () => {
      const { page, context, problems } = await open();
      await signInOnPage(page);
      const lockup = page.getByRole("link", { name: "Two Hats, go to This Week" });
      for (const path of ["/library", "/connectors", "/drafts", "/bots/aa", "/podcasts/kickoff", "/onboarding/team"]) {
        await page.goto(new URL(path, page.url()).href);
        await lockup.waitFor();
        assert.equal(await lockup.getAttribute("href"), "/this-week", path);
        assert.equal(await page.getByRole("navigation", { name: "Board" }).count(), 1, `${path} keeps the sidebar`);
      }
      // Library: inside the shell, current in the nav, one play control per visible row, no player per piece.
      await page.goto(new URL("/library", page.url()).href);
      await page.getByRole("heading", { name: "Content Library", level: 1 }).waitFor();
      assert.equal(await nav(page, "Library").getAttribute("aria-current"), "page");
      await page.locator(".lib-piece").first().waitFor();
      assert.ok(await page.locator(".lib-piece").count() <= 5);
      assert.equal(await page.locator("audio[controls]").count(), 0);
      await page.getByText(/^Showing \d+ of \d+$/).waitFor();
      await lockup.click();
      await page.getByRole("heading", { name: "This Week", level: 1 }).waitFor();
      assert.match(page.url(), /\/this-week$/);
      // Kickoff's address opens Podcasts. Podcasts stays current.
      await page.goto(new URL("/podcasts/kickoff", page.url()).href);
      await page.getByRole("heading", { name: "This Week's Podcasts", level: 1 }).waitFor();
      assert.equal(new URL(page.url()).pathname, "/podcasts");
      assert.equal(await page.getByRole("heading", { name: "Weekly Kickoff", level: 1 }).count(), 0);
      assert.equal(await nav(page, "Podcasts").getAttribute("aria-current"), "page");
      // AA Bot: ‹ Bots, and Bots stays current.
      await page.goto(new URL("/bots/aa", page.url()).href);
      await page.getByRole("heading", { name: "AA Bot", level: 1 }).waitFor();
      assert.equal(await page.locator(".back-link", { hasText: "Bots" }).getAttribute("href"), "/bots");
      // Drafts is back in the sidebar with its count.
      assert.equal(await nav(page, "Drafts").count(), 1);
      // Signed out, the sign-in mark links to /, and the library still opens on its own.
      await context.clearCookies();
      await page.goto(new URL("/", page.url()).href);
      await page.getByRole("heading", { name: "Sign in to your board" }).waitFor();
      assert.equal(await page.getByRole("link", { name: "Two Hats", exact: true }).getAttribute("href"), "/");
      await page.goto(new URL("/library", page.url()).href);
      await page.getByRole("heading", { name: "Content Library", level: 1 }).waitFor();
      assert.equal(await page.getByRole("navigation", { name: "Board" }).count(), 0);
      const text = await page.locator("body").innerText();
      assert.doesNotMatch(text, /\u2014/);
      assert.deepEqual(problems, []);
      await context.close();
    });

    test("the Team tab shows each man's tool history in one line, with two plain links and no vague labels", async () => {
      const { page, context, problems } = await open();
      await signInOnPage(page);
      await nav(page, "Team").click();
      await page.getByText("Each man at a glance, and who may need a call.").waitFor();
      assert.equal(await page.getByText("Tap a tile").count(), 0);
      const dave = page.locator(".person", { hasText: "Dave Turner" });
      await dave.locator(".tc-last").waitFor();
      assert.equal(await page.getByText(/Active (today|yesterday|\d+ days ago)|No activity yet/).count(), 0);

      const { team } = await board();
      const uses = team.find((p) => p.name === "Dave Turner").tools_accessed;
      const day = (iso) => new Date(iso).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "America/Chicago" });
      const tool = uses[0].tool === "His page" ? "his page" : uses[0].tool;
      assert.equal(await dave.locator(".tc-last").textContent(), `Last on ${tool}, ${day(uses[0].at)}`);
      assert.equal(await page.locator(".tool-list").count(), 0, "one line, not a list");
      for (const name of ["Dave Turner", "Ben Okafor", "Mike Alvarez", "Tom Reyes"]) {
        const card = page.locator(".person", { hasText: name });
        // Team pages aren't set up on mock data, so there is no page to link to (the Supabase suite checks the links).
        assert.equal(await card.getByRole("link", { name: `His page, ${name}` }).count(), 0);
        // Providence and every real church keep the initials: no made-up faces outside the demo church.
        assert.equal(await card.locator("img").count(), 0);
        assert.equal(await card.locator(".th-avatar-fallback").count(), 1);
      }
      assert.equal(await page.getByText("No team", { exact: true }).count(), 0);
      assert.equal(await page.locator(".person", { hasText: "Mike Alvarez" }).getByText("quiet 9 days").count(), 1);
      await page.screenshot({ path: `${OUT}team-tools.png`, fullPage: true });
      assert.deepEqual(problems, []);
      await context.close();
    });

    test("the planner shows four aligned columns, scripts, minutes, toggles and banners", async () => {
      const { page, context, problems } = await open({ width: 1280, height: 960 });
      await signInOnPage(page);
      await nav(page, "Podcasts").click();
      const columns = page.locator(".pl-episode");
      await columns.first().waitFor();
      assert.equal(await columns.count(), 4);
      await page.getByRole("heading", { name: "This Week's Podcasts", level: 1 }).waitFor();
      await page.locator(".pl-sub").getByText("The God Who Does Not Change").waitFor();
      await page.locator(".pl-sub").getByText(/Voicing takes about/).waitFor();
      assert.ok(await page.locator(".episode").count(), "the player cards stay below the plan");

      const labels = await page.locator(".pl-labels > div").allTextContents();
      assert.deepEqual(labels, ["", "Our People", "Prayer", "Elder Household Prayer", "Bible Fact", "Leadership", "Theology", "Devotionaltied to Theology", "Brotherhood", "Closing Prayer", ""]);
      const labelBox = await page.locator(".pl-labels").boundingBox();
      assert.ok(labelBox.x + labelBox.width <= (await columns.first().boundingBox()).x + 1, "the labels sit left of the first episode");
      const overflowing = await page.locator(".pl-labels > div").evaluateAll((cells) => cells.filter((c) => c.scrollWidth > c.clientWidth).map((c) => c.textContent));
      assert.deepEqual(overflowing, [], "every label fits its column");
      assert.equal(await page.getByRole("button", { name: "✎ Make a change" }).count(), 4);
      const fits = await page.locator(".pl-table").evaluate((el) => el.scrollWidth <= el.clientWidth);
      assert.ok(fits, "all four columns fit at this width");

      const first = columns.nth(0);
      const plan = await planned();
      await first.getByRole("heading", { name: "Ep 1 · Mon" }).waitFor();
      await columns.nth(2).getByRole("heading", { name: /· Wed$/ }).waitFor();
      await first.getByText(banner(plan, 0)).waitFor();
      await columns.nth(2).getByText(banner(plan, 2, { auto_publish: true })).waitFor();
      await first.getByText("~29 min", { exact: true }).waitFor();
      await first.getByText("Drafted", { exact: true }).waitFor();
      await columns.nth(2).getByText("Approved", { exact: true }).waitFor();
      await first.getByText("Birthdays & Anniversaries").waitFor();
      await first.getByText("Lever", { exact: true }).waitFor();
      await first.getByText("Pink, Attributes of God, ch. 1").waitFor();

      // Each row starts level across all the columns.
      for (const kind of ["people", "elder_prayer", "theology", "devotional", "brotherhood", "closing_prayer"]) {
        const tops = await page.locator(`.pl-cell[data-kind=${kind}]`).evaluateAll((cells) => cells.map((c) => Math.round(c.getBoundingClientRect().top)));
        assert.equal(tops.length, 4);
        assert.equal(new Set(tops).size, 1, `${kind} rows line up`);
      }

      const theology = first.locator(".pl-cell[data-kind=theology]");
      assert.equal(await theology.getByText(/modern-English version/).isVisible(), false, "the script starts closed");
      await theology.getByText("▸ View script · 5 min").waitFor();

      for (const [index, episode] of plan.episodes.entries()) {
        const fact = columns.nth(index).locator(".pl-cell[data-kind=bible_fact]");
        const segment = episode.segments.find((s) => s.kind === "bible_fact");
        await fact.getByText(/^Room \d+ · /).waitFor();
        assert.equal(await fact.getByText("Palace refresher").count(), episode.number === 1 ? 1 : 0, `episode ${episode.number}`);
        assert.equal(/memory palace/.test(segment.script), episode.number === 1);
        await fact.getByText("View script").click();
        await fact.getByText(/^Room \d+, the /).waitFor();
      }

      await theology.getByText("View script").click();
      await theology.getByText(/modern-English version/).waitFor();
      await theology.getByText("▾ Hide script · 5 min").waitFor();

      const brotherhood = first.locator(".pl-cell[data-kind=brotherhood]");
      await brotherhood.getByText("Name a Brother").waitFor();
      await brotherhood.getByText("▸ View script · 3 min").click();
      await brotherhood.getByText(/This morning's brother is Tom Reyes/).waitFor();
      const lastRow = await first.locator(".pl-cell").evaluateAll((cells) => cells.slice(-2).map((c) => c.dataset.kind ?? "change"));
      assert.deepEqual(lastRow, ["closing_prayer", "change"], "the final row, with the change box under it");
      const closing = first.locator(".pl-cell[data-kind=closing_prayer]");
      await closing.getByText("▸ View script · 1 min").click();
      await closing.getByText(/^Let's close in prayer\./).waitFor();
      await page.screenshot({ path: `${OUT}planner.png`, fullPage: true });
      assert.deepEqual(problems, []);
      await context.close();
    });

    test("the planner's toggles, turnaround, change boxes and Publish work, and nothing reaches the men", async () => {
      const { page, context, problems } = await open({ width: 1600, height: 1000 });
      await signInOnPage(page);
      const before = await board();
      await nav(page, "Podcasts").click();
      const columns = page.locator(".pl-episode");
      const fourth = columns.nth(3);
      const plan = await planned();
      await fourth.getByText(banner(plan, 3, { auto_publish: true })).waitFor();

      await fourth.getByRole("switch", { name: "Auto-publish", exact: true }).uncheck();
      await fourth.getByText(banner(plan, 3)).waitFor();
      await fourth.getByText("Drafted", { exact: true }).waitFor();
      await fourth.getByRole("switch", { name: "Auto-publish", exact: true }).check();
      await fourth.getByText("Approved", { exact: true }).waitFor();
      await fourth.getByText(banner(plan, 3, { auto_publish: true })).waitFor();

      const all = page.getByRole("switch", { name: "Auto-publish all" });
      assert.equal(await all.evaluate((el) => el.indeterminate), true, "three of four are on");
      await all.check();
      await columns.nth(0).getByText(banner(plan, 0, { auto_publish: true })).waitFor();
      assert.equal(await columns.nth(0).getByRole("button", { name: "Publish", exact: true }).count(), 0, "auto on is already approved, so it needs no Publish button");
      await all.uncheck();
      await columns.nth(2).getByText(banner(plan, 2)).waitFor();
      await columns.nth(2).getByRole("switch", { name: "Auto-publish", exact: true }).check();
      await columns.nth(2).getByText(banner(plan, 2, { auto_publish: true })).waitFor();

      const turnaround = page.getByLabel("Turnaround (hours)");
      await turnaround.fill("24");
      await turnaround.blur();
      await columns.nth(3).getByText(banner(plan, 3, { turnaround_hours: 24 })).waitFor();
      await turnaround.fill("12");
      await turnaround.blur();
      await columns.nth(3).getByText(banner(plan, 3)).waitFor();

      const second = columns.nth(1);
      const fact = second.locator(".pl-cell[data-kind=bible_fact] h4");
      const oldFact = await fact.textContent();
      await second.getByRole("button", { name: "Make a change" }).click();
      const box = second.getByRole("textbox");
      assert.equal(await second.getByRole("button", { name: "Regenerate" }).isDisabled(), true, "an empty note can't regenerate");
      await box.fill("<img src=x onerror=alert(1)> Shorter prayer");
      await second.getByRole("button", { name: "Regenerate" }).click();
      await second.getByText("Revision 2").waitFor();
      await second.getByText("Your note: <img src=x onerror=alert(1)> Shorter prayer").waitFor();
      assert.equal(await page.locator(".planner img").count(), 0, "a note can't inject markup");
      assert.notEqual(await fact.textContent(), oldFact);

      // The change took back the approval, so it stays a draft until the leader gives it again.
      const secondAuto = second.getByRole("switch", { name: "Auto-publish", exact: true });
      assert.equal(await secondAuto.isChecked(), false);
      await second.getByText("Drafted", { exact: true }).waitFor();
      await second.getByText(banner(plan, 1)).waitFor();
      await second.getByText(/Auto-publish is off until you approve this revision/).waitFor();
      await second.getByRole("button", { name: "Publish", exact: true }).waitFor();
      await secondAuto.check();
      await second.getByText("Approved", { exact: true }).waitFor();
      assert.equal(await second.getByText(/Auto-publish is off until/).count(), 0);

      const addButton = page.getByRole("button", { name: "Add to this week" });
      assert.equal(await addButton.isDisabled(), true, "an empty box adds nothing");
      await page.getByLabel("Add fresh content for the week").fill("Mention the men's breakfast moved");
      await addButton.click();
      await page.getByRole("list", { name: "Added to this week" }).getByText("Mention the men's breakfast moved").waitFor();
      assert.equal(await second.getByText("Revision 3").count(), 0, "adding content changes no episode");

      await columns.nth(0).getByRole("button", { name: "Publish", exact: true }).click();
      const published = banner(plan, 0, { published: true });
      await columns.nth(0).getByText(published).waitFor();
      await columns.nth(0).getByText("Published, so this episode can't change.").waitFor();
      assert.equal(await columns.nth(0).getByRole("switch").isDisabled(), true);
      await page.reload();
      await columns.nth(0).getByText(published).waitFor();

      const after = await board();
      assert.equal(after.stats.items, before.stats.items);
      assert.equal(after.podcasts.length, before.podcasts.length);
      assert.equal(after.drafts.length, before.drafts.length);
      assert.deepEqual(problems, []);
      await context.close();
    });

    test("on a phone, the planner shows one episode at a time, by tab or swipe", async () => {
      const { page, context, problems } = await open({ width: 390, height: 844 });
      await signInOnPage(page);
      await nav(page, "Podcasts").click();
      const columns = page.locator(".pl-episode");
      await columns.first().waitFor();
      const visible = () => columns.evaluateAll((all) => all.map((c, i) => (c.checkVisibility() ? i : -1)).filter((i) => i >= 0));
      assert.deepEqual(await visible(), [0]);
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
      assert.equal(overflow, 0, "nothing scrolls sideways");

      const tabs = page.getByRole("group", { name: "Choose an episode" }).getByRole("button");
      assert.equal(await tabs.count(), 4);
      await tabs.nth(2).click();
      assert.deepEqual(await visible(), [2]);
      assert.equal(await tabs.nth(2).getAttribute("aria-pressed"), "true");
      assert.ok((await tabs.nth(2).boundingBox()).height >= 44);

      await columns.nth(2).getByText("Bible Fact", { exact: true }).waitFor();
      const swipe = (fromX, toX, fromY = 400, toY = 400) => page.locator(".pl-table").evaluate((el, [x1, x2, y1, y2]) => {
        const touch = (x, y) => new Touch({ identifier: 1, target: el, clientX: x, clientY: y });
        el.dispatchEvent(new TouchEvent("touchstart", { bubbles: true, touches: [touch(x1, y1)], changedTouches: [touch(x1, y1)] }));
        el.dispatchEvent(new TouchEvent("touchend", { bubbles: true, touches: [], changedTouches: [touch(x2, y2)] }));
      }, [fromX, toX, fromY, toY]);
      await swipe(300, 100);
      await page.waitForFunction(() => document.querySelectorAll(".pl-episode")[3].checkVisibility());
      await swipe(300, 100);
      assert.deepEqual(await visible(), [3], "the last episode stops the swipe");
      await swipe(100, 300);
      await page.waitForFunction(() => document.querySelectorAll(".pl-episode")[2].checkVisibility());
      await swipe(200, 150, 100, 500);
      assert.deepEqual(await visible(), [2], "scrolling down isn't a swipe");
      await page.screenshot({ path: `${OUT}phone-planner.png`, fullPage: true });
      assert.deepEqual(problems, []);
      await context.close();
    });

    test("the Elder Household Prayer's details are editable in its row, each with an as-of date", async () => {
      const { page, context, problems } = await open({ width: 1280, height: 960 });
      await signInOnPage(page);
      await nav(page, "Podcasts").click();
      const row = page.locator(".pl-episode").nth(1).locator(".pl-cell[data-kind=elder_prayer]");
      await row.getByRole("button", { name: "✎ Edit Elder Household Prayer" }).click();
      assert.equal(await row.getByLabel("Wife's name").inputValue(), "Ruth");
      assert.equal(await row.getByLabel("Child 1's name").inputValue(), "Naomi");
      await row.getByText("as of 2026-09-28").waitFor();
      await row.getByText(/out of date, so a general prayer is used · was as of 2025-12-01/).waitFor();
      assert.equal(await row.getByLabel("Extended family").inputValue(), "", "an out-of-date value's words don't come to the browser");
      await row.getByLabel("Extended family").fill("Simon's sister has a new job");
      await row.getByRole("button", { name: "Add a child" }).click();
      assert.equal(await row.getByRole("button", { name: "Save" }).isDisabled(), true, "a new child needs a name and a birth date");
      await row.getByLabel("Child 2's name").fill("Tobias");
      await row.getByLabel("Child 2's birth date").fill("2016-05-05");
      await row.getByRole("button", { name: "Save" }).click();
      await row.getByRole("button", { name: "✎ Edit Elder Household Prayer" }).waitFor();
      await row.getByText("▸ View script · 3 min").click();
      await row.getByText(/Simon's sister has a new job/).waitFor();
      await row.getByText(/family: Ruth and the children\./).waitFor();
      await page.screenshot({ path: `${OUT}planner-household.png`, fullPage: true });
      const second = (await planned()).episodes[1];
      assert.equal(second.auto_publish, false, "changing the row takes back its approval");
      assert.equal(second.segments.find((s) => s.kind === "elder_prayer").household.fields.find((f) => f.area === "extended_family").as_of, "2026-10-31", "dated today, by the pinned clock");
      assert.deepEqual(problems, []);
      await context.close();
    });

    test("the Elder Household Prayer sits right after Prayer, with its areas and silences", async () => {
      const { page, context, problems } = await open({ width: 1280, height: 960 });
      await signInOnPage(page);
      await nav(page, "Podcasts").click();
      const second = page.locator(".pl-episode").nth(1);
      await second.waitFor();
      const kinds = await second.locator(".pl-cell[data-kind]").evaluateAll((cells) => cells.map((c) => c.dataset.kind));
      assert.equal(kinds.indexOf("elder_prayer"), kinds.indexOf("prayer") + 1);
      const row = second.locator(".pl-cell[data-kind=elder_prayer]");
      await row.getByText("Simon P. and his household").waitFor();
      await row.locator(".chip", { hasText: "Neighbors and friends" }).waitFor();
      await row.getByText("▸ View script · 3 min").click();
      await row.getByText("[Silence: 20 seconds]").first().waitFor();
      await row.getByText(/^Today we pray for Simon Prescott's family: Ruth and /).waitFor();
      const { planner } = await (await leader.get("/api/planner")).json();
      const everything = JSON.stringify(planner);
      assert.ok(!everything.includes("move across town"), "Caleb's stale detail, due this week, never reaches the browser");
      for (const episode of planner.episodes) assert.ok(episode.runtime_minutes >= 25 && episode.runtime_minutes <= 30, episode.id);
      assert.deepEqual(problems, []);
      await context.close();
    });

    test("the weekly kickoff has its own address, places tagged segments, feeds fresh content, and can be skipped", async () => {
      const { page, context, problems } = await open({ width: 1280, height: 960 });
      await signInOnPage(page);
      await nav(page, "Podcasts").click();
      await page.locator(".pl-kickoff").getByText(/Tell Two Hats what matters/).waitFor();

      await page.getByRole("link", { name: "Start the weekly kickoff" }).click();
      await page.getByRole("heading", { name: "This Week's Podcasts", level: 1 }).waitFor();
      assert.equal(new URL(page.url()).pathname, "/podcasts", "kickoff's address opens Podcasts");
      assert.equal(await page.getByRole("heading", { name: "Weekly Kickoff", level: 1 }).count(), 0);
      assert.equal(await nav(page, "Podcasts").getAttribute("aria-current"), "page");
      await page.goto(new URL("/podcasts/kickoff", page.url()).href);
      await page.getByRole("heading", { name: "This Week's Podcasts", level: 1 }).waitFor();
      assert.equal(new URL(page.url()).pathname, "/podcasts", "the old address opens Podcasts");

      const simon = (await planned()).episodes.find((episode) => JSON.stringify(episode).includes("Simon"));
      const kicked = await page.evaluate(async (episodeId) => {
        const response = await fetch("/api/planner", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            action: "kickoff",
            priorities: "Humility <img src=x onerror=alert(1)>",
            issues: "Some friction and criticism on the team",
            household: [{ episode_id: episodeId, area: "neighbors", detail: "Simon and the fake neighbor had a good talk" }],
          }),
        });
        return response.status;
      }, simon.id);
      assert.equal(kicked, 200);
      await page.reload();
      await page.getByRole("heading", { name: "This Week's Podcasts", level: 1 }).waitFor();
      assert.equal(new URL(page.url()).pathname, "/podcasts");
      await page.locator(".pl-kickoff").getByText(/segments matched from your priorities \(Humility, /).waitFor();

      const columns = page.locator(".pl-episode");
      const leadership = columns.nth(1).locator(".pl-cell[data-kind=leadership]");
      await leadership.getByText(/^Matched from your priorities · /).waitFor();
      for (const kind of ["leadership", "devotional", "brotherhood"]) {
        assert.ok(await page.locator(`.pl-cell[data-kind=${kind}] .pl-matched`).count() > 0, kind);
      }
      assert.equal(await page.locator(".pl-cell[data-kind=elder_prayer] .pl-matched").count(), 0);
      assert.match(JSON.stringify((await planned()).episodes[1].segments.find((s) => s.kind === "elder_prayer").script), /the fake neighbor/, "a household detail reaches his prayer");
      await page.getByRole("list", { name: "Added to this week" }).getByText("Issues: Some friction and criticism on the team").waitFor();
      assert.equal(await page.locator(".planner img").count(), 0, "an answer can't inject markup");
      await columns.nth(1).getByText("Drafted", { exact: true }).waitFor();
      await page.screenshot({ path: `${OUT}planner-matched.png`, fullPage: true });

      // Change a matched row in the grid: first its words, then the segment itself.
      await leadership.getByRole("button", { name: "✎ Edit Leadership" }).click();
      await leadership.getByLabel("Title").fill("My own leadership title");
      await leadership.getByLabel("Script").fill("My own words for the men this week.");
      await leadership.getByRole("button", { name: "Save" }).click();
      await leadership.getByRole("heading", { name: /My own leadership title/ }).waitFor();
      const devotional = columns.nth(1).locator(".pl-cell[data-kind=devotional]");
      await devotional.getByRole("button", { name: "✎ Edit Devotional" }).click();
      await devotional.getByLabel("Use a segment").selectOption({ label: "Gal 6:7–8 · Walking with you pulling weeds → prayer (3 min)" });
      await devotional.getByRole("heading", { name: /Walking with you pulling weeds/ }).waitFor();
      assert.equal(await devotional.locator(".pl-matched").count(), 0, "the leader chose this one");
      await page.reload();
      await leadership.getByRole("heading", { name: /My own leadership title/ }).waitFor();
      for (const episode of (await planned()).episodes) assert.ok(episode.runtime_minutes >= 25 && episode.runtime_minutes <= 30, episode.id);

      // Skip uses the defaults for everything not edited by hand. The kickoff page now opens Podcasts, so this step is the same action the button posted.
      const skippedCall = await page.evaluate(async () => {
        const response = await fetch("/api/planner", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ action: "skip_kickoff" }) });
        return response.status;
      });
      assert.equal(skippedCall, 200);
      await page.reload();
      await page.locator(".pl-kickoff").getByText("Kickoff skipped: this week uses the scope-and-sequence defaults.").waitFor();
      await leadership.getByRole("heading", { name: /My own leadership title/ }).waitFor();
      await devotional.getByRole("heading", { name: /Walking with you pulling weeds/ }).waitFor();
      assert.equal(await page.getByRole("list", { name: "Added to this week" }).getByText("Issues: Some friction").count(), 0);
      const skipped = await planned();
      assert.equal(skipped.episodes.flatMap((e) => e.segments).filter((s) => s.matched_issues && !s.edited).length, 0);
      assert.deepEqual(problems, []);
      await context.close();
    });

    test("on a phone, the kickoff fits, opening straight from its address", async () => {
      const { page, context, problems } = await open({ width: 390, height: 844 });
      await signInOnPage(page);
      await page.goto(`${base}/podcasts/kickoff`);
      await page.getByRole("heading", { name: "This Week's Podcasts", level: 1 }).waitFor();
      assert.equal(new URL(page.url()).pathname, "/podcasts");
      assert.equal(await page.getByRole("heading", { name: "Weekly Kickoff", level: 1 }).count(), 0);
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
      assert.equal(overflow, 0, "nothing scrolls sideways");
      await page.screenshot({ path: `${OUT}phone-kickoff.png`, fullPage: true });
      assert.deepEqual(problems, []);
      await context.close();
    });

    test("Bots: AA Bot and Web Bot pages show the sample church, say what is live, and keep choices in this browser", async () => {
      const { page, context, problems } = await open();
      await signInOnPage(page);
      const clean = async () => {
        const text = await page.locator("main").innerText();
        assert.doesNotMatch(text, /\u2014/);
        assert.doesNotMatch(text, /Sovereign Grace/);
        return text;
      };
      await nav(page, "Bots").click();
      await page.getByRole("heading", { name: "Bots", level: 1 }).waitFor();
      await page.getByText(/AA Bot stands for Almost Analog Bot/).waitFor();
      await clean();

      await page.getByRole("link", { name: /AA Bot/ }).click();
      await page.getByRole("heading", { name: "AA Bot", level: 1 }).waitFor();
      assert.equal(new URL(page.url()).pathname, "/bots/aa");
      await page.getByText("(913) 513-2698", { exact: false }).first().waitFor();
      await page.getByText("Waiting on Twilio registration").waitFor();
      await page.getByRole("table").waitFor();
      const aa = await clean();
      // Only made-up contact details: 555 numbers and example.org addresses.
      const emails = await page.locator(".bot-table input[type=email]").evaluateAll((els) => els.map((el) => el.value));
      assert.ok(emails.length > 0);
      assert.ok(emails.every((e) => e.endsWith("@example.org")), "sample addresses only");
      const phones = await page.locator(".bot-table td:nth-child(2) input").evaluateAll((els) => els.map((el) => el.value));
      assert.ok(phones.every((p) => p.includes("555")), "sample numbers only");
      assert.match(aa, /Sample only/);
      await page.getByLabel(/Offer "Press 1 for a report"/).uncheck();
      await page.getByRole("status").filter({ hasText: "Saved." }).waitFor();
      await page.reload();
      await page.getByRole("heading", { name: "AA Bot", level: 1 }).waitFor();
      await page.getByLabel(/Offer "Press 1 for a report"/).waitFor();
      assert.equal(await page.getByLabel(/Offer "Press 1 for a report"/).isChecked(), false, "saved for the church");

      await page.goto(`${base}/bots/web`);
      await page.getByRole("heading", { name: "Web Bot", level: 1 }).waitFor();
      await page.getByText("Not enforced yet").waitFor();
      await page.getByRole("heading", { name: /Test chat/ }).waitFor();
      await page.getByText(/this page will have a test chat box/).waitFor();
      await page.getByLabel("Service Times clearance").waitFor();
      const levels = await page.getByLabel("Service Times clearance").locator("option").allInnerTexts();
      assert.deepEqual(levels, ["Public", "Members", "Leaders", "Elders"]);
      await page.getByLabel("Service Times clearance").selectOption("elders");
      await page.getByRole("status").filter({ hasText: "Saved." }).waitFor();
      await page.reload();
      await page.waitForFunction(() => document.querySelector('[aria-label="Service Times clearance"]')?.value === "elders", null, { timeout: 5000 });
      await clean();
      await page.screenshot({ path: `${OUT}bots-web.png`, fullPage: true });
      assert.deepEqual(problems, []);
      await context.close();
    });

    test("onboarding is a coming-soon preview you can look around but not use", async () => {
      const { page, context, problems } = await open();
      await signInOnPage(page);
      const onboardingCalls = [];
      page.on("request", (req) => {
        const path = new URL(req.url()).pathname;
        if (path.startsWith("/api/onboarding") || path === "/onboarding/church-database-template.csv") onboardingCalls.push(path);
      });
      const clean = async () => {
        const text = await page.locator("main").innerText();
        assert.doesNotMatch(text, /\u2014/);
        assert.doesNotMatch(text, /Sovereign Grace/);
      };
      const shot = async (name) => {
        await page.setViewportSize({ width: 1280, height: 900 });
        const height = await page.evaluate(() => Math.min(document.documentElement.scrollHeight, 5000));
        await page.setViewportSize({ width: 1280, height: Math.max(height, 900) });
        await page.screenshot({ path: `${OUT}${name}.png` });
      };

      assert.equal(await nav(page, "Drafts").count(), 1, "Drafts is back in the sidebar");
      await nav(page, "Onboarding").click();
      assert.equal(new URL(page.url()).pathname, "/onboarding");
      await page.getByRole("status").filter({ hasText: "Not open yet" }).waitFor();
      await page.getByText("Onboarding isn't open yet. You can look around, but you can't enter anything.").waitFor();
      await page.getByText("A few questions about the church, then the men on your team. You can leave and come back.").waitFor();
      assert.equal(await page.getByText(/Dev preview|Coming Soon/).count(), 0, "one quiet banner, no second eyebrow or watermark");
      assert.equal(await page.getByRole("link", { name: "Onboarding", exact: true }).count(), 1, "step 1 has no back link, only the sidebar");
      await page.getByRole("heading", { name: "About your church" }).waitFor();
      assert.equal(await nav(page, "Onboarding").getAttribute("aria-current"), "page");
      const churchName = page.getByLabel("Church name");
      await churchName.waitFor();
      assert.equal(await churchName.isDisabled(), true);
      assert.equal(await page.getByLabel("Website").isDisabled(), true);
      assert.equal(await page.getByRole("button", { name: "Continue" }).isDisabled(), true);
      await clean();
      await page.screenshot({ path: `${OUT}onboarding-intro.png` });
      await shot("onboarding-church");

      const steps = page.getByRole("list", { name: "Onboarding steps" });
      for (const [label, heading] of [
        ["Team", "Your team"],
        ["Matches", "Check the matches"],
        ["Elders", "How each man uses tools"],
        ["Season", "Are there any major decisions currently facing your team?"],
        ["Review", "Review and finish"],
      ]) {
        await steps.getByRole("link", { name: label }).click();
        await page.getByRole("heading", { name: heading, level: 1 }).waitFor();
        await page.getByRole("status").filter({ hasText: "Not open yet" }).waitFor();
        assert.equal(await page.getByText("Onboarding isn't open yet. You can look around, but you can't enter anything.").count(), 1);
        assert.equal(await page.locator("main .back-link", { hasText: "Onboarding" }).count(), 1, "later steps offer ‹ Onboarding");
      }
      assert.equal(await page.getByLabel("Man 1 name").count(), 0, "team fields are on the team step, not review");
      await steps.getByRole("link", { name: "Team" }).click();
      await page.getByRole("heading", { name: "Your team" }).waitFor();
      const man1 = page.getByLabel("Man 1 name");
      assert.equal(await man1.isDisabled(), true);
      assert.equal(await man1.evaluate((el) => el.hasAttribute("disabled")), true, "the field itself is disabled");
      const lookup = page.getByRole("button", { name: "Look up these men" });
      assert.equal(await lookup.isDisabled(), true);
      assert.equal(await lookup.evaluate((el) => el.hasAttribute("disabled")), true);
      const fill = await lookup.evaluate((el) => getComputedStyle(el).backgroundColor);
      assert.notEqual(fill, "rgb(20, 84, 111)", "the locked primary is idle grey, not teal");
      await shot("onboarding-team");

      await steps.getByRole("link", { name: "Review" }).click();
      await page.getByRole("heading", { name: "Review and finish" }).waitFor();
      assert.equal(await page.getByRole("button", { name: "Finish setup" }).isDisabled(), true);
      assert.equal(await page.getByRole("button", { name: "Clear this intake" }).isDisabled(), true);
      await clean();
      await shot("onboarding-review");

      await page.setViewportSize({ width: 390, height: 844 });
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
      assert.equal(overflow, 0, "the review fits a phone");
      await page.screenshot({ path: `${OUT}onboarding-phone.png`, fullPage: true });

      assert.deepEqual(onboardingCalls, []);
      assert.equal(await page.evaluate(() => localStorage.getItem("two-hats.onboarding")), null);
      assert.deepEqual(problems, []);
      await context.close();
    });

    test("the bundle holds nothing secret and no server code", () => {
      const dist = new URL("../web/dist/assets/", import.meta.url);
      for (const file of readdirSync(dist).filter((f) => /\.(js|css)$/.test(f))) {
        const source = readFileSync(new URL(file, dist), "utf8");
        for (const banned of [passcode, "SERVICE_ROLE", "createClient", "local-preview-only"]) {
          assert.ok(!source.includes(banned), `${file} contains ${banned === passcode ? "the passcode" : banned}`);
        }
      }
    });
  });

  test("five wrong passcodes lock the address, even with the right one", async () => {
    const stranger = client(base);
    for (let i = 0; i < 5; i++) await stranger.post("/api/sign-in/passcode", { email: LEADER, passcode: "wrong" });
    assert.equal((await stranger.post("/api/sign-in/passcode", { email: LEADER, passcode })).status, 429);
  });
});

describe("with nothing configured", () => {
  test("sign-in fails closed and the screen says so", async () => {
    const base = await startWorker(8802, {}, "web");
    const who = client(base);
    const session = await (await who.get("/api/session")).json();
    assert.deepEqual(session.sign_in, { email_code: false, passcode: false, team: false });
    assert.equal((await who.post("/api/sign-in/passcode", { email: "sam@example.com", passcode: "x".repeat(40) })).status, 503);
    assert.equal((await who.post("/api/sign-in/code/request", { email: "sam@example.com" })).status, 503);
    assert.equal((await who.get("/api/board")).status, 401);
    assert.equal((await who.post("/api/man/sign-in", { email: "dave@example.com", passcode: "x".repeat(40) })).status, 503, "the men's sign-in is off too");
  });
});

describe("the men's app API", () => {
  const MAN = "dave@example.com";
  const manPasscode = randomBytes(24).toString("hex");
  const leaderPasscode = randomBytes(24).toString("hex");
  let base;
  let leader;
  let token;

  const man = (path, init = {}, bearer = token) =>
    fetch(`${base}/api/man/${path}`, { ...init, headers: { ...(bearer ? { authorization: `Bearer ${bearer}` } : {}), ...(init.body ? { "content-type": "application/json" } : {}), ...init.headers } });
  const post = (path, body, bearer) => man(path, { method: "POST", body: JSON.stringify(body) }, bearer);
  const read = async (path) => (await man(path)).json();
  const READS = ["today", "prayer-list", "people", "needs", "study", "household"];

  before(async () => {
    base = await startWorker(8807, { LEADER_EMAIL: LEADER, LEADER_PASSCODE: leaderPasscode, MAN_EMAIL: MAN, MAN_PASSCODE: manPasscode, PLANNER_NOW }, "web");
    leader = client(base);
    assert.equal((await leader.post("/api/sign-in/passcode", { email: LEADER, passcode: leaderPasscode })).status, 200);
    const signedIn = await post("sign-in", { email: ` ${MAN.toUpperCase()} `, passcode: manPasscode }, null);
    assert.equal(signedIn.status, 200);
    token = (await signedIn.json()).token;
    assert.match(token, /^[0-9a-f]{64}$/);
  }, { timeout: 120_000 });

  test("a wrong address and a wrong passcode read the same and give no token", async () => {
    const wrongEmail = await post("sign-in", { email: "someone@example.com", passcode: manPasscode }, null);
    const wrongPasscode = await post("sign-in", { email: MAN, passcode: "wrong" }, null);
    assert.equal(wrongEmail.status, 401);
    assert.equal(wrongPasscode.status, 401);
    const [a, b] = [await wrongEmail.json(), await wrongPasscode.json()];
    assert.deepEqual(a, b);
    assert.equal(a.token, undefined);
    assert.equal((await post("sign-in", { email: MAN, passcode: manPasscode }, null)).status, 200, "a success clears the failure");
  });

  test("nothing is readable or changeable without a real token", async () => {
    for (const bearer of [null, "a".repeat(64), "not-hex"]) {
      for (const path of READS) assert.equal((await man(path, {}, bearer)).status, 401, path);
      assert.equal((await post("tools", { tool: "Today" }, bearer)).status, 401);
      assert.equal((await post("household", { wife: "Nobody" }, bearer)).status, 401);
    }
  });

  test("the man's token and the leader's cookie don't open each other's routes", async () => {
    assert.equal((await fetch(`${base}/api/board`, { headers: { authorization: `Bearer ${token}`, cookie: `th_session=${token}` } })).status, 401);
    assert.equal((await fetch(`${base}/api/man/today`, { headers: { cookie: leader.cookie() } })).status, 401);
  });

  test("a sign-in sets no cookie, and signing out ends only that token", async () => {
    const response = await post("sign-in", { email: MAN, passcode: manPasscode }, null);
    assert.equal(response.headers.get("set-cookie"), null);
    const { token: second } = await response.json();
    assert.equal((await man("needs", {}, second)).status, 200);
    assert.equal((await post("sign-out", {}, second)).status, 200);
    assert.equal((await man("needs", {}, second)).status, 401);
    assert.equal((await man("needs")).status, 200);
  });

  test("CORS lets the app call from any origin, on refusals too, and doesn't reach the leader's routes", async () => {
    const preflight = await fetch(`${base}/api/man/tools`, { method: "OPTIONS", headers: { origin: "http://localhost:8081", "access-control-request-method": "POST", "access-control-request-headers": "authorization,content-type" } });
    assert.equal(preflight.status, 204);
    assert.equal(preflight.headers.get("access-control-allow-origin"), "*");
    assert.match(preflight.headers.get("access-control-allow-headers"), /authorization/);
    assert.equal(preflight.headers.get("access-control-allow-credentials"), null);
    assert.equal((await man("today")).headers.get("access-control-allow-origin"), "*");
    assert.equal((await man("today", {}, null)).headers.get("access-control-allow-origin"), "*");
    assert.equal((await fetch(`${base}/api/board`)).headers.get("access-control-allow-origin"), null);
    assert.equal((await fetch(`${base}/demo/sample-episode.wav`)).headers.get("access-control-allow-origin"), "*");
  });

  test("Carry the Load returns only shareable needs, filtered on the server", async () => {
    const { needs } = await read("needs");
    assert.deepEqual(needs.map((n) => n.person), ["Walt Brenner"]);
    assert.deepEqual(Object.keys(needs[0]).sort(), ["help", "need", "person", "short_name"]);
  });

  test("no men's route leaks an unshared need or the leader's household editor", async () => {
    for (const path of READS) {
      const text = await (await man(path)).text();
      for (const secret of ["Greg Novak", "Greg N.", "hard stretch", "Paul Dunn", "Paul D.", "biopsy", '"shareable"', '"household"', '"notes"', '"pauses_seconds"', "@example.com"]) {
        assert.ok(!text.includes(secret), `${path} has ${secret}`);
      }
    }
  });

  test("Today has this week's four episodes, each with audio and a readable Elder Household Prayer", async () => {
    const { first_name, episodes } = await read("today");
    assert.equal(first_name, "Dave");
    assert.equal(episodes.length, 4);
    assert.ok(episodes.every((e) => e.week_of === "2026-10-26"), "the Monday of the pinned week");
    for (const episode of episodes) {
      const prayer = episode.segments.find((s) => s.kind === "elder_prayer");
      assert.equal(prayer.label, "Elder Household Prayer");
      assert.match(prayer.script, /Today we pray for/);
      const audio = await fetch(episode.audio_url);
      assert.equal(audio.status, 200);
      assert.match(audio.headers.get("content-type"), /audio/);
      await audio.body.cancel();
    }
  });

  test("a plan's draft never reaches a man, and appears once the leader publishes it", async () => {
    const ids = async () => (await read("today")).episodes.map((e) => e.id);
    assert.ok(!(await ids()).some((id) => id.startsWith("2026-11-02")));
    assert.equal((await leader.post("/api/planner", { action: "publish", episode_id: "episode-1" })).status, 200);
    assert.ok((await ids()).includes("2026-11-02-episode-1"));
    assert.ok(!(await ids()).includes("2026-11-02-episode-2"));
  });

  test("the prayer list and Our People carry names, not contact details", async () => {
    const { entries } = await read("prayer-list");
    assert.ok(entries.some((e) => e.source === "yours"));
    assert.ok(entries.some((e) => e.source === "elder" && /household/.test(e.name)));
    assert.deepEqual(entries.filter((e) => e.source === "need").map((e) => e.name), ["Walt Brenner"]);
    const people = await read("people");
    assert.ok(people.people.some((p) => p.name === "Ben Okafor"));
    assert.deepEqual(Object.keys(people.people[0]).sort(), ["id", "name", "role", "teams"]);
    assert.ok(people.this_week.some((row) => row.topic === "Servant Spotlight"));
  });

  test("the study plan is a placeholder for this man, with no exam questions", async () => {
    const study = await read("study");
    assert.equal(study.placeholder, true);
    assert.equal(study.next_assignment, "Retake the Old Testament section");
    assert.ok(!/question|answer|\bkey\b/i.test(JSON.stringify(study)));
  });

  test("the household check-in persists, and dates only what changed", async () => {
    const before = await read("household");
    assert.equal(before.checked_in_at, null);
    assert.equal(before.areas.length, 8);
    assert.equal(before.areas.find((a) => a.area === "extended_family").state, "stale");
    assert.equal(before.areas.find((a) => a.area === "health").state, "empty");

    const saved = await post("household", {
      person_id: "00000000-0000-4000-8000-000000000012",
      wife: before.wife.name,
      children: [...before.children.map(({ name, born }) => ({ name, born })), { name: "June", born: "2024-05-01" }],
      details: [{ area: "health", detail: "Dave is seeing a physical therapist" }, { area: "work", detail: before.areas.find((a) => a.area === "work").detail }],
    });
    assert.equal(saved.status, 200);
    const after = await read("household");
    assert.equal(after.person, "Dave Turner", "the session's man, whatever the body says");
    assert.ok(after.checked_in_at);
    const today = "2026-10-31";
    assert.deepEqual(after.areas.find((a) => a.area === "health"), { ...after.areas.find((a) => a.area === "health"), detail: "Dave is seeing a physical therapist", as_of: today, state: "current" });
    assert.equal(after.areas.find((a) => a.area === "work").as_of, before.areas.find((a) => a.area === "work").as_of);
    assert.equal(after.wife.as_of, before.wife.as_of);
    assert.equal(after.children.find((c) => c.name === "Owen").as_of, before.children[0].as_of);
    assert.equal(after.children.find((c) => c.name === "June").as_of, today);
    assert.equal((await post("household", { children: [{ name: "June", born: "soon" }] })).status, 400);
  });

  test("a check-in stays out of the podcast scripts", async () => {
    const { episodes } = await read("today");
    assert.ok(!JSON.stringify(episodes).includes("physical therapist"));
  });

  test("each logged screen shows on the leader's Team tab in Central time", async () => {
    const before = (await (await leader.get("/api/board")).json()).team.find((p) => p.name === "Dave Turner").tools_accessed.length;
    const logged = await post("tools", { tool: "Carry the Load" });
    assert.equal(logged.status, 200);
    const { at } = await logged.json();
    assert.equal((await post("tools", { tool: "Something else" })).status, 400);
    assert.equal((await post("tools", { tool: "<b>x</b>" })).status, 400);

    const { team } = await (await leader.get("/api/board")).json();
    const dave = team.find((p) => p.name === "Dave Turner");
    assert.equal(dave.tools_accessed.length, before + 1);
    assert.deepEqual(dave.tools_accessed[0], { tool: "Carry the Load", at });
    assert.ok(team.filter((p) => p.name !== "Dave Turner").every((p) => !p.tools_accessed.some((u) => u.at === at)));

    const browser = await chromium.launch();
    const context = await browser.newContext({ baseURL: base });
    await context.addCookies([{ name: "th_session", value: leader.cookie().split("=")[1], url: base }]);
    const page = await context.newPage();
    await page.goto("/team");
    const row = page.locator(".person", { hasText: "Dave Turner" }).locator(".tc-last");
    await row.waitFor();
    assert.equal(await row.textContent(), `Last on Carry the Load, ${new Date(at).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "America/Chicago" })}`);
    await browser.close();
  });

  test("a man's history is capped, keeping the newest", async () => {
    for (let i = 0; i < 60; i++) assert.equal((await post("tools", { tool: "Household" })).status, 200);
    const logged = await (await post("tools", { tool: "Sermon Workshop" })).json();
    const { team } = await (await leader.get("/api/board")).json();
    const uses = team.find((p) => p.name === "Dave Turner").tools_accessed;
    assert.equal(uses.length, 50);
    assert.deepEqual(uses[0], { tool: "Sermon Workshop", at: logged.at });
  });

  // Last, because it locks this address out for the rest of the run.
  test("repeated wrong passcodes lock the address, even for the right one", async () => {
    for (let i = 0; i < 5; i++) assert.equal((await post("sign-in", { email: MAN, passcode: "wrong" }, null)).status, 401);
    assert.equal((await post("sign-in", { email: MAN, passcode: manPasscode }, null)).status, 429);
  });
});

describe("with Supabase secrets", () => {
  const KEY = randomBytes(16).toString("hex");
  const PASSCODE = randomBytes(24).toString("hex");
  const SAM = "00000000-0000-4000-8000-000000000010";
  const SAM_USER = "10000000-0000-4000-8000-000000000010";
  const DAVE_USER = "10000000-0000-4000-8000-000000000011";
  const OTHER_LEADER = "00000000-0000-4000-8000-0000000000b2";
  const OTHER_USER = "10000000-0000-4000-8000-0000000000b2";
  const OTHER_DRAFT = "00000000-0000-4000-8000-0000000000b4";
  const EPISODE = "00000000-0000-4000-8000-0000000000e1";
  const TEAM_PASSWORD = randomBytes(12).toString("hex");
  const DEMO_TEAM_PASSWORD = randomBytes(12).toString("hex");
  const DEMO_PASSCODE = randomBytes(24).toString("hex");
  const DEMO_LEADER_EMAIL = "dan@demo.example.com";
  const PCO_SECRET = randomBytes(12).toString("hex");
  // A stand-in for Prep King's request endpoint: nothing here reaches the real queue.
  const prepKingCalls = [];
  let prepKingReply = { status: 200, body: { ok: true } };
  let prepKing;
  let fake;
  let base;
  // A stand-in for ElevenLabs: nothing here spends credits. Each reply is an ID3 tag plus a marker byte run.
  const ELEVEN_KEY = randomBytes(12).toString("hex");
  // The real leader's own saved ElevenLabs key, which the open demo voices with (Nov 27).
  const PROVIDENCE_ELEVEN_KEY = `sk_${randomBytes(16).toString("hex")}`;
  const voiced = [];
  let eleven;
  let scripter;
  const scriptAsks = [];
  const feedbackAsks = [];
  const SCRIPT_TOKEN = randomBytes(16).toString("hex");
  // Test-only token for the pastor's private feed. Not a production secret.
  const OWNER_TEST_TOKEN = "ab".repeat(32);
  const id3 = Buffer.concat([Buffer.from("ID3"), Buffer.from([4, 0, 0, 0, 0, 0, 5]), Buffer.from("xxxxx")]);
  const voiceBytes = (n) => Buffer.alloc(16_000 * 2, 0x10 + n);

  async function signInAs(userId) {
    fake.state.users[LEADER] = userId;
    const who = client(base);
    assert.equal((await who.post("/api/sign-in/code/request", { email: LEADER })).status, 200);
    const response = await who.post("/api/sign-in/code/verify", { email: LEADER, code: fake.state.code });
    return { who, response };
  }

  const rows = async (query, params) => (await fake.db.query(query, params)).rows;

  // One real catalog entry, filled with made-up bytes, so streaming and ranges can be checked exactly.
  const AUDIO = JSON.parse(readFileSync(new URL("../web/worker/content/audio.json", import.meta.url), "utf8"));
  const SEEDED = [...AUDIO].sort((a, b) => a.size - b.size)[0];
  const SEEDED_BYTES = Buffer.alloc(SEEDED.size);
  for (let i = 0; i < SEEDED.size; i++) SEEDED_BYTES[i] = (i * 31 + (i >> 11)) & 255;
  // Episode 1 stays in the catalog for the pastor's test feed. It is no longer approved onto the team feed.
  const EP01 = AUDIO.find((a) => a.id === "ep01");
  const EP01_BYTES = Buffer.alloc(EP01.size);
  for (let i = 0; i < EP01.size; i++) EP01_BYTES[i] = (i * 7 + (i >> 13)) & 255;
  // A custom episode with show notes, big enough to cross a 1 MiB chunk, on the public leadership feed.
  const SHOW = {
    id: "byo-a1b2c3d4e5f6",
    v: "note0001",
    title: "A Note for the Team",
    description: "Show notes for the men who lead.",
    seconds: 70,
    size: 1024 * 1024 + 64,
    chunks: 2,
    sent_at: "2020-01-01T00:00:00.000Z",
  };
  const SHOW_BYTES = Buffer.alloc(SHOW.size);
  for (let i = 0; i < SHOW.size; i++) SHOW_BYTES[i] = (i * 3 + 9) & 255;
  // Aristoi's premade pieces for Mon Nov 30 and Fri Dec 4 (fake bytes, a different fill per piece), and
  // the manifest the upload script writes. Wed Dec 2 is left off, so it reads "not on the site yet".
  const ARISTOI = JSON.parse(readFileSync(new URL("../web/worker/content/aristoi-content.json", import.meta.url), "utf8"));
  const SEG_SIZE = 3000;
  const SEGS = new Map();
  for (const date of ["2026-11-30", "2026-12-04"]) {
    for (const seg of ARISTOI.find((e) => e.date === date).segments.filter((x) => x.recorded)) {
      if (!SEGS.has(seg.segment_id)) SEGS.set(seg.segment_id, Buffer.alloc(SEG_SIZE, 0x60 + SEGS.size));
    }
  }
  async function seedAudio(persist) {
    const MiB = 1024 * 1024;
    const pairs = [];
    for (const [item, bytes] of [[SEEDED, SEEDED_BYTES], [EP01, EP01_BYTES], [SHOW, SHOW_BYTES]]) {
      for (let i = 0; i < item.chunks; i++) pairs.push({ key: `a:${item.id}:${item.v}:${i}`, value: bytes.subarray(i * MiB, (i + 1) * MiB).toString("base64"), base64: true });
    }
    pairs.push({
      key: `pub:${DEMO_CHURCH}:${SHOW.id}`,
      value: JSON.stringify({ id: SHOW.id, v: SHOW.v, title: SHOW.title, description: SHOW.description, seconds: SHOW.seconds, size: SHOW.size, chunks: SHOW.chunks, sent_at: SHOW.sent_at }),
    });
    // An older custom episode whose title and notes need HTML escaping on the public show page.
    pairs.push({
      key: `pub:${DEMO_CHURCH}:byo-aabbccddeeff`,
      value: JSON.stringify({ id: "byo-aabbccddeeff", v: "esc00001", title: "A <note> & prayer", description: "Thanks <all> & amen.", seconds: 95, size: 128, chunks: 1, sent_at: "2019-06-01T18:00:00.000Z" }),
    });
    const manifest = {};
    for (const [id, bytes] of SEGS) {
      pairs.push({ key: `seg:${id}:0`, value: bytes.toString("base64"), base64: true });
      manifest[id] = { size: bytes.length, chunks: 1, seconds: 1 };
    }
    pairs.push({ key: "seg:manifest", value: JSON.stringify(manifest) });
    const file = join(persist, "audio-seed.json");
    writeFileSync(file, JSON.stringify(pairs));
    const out = spawnSync("npx", ["wrangler", "kv", "bulk", "put", file, "--binding", "AUDIO_KV", "--local", "--persist-to", persist], { cwd: new URL("../web/", import.meta.url), encoding: "utf8" });
    assert.equal(out.status, 0, out.stderr);
  }

  before(async () => {
    fake = await startFakeSupabase({ port: 8804, key: KEY, users: { [LEADER]: SAM_USER } });
    await fake.db.exec(`
      insert into auth.users (id, email) values ('${SAM_USER}', 'sam@example.com'), ('${DAVE_USER}', 'dave@example.com'), ('${OTHER_USER}', 'lee@example.com');
      update twohats.memberships set user_id = '${SAM_USER}' where person_id = '${SAM}';
      update twohats.memberships set user_id = '${DAVE_USER}' where person_id = '${DAVE}';
      insert into twohats.churches (id, name, slug) values ('${OTHER_CHURCH}', 'Other Church (sample)', 'other');
      insert into twohats.people (id, church_id, first_name, last_name) values ('${OTHER_LEADER}', '${OTHER_CHURCH}', 'Lee', 'Other');
      insert into twohats.memberships (church_id, person_id, user_id, role) values ('${OTHER_CHURCH}', '${OTHER_LEADER}', '${OTHER_USER}', 'leader');
      insert into twohats.items (id, church_id, type, title, status, created_by) values ('${OTHER_DRAFT}', '${OTHER_CHURCH}', 'todo', 'Other church draft', 'draft', '${OTHER_LEADER}');
      insert into twohats.item_targets (item_id, all_members) values ('${OTHER_DRAFT}', true);
      insert into twohats.items (id, church_id, type, title, status, created_by, approved_by, approved_at, due_at, media_url)
        values ('${EPISODE}', '${DEMO_CHURCH}', 'podcast', 'An episode due this week', 'published', '${SAM}', '${SAM}', now(), now(), 'https://example.com/episode.mp3');
      insert into twohats.item_targets (item_id, all_members) values ('${EPISODE}', true);
      insert into twohats.agent_callers (church_id, phone, person_id, email) values
        ('${DEMO_CHURCH}', '+15555550111', '${DAVE}', 'Dave@Example.com'), ('${OTHER_CHURCH}', '+15555550112', '${OTHER_LEADER}', 'lee@example.com') on conflict do nothing;
      update twohats.agent_callers set email = 'Dave@Example.com' where person_id = '${DAVE}';
    `);
    prepKing = createServer((req, res) => {
      let raw = "";
      req.on("data", (d) => (raw += d));
      req.on("end", () => {
        prepKingCalls.push({ method: req.method, path: req.url, type: req.headers["content-type"], agent: req.headers["user-agent"], body: JSON.parse(raw || "null") });
        res.writeHead(prepKingReply.status, { "content-type": "application/json" });
        res.end(JSON.stringify(prepKingReply.body));
      });
    });
    await new Promise((resolve) => prepKing.listen(8806, resolve));
    eleven = createServer((req, res) => {
      let raw = "";
      req.on("data", (d) => (raw += d));
      req.on("end", () => {
        const url = new URL(req.url, "http://localhost");
        const ok = req.headers["xi-api-key"] === ELEVEN_KEY || req.headers["xi-api-key"] === PROVIDENCE_ELEVEN_KEY;
        if (!ok) {
          res.writeHead(401, { "content-type": "application/json" });
          return res.end(JSON.stringify({ detail: { status: "invalid_api_key" } }));
        }
        if (url.pathname === "/v1/user" || url.pathname === "/v1/user/subscription") {
          const sub = { tier: "creator", character_count: 157850, character_limit: 1000000, status: "active", next_character_count_reset_unix: 1796083200 };
          res.writeHead(200, { "content-type": "application/json" });
          return res.end(JSON.stringify({ first_name: "Test", subscription: sub, ...sub }));
        }
        if (url.pathname === "/v1/voices") {
          res.writeHead(200, { "content-type": "application/json" });
          return res.end(JSON.stringify({ voices: [
            { voice_id: "nPczCjzI2devNBz1zQrb", name: "Brian" },
            { voice_id: "pNInz6obpgDQGcFmaJgB", name: "Adam" },
          ] }));
        }
        voiced.push({ url: req.url, key: true, which: req.headers["xi-api-key"] === PROVIDENCE_ELEVEN_KEY ? "providence" : "secret", body: JSON.parse(raw || "null") });
        res.writeHead(200, { "content-type": "audio/mpeg" });
        res.end(Buffer.concat([id3, voiceBytes(voiced.length)]));
      });
    });
    await new Promise((resolve) => eleven.listen(8817, resolve));
    // Stands in for the call worker's /podcast-script (Sonnet). Long enough to need two voicing pieces.
    scripter = createServer((req, res) => {
      let raw = "";
      req.on("data", (d) => (raw += d));
      req.on("end", () => {
        if (req.headers.authorization !== `Bearer ${SCRIPT_TOKEN}`) {
          res.writeHead(403, { "content-type": "application/json" });
          return res.end(JSON.stringify({ error: "forbidden" }));
        }
        if (req.url === "/exam-feedback") {
          feedbackAsks.push(JSON.parse(raw || "null"));
          res.writeHead(200, { "content-type": "application/json" });
          return res.end(JSON.stringify({ feedback: { summary: "Clear and warm. Add why Scripture rules every other doctrine.", points: [
            { point: "God speaks", hit: true, note: "You said it plainly." },
            { point: "Scripture over experience", hit: false, note: "Say why we start with the Word." },
            { point: "Inspiration", hit: true, note: "Good." },
            { point: "Sufficiency", hit: false, note: "Name it." },
            { point: "Why it matters", hit: true, note: "Good." },
          ], verse: { reference: "2 Timothy 3:16-17", text: "All Scripture is breathed out by God." } } }));
        }
        scriptAsks.push(JSON.parse(raw || "null"));
        const para = "Good morning, men. Rest is a gift from God, not a reward for finishing. ".repeat(30).trim();
        res.writeHead(200, { "content-type": "application/json" });
        res.end(JSON.stringify({ script: `${para}\n\n${para}`, model: "claude-sonnet-5-5" }));
      });
    });
    await new Promise((resolve) => scripter.listen(8822, resolve));
    base = await startWorker(8803, { EXAM_FEEDBACK_TOKEN: SCRIPT_TOKEN, EXAM_FEEDBACK_URL: "http://localhost:8822/exam-feedback", PODCAST_SCRIPT_TOKEN: SCRIPT_TOKEN, PODCAST_SCRIPT_URL: "http://localhost:8822/podcast-script", LEADER_EMAIL: LEADER, LEADER_PASSCODE: PASSCODE, MAN_EMAIL: "dave@example.com", MAN_PASSCODE: PASSCODE, SUPABASE_URL: fake.url, SUPABASE_SERVICE_ROLE_KEY: KEY, TEAM_PASSWORD: TEAM_PASSWORD, TEAM_CHURCH_IDS: DEMO_CHURCH, PREPKING_URL: "http://localhost:8806/api/report-request", ELEVENLABS_API_KEY: ELEVEN_KEY, ELEVENLABS_API_URL: "http://localhost:8817", CONNECTOR_KEY: randomBytes(32).toString("base64"), GOOGLE_CLIENT_ID: "google-test-client", GOOGLE_CLIENT_SECRET: randomBytes(12).toString("hex"), GOOGLE_TOKEN_URL: "http://localhost:8818/token", GOOGLE_API_URL: "http://localhost:8818", PCO_CLIENT_ID: "pco-test-client", PCO_CLIENT_SECRET: PCO_SECRET, PCO_API_URL: "http://localhost:8818", DEMO_CHURCH_ID: "00000000-0000-4000-8000-0000000000d0", DEMO_LEADER_EMAIL, DEMO_LEADER_PASSCODE: DEMO_PASSCODE, DEMO_TEAM_PASSWORD, DEMO_OPEN: "on", OWNER_TEST_FEED_TOKEN: OWNER_TEST_TOKEN }, "web", { seed: seedAudio });
  }, { timeout: 120_000 });
  after(() => {
    prepKing?.close();
    eleven?.close();
    scripter?.close();
    return fake?.close();
  });

  test("the men's fake sign-in stays off beside real data, even with its secrets set", async () => {
    assert.equal((await client(base).post("/api/man/sign-in", { email: "dave@example.com", passcode: PASSCODE })).status, 503);
  });

  test("team sign-in: a man on the call line gets his own page and nothing else", async () => {
    const DAVE_PATH = "/grace/dturner";
    assert.equal((await client(base).get("/api/team/me")).status, 401);
    assert.equal((await client(base).post("/api/team/chat", { messages: [{ role: "user", content: "hi" }] })).status, 401);
    // An address not on the line, another church's man, and a wrong password all read the same.
    for (const [email, password] of [["nobody@example.com", TEAM_PASSWORD], ["lee@example.com", TEAM_PASSWORD], ["dave@example.com", "wrong-password"]]) {
      const response = await client(base).post("/api/team/sign-in", { email, password });
      assert.equal(response.status, 401, email);
      assert.equal((await response.json()).error, "That email or password didn't match.");
    }
    const dave = client(base);
    const signIn = await dave.post("/api/team/sign-in", { email: " DAVE@example.com ", password: TEAM_PASSWORD });
    assert.equal(signIn.status, 200);
    assert.equal((await signIn.json()).path, DAVE_PATH);
    const me = await (await dave.get("/api/team/me")).json();
    assert.deepEqual({ kind: me.kind, first_name: me.first_name, path: me.path }, { kind: "member", first_name: "Dave", path: DAVE_PATH });
    assert.equal(JSON.stringify(me).includes("@"), false);
    const page = await (await dave.get(`/api/team/page?path=${encodeURIComponent(DAVE_PATH)}`)).json();
    assert.equal(page.first_name, "Dave");
    assert.equal(page.own, true);
    assert.equal((await dave.get(`/api/team/page?path=${encodeURIComponent("/grace/swhitfield")}`)).status, 403);
    // No leader route opens for him.
    for (const path of ["/api/board", "/api/bots/aa", "/api/bots/web"]) assert.equal((await dave.get(path)).status, 401, path);
    assert.equal((await (await dave.get("/api/session")).json()).signed_in, false);
    // The call line isn't connected in this test, so the chat says so instead of answering.
    assert.equal((await dave.post("/api/team/chat", { messages: [{ role: "user", content: "When is Sunday service?" }] })).status, 503);
    assert.equal((await dave.post("/api/team/sign-out")).status, 200);
    assert.equal((await dave.get("/api/team/me")).status, 401);
  });

  test("Prep King: one request per press, as the signed-in man, matching Prep King's spec", async () => {
    assert.equal((await client(base).post("/api/team/prep-king", { passage: "Romans 8:28-39" })).status, 401);
    const dave = client(base);
    assert.equal((await dave.post("/api/team/sign-in", { email: "dave@example.com", password: TEAM_PASSWORD })).status, 200);
    const page = await (await dave.get(`/api/team/page?path=${encodeURIComponent("/grace/dturner")}`)).json();
    assert.deepEqual(page.requester, { name: "Dave Turner", email: "dave@example.com" });
    assert.equal(prepKingCalls.length, 0, "nothing is sent until he presses the button");
    assert.equal((await dave.post("/api/team/prep-king", { passage: "  " })).status, 400);
    assert.equal((await dave.post("/api/team/prep-king", { passage: "John 3", sunday: "next week" })).status, 400);
    assert.equal((await dave.post("/api/team/prep-king", { passage: "x".repeat(201) })).status, 400);
    assert.equal((await dave.post("/api/team/prep-king", { passage: "John 3", notes: "n".repeat(2001) })).status, 400);
    assert.equal(prepKingCalls.length, 0);
    // Whatever the browser says about who he is is ignored, and no honeypot field is ever sent.
    const sent = await dave.post("/api/team/prep-king", { passage: "Romans 8:28-39", sunday: "2026-11-29", notes: "Advent series", email: "someone@else.com", name: "Someone", website: "spam" });
    assert.equal(sent.status, 200);
    assert.equal(prepKingCalls.length, 1);
    assert.deepEqual(prepKingCalls[0], {
      method: "POST",
      path: "/api/report-request",
      type: "application/json",
      agent: "TwoHats/1.0 (providence)",
      body: { name: "Dave Turner", email: "dave@example.com", passage: "Romans 8:28-39", sunday: "2026-11-29", notes: "Advent series" },
    });
    assert.equal("website" in prepKingCalls[0].body, false);
    // No Sunday and no notes: neither key is sent.
    assert.equal((await dave.post("/api/team/prep-king", { passage: "Psalm 23", sunday: "" })).status, 200);
    assert.deepEqual(prepKingCalls[1].body, { name: "Dave Turner", email: "dave@example.com", passage: "Psalm 23" });
    // Prep King's own error text reaches him as it was sent.
    prepKingReply = { status: 400, body: { ok: false, error: "Please enter a passage like John 3:16." } };
    const failed = await dave.post("/api/team/prep-king", { passage: "Psalm 23" });
    assert.equal(failed.status, 400);
    assert.equal((await failed.json()).error, "Please enter a passage like John 3:16.");
    prepKingReply = { status: 500, body: { ok: false } };
    const down = await dave.post("/api/team/prep-king", { passage: "Psalm 24" });
    assert.equal(down.status, 502);
    assert.match((await down.json()).error, /Prep King didn't take that request/);
    prepKingReply = { status: 200, body: { ok: true } };
    assert.equal((await dave.post("/api/team/prep-king", { passage: "Psalm 1" })).status, 200);
    assert.equal((await dave.post("/api/team/prep-king", { passage: "Psalm 2" })).status, 429, "five an hour");
    assert.equal(prepKingCalls.length, 5);
    for (const call of prepKingCalls) assert.equal("website" in call.body, false);
  });

  test("team sign-in locks an address after five misses", async () => {
    for (let i = 0; i < 5; i++) assert.equal((await client(base).post("/api/team/sign-in", { email: "locked@example.com", password: "nope" })).status, 401);
    assert.equal((await client(base).post("/api/team/sign-in", { email: "locked@example.com", password: TEAM_PASSWORD })).status, 429);
  });

  test("the leader can open any man's page in his church, and has his own", async () => {
    const { who, response } = await signInAs(SAM_USER);
    assert.equal(response.status, 200);
    const me = await (await who.get("/api/team/me")).json();
    assert.equal(me.kind, "leader");
    assert.equal(me.path, "/grace/swhitfield");
    const page = await (await who.get(`/api/team/page?path=${encodeURIComponent("/grace/dturner")}`)).json();
    assert.deepEqual([page.first_name, page.own, page.viewer], ["Dave", false, "leader"]);
    assert.equal((await who.get(`/api/team/page?path=${encodeURIComponent("/other/lother")}`)).status, 404);
  });

  test("This Week shows this week's dates: the week's range and what the call line reads", async () => {
    const { who: sam } = await signInAs(SAM_USER);
    const [name, value] = sam.cookie().split("=");
    const browser = await chromium.launch();
    try {
      const ctx = await browser.newContext({ baseURL: base, viewport: { width: 1440, height: 1000 } });
      await ctx.addCookies([{ name, value, url: base }]);
      const page = await ctx.newPage();
      // The call worker isn't running here: stand in for it with ProvBot's dated schedule (made up).
      const spoken = "Coming up at Grace: Men's breakfast on Saturday, November 28. Sunday worship is at 10 AM.";
      await page.route("**/api/call-announcement", (route) => route.fulfill({ json: { church_id: "x", body: null, source: "provbot", spoken, preview: spoken, max: 600 } }));
      await page.goto("/this-week");
      await page.getByRole("heading", { name: "This Week", level: 1 }).waitFor();
      const { start } = weekRange(localDate(new Date(), "America/Chicago"));
      const d = (n) => new Date(Date.parse(`${start}T12:00:00Z`) + n * 86_400_000);
      const f = (x, o) => x.toLocaleDateString("en-US", { ...o, timeZone: "UTC" });
      const end = d(6);
      const range = `${f(d(0), { month: "long", day: "numeric" })} to ${f(end, d(0).getUTCMonth() === end.getUTCMonth() ? { day: "numeric" } : { month: "long", day: "numeric" })}`;
      await page.getByText(`Week of ${range}`, { exact: true }).waitFor();
      await page.getByText(spoken).waitFor();
      assert.equal(await page.getByText("Nothing set for this week.").count(), 0, "the schedule shows instead of 'Nothing set'");
      await page.getByText("Callers hear the AA Bot schedule.").waitFor();
      assert.equal(await page.getByText(/ProvBot/).count(), 0);
      await page.getByRole("button", { name: "Edit" }).click();
      await page.getByText("Leave it blank to read the upcoming schedule from AA Bot.").waitFor();
      await page.getByText(/Using the AA Bot schedule/).waitFor();
      assert.equal(await page.getByText(/ProvBot/).count(), 0);
      await page.getByText(/^All the men · (Due|Sent) [A-Z][a-z]{2}, [A-Z][a-z]{2} \d{1,2}$/).first().waitFor();
    } finally {
      await browser.close();
    }
  });

  describe("Podcast Planning", () => {
    const WEEK1 = "2026-11-30";
    const leaderOf = async () => (await signInAs(SAM_USER)).who;

    test("leaders only; five weeks a page, Aristoi's summary, sources, time left and empty slots per day", async () => {
      assert.equal((await client(base).get("/api/team/podcast")).status, 401);
      const dave = client(base);
      assert.equal((await dave.post("/api/team/sign-in", { email: "dave@example.com", password: TEAM_PASSWORD })).status, 200);
      assert.equal((await dave.get("/api/team/podcast")).status, 403);
      assert.equal((await dave.post("/api/team/podcast/week", { week_start: WEEK1, greeting: "x" })).status, 403);
      assert.equal((await dave.post("/api/team/podcast/ship", { week_start: WEEK1, day: "mon" })).status, 403);
      const { who: lee } = await signInAs(OTHER_USER);
      assert.deepEqual(await (await lee.get("/api/team/podcast")).json(), { available: false }, "not set up for a church without team pages");
      assert.equal((await lee.post("/api/team/podcast/week", { week_start: WEEK1, greeting: "x" })).status, 503);
      const sam = await leaderOf();
      const plan = await (await sam.get(`/api/team/podcast?from=${WEEK1}`)).json();
      assert.equal(plan.weeks.length, 5);
      assert.equal(plan.voicing_ready, true);
      assert.deepEqual(plan.imports, { planning_center: false, google_calendar: false });
      const [mon, wed, fri] = plan.weeks[0].days;
      assert.deepEqual([mon.date, wed.date, fri.date], ["2026-11-30", "2026-12-02", "2026-12-04"]);
      assert.equal(mon.aristoi.week_theme, "God keeps every promise He makes");
      assert.ok(mon.aristoi.summary.length > 40);
      assert.ok(mon.aristoi.sources.length >= 1);
      assert.equal(mon.aristoi.gap_to_30, "7:05");
      assert.ok(!mon.aristoi.segments.some((x) => x.slot === "intro" || x.slot === "outro"), "bumpers aren't listed");
      assert.ok(!JSON.stringify(plan).includes("/workspace"), "no box paths");
      assert.equal(mon.can_ship, true);
      assert.equal(mon.warning, null);
      assert.equal(wed.can_ship, false);
      assert.match(wed.blocked, /isn't on the site yet/);
      assert.deepEqual(fri.aristoi.needs_new, ["devotional leadership", "theology"]);
      assert.equal(fri.can_ship, true, "an empty slot warns but doesn't block");
      assert.match(fri.warning, /devotional leadership, theology/);
      const before = (await (await sam.get("/api/team/podcast?from=2026-11-16")).json()).weeks[0].days[0];
      assert.equal(before.aristoi, null);
      assert.equal(before.can_ship, false);
      assert.equal(JSON.stringify(plan).includes("\u2014"), false, "no em dashes");
      assert.equal((await sam.get("/api/team/podcast?from=2026-12-01")).status, 200, "a non-Monday falls back to this week");
    });

    test("greeting, notes and farewell save per week; Ship it stitches in show order into the private feed only", async () => {
      const sam = await leaderOf();
      assert.equal((await sam.post("/api/team/podcast/ship", { week_start: WEEK1, day: "mon" })).status, 409, "no greeting yet");
      assert.equal((await sam.post("/api/team/podcast/week", { week_start: WEEK1, greeting: "x".repeat(4001) })).status, 400);
      assert.equal((await sam.post("/api/team/podcast/week", { week_start: "2026-12-01", greeting: "Hi" })).status, 400);
      for (const [field, value] of [["greeting", "Good morning, men."], ["notes", "Elders meet Thursday. Pray for the Smiths."], ["farewell", "See you Sunday."]]) {
        assert.equal((await sam.post("/api/team/podcast/week", { week_start: WEEK1, [field]: value })).status, 200);
      }
      const saved = (await (await sam.get(`/api/team/podcast?from=${WEEK1}`)).json()).weeks[0];
      assert.deepEqual([saved.greeting, saved.notes, saved.farewell], ["Good morning, men.", "Elders meet Thursday. Pray for the Smiths.", "See you Sunday."]);
      assert.equal((await sam.post("/api/team/podcast/ship", { week_start: WEEK1, day: "wed" })).status, 409, "Wednesday's audio isn't on the site");

      voiced.length = 0;
      const shipped = await sam.post("/api/team/podcast/ship", { week_start: WEEK1, day: "mon" });
      assert.equal(shipped.status, 200);
      const { shipped: info } = await shipped.json();
      assert.equal(info.title, "Monday, Nov 30: God keeps every promise He makes");
      assert.equal(voiced.length, 3);
      assert.ok(voiced.every((v) => v.key && v.url.startsWith("/v1/text-to-speech/nPczCjzI2devNBz1zQrb") && v.body.model_id === "eleven_multilingual_v2"));
      assert.deepEqual(voiced.map((v) => v.body.text).sort(), ["Good morning, men.", "Here's what's coming up, and what we're praying about this week.\n\nElders meet Thursday. Pray for the Smiths.", "See you Sunday."].sort());
      assert.ok((await (await sam.get(`/api/team/podcast?from=${WEEK1}`)).json()).weeks[0].days[0].shipped?.at);

      // Show order: intro bumper, greeting, Aristoi's pieces, notes, farewell, outro bumper. Tags stripped.
      const dave = client(base);
      assert.equal((await dave.post("/api/team/sign-in", { email: "dave@example.com", password: TEAM_PASSWORD })).status, 200);
      const audio = await dave.get("/api/team/audio/ship-2026-11-30-mon");
      assert.equal(audio.status, 200);
      const bytes = Buffer.from(await audio.arrayBuffer());
      const segs = ARISTOI.find((e) => e.date === "2026-11-30").segments.filter((x) => x.recorded);
      const voice = 16_000 * 2;
      const order = voiced.map((v) => v.body.text);
      const marker = (text) => 0x10 + order.indexOf(text) + 1;
      const expected = [
        SEGS.get(segs[0].segment_id)[0],
        ...Array(1).fill(marker("Good morning, men.")),
        ...segs.slice(1, -1).map((x) => SEGS.get(x.segment_id)[0]),
        marker(order.find((t) => t.startsWith("Here's"))),
        marker("See you Sunday."),
        SEGS.get(segs.at(-1).segment_id)[0],
      ];
      const sizes = [SEG_SIZE, voice, ...segs.slice(1, -1).map(() => SEG_SIZE), voice, voice, SEG_SIZE];
      assert.equal(bytes.length, sizes.reduce((a, b) => a + b, 0));
      let at = 0;
      expected.forEach((value, i) => {
        assert.equal(bytes[at], value, `part ${i}`);
        at += sizes[i];
      });
      assert.equal((await dave.post("/api/team/feed", {})).status, 403, "only the pastor makes the team link");
      const { url: feedUrl } = await (await sam.post("/api/team/feed", {})).json();
      const feedPath = new URL(feedUrl).pathname;
      const xml = await (await fetch(`${base}${feedPath}`)).text();
      assert.ok(xml.includes("<title>PLT Podcast</title>"));
      assert.equal(xml.includes("Episode 1: A Steward Who Longs for the King"), false, "the premade episode is off the team feed");
      assert.ok(xml.indexOf("Monday, Nov 30: God keeps") > 0 && xml.indexOf("Monday, Nov 30") < xml.indexOf("A Note for the Team"), "the newest shipped episode sits above older ones");
      assert.equal(xml.includes("Theology, week"), false, "shipped episodes only");
      assert.equal(xml.includes("Smiths"), false, "prayer requests are in the audio only, not the feed text");
      assert.equal((await fetch(`${base}${feedPath.replace("podcast.xml", "ship-2026-11-30-mon.mp3")}`, { method: "HEAD" })).status, 200);
      const { who: lee } = await signInAs(OTHER_USER);
      assert.equal((await lee.get("/api/team/audio/ship-2026-11-30-mon")).status, 404, "another church can't hear it");

      // Friday ships with its empty slots, and says which; a re-ship replaces, one row.
      const friday = await (await sam.post("/api/team/podcast/ship", { week_start: WEEK1, day: "fri" })).json();
      assert.deepEqual(friday.shipped.empty_slots, ["devotional leadership", "theology"]);
      assert.equal((await sam.post("/api/team/podcast/ship", { week_start: WEEK1, day: "mon" })).status, 200);
      assert.equal((await rows("select v from twohats.podcast_ships where week_start = $1 and day = 'mon'", [WEEK1])).length, 1);
      assert.equal((await dave.get("/api/team/audio/ship-2026-11-30-mon")).status, 200);
    });

    test("Build your own: leader only, Sonnet writes, he edits, Brian voices a private draft that stays out of the feed", async () => {
      const dave = client(base);
      assert.equal((await dave.post("/api/team/sign-in", { email: "dave@example.com", password: TEAM_PASSWORD })).status, 200);
      assert.equal((await dave.get("/api/team/podcast/byo")).status, 403);
      assert.equal((await dave.post("/api/team/podcast/byo/script", { prompt: "x" })).status, 403);
      assert.equal((await dave.post("/api/team/podcast/byo/voice", { script: "x" })).status, 403);
      const { who: lee } = await signInAs(OTHER_USER);
      assert.equal((await lee.get("/api/team/podcast/byo")).status, 503, "not set up for a church without team pages");
      const sam = await leaderOf();
      const view = await (await sam.get("/api/team/podcast/byo")).json();
      assert.equal(view.voicing_ready, true);
      assert.deepEqual(view.limits, { prompt_chars: 2000, script_words: 3000, scripts_per_day: 20, voicings_per_day: 6 });
      assert.equal((await sam.post("/api/team/podcast/byo/script", { prompt: "   " })).status, 400);
      assert.equal((await sam.post("/api/team/podcast/byo/script", { prompt: "a".repeat(2001) })).status, 400);
      scriptAsks.length = 0;
      const wrote = await sam.post("/api/team/podcast/byo/script", { prompt: "Five minutes on rest for tired men." });
      assert.equal(wrote.status, 200);
      const { script, words, model } = await wrote.json();
      assert.equal(model, "claude-sonnet-5-5");
      assert.ok(words > 100);
      assert.equal(scriptAsks.length, 1);
      assert.equal(scriptAsks[0].prompt, "Five minutes on rest for tired men.");
      assert.match(scriptAsks[0].church_id, /^[0-9a-f-]{36}$/);
      assert.equal((await sam.post("/api/team/podcast/byo/voice", { script: "word ".repeat(3001) })).status, 400, "script cap");
      // His edit is what gets voiced, dashes smoothed.
      const edited = `Edited by the pastor \u2014 hello.\n\n${script}`;
      voiced.length = 0;
      const made = await sam.post("/api/team/podcast/byo/voice", { script: edited });
      assert.equal(made.status, 200);
      const { draft } = await made.json();
      assert.match(draft.id, /^byo-[0-9a-f]{12}$/);
      assert.ok(voiced.length >= 2, "split into pieces");
      assert.ok(voiced.every((v) => v.url.startsWith("/v1/text-to-speech/nPczCjzI2devNBz1zQrb") && v.body.model_id === "eleven_multilingual_v2"));
      assert.ok(voiced[0].body.text.startsWith("Edited by the pastor, hello."));
      assert.equal(voiced.map((v) => v.body.text).join(" ").replace(/\s+/g, " "), edited.replace(" \u2014", ",").replace(/\s+/g, " "));
      const audio = await sam.get(`/api/team/podcast/byo/audio/${draft.id}`);
      assert.equal(audio.status, 200);
      assert.equal(audio.headers.get("content-type"), "audio/mpeg");
      assert.equal((await audio.arrayBuffer()).byteLength, voiced.length * 16_000 * 2, "pieces joined, tags stripped");
      assert.equal((await dave.get(`/api/team/podcast/byo/audio/${draft.id}`)).status, 403, "a man can't play the pastor's draft");
      assert.equal((await dave.get(`/api/team/audio/${draft.id}`)).status, 404, "nor through the team audio route");
      assert.equal((await lee.get(`/api/team/podcast/byo/audio/${draft.id}`)).status, 503);
      const listed = await (await sam.get("/api/team/podcast/byo")).json();
      assert.equal(listed.drafts[0].id, draft.id);
      assert.equal(listed.scripts_left, view.scripts_left - 1);
      assert.equal(listed.voicings_left, view.voicings_left - 1);
      const feed = await (await sam.get("/api/team/feed")).json();
      assert.equal(feed.items.some((i) => i.id === draft.id), false, "never added to the feed");
      assert.equal((await rows("select 1 from twohats.podcast_ships where audio_id like 'byo-%'", [])).length, 0, "never in podcast_ships");
    });

    test("Voice this episode stitches a recording and a short reading, then Send to the team puts it on the feed", async () => {
      const sam = await leaderOf();
      const dave = client(base);
      assert.equal((await dave.post("/api/team/sign-in", { email: "dave@example.com", password: TEAM_PASSWORD })).status, 200);
      assert.equal((await dave.post("/api/team/podcast/byo/send", { id: "byo-0123456789ab" })).status, 403);
      const { who: lee } = await signInAs(OTHER_USER);
      assert.equal((await lee.post("/api/team/podcast/byo/send", { id: "byo-0123456789ab" })).status, 503);
      const seg = ARISTOI.find((e) => e.date === WEEK1).segments.find((x) => x.recorded && x.slot !== "intro" && x.slot !== "outro");
      assert.ok(seg, "need a seeded series segment");
      voiced.length = 0;
      const made = await sam.post("/api/team/podcast/byo/voice", {
        rundown: {
          intro: "Good morning, men.",
          outro: "See you Sunday.",
          script: "Keep the Sabbath when work runs long.",
          include_script: true,
          pieces: [
            { key: `series:${WEEK1}:${seg.segment_id}`, title: "A Steward Who Longs for the King", source: "series", segment_id: seg.segment_id },
            { key: "text:library:watson", title: "The First Commandment", source: "text", detail: "Thomas Watson", blurb: "Have no other gods. Fear Him, and love Him, and trust Him." },
          ],
        },
        for: { kind: "team" },
        targets: { weeks: [WEEK1], once: "Custom Salad" },
      });
      assert.equal(made.status, 200);
      const { draft } = await made.json();
      assert.equal(draft.feed_title, "Custom Salad");
      assert.equal(voiced.length, 4, "intro, short reading, script, outro");
      assert.deepEqual(voiced.map((v) => v.body.text), [
        "Good morning, men.",
        "A short reading from The First Commandment, by Thomas Watson. Have no other gods. Fear Him, and love Him, and trust Him.",
        "Keep the Sabbath when work runs long.",
        "See you Sunday.",
      ]);
      const bytes = Buffer.from(await (await sam.get(`/api/team/podcast/byo/audio/${draft.id}`)).arrayBuffer());
      const voice = 16_000 * 2;
      assert.equal(bytes.length, voice * 4 + SEG_SIZE);
      assert.equal(bytes[voice], SEGS.get(seg.segment_id)[0], "the recording sits after the intro");
      assert.equal((await dave.get(`/api/team/audio/${draft.id}`)).status, 404, "unpublished stays off the team audio route");
      const sent = await sam.post("/api/team/podcast/byo/send", { id: draft.id });
      assert.equal(sent.status, 200);
      const { sent: info } = await sent.json();
      assert.equal(info.title, "Custom Salad");
      let feed = await (await sam.get("/api/team/feed")).json();
      if (!feed.url) feed = await (await sam.post("/api/team/feed", {})).json();
      assert.equal(feed.items[0].id, draft.id);
      assert.equal(feed.items[0].title, "Custom Salad");
      const played = await dave.get(`/api/team/audio/${draft.id}`);
      assert.equal(played.status, 200);
      assert.equal((await played.arrayBuffer()).byteLength, bytes.length);
      const xml = await (await fetch(`${base}${new URL(feed.url).pathname}`)).text();
      assert.ok(xml.includes("Custom Salad"));
      assert.equal((await fetch(`${base}${new URL(feed.url).pathname.replace("podcast.xml", `${draft.id}.mp3`)}`, { method: "HEAD" })).status, 200);
      const pub = await fetch(`${base}/feed/plt/podcast.xml`);
      assert.equal(pub.status, 200);
      assert.equal(pub.headers.get("x-robots-tag"), null);
      assert.match(pub.headers.get("cache-control") || "", /^public/);
      const pubXml = await pub.text();
      assert.ok(pubXml.includes("<title>PLT Podcast</title>"));
      assert.ok(pubXml.includes("Custom Salad"));
      assert.equal(pubXml.includes("<itunes:block>"), false);
      assert.equal((await fetch(`${base}/feed/plt/${draft.id}.mp3`, { method: "HEAD" })).status, 200);
      assert.equal((await lee.get(`/api/team/audio/${draft.id}`)).status, 404);
      assert.equal((await rows("select 1 from twohats.podcast_ships where audio_id like 'byo-%'", [])).length, 0, "custom episodes stay out of the Mon/Wed/Fri ship table");
    });

    test("the pastor's private test feed is a separate token URL, seeded with Episode 1, and Send to My test feed leaves the team feed alone", async () => {
      const sam = await leaderOf();
      const dave = client(base);
      assert.equal((await dave.post("/api/team/sign-in", { email: "dave@example.com", password: TEAM_PASSWORD })).status, 200);
      const daveFeed = await (await dave.get("/api/team/test-feed")).json();
      assert.deepEqual(daveFeed, { available: false, url: null, items: [] }, "a team member does not see the test feed");
      assert.equal((await dave.post("/api/team/podcast/byo/send-test", { id: "byo-0123456789ab" })).status, 403);
      const { who: lee } = await signInAs(OTHER_USER);
      const leeFeed = await (await lee.get("/api/team/test-feed")).json();
      assert.deepEqual(leeFeed, { available: false, url: null, items: [] }, "another church's leader does not see the test feed");

      const mine = await (await sam.get("/api/team/test-feed")).json();
      assert.equal(mine.available, true);
      assert.equal(mine.url, `${base}/feed/mine/${OWNER_TEST_TOKEN}/podcast.xml`);
      assert.equal(mine.items.some((item) => item.id === "ep01" && item.title.includes("A Steward Who Longs for the King")), true, "seeded with Episode 1");
      const xml = await (await fetch(mine.url)).text();
      assert.ok(xml.startsWith("<?xml version=\"1.0\" encoding=\"UTF-8\"?>"));
      assert.ok(xml.includes("<rss version=\"2.0\""));
      assert.ok(xml.includes("<title>Two Hats: My test feed</title>"));
      assert.ok(xml.includes("<itunes:block>Yes</itunes:block>"));
      assert.ok(xml.includes(`${base}/icon-512.png`));
      assert.ok(xml.includes("Episode 1: A Steward Who Longs for the King"));
      assert.ok(xml.includes(`<enclosure url="${base}/feed/mine/${OWNER_TEST_TOKEN}/ep01.mp3"`));
      assert.ok(xml.includes("type=\"audio/mpeg\""));
      assert.ok(xml.includes("<itunes:duration>10:42</itunes:duration>"));
      const audioUrl = `${base}/feed/mine/${OWNER_TEST_TOKEN}/ep01.mp3`;
      const head = await fetch(audioUrl, { method: "HEAD" });
      assert.equal(head.status, 200);
      assert.equal(head.headers.get("content-type"), "audio/mpeg");
      const played = await fetch(audioUrl);
      assert.equal(played.status, 200);
      assert.equal(played.headers.get("content-type"), "audio/mpeg");
      assert.equal((await played.arrayBuffer()).byteLength, EP01.size);
      assert.equal((await fetch(`${base}/feed/mine/${"0".repeat(64)}/podcast.xml`)).status, 404, "wrong token");
      assert.equal((await fetch(`${base}/feed/${OWNER_TEST_TOKEN}/podcast.xml`)).status, 404, "the test token is not a team feed link");

      const applePage = await fetch(`${base}/feed/mine/${OWNER_TEST_TOKEN}/apple`);
      assert.equal(applePage.status, 200);
      assert.equal((applePage.headers.get("content-type") || "").split(";")[0].trim(), "text/html");
      assert.ok((applePage.headers.get("x-robots-tag") || "").includes("noindex"));
      const appleHtml = await applePage.text();
      const appleHref = `podcasts://${new URL(base).host}/feed/mine/${OWNER_TEST_TOKEN}/podcast.xml`;
      assert.ok(appleHtml.includes("<title>Two Hats: My test feed</title>"));
      assert.ok(appleHtml.includes(appleHref));
      assert.ok(appleHtml.includes("window.location"));
      assert.ok(appleHtml.includes("Add to Apple Podcasts"));
      assert.ok(appleHtml.includes("Not on iPhone? Copy this feed address into your podcast app"));
      assert.ok(appleHtml.includes(mine.url));
      assert.equal((await fetch(`${base}/feed/mine/${"0".repeat(64)}/apple`)).status, 404, "wrong token on the Apple page");

      voiced.length = 0;
      const made = await sam.post("/api/team/podcast/byo/voice", { script: "This is a private test listen.", targets: { once: "Private Taste Test" } });
      assert.equal(made.status, 200);
      const { draft } = await made.json();
      const sent = await sam.post("/api/team/podcast/byo/send-test", { id: draft.id });
      assert.equal(sent.status, 200);
      const after = await (await sam.get("/api/team/test-feed")).json();
      assert.equal(after.items[0].id, draft.id);
      assert.equal(after.items[0].title, "Private Taste Test");
      const testXml = await (await fetch(mine.url)).text();
      assert.ok(testXml.includes("Private Taste Test"));
      const testAudio = await fetch(`${base}/feed/mine/${OWNER_TEST_TOKEN}/${draft.id}.mp3`, { method: "HEAD" });
      assert.equal(testAudio.status, 200);
      assert.equal(testAudio.headers.get("content-type"), "audio/mpeg");

      let team = await (await sam.get("/api/team/feed")).json();
      if (!team.url) team = await (await sam.post("/api/team/feed", {})).json();
      assert.equal(team.items.some((item) => item.id === draft.id), false, "a test-feed send does not go to the team");
      const teamXml = await (await fetch(team.url)).text();
      assert.equal(teamXml.includes("Private Taste Test"), false);
      assert.equal(teamXml.includes("Episode 1: A Steward Who Longs for the King"), false, "the premade episode is off the team feed");
      assert.ok(teamXml.includes("<title>PLT Podcast</title>"));
      assert.equal(teamXml.includes("<itunes:block>"), false);
      assert.equal((await fetch(`${new URL(team.url).origin}${new URL(team.url).pathname.replace("podcast.xml", `${draft.id}.mp3`)}`)).status, 404);
    });

    test("the page: week tabs and three day cards, saves on leaving a box, Ship it confirms with the warning, and stacks on a phone", async () => {
      const { who: sam } = await signInAs(SAM_USER);
      const [name, value] = sam.cookie().split("=");
      const browser = await chromium.launch();
      try {
        const desk = await browser.newContext({ baseURL: base, viewport: { width: 1440, height: 1000 } });
        await desk.addCookies([{ name, value, url: base }]);
        const page = await desk.newPage();
        await page.goto("/podcasts");
        await page.getByRole("heading", { name: "Build an episode", level: 1 }).waitFor();
        // Page to the week of Nov 30 from whatever week it is now.
        // The page opens on the first premade week. Wait until the tabs are actually there, then
        // move to Nov 30 if this visit opened somewhere else.
        await page.locator(".pp-tab").first().waitFor();
        for (let i = 0; i < 20 && !(await page.getByRole("region", { name: "Week of Nov 30" }).count()); i++) {
          const tab = page.getByRole("navigation", { name: "Weeks" }).getByRole("button", { name: "Week of Nov 30" });
          if (await tab.count()) {
            await tab.click();
            break;
          }
          const now = await page.locator(".pp-tab.on").first().textContent();
          await page.getByRole("button", { name: Date.parse(`${now.replace("Week of ", "")}, 2026`) > Date.parse("Nov 30, 2026") ? "Earlier weeks" : "Later weeks" }).click();
          await page.waitForTimeout(300);
        }
        const week = page.getByRole("region", { name: "Week of Nov 30" });
        await week.waitFor();
        assert.equal(await page.locator(".pp-week").count(), 1, "one week at a time");
        assert.equal(await week.locator(".pp-day").count(), 3, "a card per drive");
        for (const h of ["Your intro", "This week's series", "Notes", "Your outro", "Ship it", "Publish to the team feed"]) await week.getByText(h, { exact: true }).first().waitFor();
        await week.getByText("God keeps every promise He makes").first().waitFor();
        assert.equal(await page.getByText(/aristoi/i).count(), 0, "the page does not say Aristoi");
        await page.getByRole("heading", { name: "Build your own", level: 2 }).waitFor();
        await page.getByRole("heading", { name: "Publish to the team feed", level: 2 }).waitFor();
        await page.getByRole("heading", { name: "Oh, and another thing", level: 3 }).waitFor();
        await page.getByText("Your own words.", { exact: true }).waitFor();
        await page.locator(".pp-hint", { hasText: "Publishes this day's episode to the men's private feed." }).first().waitFor();
        const help = await page.locator("details.eb-plain").textContent();
        assert.match(help ?? "", /add the episode to the public PLT Podcast feed/);
        assert.equal((help ?? "").includes("add the episode to the private feed"), false);
        await page.getByText(/A short add-on near the end\./).waitFor();
        await page.getByText("Brian is the AI narrator voice that reads your words and any short readings aloud, then they're joined with the recordings.").waitFor();
        assert.equal(await page.getByText("The demo doesn't make real links.").count(), 0, "a real church still gets its own feed, not the sample");
        await page.getByRole("checkbox", { name: "Include the Build your own script in this episode" }).waitFor();
        await week.getByText(/Your part:.*of 30:00/).first().waitFor();
        await week.getByText("You cover: devotional leadership, theology").waitFor();
        await week.getByText(/Pulls from Google Calendar or Planning Center/).waitFor();
        const greeting = week.getByLabel("Your intro");
        await greeting.fill("Good morning, men. A new week.");
        await week.getByLabel("Your outro").click();
        await week.getByText("Saved").first().waitFor();
        await page.reload();
        await page.getByRole("heading", { name: "Build an episode", level: 1 }).waitFor();
        await page.getByRole("button", { name: /Ship it|Re-ship/ }).first().waitFor();
        assert.equal(await page.getByRole("button", { name: /Ship it|Re-ship/ }).count() >= 3, true);
        await page.screenshot({ path: `${OUT}podcast-planning.png`, fullPage: true });

        const phone = await browser.newContext({ baseURL: base, viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 });
        await phone.addCookies([{ name, value, url: base }]);
        const pp = await phone.newPage();
        await pp.goto("/podcasts");
        await pp.getByRole("heading", { name: "Build an episode", level: 1 }).waitFor();
        await pp.getByRole("region", { name: "Your words" }).getByText("Your intro").waitFor();
        assert.equal(await pp.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), true, "cards stack on a phone, no sideways scroll");
        await pp.screenshot({ path: `${OUT}phone-podcast-planning.png`, fullPage: true });
      } finally {
        await browser.close();
      }
    });

    test("Ship it in the browser: the warning, the confirm, then shipped", async () => {
      const { who: sam } = await signInAs(SAM_USER);
      const [name, value] = sam.cookie().split("=");
      const browser = await chromium.launch();
      try {
        const ctx = await browser.newContext({ baseURL: base, viewport: { width: 1440, height: 1000 } });
        await ctx.addCookies([{ name, value, url: base }]);
        const page = await ctx.newPage();
        // The page asks the API for a given week; open it straight on Nov 30.
        await page.route("**/api/team/podcast", (route) => route.continue({ url: `${base}/api/team/podcast?from=${WEEK1}` }));
        await page.goto("/podcasts");
        const week = page.getByRole("region", { name: "Week of Nov 30" });
        await week.waitFor();
        const fri = week.getByRole("button", { name: /^(Ship it|Re-ship): Friday, Dec 4$/ });
        await fri.click();
        await week.getByText(/Heads up:/).waitFor();
        await week.getByRole("button", { name: "Ship Friday now" }).click();
        await week.getByText(/^Shipped /).first().waitFor();
        await page.screenshot({ path: `${OUT}podcast-shipped.png`, fullPage: true });
        const wed = week.getByRole("button", { name: /Wednesday, Dec 2$/ });
        assert.equal(await wed.isDisabled(), true);
        await week.getByText(/isn't on the site yet/).waitFor();
      } finally {
        await browser.close();
      }
    });

    test("opens on the first premade week, browse stays off private tables, and a draft records who it is for", async () => {
      const sam = await leaderOf();
      const today = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Chicago", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
      const { openingMonday } = await import("../web/src/builder-plan.ts");
      const opened = await (await sam.get("/api/team/podcast")).json();
      assert.equal(opened.from, openingMonday(null, today, ARISTOI[0].date, ARISTOI.at(-1).date));
      assert.ok(opened.weeks.some((week) => week.days.some((day) => day.aristoi)), "the opened page has a premade episode");
      for (const week of opened.weeks) {
        for (const day of week.days) {
          if (day.blocked) assert.doesNotMatch(day.blocked, /aristoi/i);
          if (day.warning) assert.doesNotMatch(day.warning, /aristoi/i);
        }
      }
      const missed = await sam.post("/api/team/podcast/ship", { week_start: "2026-11-16", day: "mon" });
      assert.equal(missed.status, 409);
      assert.doesNotMatch((await missed.json()).error, /aristoi/i);

      const dave = client(base);
      assert.equal((await dave.post("/api/team/sign-in", { email: "dave@example.com", password: TEAM_PASSWORD })).status, 200);
      assert.equal((await dave.get("/api/team/podcast/browse")).status, 403);
      const before = fake.state.requests.length;
      const browsed = await sam.get("/api/team/podcast/browse?q=grace%20(hold)");
      assert.equal(browsed.status, 200);
      const catalog = await browsed.json();
      assert.ok(Array.isArray(catalog.men) && catalog.men.length >= 1);
      assert.equal(catalog.men.some((man) => man.email || man.phone), false);
      assert.equal(JSON.stringify(catalog).includes("@"), false, "browse does not carry email addresses");
      assert.equal(JSON.stringify(catalog).includes("raw_transcript"), false);
      assert.ok(Array.isArray(catalog.sermons) && Array.isArray(catalog.texts));
      const hits = fake.state.requests.slice(before);
      assert.ok(hits.length >= 1, "browse asked Supabase");
      for (const hit of hits) assert.doesNotMatch(hit.table, /fidelis|private_study|token|oauth|lead/i);
      assert.ok(hits.some((hit) => hit.table === "sermons"));
      const sermonQuery = hits.find((hit) => hit.table === "sermons").query;
      assert.equal(sermonQuery.get("publish_hold"), "not.is.true");
      assert.equal(sermonQuery.get("preachers.publish_hold"), "not.is.true");
      assert.equal(sermonQuery.get("select").includes("raw_transcript"), false);

      const [man] = catalog.men;
      voiced.length = 0;
      const made = await sam.post("/api/team/podcast/byo/voice", {
        script: "Good morning, men. One short word.",
        for: { kind: "men", person_ids: [man.id] },
        targets: { weeks: ["2026-11-30"], once: "A custom word" },
        pieces: [{ title: "Hath He Said", kind: "men", person_ids: [man.id], weeks: ["2026-11-30", "2026-12-07"], once: "A custom word" }],
      });
      assert.equal(made.status, 200);
      const { draft } = await made.json();
      assert.equal(draft.for_label, man.name);
      assert.match(draft.targets_label, /Week of Nov 30/);
      assert.match(draft.targets_label, /One-off: A custom word/);
      assert.equal(draft.pieces[0].title, "Hath He Said");
      assert.equal(draft.pieces[0].audience, man.name);
      assert.match(draft.pieces[0].targets, /Week of Nov 30, week of Dec 7/i);
      const feed = await (await sam.get("/api/team/feed")).json();
      assert.equal(feed.items.some((item) => item.id === draft.id), false);
      const stranger = await sam.post("/api/team/podcast/byo/voice", { script: "Hello.", for: { kind: "men", person_ids: ["00000000-0000-4000-8000-00000000ffff"] } });
      assert.equal(stranger.status, 400);
      assert.match((await stranger.json()).error, /this church/);
    });
  });

  describe("the demo church", () => {
    // A made-up church with its own leader passcode and team password. Nothing in it is real, and it
    // must see nothing of the other churches.
    const D = (n) => `00000000-0000-4000-8000-0000000000${n}`;
    const DEMO = D("d0");
    const [DAN, WALT, RAY] = [D("d1"), D("d2"), D("d3")];
    const WALT_EMAIL = "walt@demo.example.com";
    before(async () => {
      await fake.db.exec(`
        insert into twohats.churches (id, name, slug) values ('${DEMO}', 'Demo Community Church', 'demo');
        insert into twohats.people (id, church_id, first_name, last_name, email) values
          ('${DAN}', '${DEMO}', 'Dan', 'Mercer', '${DEMO_LEADER_EMAIL}'),
          ('${WALT}', '${DEMO}', 'Walt', 'Hammond', '${WALT_EMAIL}'),
          ('${RAY}', '${DEMO}', 'Ray', 'Delgado', 'ray@demo.example.com');
        insert into twohats.memberships (church_id, person_id, role) values ('${DEMO}', '${DAN}', 'leader'), ('${DEMO}', '${WALT}', 'member'), ('${DEMO}', '${RAY}', 'member');
        insert into twohats.agent_callers (church_id, phone, person_id, email, created_at) values
          ('${DEMO}', '+15555550181', '${WALT}', '${WALT_EMAIL}', now() - interval '2 minutes'),
          ('${DEMO}', '+15555550182', '${RAY}', 'ray@demo.example.com', now() - interval '1 minute');
        insert into twohats.team_profiles (church_id, person_id, role_title, path_week, brother_id) values
          ('${DEMO}', '${WALT}', 'Deacon', 6, '${RAY}'), ('${DEMO}', '${RAY}', 'Small group leader', 3, '${WALT}');
        insert into twohats.podcast_weeks (church_id, week_start, greeting, notes, farewell) values
          ('${DEMO}', '2026-11-30', 'Morning, men of Demo Community.', 'Men''s breakfast Saturday 8 AM.', 'See you Sunday.');
      `);
    });

    const demoLeader = async () => {
      const who = client(base);
      assert.equal((await who.post("/api/sign-in/passcode", { email: DEMO_LEADER_EMAIL, passcode: DEMO_PASSCODE })).status, 200);
      return who;
    };

    test("the demo leader gets his own passcode, and neither passcode opens the other church", async () => {
      assert.equal((await client(base).post("/api/sign-in/passcode", { email: DEMO_LEADER_EMAIL, passcode: PASSCODE })).status, 401);
      assert.equal((await client(base).post("/api/sign-in/passcode", { email: LEADER, passcode: DEMO_PASSCODE })).status, 401);
      // The demo address can't ask for an emailed code either.
      assert.equal((await client(base).post("/api/sign-in/code/request", { email: DEMO_LEADER_EMAIL })).status, 403);
      const dan = await demoLeader();
      assert.equal((await (await dan.get("/api/session")).json()).signed_in, true);
    });

    test("board v2: the demo church gets its fictional faces and role lines; no other church gets a face", async () => {
      const dan = await demoLeader();
      const roster = await (await dan.get("/api/team/paths")).json();
      assert.deepEqual(roster.photos, { [WALT]: "/demo/avatars/walt-hammond-96.png", [RAY]: "/demo/avatars/ray-delgado-96.png" });
      assert.deepEqual(roster.roles, { [WALT]: "Deacon", [RAY]: "Small group leader" });
      for (const size of ["96", "192"]) {
        const res = await fetch(`${base}/demo/avatars/walt-hammond-${size}.png`);
        assert.equal(res.status, 200);
        assert.match(res.headers.get("content-type") ?? "", /image\/png/);
      }
      const { who: sam } = await signInAs(SAM_USER);
      const other = await (await sam.get("/api/team/paths")).json();
      assert.deepEqual(other.photos, {}, "a real church never gets made-up faces");
      const [name, value] = dan.cookie().split("=");
      const browser = await chromium.launch();
      try {
        const ctx = await browser.newContext({ baseURL: base, viewport: { width: 1440, height: 900 } });
        await ctx.addCookies([{ name, value, url: base }]);
        const page = await ctx.newPage();
        await page.goto("/team");
        await page.locator(".team-card-v2 img").first().waitFor();
        assert.equal(await page.locator(".team-card-v2 img").count(), 2);
        await page.locator(".person", { hasText: "Walt Hammond" }).getByText("Deacon").waitFor();
        await page.screenshot({ path: `${OUT}board-v2-demo-team.png` });
        // His activity: Team stays current, This Week doesn't light up, and ‹ Team goes back.
        await page.getByRole("link", { name: "Activity, Walt Hammond" }).click();
        await page.getByRole("heading", { name: "Walt Hammond", level: 1 }).waitFor();
        const nav = (n) => page.getByRole("navigation", { name: "Board" }).getByRole("link", { name: n, exact: true });
        assert.equal(await nav("Team").getAttribute("aria-current"), "page");
        assert.equal(await nav("This Week").getAttribute("aria-current"), null);
        assert.equal(await page.getByRole("link", { name: "Two Hats, go to This Week" }).getAttribute("href"), "/this-week");
        await page.locator(".back-link", { hasText: "Team" }).click();
        await page.getByRole("heading", { name: "Team", level: 1 }).waitFor();
        // This Week: a 20px face beside each demo man's first name.
        await page.getByRole("link", { name: "Two Hats, go to This Week" }).click();
        await page.getByRole("heading", { name: "This Week", level: 1 }).waitFor();
      } finally {
        await browser.close();
      }
    });

    test("open demo: Approve and Connect answer with a calm demo note, not a red error (Nov 27 QA)", async () => {
      const browser = await chromium.launch();
      try {
        const ctx = await browser.newContext({ baseURL: base, viewport: { width: 1440, height: 900 } });
        const page = await ctx.newPage();
        await page.goto("/demo");
        await page.getByRole("heading", { name: "This Week", level: 1 }).waitFor();

        // Show one waiting draft (another church's id, which the demo never touches) so there is something to approve.
        await page.route("**/api/board", async (route) => {
          const board = await (await route.fetch()).json();
          if (!board.drafts.length) {
            board.drafts = [{ id: OTHER_DRAFT, type: "devotional", title: "A draft waiting for approval", body: "Isaiah 40:31 for the drive in.", scripture_ref: "Isaiah 40:31", media_url: null, due_at: null, status: "draft", ai_generated: true, source_note: null, created_at: new Date().toISOString(), approved_at: null, approved_by: null, audience: { all_members: true }, audience_label: "All the men", recipient_count: 4, progress: [] }];
          }
          await route.fulfill({ json: board });
        });
        await page.goto("/drafts");
        await page.getByRole("heading", { name: "Drafts", level: 1 }).waitFor();
        const card = page.locator("article.draft").filter({ hasText: "A draft waiting for approval" });
        const note = (text) => page.locator("main p.notice[role=status]").filter({ hasText: text });
        // Approve: a calm note, and the card leaves the list as it would on a real church (Nov 27 QA, R6).
        await card.getByRole("button", { name: "Approve & send" }).click();
        await note(/^Demo: approved\. On a real church it would now go to the men's app/).waitFor();
        await card.waitFor({ state: "detached" });
        assert.equal(await page.locator(".tab-link .count").count(), 0, "the Drafts badge drops with it");
        assert.equal(await page.locator("main p.error").count(), 0, "no red error after a demo approve");
        // A reload brings the sample draft back. Edit, then Save changes: the form closes with a note.
        await page.reload();
        await card.waitFor();
        await card.getByRole("button", { name: "Edit" }).click();
        await page.getByLabel("Title").fill("A draft, edited by a judge");
        await page.getByRole("button", { name: "Save changes" }).click();
        await note(/^Demo: your changes would be saved/).waitFor();
        await card.waitFor();
        // Discard, then confirm: the card goes, with a note.
        await card.getByRole("button", { name: "Discard" }).click();
        await card.getByRole("button", { name: "Yes, discard it" }).click();
        await note(/^Demo: discarded\./).waitFor();
        await card.waitFor({ state: "detached" });
        assert.equal(await page.locator("main p.error").count(), 0, "no red error after a demo discard");

        await page.goto("/connectors");
        await page.getByRole("heading", { name: "Google Calendar", level: 2 }).waitFor();
        await page.getByRole("button", { name: "Connect Google Calendar" }).click();
        await page.locator(".cx-card p.notice").filter({ hasText: /opens Google's sign-in/ }).waitFor();
        assert.equal(await page.locator(".cx-card p.error").count(), 0, "no red error after a demo connect");
        await page.unrouteAll({ behavior: "ignoreErrors" });
      } finally {
        await browser.close();
      }
    });

    test("board v2 gaps: the open demo hides Providence internals, cites ESV, and keeps Connectors compact", async () => {
      const browser = await chromium.launch();
      try {
        const ctx = await browser.newContext({ baseURL: base, viewport: { width: 1440, height: 900 } });
        const page = await ctx.newPage();
        await page.goto("/demo");
        await page.getByRole("heading", { name: "This Week", level: 1 }).waitFor();
        const links = await page.locator(".tab-link").allTextContents();
        const podcasts = links.findIndex((label) => label.trim() === "Podcasts");
        assert.ok(podcasts >= 0, "Podcasts is in the sidebar");
        assert.equal(links[podcasts + 1].trim(), "Bots", "Bots sits right below Podcasts");
        assert.equal(links[links.findIndex((label) => label.includes("Library")) + 1].trim(), "Connectors");

        await page.goto("/bots/web");
        await page.getByRole("heading", { name: "Web Bot", level: 1 }).waitFor();
        // The demo explains the page instead of internal status (Nov 27 QA), and points to the working chat.
        await page.locator(".bot-soon-kicker").filter({ hasText: "Sample plan" }).waitFor();
        assert.equal(await page.getByText("Not enforced yet").count(), 0);
        assert.equal(await page.getByRole("link", { name: "Open the Web Bot on your page" }).getAttribute("href"), "/demo/dmercer#tools");
        const web = await page.locator("main").innerText();
        assert.doesNotMatch(web, /ProvBot/);
        assert.doesNotMatch(web, /pastoralrag/i);
        assert.doesNotMatch(web, /faq_content/);
        assert.match(web, /Demo Community Church/);
        const kicker = page.locator(".bot-soon-kicker");
        await kicker.waitFor();
        const kickerColor = await kicker.evaluate((el) => getComputedStyle(el).color);
        assert.notEqual(kickerColor, "rgb(184, 71, 47)", "the waiting kicker is not rust");

        const mine = (await (await page.request.get("/api/team/me")).json()).path;
        if (mine) {
          await page.goto(mine);
          await page.locator(".demo-bar").filter({ hasText: "This is your own page" }).waitFor();
        }
        await page.goto("/demo/whammond");
        await page.locator(".demo-bar").filter({ hasText: "one of your men's pages" }).waitFor();

        await page.goto("/connectors");
        await page.getByRole("heading", { name: "Connectors", level: 1 }).waitFor();
        await page.getByRole("heading", { name: "Calendar link (iCal)", level: 2 }).waitFor();
        const headings = await page.locator(".cx-grid h2").allInnerTexts();
        assert.deepEqual(headings, ["Calendar link (iCal)", "ElevenLabs", "Google Calendar", "Planning Center"]);
        assert.equal(await page.locator(".cx-chip").filter({ hasText: "workers.dev" }).count(), 0);
        await page.getByRole("heading", { name: "Coming soon", level: 2 }).waitFor();
        const cxText = await page.locator("main").innerText();
        assert.doesNotMatch(cxText, /prayer requests/);

        await page.goto("/library");
        await page.getByRole("heading", { name: "Content Library", level: 1 }).waitFor();
        await page.locator(".lib-piece").first().waitFor();
        assert.equal(await page.locator(".lib-desc").count(), 0);
        assert.ok(await page.getByRole("button", { name: "Show more" }).isVisible());

        // The open demo walks the intake on the made-up list (Nov 27 QA); a real church stays locked (see the onboarding tests).
        const onboardingCalls = [];
        page.on("request", (req) => {
          if (new URL(req.url()).pathname.startsWith("/api/onboarding/") && req.method() === "POST") onboardingCalls.push(new URL(req.url()).pathname);
        });
        await page.goto("/onboarding");
        await page.getByRole("status").filter({ hasText: "Demo walk-through" }).waitFor();
        assert.equal(await page.getByText("Onboarding isn't open yet").count(), 0);
        await page.getByLabel("Church name").fill("Demo Community Church");
        await page.getByRole("button", { name: "Continue" }).click();
        await page.getByRole("heading", { name: "Your team", level: 1 }).waitFor();
        await page.getByLabel("Man 1 name").fill("Nathan Brooks");
        await page.getByRole("button", { name: "Look up these men" }).click();
        await page.getByRole("heading", { name: "Check the matches", level: 1 }).waitFor();
        await page.getByText(/made-up sample church list/).first().waitFor();
        await page.goto("/onboarding/review");
        await page.getByRole("button", { name: "Finish setup" }).waitFor();
        assert.deepEqual(onboardingCalls, [], "the demo intake never posts to the server");
        await page.evaluate(() => localStorage.clear());

        await page.goto("/demo/whammond#tools");
        await page.getByRole("heading", { name: "Teaching Soon? Get a Prep King brief" }).waitFor();
        await page.getByLabel("Email").waitFor();
        const prepNotice = "Prep King isn't available in the demo. The brief is sent by an outside service, and we can't mark it as fictional Demo Community Church data, so nothing will be sent.";
        await page.getByText(prepNotice).waitFor();
        assert.equal(await page.getByText(/Sending as /).count(), 0);
        assert.equal(await page.getByText(/dan@demo\.example\.com/).count(), 0);
        const prep = page.locator("#prep-king");
        assert.doesNotMatch(await prep.innerText(), /Providence/);
        const banner = prep.locator(".hb-soon-banner");
        const bannerStyle = await banner.evaluate((el) => {
          const s = getComputedStyle(el);
          return { bg: s.backgroundColor, border: s.borderTopColor };
        });
        assert.equal(bannerStyle.bg, "rgb(230, 239, 242)");
        assert.equal(bannerStyle.border, "rgb(197, 214, 220)");
        const send = page.getByRole("button", { name: "Send to Prep King" });
        assert.equal(await send.isDisabled(), true);
        const sendStyle = await send.evaluate((el) => {
          const s = getComputedStyle(el);
          return { bg: s.backgroundColor, color: s.color };
        });
        assert.equal(sendStyle.bg, "rgb(232, 226, 212)");
        assert.equal(sendStyle.color, "rgb(93, 102, 112)");

        const body = await page.locator("body").innerText();
        assert.doesNotMatch(body, /\u2014/);
        assert.doesNotMatch(body, /Sovereign Grace/);
        assert.doesNotMatch(body, /Providence/);
      } finally {
        await browser.close();
      }
    });

    test("an unknown board address says it isn't here instead of showing This Week (Nov 27 QA)", async () => {
      const browser = await chromium.launch();
      try {
        const ctx = await browser.newContext({ baseURL: base, viewport: { width: 1440, height: 900 } });
        const page = await ctx.newPage();
        await page.goto("/demo");
        await page.getByRole("heading", { name: "This Week", level: 1 }).waitFor();
        for (const path of ["/study", "/settings", "/men", "/prep-king"]) {
          await page.goto(path);
          await page.getByRole("heading", { name: "That page isn't here", level: 1 }).waitFor();
          await page.waitForFunction(() => document.title === "Page not found · Two Hats", null, { timeout: 5000 }).catch(() => {});
          assert.equal(await page.title(), "Page not found · Two Hats", path);
          assert.equal(await page.locator(".tab-link.active").count(), 0, path);
        }
        await page.getByRole("link", { name: "Go to This Week", exact: true }).click();
        await page.getByRole("heading", { name: "This Week", level: 1 }).waitFor();
        for (const path of ["/this-week/", "/team", "/drafts", "/bots/aa", "/connectors", "/library", "/onboarding/season", "/podcasts/kickoff"]) {
          await page.goto(path);
          await page.locator("main h1").first().waitFor();
          assert.notEqual(await page.locator("main h1").first().innerText(), "That page isn't here", path);
        }
      } finally {
        await browser.close();
      }
    });

    test("open demo: every man's week has an exam question and an answer box, and Write my answer lands on it (Nov 27 QA)", async () => {
      const browser = await chromium.launch();
      try {
        const ctx = await browser.newContext({ baseURL: base, viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
        const page = await ctx.newPage();
        await page.goto("/demo");
        await page.getByRole("heading", { name: "This Week", level: 1 }).waitFor();
        // Ray is on week 3 (no lesson, no path prompt); Walt is on week 6 (a lesson with its own question).
        for (const [path, question] of [["/demo/rdelgado", /explain what you studied this week/], ["/demo/whammond", /foundational to every other doctrine/]]) {
          await page.goto(path);
          await page.getByRole("button", { name: "Write my answer" }).first().click();
          await page.getByRole("heading", { name: "Study to show yourself approved" }).waitFor();
          await page.getByRole("heading", { name: "Practice the exam question" }).waitFor();
          assert.match(await page.locator(".hb-prompt").innerText(), question, path);
          const box = page.getByLabel(/Your answer/);
          await box.waitFor();
          await page.waitForFunction(() => document.activeElement?.tagName === "TEXTAREA", null, { timeout: 5000 });
          assert.ok(await box.evaluate((el) => el === document.activeElement), `${path}: the answer box has focus`);
        }
      } finally {
        await browser.close();
      }
    });

    test("the demo leader sees only the demo church", async () => {
      const dan = await demoLeader();
      const board = await (await dan.get("/api/board")).text();
      for (const other of ["An episode due this week", "Other church draft", "Turner", "Grace Fellowship"]) assert.equal(board.includes(other), false, other);
      const { paths } = await (await dan.get("/api/team/paths")).json();
      assert.deepEqual(Object.keys(paths).sort(), [WALT, RAY].sort());
      assert.deepEqual(Object.values(paths).sort(), ["/demo/rdelgado", "/demo/whammond"]);
      assert.equal((await dan.get("/api/team/page?path=/demo/whammond")).status, 200);
      assert.equal((await dan.get("/api/team/page?path=/grace/dturner")).status, 404);
      assert.equal((await dan.get("/api/team/home?path=/grace/dturner")).status, 404);
      const lead = await (await dan.get("/api/team/lead")).text();
      assert.match(lead, /Hammond|Walt/);
      assert.equal(lead.includes("Turner"), false);
      const plan = await (await dan.get("/api/team/podcast?from=2026-11-30")).json();
      assert.equal(plan.available, true);
      assert.equal(plan.weeks[0].notes, "Men's breakfast Saturday 8 AM.");
      assert.equal(JSON.stringify(plan).includes("Good morning, men. A new week."), false, "not the other church's greeting");
      // Another church's draft can't be touched from here.
      const [draft] = await rows("select id from twohats.items where church_id = $1 and status = 'draft' limit 1", [DEMO_CHURCH]);
      assert.notEqual((await dan.post(`/api/drafts/${draft.id}/approve`)).status, 200);
      assert.equal((await rows("select status from twohats.items where id = $1", [draft.id]))[0].status, "draft");
      assert.equal((await dan.post("/api/team/lead/publish", { item_id: draft.id })).status >= 400, true);
      assert.equal((await rows("select status from twohats.items where id = $1", [draft.id]))[0].status, "draft");
      const cx = await (await dan.get("/api/connectors")).json();
      assert.ok(cx.connectors.every((c) => c.status !== "connected"));
    });

    test("open demo: Prep King shows its sample brief, since nothing is sent (Nov 27 QA)", async () => {
      const browser = await chromium.launch();
      try {
        const ctx = await browser.newContext({ baseURL: base, viewport: { width: 390, height: 844 } });
        const page = await ctx.newPage();
        await page.goto("/demo");
        await page.goto("/demo/whammond#tools");
        const sample = page.locator("a.hb-sample-brief");
        await sample.waitFor();
        assert.equal(await sample.getAttribute("href"), "/demo/prep-king-sample-psalm-23.pdf");
        assert.match(await sample.innerText(), /Psalm 23: Pursued by Goodness/);
        assert.equal(await page.getByRole("button", { name: "Send to Prep King" }).isDisabled(), true, "the demo still sends nothing");
        const pdf = await fetch(`${base}/demo/prep-king-sample-psalm-23.pdf`);
        assert.equal(pdf.status, 200);
        assert.match(pdf.headers.get("content-type") ?? "", /pdf/);
        assert.equal((await fetch(`${base}/demo/prep-king-sample-psalm-23-cover.jpg`)).status, 200);
      } finally {
        await browser.close();
      }
    });

    test("open demo: the drive shows how far in you are, and the demo never posts a listen (Nov 27 QA)", async () => {
      const browser = await chromium.launch({ args: ["--autoplay-policy=no-user-gesture-required"] });
      try {
        const ctx = await browser.newContext({ baseURL: base, viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
        const page = await ctx.newPage();
        // Four seconds of silence stands in for every clip.
        const rate = 8000, samples = rate * 4;
        const wav = Buffer.alloc(44 + samples);
        wav.write("RIFF", 0); wav.writeUInt32LE(36 + samples, 4); wav.write("WAVEfmt ", 8); wav.writeUInt32LE(16, 16);
        wav.writeUInt16LE(1, 20); wav.writeUInt16LE(1, 22); wav.writeUInt32LE(rate, 24); wav.writeUInt32LE(rate, 28);
        wav.writeUInt16LE(1, 32); wav.writeUInt16LE(8, 34); wav.write("data", 36); wav.writeUInt32LE(samples, 40); wav.fill(128, 44);
        await page.route("**/api/team/audio/**", (route) => route.fulfill({ status: 200, contentType: "audio/wav", body: wav }));
        const posts = [];
        page.on("request", (r) => r.method() === "POST" && posts.push(new URL(r.url()).pathname));
        await page.goto("/demo");
        await page.getByRole("heading", { name: "This Week", level: 1 }).waitFor();
        await page.goto("/demo/whammond");
        const play = page.getByRole("button", { name: /^Play .*'s drive$/ });
        await play.click();
        const bar = page.getByRole("progressbar", { name: /'s drive: listened$/ });
        await bar.waitFor();
        await page.locator(".hb-drive-time").waitFor();
        await page.waitForFunction(() => Number(document.querySelector(".hb-drive-playbar")?.getAttribute("aria-valuenow")) >= 1, null, { timeout: 10000 });
        assert.match(await page.locator(".hb-drive-time").innerText(), /0:0\d/);
        await page.getByRole("button", { name: /^Pause .*'s drive$/ }).click();
        assert.equal(posts.filter((p) => p === "/api/team/played").length, 0, "the open demo doesn't ask to record a listen");
        await page.unrouteAll({ behavior: "ignoreErrors" });
      } finally {
        await browser.close();
      }
    });

    test("demo men use the demo password only, and see only their own page", async () => {
      assert.equal((await client(base).post("/api/team/sign-in", { email: WALT_EMAIL, password: TEAM_PASSWORD })).status, 401);
      assert.equal((await client(base).post("/api/team/sign-in", { email: "dave@example.com", password: DEMO_TEAM_PASSWORD })).status, 401);
      const walt = client(base);
      const signIn = await walt.post("/api/team/sign-in", { email: WALT_EMAIL, password: DEMO_TEAM_PASSWORD });
      assert.equal(signIn.status, 200);
      assert.equal((await signIn.json()).path, "/demo/whammond");
      assert.equal((await walt.get("/api/team/page?path=/demo/whammond")).status, 200);
      assert.equal((await walt.get("/api/team/page?path=/demo/rdelgado")).status, 403);
      assert.equal((await walt.get("/api/team/page?path=/grace/dturner")).status, 403);
      assert.equal((await walt.get("/api/team/paths")).status, 403);
      assert.equal((await walt.get("/api/board")).status, 401);
      const home = await (await walt.get("/api/team/home?path=/demo/whammond")).text();
      assert.equal(home.includes("Turner") || home.includes("An episode due this week"), false);
      // The demo church is flagged, so its Study page shows a note, not the real self-sabotage tool.
      assert.equal(JSON.parse(home).church.demo, true);
      assert.equal((await walt.post("/api/team/study", { key: "check:6", status: "done" })).status, 200, "the I took it tick works on demo data");
      assert.equal((await (await walt.get("/api/team/home?path=/demo/whammond")).json()).study.marks["check:6"].status, "done");
      // The real team still signs in with its own password.
      assert.equal((await client(base).post("/api/team/sign-in", { email: "dave@example.com", password: TEAM_PASSWORD })).status, 200);
    });

    // The open demo (Nov 27): /demo signs any visitor in as Dan, the made-up leader, with no password.
    const sessionFrom = (response) => response.headers.getSetCookie().map((c) => c.split(";")[0]).find((c) => /^th_session=[0-9a-f]{64}$/.test(c));
    const openDemo = async (path = "/demo", cookie = "") => {
      const response = await fetch(`${base}${path}`, { redirect: "manual", headers: cookie ? { cookie } : {} });
      const who = client(base);
      const set = sessionFrom(response);
      if (set) who.setCookie(set);
      return { response, who, set };
    };

    test("open demo: a saved script longer than the voicing cap is shortened when the page loads", async () => {
      const { who, set } = await openDemo();
      const caps = await (await who.get("/api/team/podcast/byo")).json();
      const long = "Rest is a gift from God. ".repeat(160);
      assert.ok(long.length > caps.demo.voice_chars);
      const [name, value] = set.split("=");
      const browser = await chromium.launch();
      try {
        const ctx = await browser.newContext({ baseURL: base });
        await ctx.addCookies([{ name, value, url: base }]);
        await ctx.addInitScript((saved) => localStorage.setItem("th.episode-builder.v1", saved), JSON.stringify({
          intro: "", outro: "", another: "", script: long, includeScript: true, audience: "team", men: [], weeks: ["2026-11-30"], once: "", pieces: [],
        }));
        const page = await ctx.newPage();
        await page.goto("/podcasts");
        await page.waitForFunction((max) => {
          const el = document.querySelector("#byo-script");
          return el instanceof HTMLTextAreaElement && el.value.length > 40 && el.value.length <= max;
        }, caps.demo.voice_chars);
        const shown = await page.locator("#byo-script").inputValue();
        assert.ok(shown.length <= caps.demo.voice_chars);
        assert.equal(await page.getByText(/It's \d/).count(), 0);
        await page.locator("#byo-script").fill("Rest is a gift.");
        assert.equal(await page.getByText(/over this visit's limit/).count(), 0);
      } finally {
        await browser.close();
      }
    });

    test("open demo: the feed card shows a sample link, and the builder explains itself in plain words", async () => {
      const { who, set } = await openDemo();
      assert.ok(set, "a demo session");
      const caps = await (await who.get("/api/team/podcast/byo")).json();
      assert.ok(caps.demo?.voice_chars > 0);
      assert.equal((await (await who.get("/api/team/feed")).json()).url, null);
      const [name, value] = set.split("=");
      const browser = await chromium.launch();
      try {
        const ctx = await browser.newContext({ baseURL: base, viewport: { width: 1280, height: 900 } });
        await ctx.addCookies([{ name, value, url: base }]);
        const page = await ctx.newPage();
        await page.goto("/podcasts");
        await page.getByRole("heading", { name: "Build an episode", level: 1 }).waitFor();
        const subscribe = page.getByRole("region", { name: "Subscribe in your podcast app" });
        await subscribe.getByText(`${base}/feed/plt/podcast.xml`).waitFor();
        assert.equal(/private|keep it inside the team/i.test(await subscribe.innerText()), false);
        assert.equal(await page.getByText("https://twohats.example/feed/sample/podcast.xml").count(), 0);
        assert.equal(await page.getByRole("button", { name: "Make the team's feed link" }).count(), 0);
        await page.getByText("Your own words.", { exact: true }).waitFor();
        await page.locator(".pp-hint", { hasText: "Publishes this day's episode to the men's private feed." }).first().waitFor();
        await page.getByText(/A short add-on near the end\./).waitFor();
        await page.getByText("Brian is the AI narrator voice that reads your words and any short readings aloud, then they're joined with the recordings.").waitFor();
        assert.equal(await page.getByText("a minute or two").count(), 0);
        assert.equal(await page.getByText(/add an ElevenLabs key on Connectors/).count(), 0);
        const capLabel = caps.demo.voice_chars.toLocaleString("en-US");
        await page.getByText(new RegExp(`/ ${capLabel} characters`)).first().waitFor();
        // Writing a script here would spend the demo's shared per-visitor script cap, which the cap test needs.
        await page.getByRole("button", { name: "Write the script" }).waitFor();
        const byo = readFileSync(new URL("../web/src/BuildYourOwn.tsx", import.meta.url), "utf8");
        assert.match(byo, /Make it shorter/);
        assert.match(byo, /about 30 seconds/);
        assert.match(byo, /Voicing is resting right now in the demo; try again later or read the script/);
        // Demo drafts expire after a day (keepSeconds 24h); real churches keep 30 days.
        assert.match(byo, /Demo drafts are cleared after 24 hours/);
        assert.match(byo, /Drafts are kept for 30 days until you send an episode to the team from the card above/);
        assert.doesNotMatch(byo, /\u2014/);
        // The counter and the note use the visitor's own turns, and say so when the whole demo runs out.
        assert.match(byo, /Everyone trying the demo has used today's/);
        assert.match(byo, /left for you today/);
        assert.match(byo, /voiced \$\{n === 1 \? "draft" : "drafts"\}/);
        const capsSrc = readFileSync(new URL("../web/worker/demo-open.ts", import.meta.url), "utf8");
        assert.match(capsSrc, /"byo-voice": \{ visitor: 3, total: 25,/);
        assert.match(capsSrc, /cap\.visitor === 1 \? cap\.one : cap\.label/);
      } finally {
        await browser.close();
      }
    });

    test("open demo: slow loads say what is loading instead of a blank grey block (Nov 27 QA)", async () => {
      const browser = await chromium.launch();
      try {
        const ctx = await browser.newContext({ baseURL: base, viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
        const page = await ctx.newPage();
        await page.goto("/demo");
        await page.getByRole("heading", { name: "This Week", level: 1 }).waitFor();
        // Hold the slow reads until the loading line has been seen.
        let release;
        const held = new Promise((resolve) => { release = resolve; });
        await page.route(/\/api\/(team\/lead|board)(\?|$)/, async (route) => { await held; await route.continue(); });
        await page.goto("/drafts");
        await page.getByRole("status").filter({ hasText: "Loading drafts…" }).waitFor();
        release();
        await page.getByRole("heading", { name: "Drafts", level: 1 }).waitFor();
        await page.getByRole("status").filter({ hasText: "Loading drafts…" }).waitFor({ state: "detached" });
        let releaseLead;
        const heldLead = new Promise((resolve) => { releaseLead = resolve; });
        await page.unrouteAll({ behavior: "ignoreErrors" });
        await page.route(/\/api\/team\/lead(\?|$)/, async (route) => { await heldLead; await route.continue(); });
        await page.goto("/demo/whammond#lead");
        await page.getByRole("status").filter({ hasText: /^Loading your team/ }).waitFor();
        releaseLead();
        await page.getByRole("status").filter({ hasText: /^Loading your team/ }).waitFor({ state: "detached" });
        await page.unrouteAll({ behavior: "ignoreErrors" });
      } finally {
        await browser.close();
      }
    });

    test("open demo: /demo with no cookie lands on Dan's This Week board, and every man's page opens as his pastor", async () => {
      const { response, who, set } = await openDemo();
      assert.equal(response.status, 302);
      assert.equal(response.headers.get("location"), "/");
      assert.ok(set, "a session cookie is set");
      assert.match(response.headers.getSetCookie().find((c) => c.startsWith("th_session=") && c.includes(set.split("=")[1])), /HttpOnly; SameSite=Strict/);
      const session = await (await who.get("/api/session")).json();
      assert.equal(session.signed_in, true);
      assert.equal(session.demo, true);
      assert.equal(session.email, DEMO_LEADER_EMAIL);
      const board = await who.get("/api/board");
      assert.equal(board.status, 200);
      const text = await board.text();
      for (const other of ["An episode due this week", "Other church draft", "Turner", "Grace Fellowship"]) assert.equal(text.includes(other), false, other);
      const { paths } = await (await who.get("/api/team/paths")).json();
      assert.deepEqual(Object.values(paths).sort(), ["/demo/rdelgado", "/demo/whammond"]);
      for (const path of Object.values(paths)) {
        assert.equal((await who.get(`/api/team/page?path=${path}`)).status, 200, path);
        assert.equal((await who.get(`/api/team/home?path=${path}`)).status, 200, path);
      }
      assert.equal((await who.get("/api/team/podcast?from=2026-11-30")).status, 200);
      assert.equal((await who.get("/api/team/lead")).status, 200);
      // A man's page link works with no cookie too: it signs the visitor in as Dan and serves the app.
      const page = await openDemo("/demo/rdelgado");
      assert.equal(page.response.status, 200);
      assert.match(page.response.headers.get("content-type") ?? "", /text\/html/);
      assert.ok(page.set);
      assert.equal((await page.who.get("/api/team/page?path=/demo/rdelgado")).status, 200);
      // A visitor already in the demo keeps his session.
      const again = await openDemo("/demo", set);
      assert.equal(again.response.status, 302);
      assert.equal(again.set, undefined);
      // The faces still come straight from the files.
      assert.equal((await fetch(`${base}/demo/avatars/walt-hammond-96.png`)).status, 200);
    });

    test("open demo: the account links keep a gap at phone and desk widths (Nov 27 QA)", async () => {
      const browser = await chromium.launch();
      try {
        for (const viewport of [{ width: 360, height: 780 }, { width: 390, height: 844 }, { width: 430, height: 932 }, { width: 1280, height: 800 }, { width: 1440, height: 900 }]) {
          const ctx = await browser.newContext({ baseURL: base, viewport });
          const page = await ctx.newPage();
          // Live, Dan has a home page, so "My home page" sits beside Sign out; give him one here too.
          await page.route("**/api/team/me", async (route) => {
            const me = await (await route.fetch()).json();
            await route.fulfill({ json: me && typeof me === "object" ? { ...me, path: me.path ?? "/demo/whammond" } : me });
          });
          await page.goto("/demo");
          await page.getByRole("heading", { name: "This Week", level: 1 }).waitFor();
          await page.locator(".account").getByRole("link", { name: "My home page" }).waitFor();
          const out = page.locator(".account").getByRole("button", { name: "Sign out" });
          await out.waitFor();
          // Measure once the lockup image and fonts have settled, so nothing moves mid-measure.
          await page.waitForLoadState("networkidle");
          await page.evaluate(async () => { await document.fonts.ready; await Promise.all([...document.images].map((img) => img.complete ? null : img.decode().catch(() => null))); });
          const links = page.locator(".account .text-link");
          const boxes = [];
          for (let i = 0; i < (await links.count()); i++) boxes.push(await links.nth(i).boundingBox());
          for (let i = 1; i < boxes.length; i++) {
            const [a, b] = [boxes[i - 1], boxes[i]];
            const sameLine = Math.abs(a.y - b.y) < 4;
            if (sameLine) assert.ok(b.x - (a.x + a.width) >= 8, `${viewport.width}px: a gap between the account links`);
          }
          // Nov 27 QA: nothing in the account row sits on the demo banner or on the brand.
          const overlaps = (a, b) => a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;
          const bar = await page.locator(".demo-bar").boundingBox();
          const brand = await page.locator(".sidebar .brand-lockup").boundingBox();
          for (const box of boxes) {
            assert.equal(overlaps(box, bar), false, `${viewport.width}px: an account link covers the demo banner`);
            if (viewport.width <= 760) assert.equal(overlaps(box, brand), false, `${viewport.width}px: an account link covers the brand`);
            // Nov 27 QA: on a desk the sidebar footer sits inside the window, under the demo banner.
            if (viewport.width > 760) assert.ok(box.y + box.height <= viewport.height, `${viewport.width}x${viewport.height}: the account links are inside the window`);
          }
          await ctx.close();
        }
      } finally {
        await browser.close();
      }
    });

    test("open demo: an anonymous demo session can never read or write another church's data", async () => {
      const { who } = await openDemo();
      for (const path of ["/grace/dturner", "/grace/sam"]) {
        assert.equal((await who.get(`/api/team/page?path=${path}`)).status, 404, path);
        assert.equal((await who.get(`/api/team/home?path=${path}`)).status, 404, path);
        assert.notEqual((await who.get(`/api/team/activity?path=${path}`)).status, 200, path);
      }
      for (const read of ["/api/team/lead", "/api/team/paths", "/api/board", "/api/team/podcast?from=2026-11-30", "/api/bots/aa", "/api/connectors"]) {
        const body = await (await who.get(read)).text();
        for (const other of ["Turner", "Grace Fellowship", "Other church draft", "Good morning, men. A new week."]) assert.equal(body.includes(other), false, `${read}: ${other}`);
      }
      // Another church's drafts: nothing changes, whatever id is sent.
      const [graceDraft] = await rows("select id from twohats.items where church_id = $1 and status = 'draft' limit 1", [DEMO_CHURCH]);
      const before = await rows("select id, status, title from twohats.items order by id");
      for (const id of [graceDraft.id, OTHER_DRAFT]) {
        const approved = await who.post(`/api/drafts/${id}/approve`);
        assert.equal(approved.status, 200);
        assert.equal((await approved.json()).demo, true);
        assert.equal((await who.post(`/api/drafts/${id}/edit`, { title: "Vandalized" })).status, 200);
        assert.equal((await who.post("/api/team/lead/publish", { item_id: id })).status, 403);
        assert.equal((await who.post("/api/team/lead/discard", { item_id: id })).status, 403);
      }
      assert.deepEqual(await rows("select id, status, title from twohats.items order by id"), before, "no item anywhere changed");
    });

    test("open demo: writes and sends are simulated or refused, so nothing is saved and nothing reaches anyone", async () => {
      const { who } = await openDemo();
      const tables = ["items", "item_targets", "item_events", "team_profiles", "podcast_weeks", "podcast_ships", "agent_callers", "bot_settings", "call_announcements", "care_log", "study_marks", "connectors", "brotherhood_posts"];
      const snapshot = async () => Object.fromEntries(await Promise.all(tables.map(async (t) => [t, await rows(`select * from twohats.${t} order by 1`).catch(() => null)])));
      const before = await snapshot();
      const calls = prepKingCalls.length;
      const voicedBefore = voiced.length;
      const refused = [
        ["/api/team/lead/send", { type: "announcement", title: "Hello", body: "x", to: "all" }],
        ["/api/team/note", { item_id: OTHER_DRAFT, kind: "reply", body: "x" }],
        ["/api/team/study", { key: "check:6", status: "done" }],
        ["/api/team/care", { who: "Someone", note: "x" }],
        ["/api/team/played", { item_id: "ep01" }],
        ["/api/team/podcast/week", { week_start: "2026-11-30", greeting: "Vandalized" }],
        ["/api/team/podcast/ship", { week_start: "2026-11-30", day: "mon" }],
        ["/api/team/feed", {}],
        ["/api/team/lead/profile", { person_id: WALT, role_title: "Vandal" }],
        ["/api/bots/aa", { elder: { person_id: WALT, phone: "9135550100" } }],
        ["/api/bots/web", { resources: {} }],
        ["/api/call-announcement", { body: "Vandalized" }],
        ["/api/connectors/ical/connect", { feed_url: "https://example.com/a.ics" }],
        ["/api/connectors/elevenlabs/connect", { api_key: "x" }],
        ["/api/connectors/google/connect", {}],
        ["/api/onboarding/sheet", { url: "https://example.com" }],
      ];
      for (const [path, body] of refused) {
        const response = await who.post(path, body);
        assert.equal(response.status, 403, path);
        assert.match((await response.json()).error, /demo/i, path);
      }
      assert.equal(prepKingCalls.length, calls, "Prep King was never called");
      assert.equal(voiced.length, voicedBefore, "nothing was voiced");
      assert.deepEqual(await snapshot(), before, "nothing in the database changed");
    });

    test("open demo: the builder still refuses Ship it, the feed link, and a week save", async () => {
      const { who, set } = await openDemo();
      const browser = await chromium.launch();
      try {
        const desk = await browser.newContext({ baseURL: base, viewport: { width: 1440, height: 1000 } });
        await desk.addCookies([{ name: "th_session", value: set.split("=")[1], url: base }]);
        const page = await desk.newPage();
        await page.goto("/podcasts");
        await page.getByRole("heading", { name: "Build an episode", level: 1 }).waitFor();
        await page.getByRole("heading", { name: "Publish to the team feed", level: 2 }).waitFor();
        const subscribe = page.getByRole("region", { name: "Subscribe in your podcast app" });
        await subscribe.getByText(`${base}/feed/plt/podcast.xml`).waitFor();
        assert.equal(/private|keep it inside the team/i.test(await subscribe.innerText()), false);
        assert.equal(await page.getByText("https://twohats.example/feed/sample/podcast.xml").count(), 0);
        assert.equal(await page.getByRole("button", { name: "Make the team's feed link" }).count(), 0);
        await page.getByText("Your own words.", { exact: true }).waitFor();
        await page.locator(".pp-hint", { hasText: "Publishes this day's episode to the men's private feed." }).first().waitFor();
        await page.getByText(/A short add-on near the end\./).waitFor();
        await page.getByText("Brian is the AI narrator voice that reads your words and any short readings aloud, then they're joined with the recordings.").waitFor();
        assert.equal(await page.getByText("a minute or two").count(), 0);
        const caps = await (await who.get("/api/team/podcast/byo")).json();
        const capLabel = caps.demo.voice_chars.toLocaleString("en-US");
        await page.getByText(new RegExp(`/ ${capLabel} characters`)).first().waitFor();
        await page.screenshot({ path: `${OUT}podcast-page-replace-1440.png`, fullPage: true });
        const intro = page.getByLabel("Your intro");
        await intro.fill("Vandalized greeting");
        await page.getByLabel("Notes").click();
        await page.getByText(/That's turned off in the demo/).first().waitFor();
        await page.locator(".pp-tab").first().waitFor();
        for (let i = 0; i < 20 && !(await page.getByRole("region", { name: "Week of Nov 30" }).count()); i++) {
          const tab = page.getByRole("navigation", { name: "Weeks" }).getByRole("button", { name: "Week of Nov 30" });
          if (await tab.count()) {
            await tab.click();
            break;
          }
          const now = await page.locator(".pp-tab.on").first().textContent();
          await page.getByRole("button", { name: Date.parse(`${now.replace("Week of ", "")}, 2026`) > Date.parse("Nov 30, 2026") ? "Earlier weeks" : "Later weeks" }).click();
          await page.waitForTimeout(300);
        }
        const ship = page.getByRole("region", { name: "Week of Nov 30" }).getByRole("button", { name: /Monday, Nov 30/ });
        await ship.click();
        const confirm = page.getByRole("button", { name: "Ship Monday now" });
        if (await confirm.count()) {
          await confirm.click();
          await page.getByText(/That's turned off in the demo/).first().waitFor();
        }
        const plan = await (await who.get("/api/team/podcast?from=2026-11-30")).json();
        assert.notEqual(plan.weeks[0].greeting, "Vandalized greeting");
        assert.equal((await who.post("/api/team/podcast/ship", { week_start: "2026-11-30", day: "mon" })).status, 403);
        assert.equal((await who.post("/api/team/feed", {})).status, 403);
        const phone = await browser.newContext({ baseURL: base, viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 });
        await phone.addCookies([{ name: "th_session", value: set.split("=")[1], url: base }]);
        const narrow = await phone.newPage();
        await narrow.goto("/podcasts");
        await narrow.getByRole("heading", { name: "Build an episode", level: 1 }).waitFor();
        assert.equal(await narrow.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), true);
        await narrow.screenshot({ path: `${OUT}podcast-page-replace-390.png`, fullPage: true });
      } finally {
        await browser.close();
      }
    });

    test("open demo: Prep King asks for an email, stays unsent, and never calls the service", async () => {
      const { who } = await openDemo();
      const calls = prepKingCalls.length;
      const missing = await who.post("/api/team/prep-king", { passage: "Romans 8:28-39" });
      assert.equal(missing.status, 400);
      assert.match((await missing.json()).error, /email address/);
      const bad = await who.post("/api/team/prep-king", { passage: "Romans 8:28-39", email: "not-an-email" });
      assert.equal(bad.status, 400);
      const sent = await who.post("/api/team/prep-king", { passage: "Romans 8:28-39", email: "ozwell@mail.grokbot.com" });
      assert.equal(sent.status, 403);
      const body = await sent.json();
      assert.equal(body.error, "Prep King isn't available in the demo. The brief is sent by an outside service, and we can't mark it as fictional Demo Community Church data, so nothing will be sent.");
      assert.doesNotMatch(body.error, /Providence/);
      assert.doesNotMatch(JSON.stringify(body), /ozwell@mail\.grokbot\.com/);
      assert.equal(prepKingCalls.length, calls, "Prep King was never called");
    });

    test("open demo: AI calls are capped per visitor, and a failed call gives the turn back", async () => {
      const { who } = await openDemo();
      const caps = await (await who.get("/api/team/podcast/byo")).json();
      for (let i = 0; i < 3; i++) {
        const wrote = await who.post("/api/team/podcast/byo/script", { prompt: `A short word on rest, take ${i}.` });
        assert.equal(wrote.status, 200, `script ${i}`);
        const body = await wrote.json();
        assert.ok(body.script.length <= caps.demo.voice_chars, "a demo script stays inside the voicing cap the page shows");
        assert.match(scriptAsks.at(-1).prompt, new RegExp(`under ${caps.demo.voice_chars} characters`));
      }
      const capped = await who.post("/api/team/podcast/byo/script", { prompt: "One more." });
      assert.equal(capped.status, 429);
      assert.match((await capped.json()).error, /demo's limit of 3 scripts/);
      // A too-long demo voicing is refused and doesn't use up a voicing.
      const long = await who.post("/api/team/podcast/byo/voice", { script: "Rest is a gift. ".repeat(200) });
      assert.equal(long.status, 400);
      const view = await (await who.get("/api/team/podcast/byo")).json();
      assert.equal(view.demo.voicings_per_visitor, 3);
      assert.equal(view.demo.voicings_left_mine, 3);
      assert.deepEqual(view.drafts, [], "a visitor sees only his own drafts");
    });

    test("open demo: one voicing refreshes every counter and the drafts list without a reload", async () => {
      const { set } = await openDemo();
      const [name, value] = set.split("=");
      const browser = await chromium.launch();
      try {
        const ctx = await browser.newContext({ baseURL: base, viewport: { width: 1280, height: 900 } });
        await ctx.addCookies([{ name, value, url: base }]);
        const page = await ctx.newPage();
        // Its own visitor, so this voicing does not spend the shared local cap the other tests read.
        await page.route("**/api/**", (route) => route.continue({ headers: { ...route.request().headers(), "cf-connecting-ip": "203.0.113.44" } }));
        await page.goto("/podcasts");
        await page.getByRole("heading", { name: "Build an episode", level: 1 }).waitFor();
        await page.getByRole("button", { name: /Use a short line/ }).click();
        const before = "3 voiced drafts left for you today, of 3.";
        await page.getByText(before).first().waitFor();
        assert.equal(await page.getByText(before).count(), 3, "the episode, the Build your own note, and the script line start together");
        await page.getByRole("button", { name: "Voice this episode" }).click();
        await page.getByRole("group", { name: "Voice this episode?" }).getByRole("button", { name: "Voice it now" }).click();
        await page.locator(".byo-fresh").first().waitFor();
        const after = "2 voiced drafts left for you today, of 3.";
        await page.getByText(after).first().waitFor();
        assert.equal(await page.getByText(before).count(), 0);
        assert.equal(await page.getByText(after).count(), 3, "all three counters move together");
        await page.getByText("Your recent drafts (1)").waitFor();
      } finally {
        await browser.close();
      }
    });

    test("open demo: a voicing still lands in Your recent drafts when the next list read is stale", async () => {
      const { set } = await openDemo();
      const [name, value] = set.split("=");
      const older = [
        { id: "byo-aabbccddeeff", title: "Build your own, Nov 27, 2:50 PM", seconds: 170, words: 40, made_at: "2026-11-27T20:50:00.000Z" },
        { id: "byo-112233445566", title: "Build your own, Nov 27, 2:21 PM", seconds: 141, words: 30, made_at: "2026-11-27T20:21:00.000Z" },
      ];
      const clip = { id: "byo-998877665544", title: "Build your own, Nov 27, 3:14 PM", seconds: 20, words: 8, made_at: "2026-11-27T21:14:00.000Z" };
      let voiced = false;
      const view = (left) => ({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          voicing_ready: true,
          limits: { prompt_chars: 2000, script_words: 3000, scripts_per_day: 20, voicings_per_day: 6 },
          scripts_left: 20,
          voicings_left: left,
          drafts: older,
          demo: { voice_chars: 1500, voicings_per_visitor: 3, voicings_per_day: 25, scripts_per_visitor: 3, voicings_left_mine: left, voicings_left_all: 22 },
        }),
      });
      const browser = await chromium.launch();
      try {
        const ctx = await browser.newContext({ baseURL: base, viewport: { width: 1280, height: 900 } });
        await ctx.addCookies([{ name, value, url: base }]);
        const page = await ctx.newPage();
        await page.route("**/api/team/podcast/byo", (route) => {
          if (route.request().method() !== "GET") return route.continue();
          return route.fulfill(view(voiced ? 2 : 3));
        });
        await page.route("**/api/team/podcast/byo/voice", (route) => {
          voiced = true;
          return route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ draft: clip }) });
        });
        await page.goto("/podcasts");
        await page.getByRole("heading", { name: "Build an episode", level: 1 }).waitFor();
        await page.getByText("Your recent drafts (2)").waitFor();
        await page.locator("#eb-another-text").fill("Call one man this week.");
        await page.getByRole("button", { name: "Voice this episode" }).click();
        await page.getByRole("group", { name: "Voice this episode?" }).getByRole("button", { name: "Voice it now" }).click();
        await page.locator(".eb .byo-fresh").getByText("3:14 PM").waitFor();
        await page.getByText("2 voiced drafts left for you today, of 3.").first().waitFor();
        await page.getByText("Your recent drafts (3)").click();
        await page.locator(".byo-drafts .tf-t", { hasText: "3:14 PM" }).waitFor();
      } finally {
        await browser.close();
      }
    });

    test("open demo: voicing uses the real leader's saved ElevenLabs connector, keeps its caps, and never shows the key", async () => {
      // The real leader saves his own key on Connectors (sealed with CONNECTOR_KEY).
      const { who: sam } = await signInAs(SAM_USER);
      assert.equal((await sam.post("/api/connectors/elevenlabs/connect", { api_key: PROVIDENCE_ELEVEN_KEY })).status, 200);
      try {
        const { who } = await openDemo();
        const ip = { "cf-connecting-ip": "203.0.113.97" };
        const view = await (await who.fetch("/api/team/podcast/byo", { headers: ip })).json();
        assert.equal(view.voicing_ready, true);
        assert.equal(view.demo.voice_chars, 1500);
        assert.equal(view.demo.voicings_per_visitor, 3);
        assert.equal(view.demo.voicings_per_day, 25);
        assert.equal(view.demo.voicings_left_mine, 3);
        assert.equal(view.voicings_left, 3, "the counter is this visitor's own turns, not the church's");
        assert.ok(!JSON.stringify(view).includes(PROVIDENCE_ELEVEN_KEY), "no key in the page data");
        // Over the 1,500-character cap is refused before any voicing.
        const before = voiced.length;
        const long = await who.post("/api/team/podcast/byo/voice", { script: "Rest is a gift. ".repeat(120) }, ip);
        assert.equal(long.status, 400);
        assert.equal(voiced.length, before, "nothing was sent to the voice service");
        const made = await who.post("/api/team/podcast/byo/voice", { script: "Rest is a gift from God. Take it this week." }, ip);
        const text = await made.text();
        assert.equal(made.status, 200, text);
        assert.ok(voiced.length > before, "the voice service was called");
        assert.ok(voiced.slice(before).every((v) => v.which === "providence"), "the demo voiced with the real leader's connector, not the Worker secret");
        assert.ok(!text.includes(PROVIDENCE_ELEVEN_KEY) && !text.includes(ELEVEN_KEY), "no key in the response");
        // Three voicings per visitor a day; the counter and the limit message agree.
        let left = await (await who.fetch("/api/team/podcast/byo", { headers: ip })).json();
        assert.equal(left.voicings_left, 2);
        assert.equal(left.demo.voicings_left_mine, 2);
        for (const n of [1, 0]) {
          const more = await who.post("/api/team/podcast/byo/voice", { script: `Short word ${n}.` }, ip);
          assert.equal(more.status, 200, await more.text());
          left = await (await who.fetch("/api/team/podcast/byo", { headers: ip })).json();
          assert.equal(left.voicings_left, n);
        }
        const before429 = voiced.length;
        const again = await who.post("/api/team/podcast/byo/voice", { script: "One more short word." }, ip);
        assert.equal(again.status, 429);
        const refused = await again.text();
        assert.match(refused, /demo's limit of 3 voiced drafts a day for one visitor/);
        assert.ok(!refused.includes(PROVIDENCE_ELEVEN_KEY));
        assert.equal(voiced.length, before429, "nothing was sent to the voice service");
        // Another visitor still has his own three.
        const other = await (await who.fetch("/api/team/podcast/byo", { headers: { "cf-connecting-ip": "203.0.113.98" } })).json();
        assert.equal(other.demo.voicings_left_mine, 3);
        // The demo still can't read or change the real leader's connector.
        assert.equal((await who.post("/api/connectors/elevenlabs/connect", { api_key: "x".repeat(20) })).status, 403);
        const list = await (await who.get("/api/connectors")).text();
        assert.ok(!list.includes(`"key_last4":"${PROVIDENCE_ELEVEN_KEY.slice(-4)}"`), "the demo doesn't see the real key's last four");
      } finally {
        assert.equal((await sam.post("/api/connectors/elevenlabs/disconnect", {})).status, 200);
      }
    });

    test("open demo: no demo cookie grants a real church, and /demo ends a real session first", async () => {
      const { set } = await openDemo();
      const token = set.split("=")[1];
      // The demo token in the man's cookie or the app's header opens nothing.
      const asMember = client(base);
      asMember.setCookie(`th_member=${token}`);
      assert.equal((await asMember.get("/api/team/me")).status, 401);
      assert.equal((await asMember.get("/api/board")).status, 401);
      assert.equal((await fetch(`${base}/api/man/today`, { headers: { authorization: `Bearer ${token}` } })).status, 401);
      // A real leader who opens /demo is signed out of his church first, and the demo session can't reach it.
      const { who: sam } = await signInAs(SAM_USER);
      const samCookie = sam.cookie();
      assert.equal((await sam.get("/api/team/page?path=/grace/dturner")).status, 200);
      const entered = await openDemo("/demo", samCookie);
      assert.ok(entered.set);
      assert.notEqual(entered.set, samCookie);
      assert.ok(entered.response.headers.getSetCookie().some((c) => c.startsWith("th_session=;") && /Max-Age=0/.test(c)), "the real session is cleared");
      assert.equal((await sam.get("/api/session").then((r) => r.json())).signed_in, false, "the old real session no longer works");
      assert.equal((await entered.who.get("/api/team/page?path=/grace/dturner")).status, 404);
      assert.equal(JSON.stringify(await (await entered.who.get("/api/board")).json()).includes("Turner"), false);
      // A real church still needs sign-in.
      const nobody = client(base);
      assert.equal((await nobody.get("/api/board")).status, 401);
      assert.equal((await nobody.get("/api/team/home?path=/grace/dturner")).status, 401);
      assert.equal((await nobody.get("/api/team/page?path=/grace/dturner")).status, 401);
    });
  });

  describe("Connectors", () => {
    // A stand-in for Google and Planning Center: their token endpoint and the few reads we make.
    // Nothing here reaches either real service.
    const issued = new Set();
    const tokenCalls = [];
    const apiAgents = [];
    let pcoOnlyBasic = false;
    let pcoDown = false;
    let googleAdvent = false;
    let cx;
    const WEEK = "2026-11-30";
    before(async () => {
      cx = createServer((req, res) => {
        let raw = "";
        req.on("data", (d) => (raw += d));
        req.on("end", () => {
          const url = new URL(req.url, "http://localhost");
          const send = (status, body) => {
            res.writeHead(status, { "content-type": "application/json" });
            res.end(JSON.stringify(body));
          };
          if (req.method === "POST" && (url.pathname === "/token" || url.pathname === "/oauth/token")) {
            const form = Object.fromEntries(new URLSearchParams(raw));
            const basic = /^Basic (.+)$/.exec(req.headers.authorization ?? "");
            const [basicId, basicSecret] = basic ? Buffer.from(basic[1], "base64").toString().split(":").map(decodeURIComponent) : [];
            tokenCalls.push({ path: url.pathname, ua: req.headers["user-agent"], auth: basic ? "basic" : "post", basicId, basicSecret, ...form });
            // Planning Center checks the app first: a wrong or missing secret is invalid_client.
            if (url.pathname === "/oauth/token") {
              const viaBasic = !!basic && basicId === "pco-test-client" && basicSecret === PCO_SECRET;
              const viaPost = form.client_id === "pco-test-client" && form.client_secret === PCO_SECRET;
              if (!(pcoOnlyBasic ? viaBasic : viaPost || viaBasic)) return send(401, { error: "invalid_client", error_description: "Client authentication failed." });
            }
            if (form.grant_type === "authorization_code" && form.code !== "good-code") return send(400, { error: "invalid_grant" });
            if (form.grant_type === "refresh_token" && !String(form.refresh_token).startsWith("refresh-")) return send(400, { error: "invalid_grant" });
            const access = `access-${randomBytes(8).toString("hex")}`;
            issued.add(access);
            // Google's token runs out at once, so the next read has to refresh it.
            return send(200, { access_token: access, refresh_token: `refresh-${randomBytes(8).toString("hex")}`, expires_in: url.pathname === "/token" ? 10 : 7200 });
          }
          // The provider's own sign-in page: an Allow button that posts back to the provider, which then
          // sends the browser to our callback with a code. The redirect starts on the provider's site.
          if (url.pathname === "/oauth/authorize") {
            if (req.method === "GET") {
              const esc = (t) => String(t).replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`);
              res.writeHead(200, { "content-type": "text/html" });
              return res.end(`<form method="post" action="/oauth/authorize"><input type="hidden" name="redirect_uri" value="${esc(url.searchParams.get("redirect_uri"))}"><input type="hidden" name="state" value="${esc(url.searchParams.get("state"))}"><button>Allow</button></form>`);
            }
            const form = new URLSearchParams(raw);
            const back = new URL(form.get("redirect_uri"));
            back.searchParams.set("code", "good-code");
            back.searchParams.set("state", form.get("state"));
            res.writeHead(302, { location: back.toString() });
            return res.end();
          }
          const bearer = (req.headers.authorization ?? "").replace("Bearer ", "");
          apiAgents.push(req.headers["user-agent"]);
          if (!issued.has(bearer)) return send(401, { error: "bad token" });
          if (url.pathname === "/calendar/v3/calendars/primary") return send(200, { id: "sam@example.com", summary: "sam@example.com" });
          if (url.pathname === "/calendar/v3/calendars/primary/events") {
            return send(200, { items: [
              { summary: "Elders meeting", status: "confirmed", start: { dateTime: "2026-12-03T19:00:00-06:00" } },
              { summary: "Called off", status: "cancelled", start: { dateTime: "2026-12-04T19:00:00-06:00" } },
              { summary: "Church work day", status: "confirmed", start: { date: "2026-12-05" } },
              // The same Sunday service as Planning Center's, when a test wants both calendars to hold it.
              ...(googleAdvent ? [{ summary: "Advent Sunday!", status: "confirmed", start: { dateTime: "2026-12-06T10:00:00-06:00" } }] : []),
            ] });
          }
          if (url.pathname === "/people/v2/me") return send(200, { data: { attributes: { name: "Sam Leader" } } });
          if (url.pathname === "/calendar/v2/event_instances") {
            if (pcoDown) return send(401, { error: "revoked" });
            return send(200, {
              data: [{ attributes: { starts_at: "2026-12-06T16:00:00Z", all_day_event: false }, relationships: { event: { data: { id: "e1" } } } }],
              included: [{ type: "Event", id: "e1", attributes: { name: "Advent Sunday" } }],
            });
          }
          return send(404, {});
        });
      });
      await new Promise((resolve) => cx.listen(8818, resolve));
    });
    after(() => cx?.close());

    const connectFlow = async (who, provider) => {
      const start = await who.post(`/api/connectors/${provider}/connect`, {});
      assert.equal(start.status, 200);
      const auth = new URL((await start.json()).url);
      assert.equal(auth.searchParams.get("code_challenge_method"), "S256");
      assert.equal(auth.searchParams.get("redirect_uri"), `${base}/connectors/callback/${provider}`);
      return auth;
    };

    test("leaders only: signed out gets 401, a man gets nothing", async () => {
      assert.equal((await client(base).get("/api/connectors")).status, 401);
      assert.equal((await client(base).post("/api/connectors/google-calendar/connect", {})).status, 401);
      const dave = client(base);
      assert.equal((await dave.post("/api/team/sign-in", { email: "dave@example.com", password: TEAM_PASSWORD })).status, 200);
      assert.notEqual((await dave.get("/api/connectors")).status, 200);
      assert.notEqual((await dave.post("/api/connectors/google-calendar/connect", {})).status, 200);
      // A callback with no session saves nothing.
      const callback = await client(base).get(`/connectors/callback/google-calendar?code=good-code&state=${"a".repeat(48)}`);
      assert.equal(callback.status, 302);
      assert.match(callback.headers.get("location"), /\/connectors\?error=state/);
    });

    test("Google: PKCE, the token sealed in the database, never sent back, refreshed, imported, disconnected", async () => {
      const { who: sam } = await signInAs(SAM_USER);
      const listed = await (await sam.get("/api/connectors")).json();
      assert.deepEqual(listed.connectors.map((c) => [c.provider, c.status]), [["ical", "not_connected"], ["google-calendar", "not_connected"], ["planning-center", "not_connected"], ["elevenlabs", "not_connected"]]);
      const auth = await connectFlow(sam, "google-calendar");
      assert.equal(auth.searchParams.get("scope"), "https://www.googleapis.com/auth/calendar.readonly");
      const state = auth.searchParams.get("state");
      // Another church's leader can't finish Sam's sign-in.
      const { who: lee } = await signInAs(OTHER_USER);
      assert.match((await lee.get(`/connectors/callback/google-calendar?code=good-code&state=${state}`)).headers.get("location"), /error=state/);
      // The state was used up by that try; Sam starts again.
      const again = await connectFlow(sam, "google-calendar");
      const callback = await sam.get(`/connectors/callback/google-calendar?code=good-code&state=${again.searchParams.get("state")}`);
      assert.equal(callback.status, 302);
      assert.equal(callback.headers.get("location"), "/connectors?connected=google-calendar");
      const exchange = tokenCalls.find((c) => c.grant_type === "authorization_code" && c.path === "/token");
      const challenge = createHash("sha256").update(exchange.code_verifier).digest("base64url");
      assert.equal(challenge, again.searchParams.get("code_challenge"), "the verifier matches the challenge");
      // Replaying the same state is refused.
      assert.match((await sam.get(`/connectors/callback/google-calendar?code=good-code&state=${again.searchParams.get("state")}`)).headers.get("location"), /error=state/);

      const [row] = await rows("select token_sealed, account_label from twohats.connectors where church_id = $1 and provider = 'google-calendar'", [DEMO_CHURCH]);
      assert.match(row.token_sealed, /^v1\./);
      for (const t of issued) assert.equal(row.token_sealed.includes(t), false, "no plain token in the database");
      assert.equal(row.account_label, "sam@example.com");

      const status = await (await sam.get("/api/connectors")).text();
      for (const t of issued) assert.equal(status.includes(t), false, "no token sent to the browser");
      assert.doesNotMatch(status, /refresh-|token_sealed|v1\./);
      const google = JSON.parse(status).connectors.find((c) => c.provider === "google-calendar");
      assert.equal(google.status, "connected");
      assert.equal(google.account, "sam@example.com");
      // Lee's church sees nothing of Sam's.
      assert.equal((await (await lee.get("/api/connectors")).json()).connectors.find((c) => c.provider === "google-calendar").status, "not_connected");

      const refreshesBefore = tokenCalls.filter((c) => c.grant_type === "refresh_token").length;
      const imported = await sam.get(`/api/connectors/google-calendar/events?week_start=${WEEK}`);
      assert.equal(imported.status, 200);
      const body = await imported.text();
      for (const t of issued) assert.equal(body.includes(t), false);
      assert.deepEqual(JSON.parse(body).lines, ["Thu, Dec 3, 7:00 PM: Elders meeting", "Sat, Dec 5: Church work day"]);
      assert.equal(tokenCalls.filter((c) => c.grant_type === "refresh_token").length, refreshesBefore + 1, "the short token was refreshed");
      assert.equal((await sam.get("/api/connectors/google-calendar/events?week_start=nope")).status, 400);
      assert.equal((await lee.get(`/api/connectors/google-calendar/events?week_start=${WEEK}`)).status, 409);
    });

    test("Planning Center: connects with its own name, imports events and says prayer stays typed", async () => {
      const { who: sam } = await signInAs(SAM_USER);
      const auth = await connectFlow(sam, "planning-center");
      assert.equal(auth.origin + auth.pathname, "http://localhost:8818/oauth/authorize");
      assert.equal(auth.searchParams.get("client_id"), "pco-test-client");
      const done = await sam.get(`/connectors/callback/planning-center?code=good-code&state=${auth.searchParams.get("state")}`);
      assert.equal(done.headers.get("location"), "/connectors?connected=planning-center");
      const pco = (await (await sam.get("/api/connectors")).json()).connectors.find((c) => c.provider === "planning-center");
      assert.equal(pco.account, "Sam Leader");
      const { lines, note } = await (await sam.get(`/api/connectors/planning-center/events?week_start=${WEEK}`)).json();
      assert.deepEqual(lines, ["Sun, Dec 6, 10:00 AM: Advent Sunday"]);
      assert.match(note, /prayer requests yourself/);
      // A denied sign-in comes back with an error and saves nothing new.
      const denied = await connectFlow(sam, "planning-center");
      assert.match((await sam.get(`/connectors/callback/planning-center?error=access_denied&state=${denied.searchParams.get("state")}`)).headers.get("location"), /error=denied/);
    });

    test("Planning Center calls name the app, and a refused code lands on 'didn't finish' with nothing saved", async () => {
      const { who: sam } = await signInAs(SAM_USER);
      const auth = await connectFlow(sam, "planning-center");
      const done = await sam.get(`/connectors/callback/planning-center?code=good-code&state=${auth.searchParams.get("state")}`);
      assert.equal(done.headers.get("location"), "/connectors?connected=planning-center");
      const exchange = tokenCalls.filter((c) => c.path === "/oauth/token").at(-1);
      assert.match(exchange.ua ?? "", /^Two Hats \(/, "the token call names the app");
      assert.equal(exchange.redirect_uri, `${base}/connectors/callback/planning-center`);
      assert.equal(exchange.client_id, "pco-test-client");
      assert.equal(exchange.client_secret, PCO_SECRET, "the secret goes with the code (Planning Center apps are confidential)");
      assert.ok(exchange.code_verifier, "PKCE verifier sent");
      assert.ok(apiAgents.length && apiAgents.every((a) => /^Two Hats \(/.test(a ?? "")), "API reads name the app");
      // A code the provider refuses: back to the page with the plain message, and the old row stays.
      const before = await rows("select token_sealed from twohats.connectors where church_id = $1 and provider = 'planning-center'", [DEMO_CHURCH]);
      const again = await connectFlow(sam, "planning-center");
      const refused = await sam.get(`/connectors/callback/planning-center?code=stale-code&state=${again.searchParams.get("state")}`);
      assert.equal(refused.headers.get("location"), "/connectors?error=token");
      const after = await rows("select token_sealed from twohats.connectors where church_id = $1 and provider = 'planning-center'", [DEMO_CHURCH]);
      assert.deepEqual(after, before);
    });

    test("Planning Center client auth: the secret goes in the form first, and HTTP Basic once if that's refused", async () => {
      const { who: sam } = await signInAs(SAM_USER);
      const first = await connectFlow(sam, "planning-center");
      const n = tokenCalls.length;
      assert.equal((await sam.get(`/connectors/callback/planning-center?code=good-code&state=${first.searchParams.get("state")}`)).headers.get("location"), "/connectors?connected=planning-center");
      assert.deepEqual(tokenCalls.slice(n).map((c) => c.auth), ["post"], "the documented way works on the first try");
      pcoOnlyBasic = true;
      try {
        const again = await connectFlow(sam, "planning-center");
        const m = tokenCalls.length;
        assert.equal((await sam.get(`/connectors/callback/planning-center?code=good-code&state=${again.searchParams.get("state")}`)).headers.get("location"), "/connectors?connected=planning-center");
        const calls = tokenCalls.slice(m);
        assert.deepEqual(calls.map((c) => c.auth), ["post", "basic"], "one retry with Basic after invalid_client");
        assert.equal(calls[1].client_secret, undefined, "no secret in the form when it goes in the header");
        assert.equal(calls[1].code_verifier, calls[0].code_verifier, "the same PKCE verifier both times");
        assert.equal(calls[1].redirect_uri, `${base}/connectors/callback/planning-center`);
        // A code the provider refuses after Basic still lands on the plain message.
        const third = await connectFlow(sam, "planning-center");
        assert.equal((await sam.get(`/connectors/callback/planning-center?code=stale-code&state=${third.searchParams.get("state")}`)).headers.get("location"), "/connectors?error=token");
      } finally {
        pcoOnlyBasic = false;
      }
    });

    test("coming back from another site: the Strict session cookie is left off, so the callback bounces once and connects", async () => {
      // Planning Center sends the browser back from its own site. The board's session cookie is
      // SameSite=Strict, so that redirect arrives without it (this was the live "didn't match this board").
      // 127.0.0.1 and localhost are different sites, which makes the same thing happen here.
      const { who: sam } = await signInAs(SAM_USER);
      const [name, value] = sam.cookie().split("=");
      // Without a browser: a cross-site arrival gets the bounce page, which leaves the state unused.
      const auth = await connectFlow(sam, "planning-center");
      const state = auth.searchParams.get("state");
      const hop = await client(base).fetch(`/connectors/callback/planning-center?code=good-code&state=${state}`, { headers: { "sec-fetch-site": "cross-site" } });
      assert.equal(hop.status, 200);
      assert.equal(hop.headers.get("cache-control"), "no-store");
      assert.equal(hop.headers.get("referrer-policy"), "no-referrer");
      const page = await hop.text();
      assert.match(page, new RegExp(`http-equiv="refresh" content="0;url=/connectors/callback/planning-center\\?code=good-code&#38;state=${state}&#38;bounced=1"`));
      // A stranger still gets nowhere on the second visit, and only one bounce happens.
      const stranger = await client(base).fetch(`/connectors/callback/planning-center?code=good-code&state=${state}&bounced=1`, { headers: { "sec-fetch-site": "cross-site" } });
      assert.equal(stranger.status, 302);
      assert.match(stranger.headers.get("location"), /error=state/);
      // Nothing odd is echoed into the page.
      const odd = await (await client(base).fetch(`/connectors/callback/planning-center?code=%22%3E%3Cscript%3E&state=${state}`, { headers: { "sec-fetch-site": "cross-site" } })).text();
      assert.equal(odd.includes("<script>"), false);

      const browser = await chromium.launch();
      try {
        const ctx = await browser.newContext({ baseURL: base });
        await ctx.addCookies([{ name, value, url: base, sameSite: "Strict", httpOnly: true }]);
        const tab = await ctx.newPage();
        await tab.goto("/connectors");
        await tab.getByRole("heading", { name: "Connectors", level: 1 }).waitFor();
        const { url } = await tab.evaluate(() => fetch("/api/connectors/planning-center/connect", { method: "POST", headers: { "content-type": "application/json" }, body: "{}" }).then((r) => r.json()));
        const there = new URL(url);
        there.hostname = "127.0.0.1";
        await tab.goto(there.toString());
        await tab.getByRole("button", { name: "Allow" }).click();
        await tab.waitForURL(/\/connectors\?connected=planning-center$/);
        assert.equal(new URL(tab.url()).origin, base);
        const pco = (await (await sam.get("/api/connectors")).json()).connectors.find((c) => c.provider === "planning-center");
        assert.equal(pco.status, "connected");
      } finally {
        await browser.close();
      }
    });

    test("This Week's calendar: both calendars, one line per event, cached, and a quiet reconnect when one can't be read", async () => {
      const { who: sam } = await signInAs(SAM_USER);
      const connect = async (p) => {
        const auth = await connectFlow(sam, p);
        assert.equal((await sam.get(`/connectors/callback/${p}?code=good-code&state=${auth.searchParams.get("state")}`)).headers.get("location"), `/connectors?connected=${p}`);
      };
      await connect("google-calendar");
      await connect("planning-center");
      googleAdvent = true;
      after(() => { googleAdvent = false; });
      const read = async () => {
        const r = await sam.get(`/api/this-week/calendar?week_start=${WEEK}`);
        assert.equal(r.status, 200);
        const text = await r.text();
        for (const t of issued) assert.equal(text.includes(t), false, "no token sent to the browser");
        return JSON.parse(text);
      };
      const before = apiAgents.length;
      const cal = await read();
      assert.equal(cal.sample, false);
      assert.deepEqual(cal.days.map((d) => d.date), ["2026-11-30", "2026-12-01", "2026-12-02", "2026-12-03", "2026-12-04", "2026-12-05", "2026-12-06"]);
      assert.equal(cal.days[0].label, "Mon, Nov 30");
      assert.deepEqual(cal.sources.map((s) => [s.provider, s.status]), [["google-calendar", "ok"], ["planning-center", "ok"]]);
      assert.deepEqual(cal.days[3].events, [{ time: "7:00 PM", title: "Elders meeting", sources: ["google-calendar"] }]);
      assert.deepEqual(cal.days[5].events, [{ time: null, title: "Church work day", sources: ["google-calendar"] }]);
      // "Advent Sunday!" in Google and "Advent Sunday" in Planning Center at the same minute: one line, both tags.
      assert.equal(cal.days[6].events.length, 1);
      assert.deepEqual(cal.days[6].events[0].sources, ["google-calendar", "planning-center"]);
      assert.equal(cal.days[6].events[0].time, "10:00 AM");
      const calls = apiAgents.length - before;
      assert.ok(calls >= 2, "both calendars were read");
      // Cached: the second look reads neither calendar.
      assert.deepEqual(await read(), { ...cal, today: cal.today });
      assert.equal(apiAgents.length - before, calls);

      // Disconnecting drops the cache at once; a calendar that can't be read says reconnect, and isn't cached.
      assert.equal((await sam.post("/api/connectors/google-calendar/disconnect", {})).status, 200);
      pcoDown = true;
      try {
        const down = await read();
        assert.deepEqual(down.sources.map((s) => [s.provider, s.status]), [["planning-center", "reconnect"]]);
        assert.ok(down.days.every((d) => d.events.length === 0));
        const n = apiAgents.length;
        await read();
        assert.ok(apiAgents.length > n, "a failed read is tried again");
      } finally {
        pcoDown = false;
      }
      const back = await read();
      assert.deepEqual(back.sources.map((s) => [s.provider, s.status]), [["planning-center", "ok"]]);
      assert.equal(back.days[6].events[0].title, "Advent Sunday");
      await connect("google-calendar");
      assert.equal((await read()).sources.length, 2, "connecting drops the cache too");
      googleAdvent = false;

      assert.equal((await sam.get("/api/this-week/calendar?week_start=nope")).status, 400);
      assert.equal((await client(base).get(`/api/this-week/calendar?week_start=${WEEK}`)).status, 401);
      // Another church with nothing connected gets an empty week, not Sam's events.
      const { who: lee } = await signInAs(OTHER_USER);
      const empty = await (await lee.get(`/api/this-week/calendar?week_start=${WEEK}`)).json();
      assert.deepEqual(empty.sources, []);
      assert.ok(empty.days.every((d) => d.events.length === 0));
    });

    test("the page and the import button, on a desk and a phone; then disconnect", async () => {
      const { who: sam } = await signInAs(SAM_USER);
      const [name, value] = sam.cookie().split("=");
      const browser = await chromium.launch();
      try {
        const desk = await browser.newContext({ baseURL: base, viewport: { width: 1440, height: 1000 } });
        await desk.addCookies([{ name, value, url: base }]);
        const page = await desk.newPage();
        await page.goto("/connectors?connected=google-calendar");
        await page.getByRole("heading", { name: "Connectors", level: 1 }).waitFor();
        await page.getByText("Google Calendar is connected.").waitFor();
        await page.getByText("Connected as sam@example.com").waitFor();
        await page.getByText("Connected as Sam Leader").waitFor();
        await page.getByText("Basecamp messages or Slack").waitFor();
        // The sidebar link sits right under Library.
        const links = await page.locator(".tab-link").allTextContents();
        assert.equal(links[links.findIndex((t) => t.includes("Library")) + 1].trim(), "Connectors");
        assert.equal(await page.locator('.tab-link[aria-current="page"]').textContent(), "Connectors");
        await page.screenshot({ path: `${OUT}connectors.png`, fullPage: true });

        // Podcast Planning: the box gets Import buttons; typed words are kept unless he says replace.
        await page.goto("/podcasts");
        await page.getByRole("heading", { name: "Build an episode", level: 1 }).waitFor();
        // The page opens on the first premade week. Wait until the tabs are actually there, then
        // move to Nov 30 if this visit opened somewhere else.
        await page.locator(".pp-tab").first().waitFor();
        for (let i = 0; i < 20 && !(await page.getByRole("region", { name: "Week of Nov 30" }).count()); i++) {
          const tab = page.getByRole("navigation", { name: "Weeks" }).getByRole("button", { name: "Week of Nov 30" });
          if (await tab.count()) {
            await tab.click();
            break;
          }
          const now = await page.locator(".pp-tab.on").first().textContent();
          await page.getByRole("button", { name: Date.parse(`${now.replace("Week of ", "")}, 2026`) > Date.parse("Nov 30, 2026") ? "Earlier weeks" : "Later weeks" }).click();
          await page.waitForTimeout(300);
        }
        const week = page.getByRole("region", { name: "Week of Nov 30" });
        const box = week.getByLabel("Notes");
        await box.fill("Pray for the Smiths.");
        await week.getByRole("button", { name: "Import from Google Calendar" }).click();
        await week.getByText(/Found 2 events in Google Calendar/).waitFor();
        await week.screenshot({ path: `${OUT}connectors-import.png` });
        assert.equal(await box.inputValue(), "Pray for the Smiths.", "nothing changes until he picks");
        const imported = page.waitForResponse((res) => res.url().includes("/api/team/podcast/week") && (res.request().postData() ?? "").includes("Thu, Dec 3") && res.ok());
        await week.getByRole("button", { name: "Add below what I typed" }).click();
        await imported;
        await page.waitForFunction(() => {
          const el = document.getElementById("pp-notes-2026-11-30");
          return el instanceof HTMLTextAreaElement && el.value.includes("Thu, Dec 3");
        });
        assert.equal(await box.inputValue(), "Pray for the Smiths.\nThu, Dec 3, 7:00 PM: Elders meeting\nSat, Dec 5: Church work day");
        const [saved] = await rows("select notes from twohats.podcast_weeks where church_id = $1 and week_start = $2", [DEMO_CHURCH, WEEK]);
        assert.match(saved.notes, /Pray for the Smiths\.\nThu, Dec 3/);

        const phone = await browser.newContext({ baseURL: base, viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 });
        await phone.addCookies([{ name, value, url: base }]);
        const pp = await phone.newPage();
        await pp.goto("/connectors");
        await pp.getByRole("heading", { name: "Connectors", level: 1 }).waitFor();
        await pp.getByText("Connected as Sam Leader").waitFor();
        assert.equal(await pp.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), true, "no sideways scroll");
        await pp.screenshot({ path: `${OUT}phone-connectors.png`, fullPage: true });

        // Disconnect asks first, then forgets the row.
        const card = page.getByRole("region", { name: "Planning Center" });
        await page.goto("/connectors");
        await card.getByRole("button", { name: "Disconnect" }).click();
        await card.getByText(/Nothing in Planning Center changes/).waitFor();
        await card.getByRole("group").getByRole("button", { name: "Disconnect" }).click();
        await card.getByText("Not connected").waitFor();
        assert.equal((await rows("select 1 from twohats.connectors where church_id = $1 and provider = 'planning-center'", [DEMO_CHURCH])).length, 0);
        assert.equal((await sam.post("/api/connectors/google-calendar/disconnect", {})).status, 200);
        assert.equal((await sam.get(`/api/connectors/google-calendar/events?week_start=${WEEK}`)).status, 409);
      } finally {
        await browser.close();
      }
    });

    test("ElevenLabs: paste a key, it is sealed, last four only, Brian by default, voice, test, ship, disconnect", async () => {
      const { who: sam } = await signInAs(SAM_USER);
      const before = await (await sam.get("/api/connectors")).json();
      const card = before.connectors.find((c) => c.provider === "elevenlabs");
      assert.equal(card.status, "not_connected");
      const bad = await sam.post("/api/connectors/elevenlabs/connect", { api_key: "not-a-real-key-at-all" });
      assert.equal(bad.status, 400);
      assert.equal((await bad.json()).error, "That key didn't work. Check it and try again.");
      assert.equal((await rows("select 1 from twohats.connectors where church_id = $1 and provider = 'elevenlabs'", [DEMO_CHURCH])).length, 0);

      const saved = await sam.post("/api/connectors/elevenlabs/connect", { api_key: `  ${ELEVEN_KEY}  ` });
      assert.equal(saved.status, 200);
      const body = await saved.json();
      assert.equal(body.connected, true);
      assert.equal(body.voice_name, "Brian");
      assert.equal(body.key_last4, ELEVEN_KEY.slice(-4));
      const listed = await (await sam.get("/api/connectors")).text();
      assert.equal(listed.includes(ELEVEN_KEY), false, "the key never goes to the browser");
      const eleven = JSON.parse(listed).connectors.find((c) => c.provider === "elevenlabs");
      assert.equal(eleven.status, "connected");
      assert.equal(eleven.key_last4, ELEVEN_KEY.slice(-4));
      assert.equal(eleven.account, `Key ending in ${ELEVEN_KEY.slice(-4)}`);
      assert.equal(eleven.voice_id, "nPczCjzI2devNBz1zQrb");
      assert.equal(eleven.voice_name, "Brian");
      assert.equal(eleven.credits.left, 1000000 - 157850);
      assert.deepEqual(eleven.voices.map((v) => v.name), ["Brian", "Adam"]);
      const [row] = await rows("select token_sealed, account_label, settings from twohats.connectors where church_id = $1 and provider = 'elevenlabs'", [DEMO_CHURCH]);
      assert.match(row.token_sealed, /^v1\./);
      assert.equal(row.token_sealed.includes(ELEVEN_KEY), false, "no plain key in the database");
      assert.equal(row.settings.voice_id, "nPczCjzI2devNBz1zQrb");

      const voice = await sam.post("/api/connectors/elevenlabs/voice", { voice_id: "pNInz6obpgDQGcFmaJgB" });
      assert.equal(voice.status, 200);
      assert.equal((await voice.json()).voice_name, "Adam");
      const testClip = await sam.fetch("/api/connectors/elevenlabs/test", { method: "POST", headers: { origin: base, "content-type": "application/json" }, body: JSON.stringify({ voice_id: "pNInz6obpgDQGcFmaJgB" }) });
      assert.equal(testClip.status, 200);
      assert.equal(testClip.headers.get("content-type"), "audio/mpeg");
      assert.ok((await testClip.arrayBuffer()).byteLength > 0);
      assert.ok(voiced.some((v) => v.url.startsWith("/v1/text-to-speech/pNInz6obpgDQGcFmaJgB")));

      const week = "2026-11-30";
      await sam.post("/api/team/podcast/week", { week_start: week, greeting: "Hello men.", farewell: "See you Friday." });
      const plan = await (await sam.get(`/api/team/podcast?from=${week}`)).json();
      assert.equal(plan.voicing_ready, true);
      const beforeVoiced = voiced.length;
      const shipped = await sam.post("/api/team/podcast/ship", { week_start: week, day: "mon" });
      assert.equal(shipped.status, 200);
      const after = voiced.slice(beforeVoiced);
      assert.ok(after.length >= 2);
      assert.ok(after.every((v) => v.key && v.url.startsWith("/v1/text-to-speech/pNInz6obpgDQGcFmaJgB")));

      const other = await signInAs(OTHER_USER);
      assert.equal((await (await other.who.get("/api/connectors")).json()).connectors.find((c) => c.provider === "elevenlabs").status, "not_connected");

      assert.equal((await sam.post("/api/connectors/elevenlabs/disconnect", {})).status, 200);
      assert.equal((await rows("select 1 from twohats.connectors where church_id = $1 and provider = 'elevenlabs'", [DEMO_CHURCH])).length, 0);
    });

    test("Calendar link: paste a feed, it is sealed, recurring events, main hides other calendars, other churches see none, a failing URL keeps the last good copy", async () => {
      // Dates sit in the current week. The worker only keeps events near today, so a fixed November feed falls out of that window later.
      const today = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Chicago", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
      const dow = new Date(`${today}T12:00:00Z`).getUTCDay();
      const mondayDate = new Date(`${today}T12:00:00Z`);
      mondayDate.setUTCDate(mondayDate.getUTCDate() + (dow === 0 ? -6 : 1 - dow));
      const iso = (offset) => {
        const d = new Date(mondayDate);
        d.setUTCDate(d.getUTCDate() + offset);
        return d.toISOString().slice(0, 10);
      };
      const compact = (offset) => iso(offset).replace(/-/g, "");
      const WEEK = iso(0);
      const wed = iso(2);
      const thu = iso(3);
      const sun = iso(6);
      const prevSun = iso(-1);
      const ics = [
        "BEGIN:VCALENDAR",
        "VERSION:2.0",
        "PRODID:-//Two Hats Tests//EN",
        "BEGIN:VEVENT",
        `DTSTART;TZID=America/Chicago:${compact(2)}T190000`,
        `DTEND;TZID=America/Chicago:${compact(2)}T203000`,
        "SUMMARY:Midweek gathering",
        "END:VEVENT",
        "BEGIN:VEVENT",
        `DTSTART;VALUE=DATE:${compact(3)}`,
        `DTEND;VALUE=DATE:${compact(4)}`,
        "SUMMARY:Church office closed",
        "END:VEVENT",
        "BEGIN:VEVENT",
        `DTSTART;TZID=America/Chicago:${compact(-1)}T100000`,
        "RRULE:FREQ=WEEKLY;BYDAY=SU",
        `EXDATE;TZID=America/Chicago:${compact(13)}T100000`,
        "SUMMARY:Sunday worship",
        "END:VEVENT",
        "END:VCALENDAR",
      ].join("\r\n");
      let hits = 0;
      let down = false;
      const feed = createServer((req, res) => {
        hits += 1;
        if (down) {
          res.writeHead(500);
          res.end("nope");
          return;
        }
        res.writeHead(200, { "content-type": "text/calendar" });
        res.end(ics);
      });
      await new Promise((resolve) => feed.listen(8819, resolve));
      const feedUrl = "http://127.0.0.1:8819/church/feed/TestTokenxK4p.ics";
      try {
        const { who: sam } = await signInAs(SAM_USER);
        const bad = await sam.post("/api/connectors/ical/connect", { feed_url: "not a calendar link" });
        assert.equal(bad.status, 400);
        const blocked = await sam.post("/api/connectors/ical/connect", { feed_url: "https://3.basecamp.com/1/buckets/2/schedules/3/feed/SecretTokenHere.ics" });
        assert.equal(blocked.status, 400);
        assert.equal((await blocked.json()).error, "The demo board uses a sample calendar, not a live feed.");
        assert.equal((await rows("select 1 from twohats.connectors where church_id = $1 and provider = 'ical'", [DEMO_CHURCH])).length, 0);

        const saved = await sam.post("/api/connectors/ical/connect", { feed_url: `  ${feedUrl}  ` });
        const raw = await saved.text();
        assert.equal(saved.status, 200, raw);
        const body = JSON.parse(raw);
        assert.equal(body.connected, true);
        assert.equal(body.feed_host, "127.0.0.1");
        assert.equal(body.feed_tail, "xK4p");
        assert.equal(body.main, true);
        const listed = await (await sam.get("/api/connectors")).text();
        assert.equal(listed.includes(feedUrl), false, "the feed URL never goes to the browser");
        assert.equal(listed.includes("TestTokenxK4p"), false, "the token in the path never goes to the browser");
        const card = JSON.parse(listed).connectors.find((c) => c.provider === "ical");
        assert.equal(card.status, "connected");
        assert.equal(card.feed_host, "127.0.0.1");
        assert.equal(card.feed_tail, "xK4p");
        assert.equal(card.main, true);
        assert.equal(card.account, "127.0.0.1");
        assert.ok(card.last_refresh);
        const [row] = await rows("select token_sealed, account_label, settings from twohats.connectors where church_id = $1 and provider = 'ical'", [DEMO_CHURCH]);
        assert.match(row.token_sealed, /^v1\./);
        assert.equal(row.token_sealed.includes(feedUrl), false, "no plain feed URL in the database");
        assert.equal(row.settings.feed_tail, "xK4p");
        assert.equal(row.settings.main, true);

        const week = await (await sam.get(`/api/this-week/calendar?week_start=${WEEK}`)).json();
        assert.equal(week.sample, false);
        assert.deepEqual(week.sources.map((s) => s.provider), ["ical"]);
        const titles = week.days.flatMap((d) => d.events.map((e) => `${d.date} ${e.time ?? "All day"} ${e.title}`));
        assert.ok(titles.some((t) => t.includes(wed) && t.includes("Midweek gathering")), titles.join(" | "));
        assert.ok(titles.some((t) => t.includes(thu) && t.includes("All day") && t.includes("Church office closed")));
        assert.ok(titles.some((t) => t.includes(sun) && t.includes("Sunday worship")), "weekly RRULE includes this week's Sunday");
        assert.equal(titles.some((t) => t.includes(prevSun)), false, "the previous Sunday is outside the week");
        assert.ok(week.days.find((d) => d.date === sun).events.every((e) => e.sources.includes("ical")));

        const imported = await (await sam.get(`/api/connectors/ical/events?week_start=${WEEK}`)).json();
        assert.ok(imported.lines.some((line) => /Midweek gathering/.test(line)));

        const mainOff = await sam.post("/api/connectors/ical/main", { main: false });
        assert.equal(mainOff.status, 200);
        assert.equal((await mainOff.json()).main, false);
        const mixed = await (await sam.get(`/api/this-week/calendar?week_start=${WEEK}`)).json();
        assert.ok(mixed.sources.some((s) => s.provider === "ical"));

        down = true;
        const refreshed = await sam.post("/api/connectors/ical/refresh", {});
        assert.equal(refreshed.status, 200);
        const refreshBody = await refreshed.json();
        assert.equal(refreshBody.ok, false);
        const afterFail = await (await sam.get(`/api/this-week/calendar?week_start=${WEEK}`)).json();
        const still = afterFail.days.flatMap((d) => d.events.map((e) => e.title));
        assert.ok(still.includes("Midweek gathering"), "the last good copy is kept when the feed fails");
        assert.ok(afterFail.sources.some((s) => s.provider === "ical" && s.status === "reconnect"));
        const again = await (await sam.get("/api/connectors")).json();
        assert.equal(again.connectors.find((c) => c.provider === "ical").last_error, "Couldn't refresh.");

        const other = await signInAs(OTHER_USER);
        const otherList = await (await other.who.get("/api/connectors")).json();
        assert.equal(otherList.connectors.find((c) => c.provider === "ical").status, "not_connected");
        const otherWeek = await (await other.who.get(`/api/this-week/calendar?week_start=${WEEK}`)).json();
        assert.equal((otherWeek.days ?? []).flatMap((d) => d.events).some((e) => e.title === "Midweek gathering"), false);

        assert.equal((await sam.post("/api/connectors/ical/disconnect", {})).status, 200);
        assert.equal((await rows("select 1 from twohats.connectors where church_id = $1 and provider = 'ical'", [DEMO_CHURCH])).length, 0);
      } finally {
        await new Promise((resolve) => feed.close(resolve));
      }
    });

    test("the demo board can use the sample calendar without fetching a live feed", async () => {
      const { who: sam } = await signInAs(SAM_USER);
      const saved = await sam.post("/api/connectors/ical/connect", { feed_url: `${base}/api/demo/sample-calendar.ics` });
      const raw = await saved.text();
      assert.equal(saved.status, 200, raw);
      const body = JSON.parse(raw);
      assert.equal(body.connected, true);
      assert.equal(body.feed_tail, "demo");
      // The sample calendar is built for the current week, not a fixed Monday.
      const today = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Chicago", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
      const dow = new Date(`${today}T12:00:00Z`).getUTCDay();
      const monday = new Date(`${today}T12:00:00Z`);
      monday.setUTCDate(monday.getUTCDate() + (dow === 0 ? -6 : 1 - dow));
      const weekStart = monday.toISOString().slice(0, 10);
      const week = await (await sam.get(`/api/this-week/calendar?week_start=${weekStart}`)).json();
      assert.equal(week.sample, false);
      assert.deepEqual(week.sources.map((s) => s.provider), ["ical"]);
      const titles = week.days.flatMap((d) => d.events.map((e) => e.title));
      assert.ok(titles.includes("Midweek gathering"));
      assert.ok(titles.includes("Sunday worship"));
      assert.equal((await sam.post("/api/connectors/ical/disconnect", {})).status, 200);
    });
  });

  test("only a leader gets the men's page links, for his Team cards and roster tiles", async () => {
    assert.equal((await client(base).get("/api/team/paths")).status, 401);
    const dave = client(base);
    assert.equal((await dave.post("/api/team/sign-in", { email: "dave@example.com", password: TEAM_PASSWORD })).status, 200);
    assert.equal((await dave.get("/api/team/paths")).status, 403);
    const daveHome = await (await dave.get(`/api/team/home?path=${encodeURIComponent("/grace/dturner")}`)).json();
    assert.equal(daveHome.brothers.some((b) => "path" in b), false, "a man gets no links to other pages");
    const { who } = await signInAs(SAM_USER);
    const { paths } = await (await who.get("/api/team/paths")).json();
    assert.ok(Object.values(paths).some((p) => /^\/grace\/dturner\d*$/.test(p)));
    assert.ok(Object.values(paths).every((p) => p.startsWith("/grace/")));
    const samView = await (await who.get(`/api/team/home?path=${encodeURIComponent("/grace/dturner")}`)).json();
    assert.ok(samView.brothers.some((b) => b.path === "/grace/malvarez"));
  });

  describe("the home base", () => {
    const MIKE = "00000000-0000-4000-8000-000000000012";
    const signInMan = async (email) => {
      const who = client(base);
      assert.equal((await who.post("/api/team/sign-in", { email, password: TEAM_PASSWORD })).status, 200);
      return who;
    };
    const homeOf = async (who, path) => {
      const response = await who.get(`/api/team/home?path=${encodeURIComponent(path)}`);
      assert.equal(response.status, 200);
      return response.json();
    };

    test("a man's home carries his notes, his brothers by name only, and the path", async () => {
      assert.equal((await client(base).get("/api/team/content")).status, 401);
      assert.equal((await client(base).get("/api/team/home?path=%2Fgrace%2Fdturner")).status, 401);
      const dave = await signInMan("dave@example.com");
      const home = await homeOf(dave, "/grace/dturner");
      assert.equal(home.me.first_name, "Dave");
      assert.equal(home.me.own, true);
      assert.equal(home.me.can_lead, false);
      assert.ok(home.notes.some((n) => n.title === "An episode due this week"));
      assert.ok(home.brothers.length >= 5);
      const raw = JSON.stringify(home);
      assert.equal(raw.includes("@"), false, "no emails");
      assert.equal(/555010/.test(raw), false, "no phone numbers");
      assert.equal(home.study.current_week, 1);
      assert.equal((await dave.get(`/api/team/home?path=${encodeURIComponent("/grace/malvarez")}`)).status, 403);
      const content = await (await dave.get("/api/team/content")).json();
      assert.ok(content.path.length >= 9);
      assert.ok(content.theology.length >= 4);
      assert.ok(content.palace.rooms.length === 10);
      assert.equal(JSON.stringify(content).includes("Sovereign Grace"), false);
      assert.equal(JSON.stringify(content).includes("\u2014"), false);
    });

    test("the pastor sends to one man or everyone; only the right men see it; replies come back", async () => {
      const { who: sam } = await signInAs(SAM_USER);
      const dave = await signInMan("dave@example.com");
      const mike = await signInMan("mike@example.com");
      // A man can't lead.
      assert.equal((await dave.get("/api/team/lead")).status, 403);
      assert.equal((await dave.post("/api/team/lead/send", { type: "assignment", title: "x", to: "all" })).status, 403);
      assert.equal((await sam.post("/api/team/lead/send", { type: "assignment", title: "Bad link", media_url: "javascript:alert(1)", to: "all" })).status, 400);
      assert.equal((await sam.post("/api/team/lead/send", { type: "assignment", title: "Nobody", to: "00000000-0000-4000-8000-0000000000b2" })).status, 400);
      assert.equal((await sam.post("/api/team/lead/send", { type: "assignment", title: "Visit the Smiths", body: "Pray with them.", to: MIKE, due_on: "2026-12-01" })).status, 200);
      assert.equal((await sam.post("/api/team/lead/send", { type: "devotional", title: "Read Acts 20", scripture_ref: "Acts 20:28-32", to: "all" })).status, 200);
      const daveHome = await homeOf(dave, "/grace/dturner");
      assert.equal(daveHome.notes.some((n) => n.title === "Visit the Smiths"), false, "Mike's note stays Mike's");
      const reading = daveHome.notes.find((n) => n.title === "Read Acts 20");
      assert.ok(reading);
      const mikeHome = await homeOf(mike, "/grace/malvarez");
      const visit = mikeHome.notes.find((n) => n.title === "Visit the Smiths");
      assert.ok(visit);
      // Dave can't act on Mike's note.
      assert.equal((await dave.post("/api/team/note", { item_id: visit.id, kind: "done" })).status, 404);
      assert.equal((await mike.post("/api/team/note", { item_id: visit.id, kind: "seen" })).status, 200);
      assert.equal((await mike.post("/api/team/note", { item_id: visit.id, kind: "done" })).status, 200);
      assert.equal((await mike.post("/api/team/note", { item_id: visit.id, kind: "reply", body: "Went Tuesday. They need meals." })).status, 200);
      assert.equal((await mike.post("/api/team/note", { item_id: visit.id, kind: "reply", body: "  " })).status, 400);
      const after = (await homeOf(mike, "/grace/malvarez")).notes.find((n) => n.id === visit.id);
      assert.deepEqual([after.done, after.seen, after.replies.length], [true, true, 1]);
      const lead = await (await sam.get("/api/team/lead")).json();
      const mikeRow = lead.men.find((m) => m.person_id === MIKE);
      assert.equal(mikeRow.replies[0].body, "Went Tuesday. They need meals.");
      const sent = lead.sent.find((x) => x.title === "Visit the Smiths");
      assert.deepEqual([sent.audience, sent.done, sent.of, sent.replies], ["Mike", 1, 1, 1]);
      assert.equal(JSON.stringify(lead).includes("@"), false);
      // Taking it down removes it from his page.
      assert.equal((await sam.post("/api/team/lead/archive", { item_id: visit.id })).status, 200);
      assert.equal((await homeOf(mike, "/grace/malvarez")).notes.some((n) => n.id === visit.id), false);
    });

    test("team notes reach only that team, other churches never leak in, and drafts wait for the pastor", async () => {
      const BEN = "00000000-0000-4000-8000-000000000013";
      await fake.db.exec(`
        insert into twohats.items (id, church_id, type, title, status, created_by, approved_by, approved_at)
          values ('00000000-0000-4000-8000-0000000000b5', '${OTHER_CHURCH}', 'todo', 'Other church note for everyone', 'published', '${OTHER_LEADER}', '${OTHER_LEADER}', now());
        insert into twohats.item_targets (item_id, all_members) values ('00000000-0000-4000-8000-0000000000b5', true);
      `);
      const { who: sam } = await signInAs(SAM_USER);
      const dave = await signInMan("dave@example.com");
      const mike = await signInMan("mike@example.com");
      const daveNotes = (await homeOf(dave, "/grace/dturner")).notes.map((n) => n.title);
      const mikeNotes = (await homeOf(mike, "/grace/malvarez")).notes.map((n) => n.title);
      assert.ok(daveNotes.includes("Confirm your Saturday setup shift"), "Dave is on the setup crew");
      assert.equal(mikeNotes.includes("Confirm your Saturday setup shift"), false, "Mike isn't");
      assert.equal([...daveNotes, ...mikeNotes].includes("Other church note for everyone"), false);
      let lead = await (await sam.get("/api/team/lead")).json();
      const setup = lead.sent.find((x) => x.title === "Confirm your Saturday setup shift");
      assert.equal(setup.audience, "Setup crew");
      assert.equal(setup.of, lead.men.filter((m) => [DAVE, BEN].includes(m.person_id)).length);
      assert.equal(JSON.stringify(lead).includes("Other church"), false);
      // A draft: saved, previewable on Lead, invisible to the men until he sends it.
      const saved = await (await sam.post("/api/team/lead/send", { type: "announcement", title: "Draft for Sunday", body: "See you early.", to: "all", draft: true })).json();
      assert.equal(saved.draft, true);
      const extra = await (await sam.post("/api/team/lead/send", { type: "todo", title: "Second thoughts", to: MIKE, draft: true })).json();
      assert.equal((await homeOf(dave, "/grace/dturner")).notes.some((n) => n.title === "Draft for Sunday"), false);
      lead = await (await sam.get("/api/team/lead")).json();
      assert.deepEqual(lead.drafts.map((d) => [d.title, d.audience]), [["Second thoughts", "Mike"], ["Draft for Sunday", "Everyone"]]);
      assert.equal(lead.sent.some((x) => x.title === "Draft for Sunday"), false);
      assert.equal((await dave.post("/api/team/lead/publish", { item_id: saved.id })).status, 403);
      assert.equal((await sam.post("/api/team/lead/publish", { item_id: "00000000-0000-4000-8000-0000000000b4" })).status, 404, "another church's draft");
      assert.equal((await sam.post("/api/team/lead/publish", { item_id: SEEDED_DRAFT })).status, 404, "board drafts stay on the board");
      assert.equal((await sam.post("/api/team/lead/publish", { item_id: saved.id })).status, 200);
      assert.equal((await sam.post("/api/team/lead/publish", { item_id: saved.id })).status, 404, "only once");
      assert.ok((await homeOf(dave, "/grace/dturner")).notes.some((n) => n.title === "Draft for Sunday"));
      assert.equal((await sam.post("/api/team/lead/discard", { item_id: extra.id })).status, 200);
      assert.equal((await sam.post("/api/team/lead/discard", { item_id: saved.id })).status, 404, "a sent note isn't a draft");
      lead = await (await sam.get("/api/team/lead")).json();
      assert.deepEqual(lead.drafts, []);
      assert.ok(lead.sent.some((x) => x.title === "Draft for Sunday" && x.audience === "Everyone"));
      assert.equal((await homeOf(mike, "/grace/malvarez")).notes.some((n) => n.title === "Second thoughts"), false);
    });

    test("the wall: cheers by name, pastor-only prayer stays private, and only the author or pastor takes a post down", async () => {
      const { who: sam } = await signInAs(SAM_USER);
      const dave = await signInMan("dave@example.com");
      const mike = await signInMan("mike@example.com");
      assert.equal((await dave.post("/api/team/wall", { kind: "cheer", body: "Great job", about_person_id: DAVE })).status, 400, "not himself");
      assert.equal((await dave.post("/api/team/wall", { kind: "cheer", body: "Great job" })).status, 400, "needs a brother");
      assert.equal((await dave.post("/api/team/wall", { kind: "cheer", body: "Mike visited three widows this week.", about_person_id: MIKE })).status, 200);
      assert.equal((await dave.post("/api/team/wall", { kind: "prayer", body: "Hard week at work.", pastor_only: false })).status, 200);
      assert.equal((await dave.post("/api/team/wall", { kind: "prayer", body: "A private struggle.", pastor_only: true })).status, 200);
      const mikeWall = (await homeOf(mike, "/grace/malvarez")).wall;
      assert.ok(mikeWall.some((p) => p.kind === "cheer" && p.about === "Mike Alvarez" && p.author === "Dave Turner"));
      assert.equal(mikeWall.some((p) => p.body === "A private struggle."), false, "pastor only");
      const daveWall = (await homeOf(dave, "/grace/dturner")).wall;
      const secret = daveWall.find((p) => p.body === "A private struggle.");
      assert.ok(secret, "the author sees his own");
      const open = daveWall.find((p) => p.body === "Hard week at work.");
      assert.equal((await mike.post("/api/team/wall/pray", { post_id: secret.id })).status, 404);
      assert.equal((await mike.post("/api/team/wall/pray", { post_id: open.id })).status, 200);
      assert.equal((await mike.post("/api/team/wall/pray", { post_id: open.id })).status, 200, "praying twice is fine");
      const counted = (await homeOf(mike, "/grace/malvarez")).wall.find((p) => p.id === open.id);
      assert.deepEqual([counted.prayed, counted.i_prayed], [1, true]);
      const lead = await (await sam.get("/api/team/lead")).json();
      assert.equal(lead.men.find((m) => m.person_id === DAVE).pastor_prayers[0].body, "A private struggle.");
      assert.equal((await mike.post("/api/team/wall/hide", { post_id: open.id })).status, 403);
      assert.equal((await dave.post("/api/team/wall/hide", { post_id: open.id })).status, 200);
      assert.equal((await homeOf(mike, "/grace/malvarez")).wall.some((p) => p.id === open.id), false);
    });

    test("the pastor sees a longer message left on the call line, and the men cannot open Lead", async () => {
      const { who: sam } = await signInAs(SAM_USER);
      const dave = await signInMan("dave@example.com");
      const lead = await (await sam.get("/api/team/lead")).json();
      const demo = lead.messages.find((m) => m.person_id === DAVE && m.kind === "debrief");
      assert.ok(demo);
      assert.match(demo.body, /move the work day to the 12th/);
      assert.equal(demo.name, "Dave Turner");
      const onDave = lead.men.find((m) => m.person_id === DAVE).line_messages.find((m) => m.kind === "debrief");
      assert.match(onDave.body, /Tom will bring the coffee/);
      const pending = lead.messages.find((m) => m.person_id === MIKE && m.kind === "other");
      assert.equal(pending.body, "Long message, transcript not ready");
      assert.equal((await dave.get("/api/team/lead")).status, 403);
      assert.equal(JSON.stringify(lead).includes("\u2014"), false);
    });

    test("study marks move him along the path, answers reach the pastor only when shared, and the pastor sets roles", async () => {
      const { who: sam } = await signInAs(SAM_USER);
      const dave = await signInMan("dave@example.com");
      for (const bad of [{ key: "week:0", status: "done" }, { key: "week:105", status: "done" }, { key: "locus:Z-99", status: "known" }, { key: "week:3", status: "known" }, { key: "x:1", status: "done" }]) {
        assert.equal((await dave.post("/api/team/study", bad)).status, 400, JSON.stringify(bad));
      }
      assert.equal((await dave.post("/api/team/study", { key: "week:1", status: "done" })).status, 200);
      assert.equal((await dave.post("/api/team/study", { key: "locus:A-01", status: "known" })).status, 200);
      assert.equal((await dave.post("/api/team/study", { key: "answer:6", status: "answer", body: "Scripture is God's word.", shared: true })).status, 200);
      assert.equal((await dave.post("/api/team/study", { key: "answer:7", status: "answer", body: "Kept to myself.", shared: false })).status, 200);
      let home = await homeOf(dave, "/grace/dturner");
      assert.equal(home.study.current_week, 2);
      assert.equal(home.study.marks["locus:A-01"].status, "known");
      let lead = await (await sam.get("/api/team/lead")).json();
      let row = lead.men.find((m) => m.person_id === DAVE);
      assert.deepEqual([row.weeks_done, row.palace_known], [1, 1]);
      assert.deepEqual(row.shared_answers.map((a) => a.body), ["Scripture is God's word."]);
      assert.equal(JSON.stringify(lead).includes("Kept to myself."), false);
      assert.equal((await dave.post("/api/team/lead/profile", { person_id: DAVE, role_title: "Elder" })).status, 403);
      assert.equal((await sam.post("/api/team/lead/profile", { person_id: DAVE, role_title: "Pastoral intern", path_week: 6 })).status, 200);
      assert.equal((await sam.post("/api/team/lead/profile", { person_id: DAVE, path_week: 200 })).status, 400);
      home = await homeOf(dave, "/grace/dturner");
      assert.deepEqual([home.me.role_title, home.study.current_week, home.study.set_by_pastor], ["Pastoral intern", 6, true]);
      assert.equal((await sam.post("/api/team/study", { key: "week:1", status: "clear" })).status, 200, "the pastor's own marks are his");
      assert.equal((await homeOf(dave, "/grace/dturner")).study.marks["week:1"].status, "done");
      // The leader viewing Dave's page sees it as Dave does, but it isn't his own.
      const seen = await homeOf(sam, "/grace/dturner");
      assert.deepEqual([seen.me.own, seen.me.can_lead], [false, true]);
      lead = await (await sam.get("/api/team/lead")).json();
      row = lead.men.find((m) => m.person_id === DAVE);
      assert.ok(row.last_seen_at, "his own visit counts");
    });

    test("written exam feedback: his own answer, the week's own question, private, capped per day", async () => {
      const { who: sam } = await signInAs(SAM_USER);
      const dave = await signInMan("dave@example.com");
      assert.equal((await client(base).post("/api/team/study/feedback", { week: 6, answer: "x" })).status, 401);
      assert.equal((await dave.post("/api/team/study/feedback", { week: 6, answer: "  " })).status, 400);
      const ok = await dave.post("/api/team/study/feedback", { week: 6, answer: "Scripture is God's own word, so it rules what we believe." });
      assert.equal(ok.status, 200);
      const { feedback, left } = await ok.json();
      assert.equal(feedback.points.length, 5);
      assert.equal(feedback.verse.reference, "2 Timothy 3:16-17");
      assert.equal(left, 9);
      const ask = feedbackAsks.at(-1);
      assert.equal(ask.week, 6);
      assert.match(ask.question, /foundational to every other doctrine/, "the lesson's own question, the one Today shows");
      assert.match(ask.answer, /rules what we believe/);
      // Nothing is stored: the pastor's view and the database never see it.
      assert.equal(JSON.stringify(await (await sam.get("/api/team/lead")).json()).includes("rules what we believe"), false);
      assert.equal((await rows("select count(*)::int as n from twohats.study_marks where body like '%rules what we believe%'")).at(0).n, 0);
      for (let i = 0; i < 8; i++) assert.equal((await dave.post("/api/team/study/feedback", { week: 7, answer: "No, God does not lie." })).status, 200);
      // Every week has a question (Nov 27 QA): week 2 has no lesson or path prompt, so it gets the any-week one.
      assert.equal((await dave.post("/api/team/study/feedback", { week: 2, answer: "Ordination is the church's recognition of a call." })).status, 200);
      assert.match(feedbackAsks.at(-1).question, /explain what you studied this week/);
      const asPastor = await sam.post("/api/team/study/feedback", { week: 6, answer: "The pastor practicing on a man's page." });
      assert.equal(asPastor.status, 200, "the pastor can practice too, as himself");
      const capped = await dave.post("/api/team/study/feedback", { week: 7, answer: "Again." });
      assert.equal(capped.status, 429);
    });

    test("the self-sabotage check: a private tick on a check week, counted on Activity, no scores", async () => {
      const { who: sam } = await signInAs(SAM_USER);
      const dave = await signInMan("dave@example.com");
      assert.equal((await dave.post("/api/team/study", { key: "check:7", status: "done" })).status, 400, "week 7 has no check");
      assert.equal((await dave.post("/api/team/study", { key: "check:6", status: "known" })).status, 400);
      assert.equal((await dave.post("/api/team/study", { key: "check:6", status: "done" })).status, 200);
      assert.equal((await homeOf(dave, "/grace/dturner")).study.marks["check:6"].status, "done");
      const seen = await homeOf(sam, "/grace/dturner");
      assert.equal(seen.study.marks["check:6"].status, "done", "the pastor sees that it was used");
      assert.equal(seen.study.marks["check:6"].body, null);
      const activity = await (await sam.get("/api/team/activity?path=/grace/dturner")).json();
      const check = activity.used.find((u) => u.tool === "Self check");
      assert.ok(check);
      assert.equal(check.count_label, "Completed, not shared");
      const stored = await rows("select detail from twohats.usage_events where person_id = $1 and tool = $2", [DAVE, "Self check"]);
      assert.ok(stored.length >= 1 && stored.every((r) => !r.detail));
      assert.equal((await dave.post("/api/team/study", { key: "check:6", status: "clear" })).status, 200);
      assert.equal((await homeOf(dave, "/grace/dturner")).study.marks["check:6"], undefined);
    });

    test("the pastor never gets the words of an unshared answer", async () => {
      const { who: sam } = await signInAs(SAM_USER);
      const dave = await signInMan("dave@example.com");
      assert.equal((await dave.post("/api/team/study", { key: "answer:8", status: "answer", body: "Only mine to read.", shared: false })).status, 200);
      assert.equal((await homeOf(dave, "/grace/dturner")).study.marks["answer:8"].body, "Only mine to read.");
      const seen = await homeOf(sam, "/grace/dturner");
      assert.equal(seen.study.marks["answer:8"].body, null);
      assert.equal(seen.study.marks["answer:8"].status, "answer");
      assert.equal(JSON.stringify(seen).includes("Only mine to read."), false);
    });

    test("the week's rhythm, brother pairs, and the care log: his own, minimal, and counts only on Lead", async () => {
      const BEN = "00000000-0000-4000-8000-000000000013";
      const { who: sam } = await signInAs(SAM_USER);
      const dave = await signInMan("dave@example.com");
      const mike = await signInMan("mike@example.com");
      // Rhythm beats are study marks with a narrow shape.
      for (const bad of [{ key: "rhythm:0-mon", status: "done" }, { key: "rhythm:6-sun", status: "done" }, { key: "rhythm:6-mon", status: "known" }, { key: "rhythm:6", status: "done" }]) {
        assert.equal((await dave.post("/api/team/study", bad)).status, 400, JSON.stringify(bad));
      }
      assert.equal((await dave.post("/api/team/study", { key: "rhythm:6-mon", status: "done" })).status, 200);
      assert.equal((await dave.post("/api/team/study", { key: "rhythm:6-bro", status: "done" })).status, 200);
      let home = await homeOf(dave, "/grace/dturner");
      assert.equal(home.study.marks["rhythm:6-mon"].status, "done");
      assert.equal(home.brother, null);

      // Care log: a first name or initials, a short optional note, his alone to change.
      assert.equal((await client(base).post("/api/team/care", { who: "Ruth" })).status, 401);
      for (const who of ["", "Ruth Ann Smith", "913-555-0101", "ruth@example.com", "x".repeat(30)]) {
        assert.equal((await dave.post("/api/team/care", { who })).status, 400, who);
      }
      assert.equal((await dave.post("/api/team/care", { who: "Ruth", note: "x".repeat(281) })).status, 400);
      assert.equal((await dave.post("/api/team/care", { who: "Ruth", note: "Hospital visit, prayed together" })).status, 200);
      assert.equal((await dave.post("/api/team/care", { who: "J.D." })).status, 200);
      home = await homeOf(dave, "/grace/dturner");
      assert.equal(home.care.this_week, 2);
      assert.equal(home.care.weeks[0], 2);
      assert.deepEqual(home.care.entries.map((c) => c.who).sort(), ["J.D.", "Ruth"]);
      const ruth = home.care.entries.find((c) => c.who === "Ruth");
      assert.equal((await homeOf(mike, "/grace/malvarez")).care.entries.length, 0, "Mike sees only his own");
      assert.equal((await mike.post("/api/team/care/delete", { id: ruth.id })).status, 404);
      let lead = await (await sam.get("/api/team/lead")).json();
      let row = lead.men.find((m) => m.person_id === DAVE);
      assert.deepEqual([row.care_this_week, row.care_four_weeks], [2, 2]);
      assert.equal(JSON.stringify(lead).includes("Ruth"), false, "Lead shows counts, not names");
      assert.equal(JSON.stringify(lead).includes("Hospital visit"), false);
      assert.equal((await dave.post("/api/team/care/delete", { id: ruth.id })).status, 200);
      assert.equal((await homeOf(dave, "/grace/dturner")).care.this_week, 1);

      // Pairs: only the pastor pairs, only within the team, and pairs are mutual.
      assert.equal((await dave.post("/api/team/lead/profile", { person_id: DAVE, brother_id: MIKE })).status, 403);
      assert.equal((await sam.post("/api/team/lead/profile", { person_id: DAVE, brother_id: DAVE })).status, 400);
      assert.equal((await sam.post("/api/team/lead/profile", { person_id: DAVE, brother_id: "00000000-0000-4000-8000-0000000000b2" })).status, 400);
      assert.equal((await sam.post("/api/team/lead/profile", { person_id: DAVE, brother_id: MIKE })).status, 200);
      assert.equal((await mike.post("/api/team/wall", { kind: "prayer", body: "Pray for my dad's surgery Thursday." })).status, 200);
      assert.equal((await mike.post("/api/team/wall", { kind: "prayer", body: "Only for the pastor.", pastor_only: true })).status, 200);
      home = await homeOf(dave, "/grace/dturner");
      assert.equal(home.brother.first_name, "Mike");
      assert.equal(home.brother.path, "/grace/malvarez");
      assert.equal(home.brother.latest.body, "Pray for my dad's surgery Thursday.", "never a pastor-only request");
      assert.equal((await dave.post("/api/team/wall/pray", { post_id: home.brother.latest.id })).status, 200);
      assert.equal((await homeOf(dave, "/grace/dturner")).brother.latest.i_prayed, true);
      assert.equal((await homeOf(mike, "/grace/malvarez")).brother.first_name, "Dave", "mutual");
      lead = await (await sam.get("/api/team/lead")).json();
      assert.equal(lead.men.find((m) => m.person_id === DAVE).brother_id, MIKE);
      // Re-pairing Dave lets Mike go.
      assert.equal((await sam.post("/api/team/lead/profile", { person_id: DAVE, brother_id: BEN })).status, 200);
      assert.equal((await homeOf(mike, "/grace/malvarez")).brother, null);
      assert.equal((await homeOf(dave, "/grace/dturner")).brother.first_name, "Ben");
      // Saving his role alone leaves the pair alone; clearing the brother unpairs both.
      assert.equal((await sam.post("/api/team/lead/profile", { person_id: DAVE, role_title: "Pastoral intern" })).status, 200);
      assert.equal((await homeOf(dave, "/grace/dturner")).brother.first_name, "Ben");
      assert.equal((await sam.post("/api/team/lead/profile", { person_id: BEN, brother_id: null })).status, 200);
      assert.equal((await homeOf(dave, "/grace/dturner")).brother, null);
      assert.equal(JSON.stringify(await homeOf(dave, "/grace/dturner")).includes("@"), false);
    });

    test("a spoken answer from the call line shows on his own page only, and the browser can't forge one", async () => {
      const { who: sam } = await signInAs(SAM_USER);
      const dave = await signInMan("dave@example.com");
      assert.equal((await dave.post("/api/team/study", { key: "oral:7", status: "answer", body: "forged" })).status, 400);
      await fake.db.exec(`insert into twohats.study_marks (church_id, person_id, key, status, body, shared) values ('${DEMO_CHURCH}', '${DAVE}', 'oral:7', 'answer', 'Spoken on the call line, Nov 24. Question: Can Scripture ever contradict itself?\n\nNo, because God does not lie.', false)`);
      const home = await homeOf(dave, "/grace/dturner");
      assert.match(home.study.marks["oral:7"].body, /God does not lie/);
      assert.equal(home.study.marks["oral:7"].shared, false);
      const lead = await (await sam.get("/api/team/lead")).json();
      assert.equal(JSON.stringify(lead).includes("God does not lie"), false, "private until he shares a written answer");
    });

    test("audio and the team feed: signed-in audio, a public leadership feed, and the old token link still plays", async () => {
      const catalog = JSON.parse(readFileSync(new URL("../web/worker/content/audio.json", import.meta.url), "utf8"));
      assert.ok(catalog.length >= 10);
      for (const a of catalog) assert.equal(a.chunks, Math.ceil(a.size / (1024 * 1024)), a.id);
      const approved = JSON.parse(readFileSync(new URL("../web/worker/content/feed-approved.json", import.meta.url), "utf8"));
      assert.deepEqual(approved, []);
      assert.equal((await client(base).get("/api/team/audio/w01")).status, 401);
      assert.equal((await client(base).get("/api/team/feed")).status, 401);
      const dave = client(base);
      assert.equal((await dave.post("/api/team/sign-in", { email: "dave@example.com", password: TEAM_PASSWORD })).status, 200);
      const content = await (await dave.get("/api/team/content")).json();
      assert.ok(content.audio.some((a) => a.id === "w01" && a.week === 6 && a.seconds > 60));
      assert.equal(JSON.stringify(content.audio).includes("chunks"), false);
      // Nothing else is uploaded in this local KV, so a real id is a clean 404, and an unknown one too.
      assert.equal((await dave.get("/api/team/audio/w01")).status, 404);
      assert.equal((await dave.get("/api/team/audio/nope")).status, 404);
      // A man sees the team link (none until the pastor makes it) and can't make one; the retired per-man route is gone.
      const before = await (await dave.get("/api/team/feed")).json();
      assert.equal(before.can_manage, false);
      assert.equal((await dave.post("/api/team/feed")).status, 403);
      assert.equal((await dave.post("/api/team/feed/stop")).status, 404);
      const { who: sam } = await signInAs(SAM_USER);
      const first = (await (await sam.post("/api/team/feed")).json()).url;
      assert.match(first, /\/feed\/[0-9a-f]{48}\/podcast\.xml$/);
      const seen = await (await dave.get("/api/team/feed")).json();
      assert.equal(seen.url, first, "every man gets the same team link");
      assert.equal(seen.items.some((i) => i.id === "ep01"), false, "the premade episode is off the feed");
      assert.ok(seen.items.some((i) => i.id === SHOW.id && i.title === SHOW.title));
      const path = new URL(first).pathname;
      const rss = await client(base).get(path);
      assert.equal(rss.status, 200);
      assert.match(rss.headers.get("content-type"), /rss/);
      assert.equal(rss.headers.get("x-robots-tag"), null);
      assert.equal(rss.headers.get("cache-control"), "public, max-age=300");
      const xml = await rss.text();
      const pltDescription = "Content pulled together by our senior pastor to help our leadership team family grow together in the Lord.";
      // Shipped shows, custom episodes (including show notes), and no premade Episode 1.
      const items = xml.match(/<item>[\s\S]*?<\/item>/g) ?? [];
      const shippedCount = items.filter((i) => /\/ship-\d{4}-\d{2}-\d{2}-(mon|wed|fri)\.mp3/.test(i)).length;
      const customCount = items.filter((i) => /\/byo-[0-9a-f]{12}\.mp3/.test(i)).length;
      assert.equal(items.length, shippedCount + customCount);
      assert.equal(items.some((i) => i.includes("Episode 1: A Steward Who Longs for the King")), false);
      assert.ok(items.some((i) => i.includes(`<title>${SHOW.title}</title>`) && i.includes(`<description>${SHOW.description}</description>`) && i.includes(`${path.replace("/podcast.xml", "")}/${SHOW.id}.mp3`) && i.includes(`length="${SHOW.size}"`)));
      assert.ok(xml.includes("<title>PLT Podcast</title>"));
      assert.ok(xml.includes(`<description>${pltDescription}</description>`));
      assert.equal(xml.includes("<itunes:block>"), false);
      assert.equal(xml.includes("Private listening"), false);
      assert.equal(xml.includes("keep this link"), false);
      assert.ok(xml.includes('rel="self"'));
      assert.equal(xml.includes("Theology"), false);
      assert.equal(xml.includes("@"), false);
      // The public route is the same show, with no token, and the same byte ranges.
      const pub = await client(base).get("/feed/plt/podcast.xml");
      assert.equal(pub.status, 200);
      assert.equal(pub.headers.get("x-robots-tag"), null);
      assert.equal(pub.headers.get("cache-control"), "public, max-age=300");
      const pubXml = await pub.text();
      assert.ok(pubXml.includes("<title>PLT Podcast</title>"));
      assert.ok(pubXml.includes(`<description>${pltDescription}</description>`));
      const coverUrl = `${base}/plt-podcast-cover.jpg?v=2`;
      for (const body of [xml, pubXml]) {
        assert.ok(body.includes(`<itunes:image href="${coverUrl}" />`));
        assert.match(body, new RegExp(`<image>\\s*<url>${coverUrl.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}</url>\\s*<title>PLT Podcast</title>\\s*<link>${base.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}/plt</link>\\s*</image>`));
        assert.ok(body.includes(`<link>${base}/plt</link>`));
        assert.equal(body.includes(`<link>${base}</link>`), false, "the show website is the public page");
        assert.ok(body.includes("<language>en-us</language>"));
        assert.ok(body.includes("<itunes:explicit>false</itunes:explicit>"));
        assert.ok(body.includes("<itunes:author>Chris Oswald</itunes:author>"));
        assert.ok(body.includes('<itunes:category text="Religion &amp; Spirituality"><itunes:category text="Christianity" /></itunes:category>'));
        assert.ok(body.includes("<itunes:type>episodic</itunes:type>"));
        assert.equal(body.includes("<itunes:owner"), false);
        assert.equal(body.includes("icon-512.png"), false);
      }
      const cover = await client(base).get("/plt-podcast-cover.jpg");
      assert.equal(cover.status, 200);
      assert.equal((cover.headers.get("content-type") ?? "").split(";")[0].trim(), "image/jpeg");
      assert.equal(cover.headers.get("cache-control"), "public, max-age=86400");
      const coverBytes = Buffer.from(await cover.arrayBuffer());
      assert.equal(coverBytes[0], 0xff);
      assert.equal(coverBytes[1], 0xd8);
      assert.ok(coverBytes.length > 10_000);
      // The old URL still serves the art. The query is what Apple Podcasts and iMessage fetch.
      const busted = await client(base).get("/plt-podcast-cover.jpg?v=2");
      assert.equal(busted.status, 200);
      assert.equal((busted.headers.get("content-type") ?? "").split(";")[0].trim(), "image/jpeg");
      assert.equal(busted.headers.get("cache-control"), "public, max-age=86400");
      assert.ok(Buffer.from(await busted.arrayBuffer()).equals(coverBytes));
      // Baseline (SOF0), 8-bit, 3000x3000, three components.
      const sof = coverBytes.indexOf(Buffer.from([0xff, 0xc0]));
      assert.ok(sof > 0);
      assert.equal(coverBytes[sof + 4], 8);
      assert.equal(coverBytes.readUInt16BE(sof + 5), 3000);
      assert.equal(coverBytes.readUInt16BE(sof + 7), 3000);
      assert.equal(coverBytes[sof + 9], 3);
      assert.ok(pubXml.includes(`<description>${SHOW.description}</description>`));
      assert.ok(pubXml.includes(`<enclosure url="${base}/feed/plt/${SHOW.id}.mp3"`));
      assert.equal(pubXml.includes("<itunes:block>"), false);
      assert.equal(pubXml.includes("Episode 1: A Steward Who Longs for the King"), false);
      assert.equal((await client(base).get("/feed/plt/ep01.mp3")).status, 404);
      assert.equal((await client(base).fetch("/feed/plt/podcast.xml", { method: "POST" })).status, 404);
      // Only what's in the feed plays through it: a seeded library clip doesn't.
      assert.equal((await client(base).get(path.replace("/podcast.xml", `/${SEEDED.id}.mp3`))).status, 404);
      assert.equal((await client(base).get("/feed/plt/" + SEEDED.id + ".mp3")).status, 404);
      assert.equal((await client(base).get(path.replace("/podcast.xml", "/ep01.mp3"))).status, 404);
      assert.equal((await client(base).get(path.replace(/[0-9a-f]{48}/, "0".repeat(48)))).status, 404);
      // The public mp3, as a podcast app asks: HEAD, a probe, a range across chunks, the tail, a bad range.
      const ep = `/feed/plt/${SHOW.id}.mp3`;
      const MiB = 1024 * 1024;
      const head = await client(base).fetch(ep, { method: "HEAD" });
      assert.equal(head.status, 200);
      assert.equal(head.headers.get("content-length"), String(SHOW.size));
      assert.equal(head.headers.get("accept-ranges"), "bytes");
      assert.equal(head.headers.get("content-type"), "audio/mpeg");
      assert.equal(head.headers.get("cache-control"), "public, max-age=3600");
      assert.equal(head.headers.get("x-robots-tag"), null);
      const probe = await client(base).fetch(ep, { headers: { range: "bytes=0-1" } });
      assert.equal(probe.status, 206);
      assert.equal(probe.headers.get("content-range"), `bytes 0-1/${SHOW.size}`);
      assert.ok(Buffer.from(await probe.arrayBuffer()).equals(SHOW_BYTES.subarray(0, 2)));
      const across = await client(base).fetch(ep, { headers: { range: `bytes=${MiB - 10}-${MiB + 9}` } });
      assert.equal(across.status, 206);
      assert.ok(Buffer.from(await across.arrayBuffer()).equals(SHOW_BYTES.subarray(MiB - 10, MiB + 10)));
      const tail = await client(base).fetch(ep, { headers: { range: "bytes=-100" } });
      assert.ok(Buffer.from(await tail.arrayBuffer()).equals(SHOW_BYTES.subarray(SHOW.size - 100)));
      assert.equal((await client(base).fetch(ep, { headers: { range: `bytes=${SHOW.size + 5}-` } })).status, 416);
      // The old token link streams the same file.
      const tokenEp = path.replace("/podcast.xml", `/${SHOW.id}.mp3`);
      const tokenHead = await client(base).fetch(tokenEp, { method: "HEAD" });
      assert.equal(tokenHead.status, 200);
      assert.equal(tokenHead.headers.get("content-length"), String(SHOW.size));
      assert.equal(tokenHead.headers.get("accept-ranges"), "bytes");
      assert.equal(tokenHead.headers.get("cache-control"), "public, max-age=3600");
      // A seeded file streams byte for byte to a signed-in man: whole and HEAD.
      const one = `/api/team/audio/${SEEDED.id}`;
      const whole = await dave.get(one);
      assert.equal(whole.status, 200);
      assert.ok(Buffer.from(await whole.arrayBuffer()).equals(SEEDED_BYTES));
      assert.equal((await dave.fetch(one, { method: "HEAD" })).headers.get("content-length"), String(SEEDED.size));
      // A new link stops the old one at once, for everyone.
      const second = (await (await sam.post("/api/team/feed")).json()).url;
      assert.notEqual(second, first);
      assert.equal((await client(base).get(path)).status, 404);
      assert.equal((await client(base).get(new URL(second).pathname)).status, 200);
      assert.equal((await client(base).get("/feed/plt/podcast.xml")).status, 200, "replacing the token link leaves the public feed up");
      assert.equal((await (await dave.get("/api/team/feed")).json()).url, second);
      // Another church's leader gets his own link, never this one.
      const { who: lee } = await signInAs(OTHER_USER);
      assert.notEqual((await (await lee.get("/api/team/feed")).json()).url, second);
    });

    test("GET /plt is a public subscribe and listen page", async () => {
      const host = new URL(base).host;
      const feed = `${base}/feed/plt/podcast.xml`;
      const apple = `podcast://${host}/feed/plt/podcast.xml`;
      const overcast = `overcast://x-callback-url/add?url=${encodeURIComponent(feed)}`;
      const pocket = `pktc://subscribe/${host}/feed/plt/podcast.xml`;
      const description = "Content pulled together by our senior pastor to help our leadership team family grow together in the Lord.";
      const rss = await (await client(base).get("/feed/plt/podcast.xml")).text();
      const rssItems = [...rss.matchAll(/<item>([\s\S]*?)<\/item>/g)].map((m) => m[1]);
      assert.ok(rssItems.length >= 2);
      for (const path of ["/plt", "/plt/"]) {
        const res = await client(base).get(path);
        assert.equal(res.status, 200, path);
        assert.equal(res.headers.get("content-type"), "text/html; charset=utf-8");
        assert.equal(res.headers.get("cache-control"), "public, max-age=300");
        assert.equal(res.headers.get("x-robots-tag"), null);
        assert.equal(res.headers.get("set-cookie"), null);
        const html = await res.text();
        assert.equal(html.includes('id="root"'), false, "not the app shell");
        assert.ok(html.includes('<meta property="og:title" content="PLT Podcast">'));
        assert.ok(html.includes(`<meta property="og:description" content="${description}">`));
        assert.ok(html.includes(`<meta property="og:image" content="${base}/plt-podcast-cover.jpg?v=2">`));
        assert.ok(html.includes(`<meta name="twitter:image" content="${base}/plt-podcast-cover.jpg?v=2">`));
        assert.ok(html.includes(`<meta property="og:url" content="${base}/plt">`));
        assert.ok(html.includes('<meta property="og:type" content="website">'));
        assert.ok(html.includes('<meta name="twitter:card" content="summary_large_image">'));
        assert.ok(html.includes(`<link rel="alternate" type="application/rss+xml" title="PLT Podcast" href="${feed}" />`));
        assert.ok(html.includes(`href="${apple}"`));
        assert.ok(html.includes(">Open in Apple Podcasts</a>"));
        assert.ok(html.includes(`href="${overcast}"`));
        assert.ok(html.includes(">Overcast</a>"));
        assert.ok(html.includes(`href="${pocket}"`));
        assert.ok(html.includes(">Pocket Casts</a>"));
        assert.ok(html.includes(`data-rss="${feed}"`));
        assert.ok(html.includes(">Copy RSS Link</button>"));
        assert.ok(html.includes("Or in Apple Podcasts, tap Library, the three dots, and Follow a Show by URL."));
        assert.ok(html.includes(`src="${base}/plt-podcast-cover.jpg?v=2"`));
        assert.equal(html.includes("noindex"), false);
        assert.equal(html.includes("\u2014"), false);
        assert.equal(html.includes("Sovereign Grace"), false);
        assert.equal(html.includes("A <note>"), false);
        assert.equal(html.includes("Thanks <all>"), false);
        assert.match(html, /<h3>A &lt;note&gt; &amp; prayer<\/h3>[\s\S]*?<time datetime="2019-06-01T18:00:00.000Z">[^<]+<\/time><span class="len">1:35<\/span>[\s\S]*?<p class="notes">Thanks &lt;all&gt; &amp; amen\.<\/p>[\s\S]*?<audio controls preload="metadata" src="\/feed\/plt\/byo-aabbccddeeff\.mp3"><\/audio>/);
        assert.match(html, new RegExp(`<h3>${SHOW.title}</h3>[\\s\\S]*?<time datetime="${SHOW.sent_at}">[^<]+</time><span class="len">1:10</span>[\\s\\S]*?<p class="notes">${SHOW.description}</p>[\\s\\S]*?<audio controls preload="metadata" src="/feed/plt/${SHOW.id}\\.mp3"></audio>`));
        const shown = html.replace(/&#39;/g, "'");
        for (const item of rssItems) {
          const title = item.match(/<title>([^<]*)<\/title>/)[1];
          const id = item.match(/\/feed\/plt\/([^"<]+)\.mp3/)[1];
          const dur = item.match(/<itunes:duration>([^<]*)<\/itunes:duration>/)[1];
          assert.ok(shown.includes(`<h3>${title}</h3>`), title);
          assert.ok(shown.includes(`<audio controls preload="metadata" src="/feed/plt/${id}.mp3"></audio>`), id);
          assert.ok(shown.includes(`<span class="len">${dur}</span>`), dur);
          const notes = item.match(/<description>([^<]*)<\/description>/);
          if (notes) assert.ok(shown.includes(`<p class="notes">${notes[1]}</p>`), notes[1]);
        }
      }
      assert.equal((await client(base).fetch("/plt", { method: "POST" })).status, 404);
      assert.equal((await client(base).get("/plt/nope")).status, 404);

      const browser = await chromium.launch();
      try {
        const phone = await browser.newContext({ baseURL: base, viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true, permissions: ["clipboard-read", "clipboard-write"] });
        const page = await phone.newPage();
        await page.goto("/plt");
        await page.getByRole("heading", { name: "PLT Podcast", level: 1 }).waitFor();
        await page.getByText(description).waitFor();
        assert.equal(await page.getByRole("link", { name: "Open in Apple Podcasts" }).getAttribute("href"), apple);
        assert.equal(await page.getByRole("link", { name: "Overcast" }).getAttribute("href"), overcast);
        assert.equal(await page.getByRole("link", { name: "Pocket Casts" }).getAttribute("href"), pocket);
        mkdirSync(OUT, { recursive: true });
        await page.screenshot({ path: `${OUT}plt-listen.png`, fullPage: true });
        await page.getByRole("button", { name: "Copy RSS Link" }).click();
        await page.getByRole("button", { name: "Copied" }).waitFor();
        assert.equal(await page.evaluate(() => navigator.clipboard.readText()), feed);
        const player = page.locator(`audio[src="/feed/plt/${SHOW.id}.mp3"]`);
        assert.equal(await player.evaluate((el) => el.hasAttribute("controls") && el.getAttribute("preload") === "metadata"), true);
        assert.equal(await page.getByRole("heading", { name: "A <note> & prayer" }).count(), 1);
        assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), true);
        await phone.close();

        const desk = await browser.newContext({ baseURL: base, viewport: { width: 1280, height: 900 } });
        const wide = await desk.newPage();
        await wide.goto("/plt/");
        await wide.getByRole("heading", { name: "PLT Podcast", level: 1 }).waitFor();
        assert.equal(await wide.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), true);
        await wide.screenshot({ path: `${OUT}plt-listen-desk.png`, fullPage: true });
      } finally {
        await browser.close();
      }
    });

    test("the feed card: the pastor's Podcasts page and a man's Tools tab use the public feed", async () => {
      const { who: sam } = await signInAs(SAM_USER);
      const [name, value] = sam.cookie().split("=");
      const browser = await chromium.launch();
      try {
        const desk = await browser.newContext({ baseURL: base, viewport: { width: 1440, height: 1000 } });
        await desk.addCookies([{ name, value, url: base }]);
        const page = await desk.newPage();
        await page.goto("/podcasts");
        const card = page.getByRole("region", { name: "Subscribe in your podcast app" });
        await card.waitFor();
        const link = (await card.getByLabel("Team feed link").textContent()).trim();
        assert.equal(link, `${base}/feed/plt/podcast.xml`);
        assert.equal(/private|keep it inside the team/i.test(await card.innerText()), false);
        assert.equal(await card.getByRole("link", { name: "Add to Apple Podcasts" }).getAttribute("href"), link.replace("https://", "podcasts://").replace("http://", "http://"));
        assert.equal(await card.getByRole("link", { name: "Add to Overcast" }).getAttribute("href"), `overcast://x-callback-url/add?url=${encodeURIComponent(link)}`);
        const inside = page.getByRole("region", { name: "In the feed now" });
        await inside.getByText("A Note for the Team").waitFor();
        assert.equal(await inside.getByText("Episode 1: A Steward Who Longs for the King").count(), 0);
        assert.equal(await inside.getByText(/Theology/).count(), 0);
        await page.screenshot({ path: `${OUT}team-feed.png` });
        assert.equal((await client(base).get(new URL(link).pathname)).status, 200);

        const phone = await browser.newContext({ baseURL: base, viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
        const dave = await phone.newPage();
        await dave.goto("/grace/dturner");
        await dave.getByLabel("Email").fill("dave@example.com");
        await dave.getByLabel("Team password").fill(TEAM_PASSWORD);
        await dave.getByRole("button", { name: "Sign in", exact: true }).click();
        await dave.getByRole("button", { name: "Tools" }).click();
        const tools = dave.getByRole("region", { name: "Listen in your podcast app" });
        await tools.waitFor();
        assert.equal(/private|don't share|keep it inside|team only/i.test(await tools.innerText()), false);
        const apple = await tools.getByRole("link", { name: "Add to Apple Podcasts" }).getAttribute("href");
        assert.equal(apple, link.replace(/^https?:\/\//, (m) => (m === "https://" ? "podcasts://" : m)));
        assert.ok((await tools.getByRole("link", { name: "Add to Overcast" }).getAttribute("href")).includes(encodeURIComponent(link)));
        assert.equal(await dave.getByRole("button", { name: "Make my private feed" }).count(), 0, "no per-man links");
        assert.equal(await dave.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), true);
        await dave.screenshot({ path: `${OUT}phone-team-feed.png`, fullPage: true });
        const deskPhone = await browser.newContext({ baseURL: base, viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
        await deskPhone.addCookies([{ name, value, url: base }]);
        const sp = await deskPhone.newPage();
        await sp.goto("/podcasts");
        await sp.getByRole("region", { name: "Subscribe in your podcast app" }).waitFor();
        assert.equal(await sp.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), true, "the board card fits a phone");
        await sp.screenshot({ path: `${OUT}phone-board-team-feed.png`, fullPage: true });
      } finally {
        await browser.close();
      }
    });

    test("on a phone: sign in, every tab works, the palace flips, and the pastor's Lead tab sends", async () => {
      const browser = await chromium.launch();
      try {
        const context = await browser.newContext({ baseURL: base, viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
        const page = await context.newPage();
        const errors = [];
        page.on("pageerror", (e) => errors.push(e.message));
        page.on("console", (m) => m.type() === "error" && errors.push(m.text()));
        await page.goto("/grace/dturner");
        await page.getByLabel("Email").fill("dave@example.com");
        await page.getByLabel("Team password").fill(TEAM_PASSWORD);
        await page.getByRole("button", { name: "Sign in", exact: true }).click();
        await page.getByRole("heading", { name: /Dave\./ }).waitFor();
        await page.getByRole("heading", { name: "From your pastor" }).waitFor();
        await page.getByText("Your 30 minutes on the road").waitFor();
        await page.getByRole("heading", { name: /small things this week|done this week|A full week/ }).waitFor();
        await page.screenshot({ path: `${OUT}home-today.png`, fullPage: true });
        await page.getByRole("navigation", { name: "Sections" }).getByRole("button", { name: "Study" }).click();
        await page.getByRole("heading", { name: "Study to show yourself approved" }).waitFor();
        // Week 6 (his pastor set it): the Pride & Anger check opens the live tool, and feedback sits by Save.
        const checkLink = page.getByRole("link", { name: "Take this week's check" });
        await checkLink.waitFor();
        assert.equal(await checkLink.getAttribute("href"), "https://sovgracekc.org/self-sabotage/");
        await page.getByLabel("I took it").waitFor();
        await page.getByRole("button", { name: "Get feedback" }).waitFor();
        await page.screenshot({ path: `${OUT}home-study.png`, fullPage: true });
        await page.getByRole("tab", { name: "Memory palace" }).click();
        await page.getByRole("button", { name: /Front Porch/ }).click();
        await page.getByRole("button", { name: "Show me" }).click();
        await page.getByText("Luke", { exact: true }).waitFor();
        await page.screenshot({ path: `${OUT}home-palace.png`, fullPage: true });
        await page.getByRole("tab", { name: "Listen" }).click();
        await page.getByRole("heading", { name: "Theology for the path" }).waitFor();
        await page.screenshot({ path: `${OUT}home-listen.png`, fullPage: true });
        await page.getByRole("tab", { name: "Read" }).click();
        await page.getByRole("button", { name: /What Is Scripture/ }).click();
        await page.getByRole("dialog").getByRole("heading", { name: "What Is Scripture?" }).waitFor();
        await page.screenshot({ path: `${OUT}home-reader.png` });
        await page.getByRole("button", { name: "← Back" }).click();
        await page.getByRole("navigation", { name: "Sections" }).getByRole("button", { name: "Brothers" }).click();
        await page.getByRole("heading", { name: "Who did you care for?" }).waitFor();
        await page.getByRole("heading", { name: "Two by two" }).waitFor();
        // The wall is off the Brothers tab (Chris, Nov 27 review).
        assert.equal(await page.getByRole("heading", { name: "The wall" }).count(), 0);
        assert.equal(await page.getByText("Be the first. Cheer a brother by name.").count(), 0);
        assert.equal(await page.getByLabel("Which brother?").count(), 0);
        await page.screenshot({ path: `${OUT}home-brothers.png`, fullPage: true });
        await page.getByRole("navigation", { name: "Sections" }).getByRole("button", { name: "Tools" }).click();
        await page.getByRole("heading", { name: "Ask the Web Bot" }).waitFor();
        await page.getByText(/admin sources .*theological database collected by Chris\. Chat away!/).waitFor();
        await page.getByRole("heading", { name: /Teaching Soon\? Get a Prep King brief/ }).waitFor();
        await page.getByText(/Warning: this prompt is quite powerful and will produce over 20 pages of material!/).waitFor();
        assert.equal(await page.getByText(/Sunday date/).count(), 0, "no Sunday date field");
        await page.getByRole("link", { name: /Call the church line/ }).waitFor();
        await page.screenshot({ path: `${OUT}home-tools.png`, fullPage: true });
        assert.equal(await page.getByRole("navigation", { name: "Sections" }).getByRole("button", { name: "Lead" }).count(), 0, "no Lead tab for a man");
        assert.equal(await page.getByRole("button", { name: "Sign in here" }).count(), 0, "no leader hint on a signed-in man's own page");
        assert.equal(await page.getByRole("link", { name: /Open .*'s page/ }).count(), 0, "a man's roster tiles aren't links");
        assert.deepEqual(errors.filter((e) => !/401|403/.test(e)), []);

        // The pastor's Lead tab.
        const { who: sam } = await signInAs(SAM_USER);
        const [name, value] = sam.cookie().split("=");
        const leader = await browser.newContext({ baseURL: base, viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
        await leader.addCookies([{ name, value, url: base }]);
        const lp = await leader.newPage();
        // Viewing Dave's page as he sees it: the week's exam question and check are actionable, as the pastor.
        await lp.goto("/grace/dturner#study");
        await lp.getByRole("heading", { name: "Study to show yourself approved" }).waitFor();
        await lp.getByLabel(/Your answer, saved as you/).waitFor();
        await lp.getByRole("button", { name: "Get feedback" }).waitFor();
        await lp.getByRole("button", { name: "Save my answer" }).waitFor();
        await lp.getByRole("link", { name: "Take this week's check" }).waitFor();
        await lp.getByLabel("I took it").waitFor();
        assert.equal(await lp.getByLabel("Let my pastor read it").count(), 0);
        await lp.screenshot({ path: `${OUT}home-study-view-as.png`, fullPage: true });
        await lp.goto("/grace/swhitfield#lead");
        await lp.getByRole("heading", { name: "Send to your men" }).waitFor();
        await lp.getByRole("button", { name: "Encourage a brother" }).click();
        await lp.getByRole("button", { name: "Preview" }).click();
        await lp.getByLabel("Preview").getByText("Encourage one of your brothers by name").waitFor();
        await lp.getByRole("button", { name: "Save as draft" }).click();
        await lp.getByText("Saved as a draft for everyone.").waitFor();
        await lp.getByRole("heading", { name: "Drafts" }).waitFor();
        await lp.getByRole("button", { name: "Visit a family" }).click();
        await lp.getByRole("button", { name: "Send now to everyone" }).click();
        await lp.getByText("Sent to everyone.").waitFor();
        await lp.getByRole("heading", { name: "What you've sent" }).waitFor();
        await lp.screenshot({ path: `${OUT}home-lead.png`, fullPage: true });
        // His roster tiles open each man's page; the board's Team cards do too.
        await lp.getByRole("navigation", { name: "Sections" }).getByRole("button", { name: "Brothers" }).click();
        await lp.getByRole("link", { name: "Open Dave Turner's page" }).first().click();
        await lp.waitForURL(/\/grace\/dturner/);
        await lp.getByRole("heading", { name: /Dave/ }).first().waitFor();
        assert.equal(await lp.getByRole("button", { name: "Sign in here" }).count(), 0, "no leader hint for a leader");
        await lp.goto("/team");
        await lp.getByRole("link", { name: "Activity, Dave Turner" }).waitFor();
        await lp.screenshot({ path: `${OUT}board-team-links.png`, fullPage: true });
        await lp.getByRole("link", { name: "His page, Dave Turner" }).click();
        await lp.waitForURL(/\/grace\/dturner/);
        await page.getByRole("navigation", { name: "Sections" }).getByRole("button", { name: "Today" }).click();
        await page.reload();
        await page.getByText("Visit one family this week").first().waitFor();
      } finally {
        await browser.close();
      }
    });
  });

  describe("Activity", () => {
    test("only the pastor can see a man's activity, and private answers never include the body", async () => {
      const dave = client(base);
      assert.equal((await dave.post("/api/team/sign-in", { email: "dave@example.com", password: TEAM_PASSWORD })).status, 200);
      assert.equal((await dave.get("/api/team/activity?path=/grace/dturner")).status, 403);
      assert.equal((await dave.get("/api/team/activity?path=/grace/dturner/activity")).status, 403);
      assert.equal((await dave.get("/api/team/home?path=/grace/dturner")).status, 200);
      const { who: sam } = await signInAs(SAM_USER);
      const seen = await (await sam.get("/api/team/activity?path=/grace/dturner/activity")).json();
      assert.equal(seen.name, "Dave Turner");
      assert.equal(seen.path, "/grace/dturner");
      assert.ok(seen.used.some((u) => u.tool === "His page"));
      assert.equal(JSON.stringify(seen).includes("@"), false, "no emails");
      assert.equal(/55501/.test(JSON.stringify(seen)), false, "no phone numbers");
      assert.equal(JSON.stringify(seen).includes("Sovereign Grace"), false);
      assert.equal(JSON.stringify(seen).includes("\u2014"), false);
      await fake.db.exec(`insert into twohats.study_marks (church_id, person_id, key, status, body, shared, updated_at) values
        ('${DEMO_CHURCH}', '${DAVE}', 'answer:3', 'answer', 'A private practice answer about a hard text.', false, now())`);
      const after = await (await sam.get("/api/team/activity?path=/grace/dturner")).json();
      const answers = after.used.find((u) => u.tool === "Practice answers");
      assert.ok(answers);
      assert.match(answers.count_label, /written/);
      assert.equal(JSON.stringify(after).includes("A private practice answer about a hard text."), false);
      assert.equal((await dave.post("/api/team/played", { item_id: "week-1-theology" })).status, 200);
      const played = await (await sam.get("/api/team/activity?path=/grace/dturner")).json();
      assert.ok(played.used.some((u) => u.tool === "Podcasts"));
    });

    test("a Prep King request is counted without storing the passage", async () => {
      // Dave already sent two requests earlier in this suite, so this doesn't post again.
      const { who: sam } = await signInAs(SAM_USER);
      const activity = await (await sam.get("/api/team/activity?path=/grace/dturner")).json();
      const prep = activity.used.find((u) => u.tool === "Prep King");
      assert.ok(prep);
      const raw = JSON.stringify(activity);
      assert.equal(raw.includes("Psalm 23"), false);
      assert.equal(raw.includes("Romans 8:28-39"), false);
      assert.equal(raw.includes("Advent series"), false);
      const stored = await rows("select detail from twohats.usage_events where person_id = $1 and tool = $2", [DAVE, "Prep King"]);
      assert.ok(stored.length >= 2);
      assert.ok(stored.every((r) => !r.detail));
    });
  });

  test("the sign-in offers both ways in", async () => {
    const session = await (await client(base).get("/api/session")).json();
    assert.deepEqual(session.sign_in, { email_code: true, passcode: true, team: true });
  });

  test("a non-leader email sends no code, and the request never creates a user", async () => {
    const count = fake.state.otpRequests.length;
    assert.equal((await client(base).post("/api/sign-in/code/request", { email: "someone@example.com" })).status, 403);
    assert.equal(fake.state.otpRequests.length, count);
    await client(base).post("/api/sign-in/code/request", { email: LEADER });
    assert.equal(fake.state.otpRequests.at(-1).create_user, false);
  });

  test("a wrong code gets no session; the right one reads the leader's church from the database", async () => {
    const who = client(base);
    await who.post("/api/sign-in/code/request", { email: LEADER });
    assert.equal((await who.post("/api/sign-in/code/verify", { email: LEADER, code: "000000" })).status, 401);
    assert.equal(who.cookie(), "");
    const { who: sam, response } = await signInAs(SAM_USER);
    assert.equal(response.status, 200);
    const board = await (await sam.get("/api/board")).json();
    assert.equal(board.church.name, "Grace Fellowship (sample)");
    assert.deepEqual(board.pathway, [], "no Pathway table yet, so no made-up progress");
  });

  test("a verified sign-in that isn't a leader gets no session", async () => {
    const { who, response } = await signInAs(DAVE_USER);
    assert.equal(response.status, 403);
    assert.equal(who.cookie(), "");
  });

  test("a failed email send says so plainly", async () => {
    fake.state.failOtp = true;
    try {
      const response = await client(base).post("/api/sign-in/code/request", { email: LEADER });
      assert.equal(response.status, 502);
      assert.match((await response.json()).error, /couldn't email a code/);
    } finally {
      fake.state.failOtp = false;
    }
  });

  test("the passcode signs the leader email into the church where it is a leader, and only that one", async () => {
    const who = client(base);
    assert.equal((await who.post("/api/sign-in/passcode", { email: LEADER, passcode: PASSCODE })).status, 200);
    assert.equal((await (await who.get("/api/board")).json()).church.name, "Grace Fellowship (sample)");
    // Move the address to the other church's leader: the old session ends, and a new one lands there.
    await fake.db.exec(`update twohats.people set email = null where id = '${SAM}'; update twohats.people set email = '${LEADER}' where id = '${OTHER_LEADER}';`);
    try {
      assert.equal((await who.get("/api/board")).status, 401, "the session re-checks the membership");
      const again = client(base);
      assert.equal((await again.post("/api/sign-in/passcode", { email: LEADER, passcode: PASSCODE })).status, 200);
      assert.equal((await (await again.get("/api/board")).json()).church.name, "Other Church (sample)");
      assert.equal((await client(base).post("/api/sign-in/passcode", { email: LEADER, passcode: "wrong" })).status, 401);
    } finally {
      await fake.db.exec(`update twohats.people set email = null where id = '${OTHER_LEADER}'; update twohats.people set email = '${LEADER}' where id = '${SAM}';`);
    }
  });

  test("Bots settings are per church, on the database, and signed-out requests get nothing", async () => {
    assert.equal((await client(base).get("/api/bots/aa")).status, 401);
    assert.equal((await client(base).get("/api/bots/web")).status, 401);
    await fake.db.exec(`insert into twohats.agent_callers (church_id, phone, person_id, email) values ('${DEMO_CHURCH}', '+19135550100', '${SAM}', 'sam@example.com') on conflict do nothing;`);
    const { who: sam } = await signInAs(SAM_USER);
    const first = await (await sam.get("/api/bots/aa")).json();
    assert.equal(first.settings.greeting, "name_and_offer");
    assert.ok(first.elders.some((e) => e.name === "Sam Whitfield"));
    const saved = await (await sam.post("/api/bots/aa", { settings: { ...first.settings, pressOne: false, elders: { [SAM]: { calls: true, texts: false } } } })).json();
    assert.equal(saved.settings.pressOne, false);
    assert.equal(saved.elders.find((e) => e.person_id === SAM).texts, false);
    const [row] = await rows("select settings->>'pressOne' as press from twohats.bot_settings where church_id = $1 and bot = 'aa'", [DEMO_CHURCH]);
    assert.equal(row.press, "false");
    const phone = await sam.post("/api/bots/aa", { elder: { person_id: SAM, phone: "(913) 555-0199" } });
    assert.equal((await phone.json()).elders.find((e) => e.person_id === SAM).phone, "+19135550199");
    assert.equal((await sam.post("/api/bots/aa", { elder: { person_id: SAM, phone: "12" } })).status, 400);
    const { who: lee } = await signInAs(OTHER_USER);
    assert.equal((await (await lee.get("/api/bots/aa")).json()).settings.pressOne, true, "another church has its own settings");
    assert.equal((await lee.post("/api/bots/aa", { elder: { person_id: SAM, email: "x@example.com" } })).status, 400, "can't edit another church's man");
    const web = await (await lee.post("/api/bots/web", { resources: { "faq:service-times": { enabled: false, level: "elders" } } })).json();
    assert.deepEqual(web.resources["faq:service-times"], { enabled: false, level: "elders" });
    assert.equal((await (await sam.get("/api/bots/web")).json()).resources, null);
  });

  test("another church's leader sees only their own, and can't touch this one's drafts", async () => {
    const { who: lee } = await signInAs(OTHER_USER);
    const board = await (await lee.get("/api/board")).json();
    assert.equal(board.church.name, "Other Church (sample)");
    assert.deepEqual(board.drafts.map((d) => d.id), [OTHER_DRAFT]);
    for (const [action, body] of [["approve", {}], ["discard", {}], ["edit", { title: "Taken" }], ["audience", { all_members: true }]]) {
      const response = await lee.post(`/api/drafts/${SEEDED_DRAFT}/${action}`, body);
      assert.equal(response.status, 409, action);
      assert.match((await response.json()).error, /not found/);
    }
    const [row] = await rows("select title, status from twohats.items where id = $1", [SEEDED_DRAFT]);
    assert.equal(row.status, "draft");
    assert.notEqual(row.title, "Taken");
  });

  test("the sample planner reaches the demo church only, never a real church", async () => {
    const { who: sam } = await signInAs(SAM_USER);
    assert.equal((await (await sam.get("/api/planner")).json()).planner.episodes.length, 4);
    const { who: lee } = await signInAs(OTHER_USER);
    assert.equal((await (await lee.get("/api/planner")).json()).planner, null);
    assert.equal((await lee.post("/api/planner", { action: "set_auto_all", on: true })).status, 404);
    assert.equal((await lee.post("/api/planner", { action: "set_auto_all", on: true, church_id: DEMO_CHURCH })).status, 404);
    assert.equal((await lee.post("/api/planner", { action: "kickoff", priorities: "Humility", issues: "" })).status, 404);
    const { planner } = await (await sam.get("/api/planner")).json();
    assert.ok(planner.episodes.some((e) => !e.auto_publish), "the refused calls changed nothing");
  });

  test("a real church still sees the empty podcast tile grid, not a sample plan", async () => {
    const { who: lee } = await signInAs(OTHER_USER);
    const browser = await chromium.launch();
    const context = await browser.newContext({ baseURL: base });
    await context.addCookies([{ name: "th_session", value: lee.cookie().split("=")[1], url: base }]);
    const page = await context.newPage();
    try {
      await page.goto("/podcasts");
      await page.getByRole("heading", { name: "This Week's Podcasts", level: 1 }).waitFor();
      await page.locator(".pl-empty-table").waitFor();
      assert.equal(await page.locator(".pl-empty-table").count(), 1);
      assert.equal(await page.locator(".pl-episode").count(), 4);
      assert.match(await page.locator(".planner").innerText(), /No episodes yet/);
      assert.match(await page.locator(".planner").innerText(), /isn't set up for this church yet/);
      assert.equal(await page.getByRole("button", { name: "Publish" }).count(), 0);
      assert.equal(await page.getByText("Sample plan.").count(), 0);
      assert.equal(await page.getByText("Ask Claude to write one for the men.").count(), 0);
      assert.equal(await page.locator("main").getByText("No episodes yet").count(), 2);
    } finally {
      await browser.close();
    }
  });

  test("a church_id in the request can't move a leader into another church", async () => {
    const { who: sam } = await signInAs(SAM_USER);
    const response = await sam.post(`/api/drafts/${OTHER_DRAFT}/edit`, { title: "Taken", church_id: OTHER_CHURCH });
    assert.equal(response.status, 409);
    const [row] = await rows("select title from twohats.items where id = $1", [OTHER_DRAFT]);
    assert.equal(row.title, "Other church draft");
  });

  test("an edit saves to the database as a draft and writes the audit log; clearing works", async () => {
    const { who: sam } = await signInAs(SAM_USER);
    const response = await sam.post(`/api/drafts/${SEEDED_DRAFT}/edit`, { title: "Edited on the web", scripture_ref: null, status: "published" });
    assert.equal(response.status, 200);
    const [row] = await rows("select title, scripture_ref, status from twohats.items where id = $1", [SEEDED_DRAFT]);
    assert.deepEqual(row, { title: "Edited on the web", scripture_ref: null, status: "draft" });
    const [log] = await rows("select actor, action from twohats.audit_log where target = $1 and action = 'edit_draft'", [SEEDED_DRAFT]);
    assert.deepEqual(log, { actor: SAM, action: "edit_draft" });
  });

  test("approving from the web publishes and records who, the same as from Claude", async () => {
    const { who: sam } = await signInAs(SAM_USER);
    const response = await sam.post(`/api/drafts/${SEEDED_DRAFT}/approve`);
    assert.equal(response.status, 200);
    const { board } = await response.json();
    assert.ok(board.this_week.some((i) => i.id === SEEDED_DRAFT));
    const [row] = await rows("select status, approved_by from twohats.items where id = $1", [SEEDED_DRAFT]);
    assert.deepEqual(row, { status: "published", approved_by: SAM });
    assert.equal((await rows("select 1 from twohats.audit_log where target = $1 and action = 'approve_draft'", [SEEDED_DRAFT])).length, 1);
    assert.equal((await sam.post(`/api/drafts/${SEEDED_DRAFT}/edit`, { title: "Late" })).status, 409);
  });

  test("an episode due this week appears once in each place", async () => {
    const { who: sam } = await signInAs(SAM_USER);
    const board = await (await sam.get("/api/board")).json();
    assert.equal(board.podcasts.filter((p) => p.id === EPISODE).length, 1);
    assert.equal(board.this_week.filter((i) => i.id === EPISODE).length, 1);
  });

  test("a failed leader check keeps the session and shows no database detail", async () => {
    const { who: sam } = await signInAs(SAM_USER);
    fake.state.failTable = "memberships";
    try {
      const response = await sam.get("/api/board");
      assert.equal(response.status, 503);
      assert.doesNotMatch((await response.json()).error, /Supabase|\d{3}/);
    } finally {
      delete fake.state.failTable;
    }
    assert.equal((await sam.get("/api/board")).status, 200);
  });

  test("removing the membership cuts off a live session on the next call", async () => {
    const { who: sam } = await signInAs(SAM_USER);
    assert.equal((await sam.get("/api/board")).status, 200);
    await fake.db.query("update twohats.memberships set user_id = null where person_id = $1", [SAM]);
    try {
      assert.equal((await sam.get("/api/board")).status, 401);
    } finally {
      await fake.db.query("update twohats.memberships set user_id = $1 where person_id = $2", [SAM_USER, SAM]);
    }
  });
});

test("the web Worker reaches the data only through the shared layer", () => {
  const worker = readFileSync(new URL("../web/worker/index.ts", import.meta.url), "utf8");
  assert.ok(!worker.includes("createClient"));
  assert.ok(!/\.from\(/.test(worker), "no direct queries");
  assert.ok(!/church_id[^.]*(body|input|searchParams)/.test(worker));
  assert.equal(worker.match(/actions\.approveDraft/g).length, 1, "one route publishes");
  assert.ok(!/status:\s*"published"/.test(worker));
});

test("the web wrangler config has no route, so nothing here claims a domain", () => {
  const config = readFileSync(new URL("../web/wrangler.jsonc", import.meta.url), "utf8");
  assert.ok(!/"routes"/.test(config));
  // The only plain vars are the public demo switch, the call line's public origin and the team church ids
  // (ids only, no names or contacts), the made-up demo church's id, the church's public call-in number, and the open demo switch; secrets never go in this file.
  const vars = config.match(/"vars":\s*\{([^}]*)\}/g) ?? [];
  assert.ok(vars.every((block) => /^"vars":\s*\{\s*"AUTH_MODE":\s*"(?:open|passcode)"(,\s*"CALL_WORKER_URL":\s*"https:\/\/[a-z0-9.-]+")?(,\s*"TEAM_CHURCH_IDS":\s*"[0-9a-f-]{36}(,[0-9a-f-]{36})*")?(,\s*"DEMO_CHURCH_ID":\s*"[0-9a-f-]{36}")?(,\s*"CALL_LINE_NUMBER":\s*"\+1\d{10}")?(,\s*"DEMO_OPEN":\s*"(?:on|off)")?\s*\}$/.test(block)));
});

test("onboarding copy has no em dash and does not name a prohibited network", () => {
  for (const file of ["../web/src/Onboarding.tsx", "../web/src/onboarding/crm.ts", "../web/src/onboarding/model.ts", "../web/src/onboarding/onboarding.css", "../web/src/onboarding/DatabaseSection.tsx", "../web/src/onboarding/spreadsheet.ts", "../web/src/onboarding/planning-center.ts", "../web/src/App.tsx", "../web/src/bots/Bots.tsx", "../web/src/bots/aa-settings.ts", "../web/src/bots/permissions.ts", "../web/src/bots/provbot-inventory.ts", "../web/src/bots/bots.css", "../web/src/Home.tsx", "../web/worker/team.ts", "../web/worker/home.ts", "../web/worker/plt.ts", ...readdirSync(new URL("../web/src/home/", import.meta.url)).map((f) => `../web/src/home/${f}`)]) {
    const source = readFileSync(new URL(file, import.meta.url), "utf8");
    assert.ok(!source.includes("\u2014"), file);
    assert.ok(!source.includes("Sovereign Grace"), file);
  }
});

describe("with a Planning Center client id", () => {
  const passcode = randomBytes(24).toString("hex");
  let base;
  let chrome;
  before(async () => {
    base = await startWorker(8808, { LEADER_EMAIL: LEADER, LEADER_PASSCODE: passcode, PCO_CLIENT_ID: "sample-client" }, "web");
    chrome = await chromium.launch();
  }, { timeout: 120_000 });
  after(async () => {
    await chrome?.close();
  });

  test("the onboarding API still reports the client id, but the page cannot start Planning Center", async () => {
    const who = client(base);
    assert.equal((await who.post("/api/sign-in/passcode", { email: LEADER, passcode })).status, 200);
    assert.deepEqual(await (await who.get("/api/onboarding/config")).json(), { pco_client_id: "sample-client" });
    const context = await chrome.newContext({ viewport: { width: 1280, height: 900 } });
    const page = await context.newPage();
    const onboardingCalls = [];
    page.on("request", (req) => {
      if (new URL(req.url()).pathname.startsWith("/api/onboarding")) onboardingCalls.push(new URL(req.url()).pathname);
    });
    await page.goto(base);
    await page.getByLabel("Email").fill(LEADER);
    await page.getByLabel("Passcode").fill(passcode);
    await page.getByRole("button", { name: "Sign in" }).click();
    await page.getByRole("link", { name: "Onboarding" }).click();
    await page.getByText("Onboarding isn't open yet. You can look around, but you can't enter anything.").waitFor();
    assert.equal(await page.getByRole("radio", { name: "Planning Center", exact: true }).isDisabled(), true);
    assert.equal(await page.getByRole("link", { name: "Connect Planning Center" }).count(), 0);
    mkdirSync(OUT, { recursive: true });
    await page.screenshot({ path: `${OUT}onboarding-planning-center.png` });
    assert.deepEqual(onboardingCalls, []);
    await context.close();
  });
});

test("the dev env is its own Worker on workers.dev, with its own storage", () => {
  const config = JSON.parse(readFileSync(new URL("../web/wrangler.jsonc", import.meta.url), "utf8").replace(/^\s*\/\/.*$/gm, ""));
  const dev = config.env.dev;
  assert.equal(dev.name, "two-hats-dev");
  assert.notEqual(dev.name, config.name);
  assert.equal(dev.workers_dev, true);
  assert.equal(dev.route, undefined);
  assert.equal(dev.durable_objects.bindings[0].name, "MOCK_STORE");
  assert.equal(dev.kv_namespaces[0].binding, "OAUTH_KV");
  assert.equal(dev.kv_namespaces[0].id, undefined, "never the production namespace");
});
