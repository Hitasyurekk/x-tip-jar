import { rpc, xdr, scValToNative } from "@stellar/stellar-sdk";

/**
 * TWIN of the contract event `Tip` in contracts/tip_jar/src/lib.rs:
 *   topics = [Symbol("tip"), String(handle)]
 *   data   = Map { amount: i128, from: Address, message: String, token: Address }
 * Keep field names in sync with the contract.
 */
export interface TipEvent {
  id: string;
  handle: string;
  from: string;
  amount: bigint;
  token: string;
  message: string;
  txHash: string;
  ledger: number;
  closedAt: string;
}

export function parseTipEvent(ev: rpc.Api.EventResponse): TipEvent | null {
  try {
    const topics = ev.topic.map((t) => scValToNative(t));
    if (topics[0] !== "tip" || typeof topics[1] !== "string") return null;
    const d = scValToNative(ev.value) as Record<string, unknown>;
    if (typeof d.amount !== "bigint" || typeof d.from !== "string" || typeof d.token !== "string" || typeof d.message !== "string") {
      return null;
    }
    return {
      id: ev.id,
      handle: topics[1],
      from: d.from,
      amount: d.amount,
      token: d.token,
      message: d.message,
      txHash: ev.txHash,
      ledger: ev.ledger,
      closedAt: ev.ledgerClosedAt,
    };
  } catch {
    return null;
  }
}

export function tipFilter(contractId: string, handle: string): rpc.Api.EventFilter {
  return {
    type: "contract",
    contractIds: [contractId],
    topics: [[xdr.ScVal.scvSymbol("tip").toXDR("base64"), xdr.ScVal.scvString(handle).toXDR("base64")]],
  };
}

export interface PollResult {
  tips: TipEvent[];
  cursor: string;
  latestLedger: number;
  skipped: number; // events that matched the filter but could not be parsed
}

/**
 * One poll step. Pass `startLedger` for the first call and the returned `cursor` afterwards.
 * Throws on RPC errors so the caller can show an error state (never swallow).
 */
export async function pollTips(
  server: rpc.Server,
  contractId: string,
  handle: string,
  from: { startLedger: number } | { cursor: string },
): Promise<PollResult> {
  const res = await server.getEvents({
    filters: [tipFilter(contractId, handle)],
    limit: 100,
    ...from,
  } as rpc.Api.GetEventsRequest);
  const tips: TipEvent[] = [];
  let skipped = 0;
  for (const ev of res.events) {
    const t = parseTipEvent(ev);
    if (t && t.handle === handle) tips.push(t);
    else skipped++;
  }
  return { tips, cursor: res.cursor, latestLedger: res.latestLedger, skipped };
}
