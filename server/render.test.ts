import { describe, expect, it } from "vitest";
import { cardInfo, cfgScript, goalPercent, injectHtml, metaTags, ogPng, ogSvg, ROBOTS_TXT } from "./render.ts";
import type { AppConfig } from "../web/src/lib/config.ts";
import type { Creator } from "../web/src/lib/chain.ts";

const cfg: AppConfig = { rpcUrl: "r", networkPassphrase: "n", contractId: "C", tokens: [], explorerTxUrl: "", passkey: null };
const creator = { goal: 1000n, raised: 250n } as Creator;

describe("server render", () => {
  it("emits a summary_large_image card with escaped values", () => {
    const tags = metaTags(cardInfo("https://x.test", "al<ice", creator, "XLM"));
    expect(tags).toContain('name="twitter:card" content="summary_large_image"');
    expect(tags).toContain("al&lt;ice");
    expect(tags).not.toContain("al<ice");
    expect(tags).toContain('content="https://x.test/og/al&lt;ice.png"');
  });
  it("handles unregistered and rpc-error creators without crashing", () => {
    expect(cardInfo("u", "bob", null, "XLM").title).toContain("not on X Tip Jar");
    expect(cardInfo("u", "bob", "error", "XLM").title).toBe("Tip @bob on Stellar");
  });
  it("computes goal percent and caps at 100", () => {
    expect(goalPercent(creator)).toBe(25);
    expect(goalPercent({ goal: 10n, raised: 99n })).toBe(100);
    expect(goalPercent({ goal: 0n, raised: 5n })).toBe(0);
  });
  it("injects config safely and refuses a template without markers", () => {
    const html = injectHtml("<head><!--SERVER_META--><!--SERVER_CFG--></head>", "<title>t</title>", { ...cfg, contractId: "</script>" });
    expect(html).toContain("<title>t</title>");
    expect(html).not.toContain("</script>\"");
    expect(cfgScript(cfg)).toContain("window.__CFG__=");
    expect(() => injectHtml("<head></head>", "", cfg)).toThrow();
  });
  it("escapes handle in the og svg", () => {
    expect(ogSvg("<b>", "s", 50)).not.toContain("<b>");
  });
  it("renders a PNG with the bundled font and no system fonts", () => {
    const a = ogPng("alice", "Goal 1 / 10 XLM", 10);
    expect([...a.subarray(0, 8)]).toEqual([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    expect(a.length).toBeGreaterThan(5000);
    expect(ogPng("bob_the_streamer", "Goal 1 / 10 XLM", 10).equals(a)).toBe(false); // text is actually drawn
  });
  it("allows all crawlers in robots.txt", () => {
    expect(ROBOTS_TXT).toContain("User-agent: *");
    expect(ROBOTS_TXT).toContain("Allow: /");
    expect(ROBOTS_TXT).not.toContain("Disallow: /");
  });
});
