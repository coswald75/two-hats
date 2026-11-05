import type { Env } from "./env.ts";
import { handleVoice } from "./voice.ts";

export default {
  async fetch(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    return handleVoice(request, env, ctx);
  },
} satisfies ExportedHandler<Env>;
