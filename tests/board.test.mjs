// OAuth, tool and card acceptance (spec §12.2-4) on the mock data layer, with no Supabase secrets.
// tests/supabase.test.mjs covers the same tools on the Supabase layer.
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { mkdirSync, readFileSync } from "node:fs";
import { after, before, describe, test } from "node:test";
import { chromium } from "playwright";
import { authorizeUrl, browser, connect, exchange, form, openSignIn, pkce, register, startWorker, stopWorkers } from "./helpers.mjs";

const OUT = new URL("./out/", import.meta.url).pathname;
// Host tokens as documented in Claude's design guidelines.
const THEMES = {
  light: { "--color-background-primary": "#FFFFFF", "--color-background-secondary": "#F5F4ED", "--color-text-primary": "#141413", "--color-text-secondary": "#3D3D3A", "--font-sans": "system-ui, sans-serif" },
  dark: { "--color-background-primary": "#30302E", "--color-background-secondary": "#262624", "--color-text-primary": "#FAF9F5", "--color-text-secondary": "#C2C0B6", "--font-sans": "system-ui, sans-serif" },
};
const PASSCODE_PORT = 8791;
const SUPABASE_PORT = 8792;
const LEADER = "sam@example.com";
const OTHER_CHURCH = "00000000-0000-4000-8000-0000000000b1";

after(stopWorkers);

describe("with a passcode (mock mode)", () => {
  const passcode = randomBytes(24).toString("hex");
  let base;
  let mcp;

  async function signIn() {
    const { client, verifier, go, handle } = await openSignIn(base);
    const response = await go(`${base}/authorize`, form({ handle, decision: "approve", email: LEADER, passcode }));
    assert.equal(response.status, 302);
    return exchange(base, client, verifier, response.headers.get("location"));
  }

  before(async () => {
    base = await startWorker(PASSCODE_PORT, { LEADER_EMAIL: LEADER, LEADER_PASSCODE: passcode });
    mcp = await connect(base, await signIn());
  }, { timeout: 120_000 });
  after(() => mcp?.close());

  test("/mcp without a token is a 401 that points at the metadata", async () => {
    const response = await fetch(`${base}/mcp`, { method: "POST", headers: { "content-type": "application/json" }, body: "{}" });
    assert.equal(response.status, 401);
    assert.match(response.headers.get("www-authenticate"), /resource_metadata=/);
  });

  test("/mcp with a made-up token is a 401", async () => {
    const response = await fetch(`${base}/mcp`, { method: "POST", headers: { "content-type": "application/json", authorization: "Bearer a:b:c" }, body: "{}" });
    assert.equal(response.status, 401);
  });

  test("discovery metadata advertises S256 and the registration endpoint", async () => {
    const meta = await (await fetch(`${base}/.well-known/oauth-authorization-server`)).json();
    assert.deepEqual(meta.code_challenge_methods_supported, ["S256"]);
    assert.ok(meta.registration_endpoint);
  });

  test("the sign-in page names the client and redirect host, escaped", async () => {
    const { html } = await openSignIn(base);
    assert.match(html, /Test &#60;Client&#62;/);
    assert.match(html, /localhost/);
    assert.ok(!html.includes(passcode));
  });

  test("a non-leader email gets the refusal and no code", async () => {
    const { go, handle } = await openSignIn(base);
    const response = await go(`${base}/authorize`, form({ handle, decision: "approve", email: "someone@example.com", passcode }));
    assert.equal(response.status, 403);
    assert.match(await response.text(), /This connector is for church leaders/);
    assert.equal(response.headers.get("location"), null);
  });

  test("the right email with the wrong passcode gets no code", async () => {
    const { go, handle } = await openSignIn(base);
    const response = await go(`${base}/authorize`, form({ handle, decision: "approve", email: LEADER, passcode: "wrong" }));
    assert.equal(response.status, 401);
    assert.equal(response.headers.get("location"), null);
  });

  test("a form posted without the browser's cookie is refused", async () => {
    const { handle } = await openSignIn(base);
    const response = await browser()(`${base}/authorize`, form({ handle, decision: "approve", email: LEADER, passcode }));
    assert.equal(response.status, 400);
  });

  test("a client redirecting anywhere else never sees the sign-in form", async () => {
    const elsewhere = "https://attacker.example/callback";
    const client = await register(base, elsewhere);
    const response = await browser()(authorizeUrl(base, client, pkce().challenge, elsewhere));
    assert.equal(response.status, 403);
    assert.ok(!(await response.text()).includes('name="handle"'));
  });

  test("Cancel returns access_denied to the client", async () => {
    const { go, handle } = await openSignIn(base);
    const response = await go(`${base}/authorize`, form({ handle, decision: "deny" }));
    assert.equal(response.status, 302);
    assert.equal(new URL(response.headers.get("location")).searchParams.get("error"), "access_denied");
  });

  test("every tool is registered with its card and the right hints", async () => {
    const { tools } = await mcp.listTools();
    const byName = Object.fromEntries(tools.map((t) => [t.name, t]));
    assert.deepEqual(Object.keys(byName).sort(), ["approve_draft", "create_item", "discard_draft", "dispatch_item", "get_call_announcement", "list_drafts", "set_call_announcement", "show_board"]);
    assert.equal(byName.show_board._meta.ui.resourceUri, "ui://two-hats/board");
    assert.equal(byName.create_item._meta.ui.resourceUri, "ui://two-hats/draft");
    assert.equal(byName.list_drafts._meta.ui.resourceUri, "ui://two-hats/drafts");
    assert.equal(byName.show_board.annotations.readOnlyHint, true);
    assert.match(byName.approve_draft.description, /explicitly/);
    assert.match(byName.set_call_announcement.description, /explicitly/);
    for (const tool of tools) {
      assert.ok(!JSON.stringify(tool.inputSchema).includes("church_id"), `${tool.name} must not accept church_id`);
    }
  });

  test("the call line tools refuse cleanly when the call worker isn't connected", async () => {
    const result = await mcp.callTool({ name: "get_call_announcement", arguments: {} });
    assert.equal(result.isError, true);
    assert.match(result.content[0].text, /isn't connected/);
  });

  test("the card resource is an MCP App that declares its font origin", async () => {
    const { contents } = await mcp.readResource({ uri: "ui://two-hats/board" });
    assert.equal(contents[0].mimeType, "text/html;profile=mcp-app");
    assert.deepEqual(contents[0]._meta.ui.csp.resourceDomains, [base]);
    assert.ok(contents[0].text.includes(`${base}/fonts/source-serif-4-500.woff2`));
  });

  test("show_board returns the fake church's week, team and drafts", async () => {
    const { structuredContent: board } = await mcp.callTool({ name: "show_board", arguments: {} });
    assert.equal(board.view, "summary");
    assert.equal(board.church.name, "Grace Fellowship (sample)");
    assert.equal(board.this_week.length, 2);
    assert.equal(board.team.length, 4);
    assert.equal(board.stats.drafts, 2);
    assert.equal(board.team.find((p) => p.name === "Mike Alvarez").signal, "quiet 9 days");
  });

  test("create_item always makes a draft, whatever the input says", async () => {
    const { structuredContent } = await mcp.callTool({
      name: "create_item",
      arguments: { type: "devotional", title: "Sneaky", status: "published", approved_by: "x", audience: { all_members: true } },
    });
    assert.equal(structuredContent.view, "draft");
    assert.equal(structuredContent.item.status, "draft");
    assert.equal(structuredContent.item.approved_at, null);
    const { structuredContent: board } = await mcp.callTool({ name: "show_board", arguments: {} });
    assert.ok(!board.this_week.some((i) => i.title === "Sneaky"));
    assert.ok(board.drafts.some((i) => i.title === "Sneaky"));
  });

  test("a church_id in tool input is ignored", async () => {
    const { structuredContent } = await mcp.callTool({ name: "show_board", arguments: { church_id: OTHER_CHURCH } });
    assert.equal(structuredContent.church.name, "Grace Fellowship (sample)");
    const { structuredContent: made } = await mcp.callTool({
      name: "create_item",
      arguments: { type: "todo", title: "Scoped", church_id: OTHER_CHURCH },
    });
    const { structuredContent: drafts } = await mcp.callTool({ name: "list_drafts", arguments: { church_id: OTHER_CHURCH } });
    assert.ok(drafts.drafts.some((d) => d.id === made.item.id));
  });

  test("approve_draft refuses a draft with no audience", async () => {
    const { structuredContent } = await mcp.callTool({ name: "create_item", arguments: { type: "todo", title: "Nobody yet" } });
    const result = await mcp.callTool({ name: "approve_draft", arguments: { item_id: structuredContent.item.id } });
    assert.equal(result.isError, true);
    assert.match(result.content[0].text, /no audience/);
  });

  test("approving publishes once; a second approval or a discard is refused", async () => {
    const { structuredContent: made } = await mcp.callTool({
      name: "create_item",
      arguments: { type: "devotional", title: "Monday devotional", audience: { all_members: true } },
    });
    const id = made.item.id;
    const { structuredContent: approved } = await mcp.callTool({ name: "approve_draft", arguments: { item_id: id, edits: { title: "Monday devotional, edited" } } });
    assert.equal(approved.item.status, "published");
    assert.equal(approved.item.title, "Monday devotional, edited");
    assert.equal(approved.item.approved_by, "Sam");
    assert.equal(approved.item.progress.length, 4);
    assert.equal((await mcp.callTool({ name: "approve_draft", arguments: { item_id: id } })).isError, true);
    assert.equal((await mcp.callTool({ name: "discard_draft", arguments: { item_id: id } })).isError, true);
    const { structuredContent: board } = await mcp.callTool({ name: "show_board", arguments: {} });
    assert.ok(board.this_week.some((i) => i.id === id));
    assert.ok(!board.drafts.some((i) => i.id === id));
  });

  test("dispatch_item sets the audience, and the item stays a draft", async () => {
    const { structuredContent: made } = await mcp.callTool({ name: "create_item", arguments: { type: "todo", title: "Crew task" } });
    const teamId = "00000000-0000-4000-8000-000000000021";
    const { structuredContent } = await mcp.callTool({ name: "dispatch_item", arguments: { item_id: made.item.id, audience: { team_ids: [teamId] } } });
    assert.equal(structuredContent.item.status, "draft");
    assert.equal(structuredContent.item.recipient_count, 2);
  });

  test("an audience from outside the church is refused", async () => {
    const result = await mcp.callTool({ name: "create_item", arguments: { type: "todo", title: "x", audience: { person_ids: [OTHER_CHURCH] } } });
    assert.equal(result.isError, true);
  });

  test("discarding removes a draft from the list", async () => {
    const { structuredContent: made } = await mcp.callTool({ name: "create_item", arguments: { type: "todo", title: "Throw away" } });
    const { structuredContent } = await mcp.callTool({ name: "discard_draft", arguments: { item_id: made.item.id } });
    assert.equal(structuredContent.item.status, "discarded");
    const { structuredContent: list } = await mcp.callTool({ name: "list_drafts", arguments: {} });
    assert.ok(!list.drafts.some((d) => d.id === made.item.id));
  });

  test("an item from another session is still there on a new connection", async () => {
    const { structuredContent: made } = await mcp.callTool({ name: "create_item", arguments: { type: "todo", title: "Persists" } });
    const second = await connect(base, await signIn());
    const { structuredContent: list } = await second.callTool({ name: "list_drafts", arguments: { limit: 100 } });
    assert.ok(list.drafts.some((d) => d.id === made.item.id));
    await second.close();
  });

  describe("the card in a sandboxed host", () => {
    let chrome;
    before(async () => {
      mkdirSync(OUT, { recursive: true });
      chrome = await chromium.launch();
    });
    after(() => chrome?.close());

    // A minimal MCP Apps host: sandboxed iframe, the spec's default CSP plus what the resource
    // declares, host tokens, and tool calls passed through to the real server.
    async function host(theme, uri, result) {
      const page = await chrome.newPage({ viewport: { width: 900, height: 900 }, deviceScaleFactor: 2 });
      const problems = [];
      page.on("console", (m) => m.type() === "error" && problems.push(m.text()));
      page.on("pageerror", (e) => problems.push(e.message));
      const displayModes = [];
      await page.exposeFunction("callServer", (params) => mcp.callTool(params));
      await page.exposeFunction("noteDisplayMode", (mode) => displayModes.push(mode));

      const { contents } = await mcp.readResource({ uri });
      const domains = contents[0]._meta.ui.csp.resourceDomains.join(" ");
      const csp = `default-src 'none'; script-src 'self' 'unsafe-inline' ${domains}; style-src 'self' 'unsafe-inline' ${domains}; img-src 'self' data: ${domains}; media-src 'self' data: ${domains}; font-src 'self' ${domains}; connect-src 'none'`;
      const html = contents[0].text.replace("<head>", `<head><meta http-equiv="Content-Security-Policy" content="${csp}">`);

      const variables = THEMES[theme];
      await page.setContent(`<body style="margin:0;background:${variables["--color-background-primary"]}"><iframe sandbox="allow-scripts" style="border:0;width:100%;height:900px"></iframe></body>`);
      await page.evaluate(
        ({ html, theme, variables, result }) => {
          const frame = document.querySelector("iframe");
          window.addEventListener("message", async ({ data: msg }) => {
            const send = (m) => frame.contentWindow.postMessage({ jsonrpc: "2.0", ...m }, "*");
            if (msg.method === "ui/initialize") {
              send({
                id: msg.id,
                result: {
                  protocolVersion: msg.params.protocolVersion,
                  hostInfo: { name: "test-host", version: "0" },
                  hostCapabilities: { serverTools: {} },
                  hostContext: { theme, styles: { variables }, displayMode: "inline", availableDisplayModes: ["inline", "fullscreen"] },
                },
              });
            } else if (msg.method === "ui/notifications/initialized") {
              send({ method: "ui/notifications/tool-result", params: result });
            } else if (msg.method === "tools/call") {
              send({ id: msg.id, result: await window.callServer(msg.params) });
            } else if (msg.method === "ui/request-display-mode") {
              await window.noteDisplayMode(msg.params.mode);
              send({ id: msg.id, result: { mode: msg.params.mode } });
            } else if (msg.id !== undefined && msg.method) {
              send({ id: msg.id, result: {} });
            }
          });
          frame.srcdoc = html;
        },
        { html, theme, variables, result },
      );
      return { page, card: page.frameLocator("iframe"), problems, displayModes };
    }

    for (const theme of Object.keys(THEMES)) {
      test(`${theme}: summary card, then the full board`, async () => {
        const result = await mcp.callTool({ name: "show_board", arguments: {} });
        const { page, card, problems, displayModes } = await host(theme, "ui://two-hats/board", result);
        await card.getByRole("heading", { name: "This Week" }).waitFor({ timeout: 10_000 });
        assert.equal(await card.locator("html").getAttribute("data-theme"), theme);
        assert.equal(await card.getByRole("button").count(), 2, "the inline card has at most two actions");
        assert.match(await card.locator(".summary").textContent(), /items · \d+\/\d+ done · \d+ drafts? waiting/);
        await page.screenshot({ path: `${OUT}summary-${theme}.png`, clip: { x: 0, y: 0, width: 900, height: 320 } });

        await card.getByRole("button", { name: "Open board" }).click();
        await card.getByRole("tab", { name: "This Week" }).waitFor();
        await card.getByText("The Lord is my shepherd").waitFor();
        assert.deepEqual(displayModes, ["fullscreen"]);
        await page.screenshot({ path: `${OUT}week-${theme}.png` });

        await card.getByRole("tab", { name: "Team" }).click();
        await card.getByText("quiet 9 days").waitFor();
        assert.equal(await card.locator(".person").count(), 4);
        await page.screenshot({ path: `${OUT}team-${theme}.png` });

        await card.getByRole("tab", { name: /Drafts/ }).click();
        await card.getByText("Walking through the valley").waitFor();
        await page.screenshot({ path: `${OUT}drafts-${theme}.png` });

        // Source Serif 4 really loads from the Worker under the CSP.
        const fontLoaded = await card.locator("h1").evaluate(async (el) => {
          await document.fonts.ready;
          return document.fonts.check('500 28px "Source Serif 4"') && getComputedStyle(el).fontFamily.includes("Source Serif 4");
        });
        assert.ok(fontLoaded, "heading font");
        assert.deepEqual(problems, []);
        await page.close();
      });
    }

    test("the Approve button publishes a draft and the card says who approved it", async () => {
      const result = await mcp.callTool({
        name: "create_item",
        arguments: { type: "devotional", title: "Psalm 121 for Monday", body: "Lift up your eyes.", scripture_ref: "Psalm 121", audience: { all_members: true } },
      });
      const { page, card, problems } = await host("light", "ui://two-hats/draft", result);
      await card.getByText("Draft · made with Claude").waitFor({ timeout: 10_000 });
      await page.screenshot({ path: `${OUT}draft-light.png`, clip: { x: 0, y: 0, width: 900, height: 340 } });
      assert.equal(await card.getByRole("button").count(), 2);
      await card.getByRole("button", { name: "Approve & send" }).click();
      await card.getByText(/Approved by Sam/).waitFor();
      assert.equal(await card.getByRole("button").count(), 0, "no actions once it's decided");
      const { structuredContent: board } = await mcp.callTool({ name: "show_board", arguments: {} });
      assert.ok(board.this_week.some((i) => i.id === result.structuredContent.item.id));
      assert.deepEqual(problems, []);
      await page.close();
    });

    test("the Discard button discards, and a draft with no audience can't be approved", async () => {
      const result = await mcp.callTool({ name: "create_item", arguments: { type: "todo", title: "Who is this for?" } });
      const { page, card } = await host("light", "ui://two-hats/draft", result);
      await card.getByText("No audience yet").waitFor({ timeout: 10_000 });
      assert.equal(await card.getByRole("button", { name: "Approve & send" }).isDisabled(), true);
      await card.getByRole("button", { name: "Discard" }).click();
      await card.getByText("Discarded").waitFor();
      await page.close();
    });

    test("the web board's Podcasts and Pathway views open inside Claude when there's data", async () => {
      const result = await mcp.callTool({ name: "show_board", arguments: { view: "full" } });
      const episode = { ...result.structuredContent.this_week[0], type: "podcast", title: "Psalm 23 episode", media_url: null };
      const row = { person_id: "p1", name: "Ben Okafor", initials: "BO", stage: "Candidate", bible_exam_score: 94, next_assignment: "Preach the candidate sermon" };
      result.structuredContent = { ...result.structuredContent, podcasts: [episode], pathway: [row] };
      const { page, card, problems } = await host("light", "ui://two-hats/board", result);
      await card.getByRole("tab", { name: "Podcasts" }).click();
      await card.getByRole("heading", { name: "Psalm 23 episode" }).waitFor({ timeout: 10_000 });
      await card.getByRole("tab", { name: "Pathway" }).click();
      await card.getByText("94%").waitFor();
      await page.screenshot({ path: `${OUT}pathway-in-claude.png` });
      assert.deepEqual(problems, []);
      await page.close();
    });

    test("with no such data the card keeps its three tabs, and edits stay in the chat", async () => {
      const result = await mcp.callTool({ name: "show_board", arguments: { view: "full" } });
      const { page, card } = await host("light", "ui://two-hats/board", result);
      await card.getByRole("tab", { name: "This Week" }).waitFor({ timeout: 10_000 });
      assert.equal(await card.getByRole("tab").count(), 3);
      await card.getByRole("tab", { name: /Drafts/ }).click();
      await card.getByText("To change it, tell Claude what to change.").first().waitFor();
      assert.equal(await card.getByRole("button", { name: "Edit" }).count(), 0);
      assert.equal(await card.getByRole("combobox").count(), 0);
      await page.close();
    });

    test("drafted text can't inject markup into the card", async () => {
      const title = '<img src=x onerror="document.title=1">';
      const result = await mcp.callTool({ name: "create_item", arguments: { type: "todo", title } });
      const { page, card } = await host("light", "ui://two-hats/draft", result);
      await card.getByRole("heading", { name: title }).waitFor({ timeout: 10_000 });
      assert.equal(await card.locator("img").count(), 0);
      await page.close();
    });

    test("a tool failure shows a plain message, not a blank card", async () => {
      const result = { isError: true, content: [{ type: "text", text: "This connector is for church leaders." }] };
      const { page, card } = await host("light", "ui://two-hats/board", result);
      await card.getByRole("alert").waitFor({ timeout: 10_000 });
      await card.getByText("reconnecting Two Hats").waitFor();
      await page.close();
    });

    test("the public preview shows only the fake church", async () => {
      const html = await (await fetch(`${base}/`)).text();
      assert.ok(html.includes("Grace Fellowship (sample)"));
      assert.ok(!html.includes("Sneaky"), "live drafts must not reach the public preview");
    });
  });

  test("five wrong passcodes lock the address, even with the right one", async () => {
    for (let i = 0; i < 5; i++) {
      const { go, handle } = await openSignIn(base);
      await go(`${base}/authorize`, form({ handle, decision: "approve", email: LEADER, passcode: "wrong" }));
    }
    const { go, handle } = await openSignIn(base);
    const response = await go(`${base}/authorize`, form({ handle, decision: "approve", email: LEADER, passcode }));
    assert.equal(response.status, 429);
  });
});

describe("with Supabase secrets but no passcode", () => {
  test("the sign-in page has no passcode field, and a posted passcode gets nothing", async () => {
    const base = await startWorker(SUPABASE_PORT, {
      LEADER_EMAIL: LEADER,
      SUPABASE_URL: "http://localhost:1",
      SUPABASE_SERVICE_ROLE_KEY: randomBytes(16).toString("hex"),
    });
    const { html, go, handle } = await openSignIn(base);
    assert.ok(!html.includes('name="passcode"'));
    const response = await go(`${base}/authorize`, form({ handle, decision: "passcode", email: LEADER, passcode: "undefined" }));
    assert.equal(response.status, 401);
    assert.equal(response.headers.get("location"), null);
  });
});

describe("open mode (dev, mock data)", () => {
  test("authorize redirects straight back with a code, no form", async () => {
    const base = await startWorker(8795, { AUTH_MODE: "open", LEADER_EMAIL: "leader@example.com" });
    const client = await register(base);
    const response = await fetch(authorizeUrl(base, client, pkce().challenge), { redirect: "manual" });
    assert.equal(response.status, 302);
    assert.match(response.headers.get("location") ?? "", /[?&]code=/);
  });
  test("open mode is ignored once the Supabase key is set", async () => {
    const base = await startWorker(8796, { AUTH_MODE: "open", LEADER_EMAIL: "leader@example.com", SUPABASE_URL: "http://localhost:1", SUPABASE_SERVICE_ROLE_KEY: "x" });
    const client = await register(base);
    const response = await fetch(authorizeUrl(base, client, pkce().challenge), { redirect: "manual" });
    assert.notEqual(response.status, 302);
  });
});

describe("with nothing configured", () => {
  test("the sign-in page fails closed", async () => {
    const base = await startWorker(8794, {});
    const client = await register(base);
    const response = await browser()(authorizeUrl(base, client, pkce().challenge));
    assert.equal(response.status, 503);
    assert.ok(!(await response.text()).includes('name="handle"'));
  });
});

test("the mock seed has no real email addresses", () => {
  const seed = readFileSync(new URL("../packages/shared/src/seed.ts", import.meta.url), "utf8");
  assert.ok(!/@(?!example\.com)[a-z0-9.-]+\.[a-z]{2,}/i.test(seed));
});
