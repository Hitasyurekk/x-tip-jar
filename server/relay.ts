import type { IncomingMessage, ServerResponse } from "node:http";
import { Address, BASE_FEE, Keypair, Operation, TransactionBuilder, xdr } from "@stellar/stellar-sdk";
import { makeServer, submitAndWait } from "../web/src/lib/chain.ts";
import type { AppConfig } from "../web/src/lib/config.ts";

/**
 * Fee-sponsoring relay for the passkey path, speaking the small protocol that
 * smart-account-kit's RelayerClient uses: POST { func, auth } (base64 XDR) -> { success, hash }.
 *
 * The sponsor key (SPONSOR_SECRET, testnet only) pays fees, so only two operations are relayed:
 *   1. deploying a smart account from the configured account WASM hash
 *   2. calling `tip` on our tip jar contract with a contract-address `from` and an allowlisted token
 * Auth entries with source-account credentials are refused (the sponsor would authorise them).
 * Anything else is refused, so the endpoint cannot be used as a free general-purpose submitter.
 */
export function isAllowedHostFunction(func: xdr.HostFunction, cfg: AppConfig): boolean {
  if (func.type === "hostFunctionTypeInvokeContract") {
    const inv = func.invokeContract;
    if (Address.fromScAddress(inv.contractAddress).toString() !== cfg.contractId || inv.functionName.toString() !== "tip") return false;
    // tip(from, handle, token, amount, message)
    if (inv.args.length !== 5) return false;
    // `from` must be a smart-account CONTRACT address. An account (G...) address would be
    // authorised by the transaction source, i.e. the sponsor, which would let anyone make the
    // sponsor pay tips. This also covers from == sponsor.
    const from = inv.args[0];
    if (from.type !== "scvAddress" || from.address.type !== "scAddressTypeContract") return false;
    const token = inv.args[2];
    if (token.type !== "scvAddress" || token.address.type !== "scAddressTypeContract") return false;
    return cfg.tokens.some((t) => t.contract === Address.fromScAddress(token.address).toString());
  }
  if (func.type === "hostFunctionTypeCreateContractV2" && cfg.passkey) {
    const exe = func.createContractV2.executable;
    return exe.type === "contractExecutableWasm" && String(exe.wasmHash) === cfg.passkey.accountWasmHash;
  }
  return false;
}

/** Source-account credentials are authorised by the tx signature, i.e. by the sponsor: never relay them. */
export function hasSourceAccountAuth(auth: xdr.SorobanAuthorizationEntry[]): boolean {
  return auth.some((e) => e.credentials.type === "sorobanCredentialsSourceAccount");
}

/**
 * Client IP for rate limiting. Default (TRUST_PROXY unset/0): the socket address.
 * TRUST_PROXY=N means N trusted proxy hops sit in front of us: take the Nth entry from the RIGHT
 * of X-Forwarded-For (each proxy appends the address it saw, so left entries are client-supplied
 * and spoofable). If the header has fewer than N entries, fall back to the socket address.
 */
export function clientIp(req: Pick<IncomingMessage, "headers" | "socket">, env: NodeJS.ProcessEnv): string {
  const socketIp = req.socket.remoteAddress ?? "unknown";
  const hops = Number.parseInt(env.TRUST_PROXY ?? "0", 10);
  if (!Number.isInteger(hops) || hops < 1) return socketIp;
  const xff = req.headers["x-forwarded-for"];
  const parts = (Array.isArray(xff) ? xff.join(",") : (xff ?? "")).split(",").map((s) => s.trim()).filter(Boolean);
  return parts.length >= hops ? parts[parts.length - hops] : socketIp;
}

const RATE_LIMIT = 10; // relayed requests per IP per window
const RATE_WINDOW_MS = 60_000;
const hits = new Map<string, number[]>();

/** In-memory per-IP limiter (single process). Returns true when the request must be refused. */
export function rateLimited(ip: string, now = Date.now()): boolean {
  const recent = (hits.get(ip) ?? []).filter((t) => now - t < RATE_WINDOW_MS);
  if (recent.length >= RATE_LIMIT) {
    hits.set(ip, recent);
    return true;
  }
  recent.push(now);
  hits.set(ip, recent);
  return false;
}

async function readBody(req: IncomingMessage, limit = 256 * 1024): Promise<string> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const c of req) {
    size += (c as Buffer).length;
    if (size > limit) throw new Error("request too large");
    chunks.push(c as Buffer);
  }
  return Buffer.concat(chunks).toString("utf8");
}

function reply(res: ServerResponse, status: number, body: object, origin = "*") {
  res.writeHead(status, { "content-type": "application/json", "access-control-allow-origin": origin });
  res.end(JSON.stringify(body));
}

export async function handleRelay(req: IncomingMessage, res: ServerResponse, cfg: AppConfig, env: NodeJS.ProcessEnv) {
  if (req.method === "OPTIONS") {
    res.writeHead(204, { "access-control-allow-origin": "*", "access-control-allow-headers": "*", "access-control-allow-methods": "POST" });
    return res.end();
  }
  if (req.method !== "POST") return reply(res, 405, { success: false, error: "POST only" });
  if (!env.SPONSOR_SECRET || !cfg.passkey) return reply(res, 503, { success: false, error: "relay not configured" });
  try {
    if (rateLimited(clientIp(req, env))) return reply(res, 429, { success: false, error: "rate limit", code: "RATE_LIMITED" });
    const body = JSON.parse(await readBody(req)) as { func?: string; auth?: string[] };
    if (typeof body.func !== "string" || !Array.isArray(body.auth)) return reply(res, 400, { success: false, error: "expected { func, auth }" });
    const func = xdr.HostFunction.fromXDR(body.func, "base64");
    if (!isAllowedHostFunction(func, cfg)) return reply(res, 403, { success: false, error: "operation not allowed by this relay", code: "UNAUTHORIZED" });
    const auth = body.auth.map((a) => xdr.SorobanAuthorizationEntry.fromXDR(a, "base64"));
    if (hasSourceAccountAuth(auth)) return reply(res, 403, { success: false, error: "source-account auth is not relayed", code: "UNAUTHORIZED" });

    const sponsor = Keypair.fromSecret(env.SPONSOR_SECRET);
    const server = makeServer(cfg);
    const tx = new TransactionBuilder(await server.getAccount(sponsor.publicKey()), { fee: BASE_FEE, networkPassphrase: cfg.networkPassphrase })
      .addOperation(Operation.invokeHostFunction({ func, auth }))
      .setTimeout(60)
      .build();
    const prepared = await server.prepareTransaction(tx); // simulates with the signed auth; throws on contract errors
    prepared.sign(sponsor);
    const hash = await submitAndWait(server, prepared);
    reply(res, 200, { success: true, hash });
  } catch (e) {
    console.error("relay failed:", e instanceof Error ? e.message : e);
    reply(res, 500, { success: false, error: e instanceof Error ? e.message : String(e), code: "ONCHAIN_FAILED" });
  }
}
