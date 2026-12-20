import { makeServer } from "../lib/chain.ts";
import { getConfig, tokenSymbol } from "../lib/config.ts";
import { escapeHtml, formatAmount, normalizeHandle, shortAddress } from "../lib/format.ts";
import { pollTips, type TipEvent } from "../lib/events.ts";

const POLL_MS = 3000;
const ALERT_MS = 7000;

/**
 * OBS browser-source overlay. Starts at the current ledger (only new tips alert).
 * Query: ?replay=<ledgers> also replays the last N ledgers (~5 s each) of tips, handy to test.
 * Any RPC failure is shown on screen (red banner) and polling keeps retrying.
 */
export async function renderOverlay(root: HTMLElement, rawHandle: string, q: URLSearchParams) {
  const cfg = getConfig();
  const handle = normalizeHandle(rawHandle);
  if (!handle) {
    root.innerHTML = `<div class="banner err">Overlay: invalid handle</div>`;
    return;
  }
  root.innerHTML = `<div id="banner" class="banner" hidden></div><div id="stack"></div>`;
  const banner = root.querySelector<HTMLElement>("#banner")!;
  const stack = root.querySelector<HTMLElement>("#stack")!;
  const server = makeServer(cfg);
  const seen = new Set<string>();
  const queue: TipEvent[] = [];
  let showing = false;

  const setError = (msg: string | null) => {
    banner.hidden = msg === null;
    banner.textContent = msg ? `Overlay offline: ${msg} (retrying)` : "";
  };

  function pump() {
    if (showing) return;
    const tip = queue.shift();
    if (!tip) return;
    showing = true;
    const el = document.createElement("div");
    el.className = "alert";
    el.innerHTML = `
      <div class="amt">${formatAmount(tip.amount)} ${escapeHtml(tokenSymbol(cfg, tip.token))}</div>
      <div class="from">${escapeHtml(shortAddress(tip.from))} tipped</div>
      ${tip.message ? `<div class="text">${escapeHtml(tip.message)}</div>` : ""}`;
    stack.append(el);
    setTimeout(() => {
      el.classList.add("out");
      setTimeout(() => {
        el.remove();
        showing = false;
        pump();
      }, 600);
    }, ALERT_MS);
  }

  let cursor: string | null = null;
  async function tick() {
    try {
      let res;
      if (cursor) {
        res = await pollTips(server, cfg.contractId, handle!, { cursor });
      } else {
        const latest = await server.getLatestLedger();
        const replay = Math.max(0, Number(q.get("replay") ?? 0) || 0);
        res = await pollTips(server, cfg.contractId, handle!, { startLedger: Math.max(1, latest.sequence - replay) });
      }
      cursor = res.cursor;
      if (res.skipped > 0) console.warn(`overlay: ${res.skipped} matching events could not be parsed`);
      for (const t of res.tips) {
        if (seen.has(t.id)) continue;
        seen.add(t.id);
        queue.push(t);
      }
      setError(null);
      pump();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  }
  await tick();
  setInterval(tick, POLL_MS);
}
