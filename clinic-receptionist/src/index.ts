// Re-export the actor class from the entry point so it is bundled and shipped
// with the function (the runtime resolves the [[actors]] type here; the
// exported class name must equal the type).
export { ClinicCalendar } from "./calendar";

import { handleWebhook } from "./webhook";
import { handleMcp } from "./mcp";
import { handleCallPage } from "./callpage";
import { log } from "./log";

export default {
  async fetch(req: Request, env: Env): Promise<Response> {
    const pathname = new URL(req.url).pathname;
    try {
      if (pathname === "/webhook" && req.method === "POST") {
        return await handleWebhook(req, env);
      }
      if (pathname === "/mcp") {
        return await handleMcp(req, env);
      }
      if (pathname === "/call" && req.method === "GET") {
        log({ route: "call", event: "call.page", outcome: "ok" });
        return handleCallPage();
      }
      return Response.json({ error: "not found" }, { status: 404 });
    } catch (err) {
      log({
        route: pathname,
        event: "unhandled",
        outcome: "error",
        reason: err instanceof Error ? err.message : String(err),
      });
      return Response.json({ error: "internal error" }, { status: 500 });
    }
  },
};
