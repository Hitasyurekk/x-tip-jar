import { Account, Address, Asset, BASE_FEE, Contract, nativeToScVal, rpc, scValToNative, StrKey, TransactionBuilder } from "@stellar/stellar-sdk";
import type { Transaction, FeeBumpTransaction } from "@stellar/stellar-sdk";
import type { AppConfig, TokenInfo } from "./config.ts";

/** Mirror of contract type `Creator` (field names must match contracts/tip_jar). */
export interface Creator {
  owner: string;
  handle: string;
  goal: bigint;
  goal_token: string;
  splits: { recipient: string; bps: number }[];
  raised: bigint;
  tip_count: number;
}

export function makeServer(cfg: Pick<AppConfig, "rpcUrl">): rpc.Server {
  return new rpc.Server(cfg.rpcUrl, { allowHttp: cfg.rpcUrl.startsWith("http://") });
}

/** Native XLM always; Circle testnet USDC when an issuer is configured. */
export function buildTokens(networkPassphrase: string, usdcIssuer?: string): TokenInfo[] {
  const tokens: TokenInfo[] = [{ symbol: "XLM", contract: Asset.native().contractId(networkPassphrase) }];
  if (usdcIssuer) tokens.push({ symbol: "USDC", contract: new Asset("USDC", usdcIssuer).contractId(networkPassphrase) });
  return tokens;
}

// Simulation does not need the source account to exist, so a throwaway account works for reads.
const READ_SOURCE = StrKey.encodeEd25519PublicKey(new Uint8Array(32));

/** Returns null when the handle is not registered; throws on any other failure. */
export async function readCreator(cfg: AppConfig, server: rpc.Server, handle: string): Promise<Creator | null> {
  const tx = new TransactionBuilder(new Account(READ_SOURCE, "0"), { fee: BASE_FEE, networkPassphrase: cfg.networkPassphrase })
    .addOperation(new Contract(cfg.contractId).call("get_creator", nativeToScVal(handle, { type: "string" })))
    .setTimeout(30)
    .build();
  const sim = await server.simulateTransaction(tx);
  if (rpc.Api.isSimulationError(sim)) {
    // Contract error #2 = UnknownHandle (Error enum in the contract)
    if (/Error\(Contract, #2\)/.test(sim.error)) return null;
    throw new Error(`get_creator failed: ${sim.error}`);
  }
  if (!sim.result) throw new Error("get_creator returned no value");
  return scValToNative(sim.result.retval) as Creator;
}

export function buildTipOp(cfg: AppConfig, a: { from: string; handle: string; token: string; amount: bigint; message: string }) {
  return new Contract(cfg.contractId).call(
    "tip",
    new Address(a.from).toScVal(),
    nativeToScVal(a.handle, { type: "string" }),
    new Address(a.token).toScVal(),
    nativeToScVal(a.amount, { type: "i128" }),
    nativeToScVal(a.message, { type: "string" }),
  );
}

export function buildTipTx(cfg: AppConfig, source: Account, a: Parameters<typeof buildTipOp>[1]) {
  return new TransactionBuilder(source, { fee: BASE_FEE, networkPassphrase: cfg.networkPassphrase })
    .addOperation(buildTipOp(cfg, a))
    .setTimeout(60)
    .build();
}

/** Submit a signed tx and wait for the final status. Throws unless it SUCCEEDED. */
export async function submitAndWait(server: rpc.Server, signed: Transaction | FeeBumpTransaction): Promise<string> {
  const sent = await server.sendTransaction(signed);
  if (sent.status === "ERROR" || sent.status === "TRY_AGAIN_LATER") {
    throw new Error(`Network rejected the transaction (${sent.status})`);
  }
  const final = await server.pollTransaction(sent.hash, { attempts: 30, sleepStrategy: () => 1000 });
  if (final.status !== rpc.Api.GetTransactionStatus.SUCCESS) {
    throw new Error(`Transaction ${final.status}: ${sent.hash}`);
  }
  return sent.hash;
}
