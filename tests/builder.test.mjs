// Episode builder: week landing, who a piece is for, sermon filters, and the demo voicing gate.
// No network. Demo caps stay where demo-open.ts defines them.
import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { readFileSync } from "node:fs";
import { weekLabel } from "../web/worker/week-label.ts";
import {
  demoVoiceBase,
  describeVoiceNote,
  libraryHits,
  matchLibrary,
  openingMonday,
  parsePlan,
  publicAudioUrl,
  rowIsHeld,
  searchTerm,
  sermonHits,
  sermonPath,
  fitDemoSpoken,
  episodeScript,
  narratorExcerpt,
  segmentIdOf,
  spokenFromScript,
  spokenScript,
  withNewDraft,
} from "../web/src/builder-plan.ts";

const WALT = "00000000-0000-4000-8000-0000000000d2";
const RAY = "00000000-0000-4000-8000-0000000000d3";
const ROSTER = [
  { id: WALT, name: "Walt Hammond" },
  { id: RAY, name: "Ray Delgado" },
];

describe("opening week", () => {
  const first = "2026-11-30";
  const last = "2027-11-26";
  test("lands on the first premade week when today is earlier", () => {
    assert.equal(openingMonday(null, "2026-11-27", first, last), "2026-11-30");
  });
  test("keeps an explicit Monday, including an empty one", () => {
    assert.equal(openingMonday("2026-11-16", "2026-11-27", first, last), "2026-11-16");
  });
  test("a non-Monday falls back to the current week", () => {
    assert.equal(openingMonday("2026-12-01", "2026-11-27", first, last), "2026-11-23");
  });
  test("a week inside the series stays put", () => {
    assert.equal(openingMonday(null, "2026-12-09", first, last), "2026-12-07");
  });
});

describe("who and when", () => {
  test("the whole team, one man, or several weeks", () => {
    const noted = describeVoiceNote({
      for: { kind: "team" },
      targets: { weeks: ["2026-12-07", "2026-11-30", "not-a-day"], once: "  Breakfast word  " },
      pieces: [{ title: "Hath He Said", kind: "men", person_ids: [WALT, RAY], weeks: ["2026-11-30"], once: "" }],
    }, ROSTER);
    assert.equal(noted.ok, true);
    assert.equal(noted.forLabel, "The whole team");
    assert.equal(noted.targetsLabel, "Week of Nov 30, Week of Dec 7, One-off: Breakfast word");
    assert.equal(noted.pieces[0].audience, "Walt Hammond, Ray Delgado");
    assert.equal(noted.pieces[0].targets, "Week of Nov 30");
  });
  test("a man from another church is refused", () => {
    const noted = describeVoiceNote({ for: { kind: "men", person_ids: ["00000000-0000-4000-8000-00000000ffff"] } }, ROSTER);
    assert.equal(noted.ok, false);
    assert.match(noted.error, /this church/);
  });
  test("choosing men with nobody picked is refused", () => {
    const noted = describeVoiceNote({ for: { kind: "men", person_ids: [] } }, ROSTER);
    assert.equal(noted.ok, false);
  });
});

describe("sermon browse filters", () => {
  test("the query excludes holds and never asks for a transcript", () => {
    const path = sermonPath("audio", "grace", 12);
    assert.match(path, /publish_hold=not\.is\.true/);
    assert.match(decodeURIComponent(path), /preachers\.publish_hold=not\.is\.true/);
    assert.match(path, /unlisted=not\.is\.true/);
    assert.equal(path.includes("raw_transcript"), false);
    assert.equal(path.includes("fidelis"), false);
    assert.equal(path.includes("embedding"), false);
    assert.equal(searchTerm("grace (hold), *"), "grace hold");
  });
  test("a held sermon or preacher is dropped, and audio has to be a public https host", () => {
    assert.equal(rowIsHeld({ publish_hold: true }), true);
    assert.equal(rowIsHeld({ preacher_hold: true }), true);
    assert.equal(rowIsHeld({ unlisted: true }), true);
    assert.equal(rowIsHeld({ publish_hold: null, preacher_hold: false, unlisted: null }), false);
    const rows = sermonHits([
      { id: "1", title: "Kept", audio_url: "https://sermons-cdn.sermonsteward.com/a.mp3", publish_hold: false, preachers: { name: "A Preacher", publish_hold: false } },
      { id: "2", title: "Held", audio_url: "https://sermons-cdn.sermonsteward.com/b.mp3", publish_hold: true, preachers: { name: "A Preacher", publish_hold: false } },
      { id: "3", title: "Held preacher", audio_url: "https://sermons-cdn.sermonsteward.com/c.mp3", publish_hold: false, preachers: { name: "A Preacher", publish_hold: true } },
      { id: "4", title: "Odd host", audio_url: "https://evil.example/a.mp3", publish_hold: false, preachers: { name: "A Preacher", publish_hold: false } },
      { id: "5", title: "Plain http", audio_url: "http://sermons-cdn.sermonsteward.com/a.mp3", publish_hold: false, preachers: { name: "A Preacher", publish_hold: false } },
    ], "audio");
    assert.deepEqual(rows.map((row) => row.title), ["Kept"]);
    assert.equal(publicAudioUrl("https://user:pass@sermons-cdn.sermonsteward.com/a.mp3"), null);
  });
  test("library hits use the snippet, not a held row", () => {
    const hits = libraryHits([
      { id: "a", subject: "Rest", attribution: "A writer", snippet: "Rest is a gift.", publish_hold: false },
      { id: "b", subject: "Hidden", snippet: "No.", publish_hold: true },
    ]);
    assert.equal(hits.length, 1);
    assert.equal(hits[0].title, "Rest");
    assert.equal(hits[0].blurb, "Rest is a gift.");
  });
});

describe("the episode script", () => {
  test("a clip missing from a stale list read stays at the top", () => {
    const older = [{ id: "byo-aabbccddeeff" }, { id: "byo-112233445566" }];
    const clip = { id: "byo-998877665544" };
    assert.deepEqual(withNewDraft(older, clip).map((d) => d.id), [clip.id, older[0].id, older[1].id]);
    assert.equal(withNewDraft(older, older[0]), older);
  });
  test("blank parts are left out", () => {
    assert.equal(spokenScript(["  Good morning. ", "", "  See you Sunday.  "]), "Good morning.\n\nSee you Sunday.");
  });
  test("a saved plan drops a broken piece and keeps the words", () => {
    const plan = parsePlan({ intro: "Hello", pieces: [{ key: "x", source: "nope", title: "Nope" }, { key: "lib:1", source: "library", title: "Hath He Said", audio: "https://evil.example/a.mp3" }], audience: "men", men: [WALT] }, "2026-11-30");
    assert.equal(plan.intro, "Hello");
    assert.equal(plan.pieces.length, 1);
    assert.equal(plan.pieces[0].title, "Hath He Said");
    assert.deepEqual(plan.men, [WALT]);
    assert.deepEqual(plan.weeks, ["2026-11-30"]);
  });
  test("a saved demo script is cut under the voicing cap, and the week's greeting stays", () => {
    const long = "Rest is a gift from God. ".repeat(200);
    const fit = fitDemoSpoken({
      greeting: "Morning, men of Demo Community.",
      farewell: "See you Sunday.",
      script: long,
      another: "And one more thing. Call one man.",
      includeScript: true,
    }, 1500);
    const spoken = spokenScript([
      "Morning, men of Demo Community.",
      fit.script,
      fit.another,
      "See you Sunday.",
    ]);
    assert.ok(spoken.length <= 1500);
    assert.ok(fit.script.endsWith("."));
    assert.ok(fit.script.length < long.length);
    const short = fitDemoSpoken({ greeting: "Hi.", farewell: "", script: "Rest.", another: "", includeScript: true }, 1500);
    assert.equal(short.script, "Rest.");
  });
  test("library search matches title and row", () => {
    const rows = matchLibrary([
      { id: "1", title: "Hath He Said", series: "Attributes", row: "Devotional", status: "Recorded", duration: 60, description: "Promises", audio: null },
      { id: "2", title: "The kitchen", series: "House Tour", row: "Bible Fact", status: "Recorded", duration: 40, description: "A room", audio: null },
    ], "devotional");
    assert.deepEqual(rows.map((row) => row.id), ["1"]);
  });
});

describe("demo voicing caps", () => {
  test("the live API is open for voicing and closed for setup", () => {
    assert.equal(demoVoiceBase(true, undefined, "setup"), null);
    assert.equal(demoVoiceBase(true, undefined, "voice"), "https://api.elevenlabs.io");
    assert.equal(demoVoiceBase(true, "http://127.0.0.1:8817", "voice"), "http://127.0.0.1:8817");
    assert.equal(demoVoiceBase(false, undefined, "setup"), "https://api.elevenlabs.io");
  });
  test("the caps live in one place", () => {
    const src = readFileSync(new URL("../web/worker/demo-open.ts", import.meta.url), "utf8");
    assert.match(src, /DEMO_VOICE_CHARS_MAX = 1_500/);
    assert.match(src, /"byo-voice": \{ visitor: 3, total: 25, label: "voiced drafts", one: "voiced draft" \}/);
    assert.match(src, /"byo-script": \{ visitor: 3, total: 25, label: "scripts", one: "script" \}/);
  });
});

describe("the call announcement's week", () => {
  test("reads as a date a caller would say, for the demo and every church", () => {
    assert.equal(weekLabel("2026-11-23"), "November 23");
    assert.equal(weekLabel("2027-01-04"), "January 4");
    assert.equal(weekLabel("not a date"), "not a date");
    const ical = readFileSync(new URL("../web/worker/ical.ts", import.meta.url), "utf8");
    assert.match(ical, /for the week of \$\{weekLabel\(weekStart\)\}/);
  });
});

describe("episode script preview", () => {
  test("show order is intro, pieces, script, extra line, outro, and recordings are not voiced", () => {
    const lines = episodeScript({
      intro: "Good morning, men.",
      outro: "See you Sunday.",
      script: "Keep the Sabbath.",
      includeScript: true,
      another: "Call one brother.",
      pieces: [
        { key: "series:2026-11-30:a-steward-who-longs-for-the-king", source: "series", title: "A Steward Who Longs for the King", audio: null },
        { key: "text:library:watson", source: "text", title: "The First Commandment", detail: "Thomas Watson", blurb: "Have no other gods. Fear Him, and love Him, and trust Him." },
      ],
    });
    assert.deepEqual(lines.map((line) => line.kind), ["spoken", "recording", "excerpt", "spoken", "spoken", "spoken"]);
    assert.deepEqual(lines.map((line) => line.label), ["Your intro", "A Steward Who Longs for the King", "The First Commandment (short reading)", "Build your own script", "Oh, and another thing", "Your outro"]);
    assert.equal(lines[1].segment_id, "a-steward-who-longs-for-the-king");
    assert.match(lines[2].text, /Thomas Watson/);
    assert.match(lines[2].text, /Have no other gods/);
    const spoken = spokenFromScript(lines);
    assert.equal(spoken.includes("A recording:"), false);
    assert.match(spoken, /Good morning, men/);
    assert.match(spoken, /Keep the Sabbath/);
    assert.match(spoken, /Call one brother/);
    assert.match(spoken, /See you Sunday/);
  });

  test("a series key yields a segment id, and a long blurb is cut at a sentence", () => {
    assert.equal(segmentIdOf("series", "series:2026-11-30:00-palace-refresher"), "00-palace-refresher");
    assert.equal(segmentIdOf("library", "library:x", "not valid"), null);
    const long = `${"Word. ".repeat(80)}And the last sentence goes on ${"word ".repeat(200)}.`;
    const excerpt = narratorExcerpt("A Title", "An Author", long);
    assert.match(excerpt, /A short reading from A Title, by An Author/);
    assert.ok(excerpt.length < long.length + 80);
    assert.ok(excerpt.endsWith(".") || excerpt.split(" ").length < 200);
  });
});
