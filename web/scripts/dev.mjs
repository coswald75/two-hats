// `pnpm dev:web`: builds the board and serves it on this computer with fake data. The email and
// passcode below only work against this local server, which has no Supabase secrets: they open the
// fake demo church and nothing else, and no deployed Worker ever gets them.
import { spawn, spawnSync } from "node:child_process";

const PORT = 8788;
const EMAIL = "sam@example.com";
const PASSCODE = "local-preview-only-grace-fellowship";
const MAN_EMAIL = "dave@example.com";
const MAN_PASSCODE = "local-preview-only-grace-fellowship-man";
const cwd = new URL("../", import.meta.url);

const built = spawnSync("pnpm", ["exec", "vite", "build", "--logLevel", "warn"], { cwd, stdio: "inherit" });
if (built.status !== 0) process.exit(built.status ?? 1);

console.log(`
  Two Hats web board: http://localhost:${PORT}
  Email:    ${EMAIL}
  Passcode: ${PASSCODE}

  Men's iPhone app (set EXPO_PUBLIC_API_URL=http://localhost:${PORT} in mobile/.env.local):
  Email:    ${MAN_EMAIL}
  Passcode: ${MAN_PASSCODE}
`);

const args = ["exec", "wrangler", "dev", "--port", String(PORT), "--ip", "localhost", "--show-interactive-dev-session=false", "--var", `LEADER_EMAIL:${EMAIL}`, "--var", `LEADER_PASSCODE:${PASSCODE}`, "--var", `MAN_EMAIL:${MAN_EMAIL}`, "--var", `MAN_PASSCODE:${MAN_PASSCODE}`, "--var", "SUPABASE_URL:", "--var", "SUPABASE_SERVICE_ROLE_KEY:"];
const server = spawn("pnpm", args, { cwd, stdio: "inherit" });
server.on("exit", (code) => process.exit(code ?? 0));
