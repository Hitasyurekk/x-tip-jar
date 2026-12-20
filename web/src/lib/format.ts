// Pure helpers shared by the web app, the overlay and the server (unit tested).

export const MAX_MESSAGE_LEN = 140; // keep equal to contracts/tip_jar MAX_MESSAGE_LEN
export const TOKEN_DECIMALS = 7; // XLM and Stellar USDC both use 7 decimals

/** "@Alice" -> "alice". Returns null when it is not a valid X handle (1..15 of a-z 0-9 _). */
export function normalizeHandle(input: string): string | null {
  const h = input.trim().replace(/^@/, "").toLowerCase();
  return /^[a-z0-9_]{1,15}$/.test(h) ? h : null;
}

/** Decimal string -> base units. Throws on malformed input or too many decimals. */
export function parseAmount(text: string, decimals = TOKEN_DECIMALS): bigint {
  const t = text.trim();
  if (!/^\d+(\.\d+)?$/.test(t)) throw new Error("Enter a number like 1.5");
  const [whole, frac = ""] = t.split(".");
  if (frac.length > decimals) throw new Error(`At most ${decimals} decimal places`);
  return BigInt(whole) * 10n ** BigInt(decimals) + BigInt(frac.padEnd(decimals, "0") || "0");
}

/** Base units -> trimmed decimal string, e.g. 12500000n -> "1.25". */
export function formatAmount(amount: bigint, decimals = TOKEN_DECIMALS): string {
  const base = 10n ** BigInt(decimals);
  const whole = amount / base;
  const frac = (amount % base).toString().padStart(decimals, "0").replace(/0+$/, "");
  return frac ? `${whole}.${frac}` : whole.toString();
}

export function shortAddress(a: string): string {
  return a.length > 12 ? `${a.slice(0, 5)}...${a.slice(-4)}` : a;
}

export function escapeHtml(s: string): string {
  return s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
}

/** Byte length in UTF-8: the contract caps message length in bytes, not characters. */
export function utf8Length(s: string): number {
  return new TextEncoder().encode(s).length;
}
