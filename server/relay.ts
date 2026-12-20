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
 *   2. calling `tip` on our tip jar contract
 * Anything else is refused, so the endpoint cannot be used as a free general-purpose submitter.
 */
export function isAllowedHostFunction(func: xdr.HostFunction, cfg: AppConfig): boolean {
  if (func.type === "hostFunctionTypeInvokeContract") {
    const inv = func.invokeContract;
    return Address.fromScAddress(inv.contractAddress).toString() === cfg.contractId && inv.functionName.toString() === "tip";
  }
  if (func.type === "hostFunctionTypeCreateContractV2" && cfg.passkey) {
    const exe = func.createContractV2.executable;
    return exe.type === "contractExecutableWasm" && String(exe.wasmHash) === cfg.passkey.accountWasmHash;
  }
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
    const body = JSON.parse(await readBody(req)) as { func?: string; auth?: string[] };
    if (typeof body.func !== "string" || !Array.isArray(body.auth)) return reply(res, 400, { success: false, error: "expected { func, auth }" });
    const func = xdr.HostFunction.fromXDR(body.func, "base64");
    if (!isAllowedHostFunction(func, cfg)) return reply(res, 403, { success: false, error: "operation not allowed by this relay", code: "UNAUTHORIZED" });
    const auth = body.auth.map((a) => xdr.SorobanAuthorizationEntry.fromXDR(a, "base64"));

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
