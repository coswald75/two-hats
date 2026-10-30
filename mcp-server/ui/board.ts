import {
  App,
  applyDocumentTheme,
  applyHostFonts,
  applyHostStyleVariables,
  type McpUiHostContext,
} from "@modelcontextprotocol/ext-apps";

interface Board {
  greeting: string;
  tagline: string;
}

const card = document.querySelector<HTMLElement>(".card")!;

function render({ greeting, tagline }: Board) {
  for (const [id, text] of [["greeting", greeting], ["tagline", tagline]]) {
    const el = document.getElementById(id)!;
    el.textContent = text;
    el.classList.remove("skeleton");
  }
  card.removeAttribute("aria-busy");
}

function applyContext(ctx: McpUiHostContext) {
  if (ctx.theme) applyDocumentTheme(ctx.theme);
  if (ctx.styles?.variables) applyHostStyleVariables(ctx.styles.variables);
  if (ctx.styles?.css?.fonts) applyHostFonts(ctx.styles.css.fonts);
  if (ctx.safeAreaInsets) {
    const { top, right, bottom, left } = ctx.safeAreaInsets;
    document.body.style.padding = `${top}px ${right}px ${bottom}px ${left}px`;
  }
}

if (window.parent === window) {
  document.documentElement.classList.add("standalone");
  render({ greeting: "Hello, Two Hats.", tagline: "Behind the Scenes, Before the Lord." });
} else {
  const app = new App({ name: "Two Hats Board", version: "0.1.0" });
  // Set handlers before connect() so the first notifications aren't missed.
  app.ontoolresult = ({ structuredContent }) => render(structuredContent as unknown as Board);
  app.onhostcontextchanged = applyContext;
  await app.connect();
  const ctx = app.getHostContext();
  if (ctx) applyContext(ctx);
}
