import { contract, Operation, rpc, xdr } from "@stellar/stellar-sdk";
import { IndexedDBStorage, SmartAccountKit } from "smart-account-kit";
import { buildTipOp } from "./chain.ts";
import type { AppConfig } from "./config.ts";
import type { Payer } from "./wallet.ts";

/**
 * Passkey path: a WebAuthn passkey controls an OpenZeppelin smart account (contract wallet)
 * created through smart-account-kit. Fees are sponsored by our own relay (server/relay.ts),
 * so a viewer without any wallet app can tip. The smart account is the `from` of `tip`.
 */
export async function connectPasskey(cfg: AppConfig): Promise<Payer> {
  if (!cfg.passkey) throw new Error("Passkey wallets are not configured on this server");
  const kit = new SmartAccountKit({
    rpcUrl: cfg.rpcUrl,
    networkPassphrase: cfg.networkPassphrase,
    accountWasmHash: cfg.passkey.accountWasmHash,
    webauthnVerifierAddress: cfg.passkey.webauthnVerifier,
    relayerUrl: cfg.passkey.relayerUrl,
    storage: new IndexedDBStorage(),
    rpName: "X Tip Jar",
  });

  let contractId: string;
  const restored = await kit.connectWallet();
  if (restored) {
    contractId = restored.contractId;
  } else {
    // Prompts the browser/OS passkey UI, deploys the smart account (fee paid by our relay)
    const created = await kit.createWallet("X Tip Jar", "tip-jar viewer", { autoSubmit: true });
    contractId = created.contractId;
    // Testnet only: give the new wallet some XLM from Friendbot
    const funded = await kit.fundWallet(cfg.tokens[0].contract);
    if (!funded.success) throw new Error(`Wallet created (${contractId}) but funding failed: ${funded.error.message}`);
  }

  return {
    kind: "passkey",
    address: contractId,
    async tip(a) {
      const op = buildTipOp(cfg, { from: contractId, ...a });
      const body = op.body;
      if (body.type !== "invokeHostFunction") throw new Error("unexpected operation");
      const func = body.invokeHostFunctionOp.hostFunction;
      // Same model the kit uses for token transfers: a direct call authorised by the smart account.
      const tx = await contract.AssembledTransaction.buildWithOp(Operation.invokeHostFunction({ func, auth: [] }), {
        contractId: cfg.contractId,
        networkPassphrase: cfg.networkPassphrase,
        rpcUrl: cfg.rpcUrl,
        method: "tip",
        parseResultXdr: (v: xdr.ScVal) => v,
      });
      if (tx.simulation && rpc.Api.isSimulationError(tx.simulation)) throw new Error(`Tip would fail: ${tx.simulation.error}`);
      const res = await kit.signAndSubmit(tx);
      if (!res.success) throw new Error(res.error.message);
      return res.hash;
    },
  };
}
