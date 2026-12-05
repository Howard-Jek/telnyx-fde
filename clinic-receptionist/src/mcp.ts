import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";
import { log } from "./log";

export async function handleMcp(req: Request, env: Env): Promise<Response> {
  if (req.method !== "POST") {
    log({
      route: "mcp",
      event: "mcp.request",
      outcome: "denied",
      reason: "method_not_allowed",
    });
    return new Response(
      JSON.stringify({
        jsonrpc: "2.0",
        error: { code: -32000, message: "Method not allowed." },
        id: null,
      }),
      {
        status: 405,
        headers: {
          "Content-Type": "application/json",
          Allow: "POST",
        },
      },
    );
  }

  const rpc = await req.clone().json().catch(() => null) as { method?: string } | null;
  log({
    route: "mcp",
    event: "mcp.request",
    http_method: req.method,
    rpc_method: rpc?.method ?? null,
    has_auth: req.headers.has("authorization"),
    outcome: "ok",
  });

  const server = new McpServer({ name: "sunrise-clinic", version: "0.1.0" });
  server.registerTool(
    "clinic_status",
    { description: "Check that the clinic booking system is reachable. Takes no input." },
    async () => {
      const started = Date.now();
      try {
        const modeRaw = await env.CLINIC_KV.get("clinic_mode");
        const clinic_mode = modeRaw === "after_hours" ? "after_hours" : "open";
        const checks = await env.CALENDAR.idFromName("sunrise").visit();
        const duration_ms = Date.now() - started;
        const now = new Date();
        const text = `The clinic booking system is online. Clinic mode is ${clinic_mode}. This is check number ${checks}. The time in Singapore is ${now.toLocaleString("en-SG", { timeZone: "Asia/Singapore" })}.`;
        log({ route: "mcp", event: "tool.clinic_status", outcome: "ok", clinic_mode, checks, duration_ms });
        return { content: [{ type: "text", text }] };
      } catch (err) {
        const duration_ms = Date.now() - started;
        log({ route: "mcp", event: "tool.clinic_status", outcome: "error", reason: err instanceof Error ? err.message : String(err), duration_ms });
        return { content: [{ type: "text", text: "The clinic booking system is not reachable right now." }], isError: true };
      }
    },
  );

  const transport = new WebStandardStreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
  await server.connect(transport);
  return transport.handleRequest(req);
}
