import type { AppConfig } from "./config.ts";
import type { Payer } from "./wallet.ts";

/** Placeholder until the passkey path is built. Throws so nothing can pretend to work. */
export async function connectPasskey(_cfg: AppConfig): Promise<Payer> {
  throw new Error("Passkey wallets are not implemented yet");
}
