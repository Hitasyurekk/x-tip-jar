import { makeServer, readCreator, type Creator } from "../lib/chain.ts";
import { getConfig, tokenSymbol, type AppConfig } from "../lib/config.ts";
import { escapeHtml, formatAmount, MAX_MESSAGE_LEN, normalizeHandle, parseAmount, shortAddress, utf8Length } from "../lib/format.ts";
import { connectWallet, type Payer } from "../lib/wallet.ts";

export async function renderTip(root: HTMLElement, rawHandle: string) {
  const cfg = getConfig();
  const handle = normalizeHandle(rawHandle);
  if (!handle) {
    root.innerHTML = `<main class="card"><h1>Invalid handle</h1><p class="err">Handles are 1-15 letters, digits or underscores.</p></main>`;
    return;
  }
  root.innerHTML = `<main class="card"><p class="muted">Loading @${handle}...</p></main>`;
  const server = makeServer(cfg);
  let creator: Creator | null;
  try {
    creator = await readCreator(cfg, server, handle);
  } catch (e) {
    root.innerHTML = `<main class="card"><h1>Cannot reach Stellar RPC</h1><p class="err">${escapeHtml(String(e instanceof Error ? e.message : e))}</p></main>`;
    return;
  }
  if (!creator) {
    root.innerHTML = `<main class="card"><h1>@${handle} is not registered</h1><p class="muted">This streamer has not registered on the tip jar contract yet.</p></main>`;
    return;
  }
  draw(root, cfg, handle, creator);
}

function goalHtml(cfg: AppConfig, c: Creator): string {
  if (c.goal <= 0n) return "";
  const pct = Number((c.raised * 10000n) / c.goal) / 100;
  const sym = tokenSymbol(cfg, c.goal_token);
  return `<div class="goal"><div class="bar"><i style="width:${Math.min(100, pct)}%"></i></div>
    <p class="muted small">${formatAmount(c.raised)} / ${formatAmount(c.goal)} ${escapeHtml(sym)} (${pct.toFixed(1)}%) - ${c.tip_count} tips</p></div>`;
}

function draw(root: HTMLElement, cfg: AppConfig, handle: string, creator: Creator) {
  let payer: Payer | null = null;
  root.innerHTML = `
    <main class="card">
      <h1>Tip @${handle}</h1>
      ${goalHtml(cfg, creator)}
      <div id="who" class="muted small"></div>
      <div id="connect" class="row"></div>
      <label>Token
        <select id="token">${cfg.tokens.map((t) => `<option value="${t.contract}">${escapeHtml(t.symbol)}</option>`).join("")}</select>
      </label>
      <label>Amount
        <input id="amount" inputmode="decimal" value="1" />
      </label>
      <label>Message <span class="muted small" id="count">0/${MAX_MESSAGE_LEN}</span>
        <textarea id="msg" rows="2" placeholder="Shown on stream"></textarea>
      </label>
      <button id="send" disabled>Connect a wallet to tip</button>
      <p id="status" role="status"></p>
      <p class="muted small">Funds go straight from you to the streamer on Stellar testnet. No platform fee.</p>
    </main>`;
  const $ = <T extends HTMLElement>(s: string) => root.querySelector<T>(s)!;
  const status = $("#status");
  const send = $<HTMLButtonElement>("#send");
  const msg = $<HTMLTextAreaElement>("#msg");
  const setStatus = (html: string, cls = "") => {
    status.className = cls;
    status.innerHTML = html;
  };
  const setPayer = (p: Payer) => {
    payer = p;
    $("#who").textContent = `Paying as ${shortAddress(p.address)} (${p.kind})`;
    send.disabled = false;
    send.textContent = "Send tip";
  };

  const connectBtn = document.createElement("button");
  connectBtn.className = "secondary";
  connectBtn.textContent = "Connect wallet (Freighter, xBull, ...)";
  connectBtn.onclick = async () => {
    try {
      setStatus("");
      setPayer(await connectWallet(cfg));
    } catch (e) {
      setStatus(escapeHtml(e instanceof Error ? e.message : String(e)), "err");
    }
  };
  $("#connect").append(connectBtn);

  if (cfg.passkey) {
    const pk = document.createElement("button");
    pk.className = "secondary";
    pk.textContent = "No wallet? Use a passkey";
    pk.onclick = async () => {
      pk.disabled = true;
      try {
        setStatus("Creating or opening your passkey wallet...");
        const { connectPasskey } = await import("../lib/passkey.ts");
        setPayer(await connectPasskey(cfg));
        setStatus("");
      } catch (e) {
        setStatus(escapeHtml(e instanceof Error ? e.message : String(e)), "err");
      } finally {
        pk.disabled = false;
      }
    };
    $("#connect").append(pk);
  }

  msg.addEventListener("input", () => {
    const n = utf8Length(msg.value);
    const c = $("#count");
    c.textContent = `${n}/${MAX_MESSAGE_LEN}`;
    c.className = n > MAX_MESSAGE_LEN ? "err small" : "muted small";
  });

  send.onclick = async () => {
    if (!payer) return;
    let amount: bigint;
    try {
      amount = parseAmount($<HTMLInputElement>("#amount").value);
      if (amount <= 0n) throw new Error("Amount must be greater than zero");
      if (utf8Length(msg.value) > MAX_MESSAGE_LEN) throw new Error(`Message is over ${MAX_MESSAGE_LEN} bytes`);
    } catch (e) {
      setStatus(escapeHtml((e as Error).message), "err");
      return;
    }
    send.disabled = true;
    setStatus("Waiting for signature and confirmation...");
    try {
      const hash = await payer.tip({ handle, token: $<HTMLSelectElement>("#token").value, amount, message: msg.value });
      setStatus(`Tip sent. <a target="_blank" rel="noopener" href="${cfg.explorerTxUrl}${hash}">View transaction</a>`, "ok");
    } catch (e) {
      setStatus(escapeHtml(e instanceof Error ? e.message : String(e)), "err");
    } finally {
      send.disabled = false;
    }
  };
}
