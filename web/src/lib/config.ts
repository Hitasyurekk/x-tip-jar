export interface TokenInfo {
  symbol: string;
  contract: string; // SAC contract id (C...)
}

export interface AppConfig {
  rpcUrl: string;
  networkPassphrase: string;
  contractId: string;
  tokens: TokenInfo[]; // first entry is the default and the contract's goal token
  explorerTxUrl: string; // base, hash is appended
  passkey: null | {
    accountWasmHash: string;
    webauthnVerifier: string;
    relayerUrl: string;
  };
}

declare global {
  interface Window {
    __CFG__?: AppConfig;
  }
}

export function getConfig(): AppConfig {
  if (!window.__CFG__) throw new Error("Missing window.__CFG__: open the app through the Node server (npm run demo)");
  return window.__CFG__;
}

export function tokenSymbol(cfg: AppConfig, contract: string): string {
  return cfg.tokens.find((t) => t.contract === contract)?.symbol ?? `${contract.slice(0, 4)}...`;
}
