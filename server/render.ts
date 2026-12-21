import { fileURLToPath } from "node:url";
import { Resvg } from "@resvg/resvg-js";
import { escapeHtml, formatAmount } from "../web/src/lib/format.ts";
import type { AppConfig } from "../web/src/lib/config.ts";
import type { Creator } from "../web/src/lib/chain.ts";

/** Pure rendering helpers for the Node server (unit tested in server/render.test.ts). */

export function goalPercent(c: Pick<Creator, "goal" | "raised">): number {
  if (c.goal <= 0n) return 0;
  const p = Number((c.raised * 10000n) / c.goal) / 100;
  return Math.min(100, p);
}

export interface CardInfo {
  title: string;
  description: string;
  url: string;
  image: string;
}

export function cardInfo(publicUrl: string, handle: string, creator: Creator | null | "error", symbol: string): CardInfo {
  const url = `${publicUrl}/c/${handle}`;
  const image = `${publicUrl}/og/${handle}.png`;
  if (creator === null) {
    return { title: `@${handle} is not on X Tip Jar yet`, description: "This streamer has not registered a tip jar.", url, image };
  }
  if (creator === "error") {
    return { title: `Tip @${handle} on Stellar`, description: "Tip in USDC or XLM. No platform fee, settles in seconds.", url, image };
  }
  const goal =
    creator.goal > 0n
      ? ` Goal: ${formatAmount(creator.raised)} / ${formatAmount(creator.goal)} ${symbol} (${goalPercent(creator).toFixed(0)}%).`
      : "";
  return {
    title: `Tip @${handle} on Stellar`,
    description: `Send USDC or XLM straight to @${handle}. No platform fee, settles in seconds, shows up live on stream.${goal}`,
    url,
    image,
  };
}

export function metaTags(c: CardInfo): string {
  const e = escapeHtml;
  return [
    `<title>${e(c.title)}</title>`,
    `<meta name="description" content="${e(c.description)}" />`,
    `<meta property="og:type" content="website" />`,
    `<meta property="og:title" content="${e(c.title)}" />`,
    `<meta property="og:description" content="${e(c.description)}" />`,
    `<meta property="og:url" content="${e(c.url)}" />`,
    `<meta property="og:image" content="${e(c.image)}" />`,
    `<meta name="twitter:card" content="summary_large_image" />`,
    `<meta name="twitter:title" content="${e(c.title)}" />`,
    `<meta name="twitter:description" content="${e(c.description)}" />`,
    `<meta name="twitter:image" content="${e(c.image)}" />`,
  ].join("\n    ");
}

/** JSON inside a <script>: escape "<" so a value can never close the tag. */
export function cfgScript(cfg: AppConfig): string {
  const json = JSON.stringify(cfg).replace(/</g, "\\u003c");
  return `<script>window.__CFG__=${json}</script>`;
}

export function injectHtml(template: string, meta: string, cfg: AppConfig): string {
  if (!template.includes("<!--SERVER_META-->") || !template.includes("<!--SERVER_CFG-->")) {
    throw new Error("index.html is missing the SERVER_META / SERVER_CFG markers");
  }
  return template.replace("<!--SERVER_META-->", () => meta).replace("<!--SERVER_CFG-->", () => cfgScript(cfg));
}

export function ogSvg(handle: string, subtitle: string, percent: number): string {
  const e = escapeHtml;
  const bar = Math.round(10.4 * percent);
  return `<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="630" viewBox="0 0 1200 630">
  <defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#0f2a4f"/><stop offset="1" stop-color="#0b6f63"/></linearGradient></defs>
  <rect width="1200" height="630" fill="url(#g)"/>
  <text x="80" y="150" font-family="Lato" font-size="40" fill="#9be8d6">X Tip Jar on Stellar</text>
  <text x="80" y="300" font-family="Lato" font-size="96" font-weight="700" fill="#ffffff">Tip @${e(handle)}</text>
  <text x="80" y="380" font-family="Lato" font-size="38" fill="#d6e4ff">${e(subtitle)}</text>
  <rect x="80" y="470" width="1040" height="28" rx="14" fill="#0b1020" opacity="0.6"/>
  <rect x="80" y="470" width="${bar}" height="28" rx="14" fill="#00d4aa"/>
  <text x="80" y="560" font-family="Lato" font-size="30" fill="#9be8d6">USDC / XLM - no platform fee - settles in seconds</text>
</svg>`;
}

export const ROBOTS_TXT = "User-agent: *\nAllow: /\n";

// Bundled OFL font (server/fonts/OFL.txt) so the card renders the same on any host, with no system fonts.
const FONT_FILES = ["Lato-Regular.ttf", "Lato-Bold.ttf"].map((f) => fileURLToPath(new URL(`./fonts/${f}`, import.meta.url)));

export function ogPng(handle: string, subtitle: string, percent: number): Buffer {
  const svg = ogSvg(handle, subtitle, percent);
  const resvg = new Resvg(svg, { font: { loadSystemFonts: false, fontFiles: FONT_FILES, defaultFontFamily: "Lato" } });
  return Buffer.from(resvg.render().asPng());
}
