import { describe, expect, it } from "vitest";
import { nativeToScVal, xdr, Address, Keypair, rpc } from "@stellar/stellar-sdk";
import { formatAmount, normalizeHandle, parseAmount, utf8Length } from "./format.ts";
import { parseTipEvent, tipFilter } from "./events.ts";
import { buildTokens } from "./chain.ts";

describe("format", () => {
  it("normalizes handles", () => {
    expect(normalizeHandle("@Alice_1")).toBe("alice_1");
    expect(normalizeHandle("")).toBeNull();
    expect(normalizeHandle("has space")).toBeNull();
    expect(normalizeHandle("sixteen_chars_xxx")).toBeNull();
  });
  it("round-trips amounts", () => {
    expect(parseAmount("1.5")).toBe(15000000n);
    expect(formatAmount(15000000n)).toBe("1.5");
    expect(formatAmount(50000000n)).toBe("5");
    expect(formatAmount(1n)).toBe("0.0000001");
    expect(() => parseAmount("1.12345678")).toThrow();
    expect(() => parseAmount("abc")).toThrow();
    expect(() => parseAmount("-1")).toThrow();
  });
  it("counts utf8 bytes like the contract", () => {
    expect(utf8Length("abc")).toBe(3);
    expect(utf8Length("ç")).toBe(2);
  });
});

describe("tip event twin of the contract", () => {
  const from = Keypair.random().publicKey();
  const token = buildTokens("Test SDF Network ; September 2015")[0].contract;
  // Same shape the contract emits: topics [Symbol tip, String handle], data map (sorted keys).
  const topic = [xdr.ScVal.scvSymbol("tip"), xdr.ScVal.scvString("alice")];
  const value = nativeToScVal(
    { amount: 250n, from: new Address(from), message: "gm", token: new Address(token) },
    { type: { amount: ["symbol", "i128"], from: ["symbol", null], message: ["symbol", "string"], token: ["symbol", null] } },
  );
  const ev = { id: "1-1", ledger: 5, ledgerClosedAt: "t", txHash: "abc", topic, value } as unknown as rpc.Api.EventResponse;

  it("parses a well-formed event", () => {
    expect(parseTipEvent(ev)).toMatchObject({ handle: "alice", from, amount: 250n, token, message: "gm", txHash: "abc" });
  });
  it("rejects events with a missing field or other topic", () => {
    const bad = { ...ev, value: nativeToScVal({ amount: 1n }, { type: { amount: ["symbol", "i128"] } }) };
    expect(parseTipEvent(bad as never)).toBeNull();
    expect(parseTipEvent({ ...ev, topic: [xdr.ScVal.scvSymbol("other"), topic[1]] } as never)).toBeNull();
  });
  it("filters on contract id and both topics", () => {
    const f = tipFilter("CABC", "alice");
    expect(f.contractIds).toEqual(["CABC"]);
    expect(f.topics![0]).toHaveLength(2);
  });
});
