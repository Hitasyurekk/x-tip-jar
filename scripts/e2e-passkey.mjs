// End-to-end check of the passkey path against a RUNNING server (npm run demo with PASSKEY_* + SPONSOR_SECRET set).
// Uses Chrome's virtual WebAuthn authenticator, so no real device is needed.
//   BASE_URL=http://localhost:3000 HANDLE=demo_streamer node scripts/e2e-passkey.mjs
import { chromium } from "playwright-core";

const base = process.env.BASE_URL ?? "http://localhost:3000";
const handle = process.env.HANDLE ?? "demo_streamer";
const browser = await chromium.launch({ channel: "chrome", headless: true });
const page = await browser.newPage();
page.on("console", (m) => m.type() === "error" && console.log("[browser error]", m.text()));
const cdp = await page.context().newCDPSession(page);
await cdp.send("WebAuthn.enable");
await cdp.send("WebAuthn.addVirtualAuthenticator", {
  options: { protocol: "ctap2", transport: "internal", hasResidentKey: true, hasUserVerification: true, isUserVerified: true, automaticPresenceSimulation: true },
});

await page.goto(`${base}/c/${handle}`);
await page.getByRole("button", { name: /passkey/i }).click();
await page.waitForFunction(() => document.querySelector("#who")?.textContent?.includes("passkey"), null, { timeout: 180_000 });
console.log("connected:", await page.locator("#who").textContent());

await page.fill("#amount", "2");
await page.fill("#msg", "tipped with a passkey, no wallet app");
await page.getByRole("button", { name: "Send tip" }).click();
await page.waitForSelector("#status.ok, #status.err", { timeout: 180_000 });
const cls = await page.locator("#status").getAttribute("class");
const text = await page.locator("#status").innerText();
const href = await page.locator("#status a").getAttribute("href").catch(() => null);
console.log(cls === "ok" ? "TIP OK" : "TIP FAILED", text, href ?? "");
await browser.close();
process.exit(cls === "ok" ? 0 : 1);
