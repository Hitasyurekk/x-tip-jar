import { getConfig } from "../lib/config.ts";
import { escapeHtml, normalizeHandle } from "../lib/format.ts";

export function renderHome(root: HTMLElement) {
  const cfg = getConfig();
  root.innerHTML = `
    <main class="card">
      <h1>X Tip Jar</h1>
      <p class="muted">Tip your favourite X live streamer in USDC or XLM on Stellar testnet. No platform fee, settles in seconds, shows up on stream.</p>
      <label>Streamer handle
        <input id="h" placeholder="@demo_streamer" autocomplete="off" />
      </label>
      <p id="out" class="muted"></p>
      <p class="muted small">Contract <code>${escapeHtml(cfg.contractId)}</code></p>
      <p class="muted small">Streamers register once with the contract (see README), then share their <code>/c/handle</code> link in a tweet and add <code>/overlay/handle</code> as an OBS browser source.</p>
    </main>`;
  const input = root.querySelector<HTMLInputElement>("#h")!;
  const out = root.querySelector<HTMLElement>("#out")!;
  input.addEventListener("input", () => {
    const h = normalizeHandle(input.value);
    if (!input.value.trim()) out.textContent = "";
    else if (!h) out.textContent = "Handles are 1-15 letters, digits or underscores.";
    else {
      const base = location.origin;
      out.innerHTML = `Tip page: <a href="/c/${h}">${base}/c/${h}</a><br/>OBS overlay: <a href="/overlay/${h}">${base}/overlay/${h}</a>`;
    }
  });
}
