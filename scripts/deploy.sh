#!/usr/bin/env bash
# Reproduces the testnet deployment. Keys live in the Stellar CLI keystore, never in the repo.
set -euo pipefail
NET=testnet
stellar keys generate tipjar-deployer --network $NET --fund   # once
stellar keys generate tipjar-tipper   --network $NET --fund   # once, a demo tipper
stellar contract build
stellar contract deploy --wasm target/wasm32v1-none/release/tip_jar.wasm --source tipjar-deployer --network $NET --alias tip_jar
ID=$(stellar contract id alias show tip_jar --network $NET 2>/dev/null || true)
XLM=$(stellar contract id asset --asset native --network $NET)
OWNER=$(stellar keys address tipjar-deployer)
TIPPER=$(stellar keys address tipjar-tipper)
# register: goal 10000 XLM (7 decimals), no split => 100% to the owner
stellar contract invoke --id "$ID" --source tipjar-deployer --network $NET -- register \
  --owner "$OWNER" --handle demo_streamer --goal 100000000000 --goal_token "$XLM" --splits '[]'
# tip 5 XLM with a message
stellar contract invoke --id "$ID" --source tipjar-tipper --network $NET -- tip \
  --from "$TIPPER" --handle demo_streamer --token "$XLM" --amount 50000000 --message '"gm from Stellar testnet!"'
