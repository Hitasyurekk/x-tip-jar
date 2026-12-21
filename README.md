# X Tip Jar

A tip jar for X (Twitter) live streamers, on Stellar testnet. Built for **Stellar Hacks: Full Orbit**.

The streamer tweets a link. It unfurls as an X card. A viewer opens it and tips in XLM or USDC with a short message. The tip pops up on the stream through an OBS browser-source overlay. No platform fee: a Soroban contract moves the tokens straight from the tipper to the streamer (the contract never holds funds) and settles in a few seconds. **The X API is not used**; everything works through links and the overlay.

## Who it is for

Streamers who go live on X and want tips without a platform taking a cut, and viewers who may not own a crypto wallet (the passkey path lets them tip with Face ID / fingerprint).

## What works (all verified, see "Evidence")

| Piece | State |
|---|---|
| Soroban contract `contracts/tip_jar` (register, tip with revenue split, goal progress, tip event) | works, 9 unit tests, deployed on testnet |
| Tip page `/c/:handle` with Stellar Wallets Kit (Freighter / Varial, xBull, Albedo, ...) | code complete and loads real contract data. **Wallet signing itself was not tested by me with a real browser wallet extension** (none available in the sandbox) |
| X card: server injects `og:*` and `twitter:card=summary_large_image` per creator, renders a PNG at `/og/:handle.png` | works (checked by fetching the HTML and PNG). **Not yet checked on x.com itself** (needs a public https URL, see below) |
| OBS overlay `/overlay/:handle`, transparent, polls Soroban RPC `getEvents` | works against the real testnet events; shows a red "Overlay offline" banner when RPC fails |
| Passkey path (smart-account-kit, OpenZeppelin smart account, WebAuthn) | works end to end on testnet, tested with Chrome's virtual authenticator (real tx below) |

## Live demo

Render URL: _not deployed yet, placeholder: `https://x-tip-jar.onrender.com`_ (replace once deployed).

Deploy on Render (free plan, Node web service) with the included `render.yaml`:

1. Render dashboard -> New -> Blueprint -> pick this GitHub repo.
2. Set `PUBLIC_URL` to the service URL (`https://<name>.onrender.com`). `USDC_ISSUER` and `TRUST_PROXY` are prefilled; `SPONSOR_SECRET` is optional (testnet key; passkey stays off without it).
3. Redeploy so `og:image` URLs use the real host.

The free tier sleeps after about 15 minutes idle, so the first request (including X's card fetch) can take 30-60 s; open the page once before tweeting.

## How to run

Requirements: Node >= 22.12. (Rust + Stellar CLI only if you want to rebuild or redeploy the contract.)

```bash
npm install && npm run demo      # builds the web app and starts the server on http://localhost:3000
```

Then open:
- Tip page: <http://localhost:3000/c/demo_streamer>
- Overlay (OBS browser source, any size, transparent): <http://localhost:3000/overlay/demo_streamer>. Add `?replay=20000` to also replay tips from roughly the last day (handy for testing).

The defaults point at the contract deployed for this entry, so no env vars are required for the basic demo. Environment variables (see `.env.example`, it holds no secrets):

| Variable | Default | Meaning |
|---|---|---|
| `PORT` | `3000` | server port |
| `PUBLIC_URL` | `http://localhost:$PORT` | absolute base URL for `og:image` / `og:url`. For X to unfurl, this must be a public https URL (tunnel such as `cloudflared tunnel --url http://localhost:3000`, or any host) |
| `STELLAR_RPC_URL` | `https://soroban-testnet.stellar.org` | Soroban RPC |
| `STELLAR_NETWORK_PASSPHRASE` | testnet | |
| `CONTRACT_ID` | the contract below | tip jar contract |
| `USDC_ISSUER` | unset | set to Circle's testnet issuer `GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5` to add USDC to the token list. Its SAC already exists on testnet. Recipient needs a USDC trustline, tipper needs USDC. A real USDC tip was made through the contract (see Evidence). Not tested through the web UI |
| `TRUST_PROXY` | unset | number of trusted proxy hops in front of the server (`1` on Render). The relay rate limit then uses the Nth entry of `X-Forwarded-For` counted from the right (proxies append, so left entries are client-supplied and ignored); with fewer entries it falls back to the socket address. Unset/`0` = socket address. **On Render the exact hop count (assumed 1) is not yet verified** |
| `SPONSOR_SECRET` | unset | testnet secret key of a funded account that pays fees for passkey wallets. Setting it turns the passkey button on. Keep it in your shell, never in git |

Other commands: `npm test` (vitest), `npm run typecheck`, `cargo test` (contract), `npm run contract:build`, `npm run e2e:passkey` (needs a running server with `SPONSOR_SECRET`, uses Chrome via playwright-core), `scripts/deploy.sh` (the exact deploy + register + tip steps).

### Registering a streamer

```bash
stellar keys generate me --network testnet --fund
stellar contract invoke --id $CONTRACT_ID --source me --network testnet -- register \
  --owner $(stellar keys address me) --handle my_x_handle --goal 100000000000 \
  --goal_token $(stellar contract id asset --asset native --network testnet) --splits '[]'
```

`handle` is the X handle, lowercase, 1-15 of `a-z 0-9 _`. `goal` is in base units (7 decimals; 0 = no goal). `--splits` is an optional list like `[{"recipient":"G...","bps":3000},{"recipient":"G...(you)","bps":7000}]`; it must sum to 10000. Each recipient gets `floor(amount*bps/10000)` and any rounding remainder goes to the creator (owner). Then share `https://YOUR_HOST/c/my_x_handle` in a tweet and add `https://YOUR_HOST/overlay/my_x_handle` as an OBS browser source.

## Evidence (Stellar testnet)

- Contract: `CBRSK3JRBJCMZPQBNVFLJMZEEHNBC3JATCFAUR4ZMNMXSZQIOSOQ3IIP` ([explorer](https://stellar.expert/explorer/testnet/contract/CBRSK3JRBJCMZPQBNVFLJMZEEHNBC3JATCFAUR4ZMNMXSZQIOSOQ3IIP))
- Default token: native XLM SAC `CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC`
- Deploy: `927c7d2c673ef0860aeb5d5fa8fadd8b69c084f0b628102313b5b374c4479eab`
- Register `demo_streamer`: `2de43ac29c7db569d6df90f87a9b753f2c9430aaa9411f586d57ef7b28e26863`
- Tip 5 XLM "gm from Stellar testnet!": `7133b46133492b014f1d48d49506378f64a7b06fa7e396d0b4619a92bf3622d5`
- Tip 12 XLM "keep streaming, legend": `903810cb8397c1e33ceb62c6f38ef0bfdf8ed9ff8ac50b9fda5cfd128d8b6266`
- Tip 2 XLM **from a passkey smart wallet** (no wallet app, fees sponsored by the relay): `94c9c388dc59431eb8ef7a063ee0ec2c9de59b777154736a3dc684bc456e214a`
- Tip 3 **USDC** (Circle testnet issuer `GBBD47IF...FLA5`, SAC `CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA`), obtained by a path payment from XLM on the testnet SDEX, paid to the streamer's USDC trustline: `5776becd1bad603ea7faaf5a15032fd4529a96d58e829fd01971813443080789` (confirmed successful on Horizon, ledger 6364015)

All links: `https://stellar.expert/explorer/testnet/tx/<hash>`.

## How it fits together

```
contracts/tip_jar    Soroban contract: register / tip / get_creator / goal_progress, emits Tip event
web/                 Vite + TypeScript, no framework
  src/pages/tip.ts      /c/:handle      wallet connect + tip
  src/pages/overlay.ts  /overlay/:handle  polls getEvents, animated alerts, error banner
  src/lib/events.ts     parses the contract's Tip event (twin of the Rust struct, keep in sync)
  src/lib/passkey.ts    smart-account-kit wallet + tip
server/              Node http server: static files, per-creator OG/twitter meta, PNG card (resvg), /api/relay
scripts/             deploy.sh, e2e-passkey.mjs
```

Event contract between Rust and overlay: topics `[Symbol("tip"), String(handle)]`, data map `{amount: i128, from: Address, message: String, token: Address}`. The overlay filters on contract id plus both topics.

Passkey flow: the viewer taps "No wallet? Use a passkey", the browser creates a WebAuthn passkey, smart-account-kit deploys an OpenZeppelin smart account controlled by it (account WASM `c514d35e...`, public testnet WebAuthn verifier `CC7EKIHQ...`), Friendbot funds it, and each tip is a call `tip(from = smart account, ...)` signed with the passkey. Fees are paid by our relay (`server/relay.ts`). It forwards only two kinds of operation: deploying that smart account WASM, and `tip` on our contract where `from` must be a contract (smart account) address and `token` must be in the configured token list. Entries with source-account credentials are refused (otherwise the sponsor, being the tx source, would authorise a tip from its own account), requests are limited to 10 per minute per IP (socket address by default; Nth-from-right `X-Forwarded-For` entry only with `TRUST_PROXY=N`; in memory, single process). This bounds what the sponsor key can be made to do: pay fees for those two operations. It can still be drained by many fee-only requests from many IPs, so use a small testnet sponsor balance.

## Status / not done

- **Not verified with a real wallet extension**: the Stellar Wallets Kit path (Freighter/Varial etc.) is implemented and typechecks, but I could not sign with a real extension in the build environment. The contract side of the same flow was verified by CLI transactions (hashes above).
- **X card partly verified**: via a cloudflared quick tunnel X showed the card title and description, but not the image, because that tunnel adds an `X-Robots-Tag: none` header (our server sends none, `/robots.txt` allows all). Image unfurl is **pending verification on the Render deployment**. The PNG now uses a bundled OFL font (Lato, `server/fonts/`), so it renders without system fonts.
- **USDC**: a real Circle testnet USDC tip succeeded through the contract (CLI, hash in Evidence), but it was not done through the web UI, and the passkey wallet is funded with XLM only.
- **Passkey path is testnet-only and unaudited**: smart-account-kit and the OpenZeppelin contracts carry an "unaudited" warning. Passkey is tied to the site origin (`localhost` in the demo); a different host creates a different wallet. Friendbot funding is testnet only. The relay has an operation/argument allowlist and a simple per-IP limit, nothing stronger.
- **Overlay** starts at the current ledger (only new tips alert). It polls every 3 s, shows alerts one at a time, and de-duplicates by event id. It does not persist across reloads, and events older than the RPC retention window (about 1 to 7 days) cannot be replayed.
- **Goal progress** counts only tips in the creator's goal token. Other tokens are paid out but not counted.
- Creator registration is CLI only (no web form), and handle ownership is not proven: whoever registers a handle first owns it on the contract (no X login, because no X API). A real product would need a verification step (for example a challenge tweet checked by hand or by oracle). Registration is permissionless, so handle squatting is possible.
- Tip messages are public on chain and shown on stream unfiltered (HTML-escaped, 140-byte cap). No moderation.
- **The deployed contract predates TTL extension.** The source now calls `extend_ttl` (about 30 days) on the creator entry in `register` and `tip`, with a unit test, but the testnet contract above was deployed before that change and was not redeployed. Its creator entry can expire if untouched for a long time on testnet. Redeploy with `scripts/deploy.sh` to get the new behaviour.
- Contract has no admin, no upgrade path and no way to change a creator's splits after registration.
- `stellar contract build` prints an "optimization error" from its wasm-opt step on this machine; the unoptimized-by-CLI wasm is already 9.7 KB (LTO, opt-level z) and is what is deployed.
