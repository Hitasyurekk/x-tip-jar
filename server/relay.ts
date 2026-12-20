import type { IncomingMessage, ServerResponse } from "node:http";
import type { AppConfig } from "../web/src/lib/config.ts";

/**
 * Fee-sponsoring relay for the passkey path. NOT IMPLEMENTED YET: replying 501 so a
 * misconfigured client sees an honest failure rather than a fake success.
 */
export function handleRelay(_req: IncomingMessage, res: ServerResponse, _cfg: AppConfig, _env: NodeJS.ProcessEnv) {
  res.writeHead(501, { "content-type": "application/json" });
  res.end(JSON.stringify({ success: false, error: "relay not implemented" }));
}
