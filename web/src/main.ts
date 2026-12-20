import "./styles.css";
import { renderHome } from "./pages/home.ts";
import { renderTip } from "./pages/tip.ts";
import { renderOverlay } from "./pages/overlay.ts";
import { escapeHtml } from "./lib/format.ts";

const app = document.getElementById("app")!;
const path = location.pathname;

function fail(e: unknown) {
  console.error(e);
  app.innerHTML = `<main class="card"><h1>Something broke</h1><p class="err">${escapeHtml(e instanceof Error ? e.message : String(e))}</p></main>`;
}

try {
  const tip = path.match(/^\/c\/([^/]+)\/?$/);
  const overlay = path.match(/^\/overlay\/([^/]+)\/?$/);
  if (tip) {
    await renderTip(app, decodeURIComponent(tip[1]));
  } else if (overlay) {
    document.body.classList.add("overlay");
    await renderOverlay(app, decodeURIComponent(overlay[1]), new URLSearchParams(location.search));
  } else {
    renderHome(app);
  }
} catch (e) {
  fail(e);
}
