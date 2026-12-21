import { describe, expect, it } from "vitest";
import { Address, Contract, Keypair, nativeToScVal, Operation, xdr } from "@stellar/stellar-sdk";
import { clientIp, hasSourceAccountAuth, isAllowedHostFunction, rateLimited } from "./relay.ts";
import type { AppConfig } from "../web/src/lib/config.ts";

const JAR = Address.contract(new Uint8Array(32).fill(1)).toString();
const OTHER = Address.contract(new Uint8Array(32).fill(2)).toString();
const TOKEN = Address.contract(new Uint8Array(32).fill(3)).toString();
const SPONSOR = Keypair.random().publicKey();
const WASM = "ab".repeat(32);
const cfg: AppConfig = {
  rpcUrl: "r",
  networkPassphrase: "Test SDF Network ; September 2015",
  contractId: JAR,
  tokens: [{ symbol: "XLM", contract: TOKEN }],
  explorerTxUrl: "",
  passkey: { accountWasmHash: WASM, webauthnVerifier: OTHER, relayerUrl: "u" },
};

function tipArgs(from: string, token: string) {
  return [
    new Address(from).toScVal(),
    nativeToScVal("alice", { type: "string" }),
    new Address(token).toScVal(),
    nativeToScVal(10n, { type: "i128" }),
    nativeToScVal("hi", { type: "string" }),
  ];
}

function call(contractId: string, fn: string, args = tipArgs(OTHER, TOKEN)): xdr.HostFunction {
  const op = new Contract(contractId).call(fn, ...args);
  const body = op.body;
  if (body.type !== "invokeHostFunction") throw new Error("bad op");
  return body.invokeHostFunctionOp.hostFunction;
}

function create(wasmHash: string): xdr.HostFunction {
  const op = Operation.createCustomContract({ address: new Address(Keypair.random().publicKey()), wasmHash: Buffer.from(wasmHash, "hex"), salt: Buffer.alloc(32) });
  const body = op.body;
  if (body.type !== "invokeHostFunction") throw new Error("bad op");
  return body.invokeHostFunctionOp.hostFunction;
}

describe("relay allowlist (the sponsor key pays fees, so this is the guard)", () => {
  it("allows tip on our contract", () => {
    expect(isAllowedHostFunction(call(JAR, "tip"), cfg)).toBe(true);
  });
  it("rejects tip with an account (G...) from, including the sponsor itself", () => {
    expect(isAllowedHostFunction(call(JAR, "tip", tipArgs(SPONSOR, TOKEN)), cfg)).toBe(false);
    expect(isAllowedHostFunction(call(JAR, "tip", tipArgs(Keypair.random().publicKey(), TOKEN)), cfg)).toBe(false);
  });
  it("rejects tip with a token that is not in the allowlist", () => {
    expect(isAllowedHostFunction(call(JAR, "tip", tipArgs(OTHER, OTHER)), cfg)).toBe(false);
  });
  it("rejects tip with the wrong argument count", () => {
    expect(isAllowedHostFunction(call(JAR, "tip", tipArgs(OTHER, TOKEN).slice(0, 4)), cfg)).toBe(false);
  });
  it("rejects other functions and other contracts", () => {
    expect(isAllowedHostFunction(call(JAR, "register"), cfg)).toBe(false);
    expect(isAllowedHostFunction(call(OTHER, "tip"), cfg)).toBe(false);
  });
  it("allows deploying only the configured smart account wasm", () => {
    expect(isAllowedHostFunction(create(WASM), cfg)).toBe(true);
    expect(isAllowedHostFunction(create("cd".repeat(32)), cfg)).toBe(false);
    expect(isAllowedHostFunction(create(WASM), { ...cfg, passkey: null }), "passkey off").toBe(false);
  });
  it("rejects wasm uploads", () => {
    expect(isAllowedHostFunction(xdr.HostFunction.hostFunctionTypeUploadContractWasm(new Uint8Array([0, 97, 115, 109])), cfg)).toBe(false);
  });
});

describe("auth entries and rate limit", () => {
  const entry = (creds: xdr.SorobanCredentials) =>
    new xdr.SorobanAuthorizationEntry({
      credentials: creds,
      rootInvocation: new xdr.SorobanAuthorizedInvocation({
        function: xdr.SorobanAuthorizedFunction.sorobanAuthorizedFunctionTypeContractFn(
          new xdr.InvokeContractArgs({ contractAddress: new Address(JAR).toScAddress(), functionName: "tip", args: [] }),
        ),
        subInvocations: [],
      }),
    });
  it("rejects source-account credentials (the sponsor would authorise them)", () => {
    expect(hasSourceAccountAuth([entry(xdr.SorobanCredentials.sorobanCredentialsSourceAccount())])).toBe(true);
    expect(hasSourceAccountAuth([])).toBe(false);
  });
  it("limits requests per IP and recovers after the window", () => {
    const t0 = 1_000_000;
    for (let i = 0; i < 10; i++) expect(rateLimited("1.2.3.4", t0 + i)).toBe(false);
    expect(rateLimited("1.2.3.4", t0 + 20)).toBe(true);
    expect(rateLimited("5.6.7.8", t0 + 20)).toBe(false);
    expect(rateLimited("1.2.3.4", t0 + 61_000)).toBe(false);
  });
});

describe("client ip for the rate limit", () => {
  const req = { headers: { "x-forwarded-for": "9.9.9.9, 10.0.0.1" }, socket: { remoteAddress: "10.0.0.1" } } as never;
  it("uses the socket address by default and ignores X-Forwarded-For", () => {
    expect(clientIp(req, {})).toBe("10.0.0.1");
    expect(clientIp(req, { TRUST_PROXY: "0" })).toBe("10.0.0.1");
  });
  it("uses the first X-Forwarded-For hop when TRUST_PROXY=1, falling back to the socket", () => {
    expect(clientIp(req, { TRUST_PROXY: "1" })).toBe("9.9.9.9");
    expect(clientIp({ headers: {}, socket: { remoteAddress: "10.0.0.1" } } as never, { TRUST_PROXY: "1" })).toBe("10.0.0.1");
  });
});
