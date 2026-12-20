// Tiny Node server: serves the built web app, injects per-creator Open Graph / twitter:card
// meta (so a tweeted link unfurls), renders the card image, and (optionally) relays passkey txs.
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { readFile, stat } from "node:fs/promises";
import { extname, join, normalize, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { Resvg } from "@resvg/resvg-js";
import { buildTokens, makeServer, readCreator, type Creator } from "../web/src/lib/chain.ts";
import type { AppConfig } from "../web/src/lib/config.ts";
import { normalizeHandle, formatAmount } from "../web/src/lib/format.ts";
import { cardInfo, goalPercent, injectHtml, metaTags, ogSvg } from "./render.ts";
import { handleRelay } from "./relay.ts";

const root = resolve(fileURLToPath(import.meta.url), "../..");
const DIST = join(root, "dist");
const env = process.env;

const PORT = Number(env.PORT ?? 3000);
const PUBLIC_URL = (env.PUBLIC_URL ?? `http://localhost:${PORT}`).replace(/\/+$/, "");
const NETWORK = env.STELLAR_NETWORK_PASSPHRASE ?? "Test SDF Network ; September 2015";
// Default points at the contract deployed for this hackathon entry (testnet).
const CONTRACT_ID = env.CONTRACT_ID ?? "CBRSK3JRBJCMZPQBNVFLJMZEEHNBC3JATCFAUR4ZMNMXSZQIOSOQ3IIP";

const cfg: AppConfig = {
  rpcUrl: env.STELLAR_RPC_URL ?? "https://soroban-testnet.stellar.org",
  networkPassphrase: NETWORK,
  contractId: CONTRACT_ID,
  tokens: buildTokens(NETWORK, env.USDC_ISSUER || undefined),
  explorerTxUrl: env.EXPLORER_TX_URL ?? "https://stellar.expert/explorer/testnet/tx/",
  // Passkey wallets need a fee sponsor. Defaults are the public testnet smart-account-kit deployments.
  passkey: env.SPONSOR_SECRET
    ? {
        accountWasmHash: env.PASSKEY_ACCOUNT_WASM_HASH ?? "c514d35ea67eaea9bfc1fb3327854c0c06111bc1ddebd4fe217c504c1004b9e1",
        webauthnVerifier: env.PASSKEY_WEBAUTHN_VERIFIER ?? "CC7EKIHQP3TN4CARQDND6CEOY2UXLWWC2X5GHTD5NLAT7BG5GPZIOM3F",
        relayerUrl: `${PUBLIC_URL}/api/relay`,
      }
    : null,
};
const rpcServer = makeServer(cfg);

// Small cache so a burst of X crawler hits does not hammer the RPC.
const cache = new Map<string, { at: number; value: Creator | null | "error" }>();
async function creatorFor(handle: string): Promise<Creator | null | "error"> {
  const hit = cache.get(handle);
  if (hit && Date.now() - hit.at < 15_000) return hit.value;
  let value: Creator | null | "error";
  try {
    value = await readCreator(cfg, rpcServer, handle);
  } catch (e) {
    console.error(`readCreator(${handle}) failed:`, e instanceof Error ? e.message : e);
    value = "error";
  }
  cache.set(handle, { at: Date.now(), value });
  return value;
}

const MIME: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".json": "application/json",
  ".wasm": "application/wasm",
  ".map": "application/json",
};

function send(res: ServerResponse, status: number, type: string, body: string | Buffer, extra: Record<string, string> = {}) {
  res.writeHead(status, { "content-type": type, ...extra });
  res.end(body);
}

async function page(res: ServerResponse, handle: string | null, status = 200) {
  let template: string;
  try {
    template = await readFile(join(DIST, "index.html"), "utf8");
  } catch {
    return send(res, 500, "text/plain", "dist/index.html missing: run `npm run build` (or `npm run demo`).");
  }
  let meta = metaTags(
    handle
      ? cardInfo(PUBLIC_URL, handle, await creatorFor(handle), cfg.tokens[0].symbol)
      : { title: "X Tip Jar", description: "Tip X live streamers in USDC or XLM on Stellar.", url: PUBLIC_URL, image: `${PUBLIC_URL}/og/default.png` },
  );
  send(res, status, "text/html; charset=utf-8", injectHtml(template, meta, cfg));
}

async function ogImage(res: ServerResponse, handle: string) {
  const c = handle === "default" ? "error" : await creatorFor(handle);
  let subtitle = "Tip in USDC or XLM on Stellar";
  let pct = 0;
  if (c === null) subtitle = "Not registered yet";
  else if (c !== "error" && c.goal > 0n) {
    pct = goalPercent(c);
    subtitle = `Goal ${formatAmount(c.raised)} / ${formatAmount(c.goal)} ${cfg.tokens[0].symbol}`;
  }
  const svg = ogSvg(handle === "default" ? "your favourite streamer" : handle, subtitle, pct);
  const png = new Resvg(svg, { font: { loadSystemFonts: true, defaultFontFamily: "Arial" } }).render().asPng();
  send(res, 200, "image/png", Buffer.from(png), { "cache-control": "public, max-age=60" });
}

async function handle(req: IncomingMessage, res: ServerResponse) {
  const url = new URL(req.url ?? "/", PUBLIC_URL);
  const p = url.pathname;

  if (p === "/healthz") return send(res, 200, "text/plain", "ok");
  if (p === "/api/relay") return handleRelay(req, res, cfg, env);

  const og = p.match(/^\/og\/([^/]+)\.png$/);
  if (og) {
    const h = og[1] === "default" ? "default" : normalizeHandle(decodeURIComponent(og[1]));
    return h ? ogImage(res, h) : send(res, 400, "text/plain", "bad handle");
  }

  const tip = p.match(/^\/c\/([^/]+)\/?$/);
  if (tip) {
    const h = normalizeHandle(decodeURIComponent(tip[1]));
    return h ? page(res, h) : page(res, null, 400);
  }
  if (p === "/" || /^\/overlay\/[^/]+\/?$/.test(p)) return page(res, null);

  // static assets from dist (guard against path traversal)
  const file = normalize(join(DIST, p));
  if (!file.startsWith(DIST)) return send(res, 403, "text/plain", "forbidden");
  try {
    if (!(await stat(file)).isFile()) throw new Error("not a file");
    send(res, 200, MIME[extname(file)] ?? "application/octet-stream", await readFile(file), { "cache-control": "public, max-age=300" });
  } catch {
    send(res, 404, "text/plain", "not found");
  }
}

createServer((req, res) => {
  handle(req, res).catch((e) => {
    console.error(e);
    if (!res.headersSent) send(res, 500, "text/plain", "internal error");
    else res.end();
  });
}).listen(PORT, () => {
  console.log(`X Tip Jar on ${PUBLIC_URL}`);
  console.log(`  contract ${cfg.contractId} @ ${cfg.rpcUrl}`);
  console.log(`  tokens   ${cfg.tokens.map((t) => t.symbol).join(", ")} | passkey ${cfg.passkey ? "on" : "off (set SPONSOR_SECRET to enable)"}`);
  console.log(`  try      ${PUBLIC_URL}/c/demo_streamer   and   ${PUBLIC_URL}/overlay/demo_streamer?replay=2000`);
});
