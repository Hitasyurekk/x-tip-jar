import { StellarWalletsKit } from "@creit.tech/stellar-wallets-kit/sdk";
import { defaultModules } from "@creit.tech/stellar-wallets-kit/modules/utils";
import { Networks } from "@creit.tech/stellar-wallets-kit/types";
import { TransactionBuilder } from "@stellar/stellar-sdk";
import { buildTipTx, makeServer, submitAndWait } from "./chain.ts";
import type { AppConfig } from "./config.ts";

export interface TipArgs {
  handle: string;
  token: string;
  amount: bigint;
  message: string;
}

/** Something that can pay a tip: a classic wallet (Freighter/Varial/xBull/...) or a passkey smart account. */
export interface Payer {
  kind: "wallet" | "passkey";
  address: string;
  /** Returns the transaction hash once the tip is confirmed on chain. Throws otherwise. */
  tip(args: TipArgs): Promise<string>;
}

let inited = false;
function init(cfg: AppConfig) {
  if (inited) return;
  StellarWalletsKit.init({
    modules: defaultModules(),
    network: cfg.networkPassphrase === Networks.TESTNET ? Networks.TESTNET : (cfg.networkPassphrase as Networks),
  });
  inited = true;
}

/** Opens the Stellar Wallets Kit modal and returns a payer for the chosen wallet. */
export async function connectWallet(cfg: AppConfig): Promise<Payer> {
  init(cfg);
  const { address } = await StellarWalletsKit.authModal();
  const server = makeServer(cfg);
  return {
    kind: "wallet",
    address,
    async tip(a) {
      const account = await server.getAccount(address);
      const tx = buildTipTx(cfg, account, { from: address, ...a });
      const prepared = await server.prepareTransaction(tx); // simulates; throws with the contract error on failure
      const { signedTxXdr } = await StellarWalletsKit.signTransaction(prepared.toXDR(), {
        networkPassphrase: cfg.networkPassphrase,
        address,
      });
      return submitAndWait(server, TransactionBuilder.fromXDR(signedTxXdr, cfg.networkPassphrase));
    },
  };
}
