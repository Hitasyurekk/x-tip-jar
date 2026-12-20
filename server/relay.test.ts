import { describe, expect, it } from "vitest";
import { Address, Contract, Keypair, nativeToScVal, Operation, xdr } from "@stellar/stellar-sdk";
import { isAllowedHostFunction } from "./relay.ts";
import type { AppConfig } from "../web/src/lib/config.ts";

const JAR = Address.contract(new Uint8Array(32).fill(1)).toString();
const OTHER = Address.contract(new Uint8Array(32).fill(2)).toString();
const WASM = "ab".repeat(32);
const cfg: AppConfig = {
  rpcUrl: "r",
  networkPassphrase: "Test SDF Network ; September 2015",
  contractId: JAR,
  tokens: [],
  explorerTxUrl: "",
  passkey: { accountWasmHash: WASM, webauthnVerifier: OTHER, relayerUrl: "u" },
};

function call(contractId: string, fn: string): xdr.HostFunction {
  const op = new Contract(contractId).call(fn, nativeToScVal(1, { type: "u32" }));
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
