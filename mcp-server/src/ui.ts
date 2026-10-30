// Serves the single-file board. The HTML has no font of its own: the sandbox CSP blocks inlined
// fonts, so @font-face points at this Worker and the resource declares that origin in its CSP.
import fontMedium from "@fontsource/source-serif-4/files/source-serif-4-latin-500-normal.woff2";
import fontSemibold from "@fontsource/source-serif-4/files/source-serif-4-latin-600-normal.woff2";
import boardHtml from "../ui/dist/board.html";
import type { Env } from "./env";
import { seedDemo } from "@two-hats/shared/seed";
import type { CardPayload } from "@two-hats/shared/types";
import { buildBoard } from "@two-hats/shared/views";

export const FONT_ROUTES: Record<string, ArrayBuffer> = {
  "/fonts/source-serif-4-500.woff2": fontMedium,
  "/fonts/source-serif-4-600.woff2": fontSemibold,
};

function fontFaces(origin: string) {
  const face = (weight: number) =>
    `@font-face{font-family:"Source Serif 4";font-weight:${weight};font-display:swap;src:url(${origin}/fonts/source-serif-4-${weight}.woff2) format("woff2")}`;
  return `<style>${face(500)}${face(600)}</style>`;
}

export function boardResource(env: Env) {
  return boardHtml.replace("</head>", `${fontFaces(env.PUBLIC_URL)}</head>`);
}

// A browser preview of the cards for checking the styling without a host. Fake seed data only, never
// a church's live data, so it stays public: /?view=summary|full|draft|drafts.
export function previewResponse(request: Request) {
  const view = new URL(request.url).searchParams.get("view") ?? "full";
  const preview = previewPayload(view);
  const script = `<script>window.__TWO_HATS_PREVIEW__=${JSON.stringify(preview).replace(/</g, "\\u003c")}</script>`;
  const html = boardHtml.replace("</head>", `${fontFaces(new URL(request.url).origin)}${script}</head>`);
  return new Response(html, { headers: { "content-type": "text/html; charset=utf-8" } });
}

function previewPayload(view: string): CardPayload {
  const board = buildBoard(seedDemo());
  const timezone = board.church.timezone;
  if (view === "draft") return { view: "draft", item: board.drafts[0]!, timezone };
  if (view === "drafts") return { view: "drafts", drafts: board.drafts, total: board.drafts.length, timezone };
  return { view: view === "summary" ? "summary" : "full", ...board };
}
