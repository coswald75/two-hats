import { chromium } from "playwright";
const b = await chromium.launch(); const p = await (await b.newContext({ viewport: { width: 1280, height: 800 } })).newPage();
await p.goto("https://two-hats-web.chris-386.workers.dev/demo"); await p.getByRole("heading", { name: "This Week", level: 1 }).waitFor(); await p.waitForLoadState("networkidle");
console.log(JSON.stringify(await p.evaluate(() => { const r = (s) => { const e = document.querySelector(s); if (!e) return null; const b = e.getBoundingClientRect(); return [Math.round(b.top), Math.round(b.bottom), Math.round(b.height)]; }; return { sidebar: r(".sidebar"), brand: r(".sidebar .brand-lockup"), tabs: r(".tabs"), account: r(".account"), scrollH: document.querySelector(".sidebar").scrollHeight, links: [...document.querySelectorAll(".account .text-link")].map((e) => Math.round(e.getBoundingClientRect().bottom)) }; })));
await b.close();
