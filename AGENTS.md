# AGENTS.md

Tip jar for X live streamers on Stellar testnet: Soroban contract + Vite/TypeScript web app + small Node server. See README.md for the product and the honest "Status / not done" list.

## Run

```bash
npm install && npm run demo        # build + serve on http://localhost:3000
```

- Tip page: `/c/demo_streamer`; OBS overlay: `/overlay/demo_streamer` (`?replay=20000` replays recent tips).
- Defaults use the deployed testnet contract; env vars are in `.env.example` (no secrets in git). `SPONSOR_SECRET` (testnet key, keep it in your shell) turns on the passkey path.

## Check

```bash
npm run typecheck      # tsc --noEmit
npm test               # vitest: format, event parsing, server render, relay allowlist
cargo test             # contract unit tests (needs Rust + wasm32v1-none target)
npm run e2e:passkey    # needs a running server with SPONSOR_SECRET; Chrome via playwright-core
```

## Contract (Rust, `contracts/tip_jar`)

`stellar contract build` then `scripts/deploy.sh` (keys come from the Stellar CLI keystore: never write secrets into the repo).

## Rules for changes

- The Rust `Tip` event and `Creator` struct are mirrored in `web/src/lib/events.ts` and `web/src/lib/chain.ts`; change both together. The message cap (140) is in the contract and in `web/src/lib/format.ts`.
- Overlay and tip page must show an error state when RPC fails; do not swallow errors.
- `server/relay.ts` pays fees from `SPONSOR_SECRET`; keep its allowlist (`isAllowedHostFunction`) tight and tested.
- Do not use the X API. Do not read `.env` files. Do not mock the passkey or wallet paths.
