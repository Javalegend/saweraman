# SawerAman 🪙

**Tip a creator. Money releases only when the work is delivered.**

Built for **Stellar Hacks: Full Orbit** (Dec 2026).

Indonesian fans *sawer* (tip) livestreamers and request videos, songs and
shout-outs — but today payment goes first and delivery is just a promise.
SawerAman locks the tip in a **Soroban escrow contract on Stellar**:

1. **Fan creates a tip** — amount, the SHA-256 hash of a delivery code, and a
   deadline. The XLM locks in the contract, not with a custodian.
2. **Creator delivers and claims** by revealing the delivery code (hash
   preimage), **or a verifying agent attests** the requested post is live and
   releases the funds (`agent_release`) — the agent-payments pattern Stellar
   shipped in 2026.
3. **No delivery by the deadline → the fan refunds** in one transaction.

## Live on Stellar testnet

| | |
|---|---|
| Escrow contract | `CAV5725DUUUNFSKH6UTCYVEFKMQ6KGO26LQVTC2HXDNJNFAQBIQKAMS3` |
| Token | native XLM SAC `CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC` |
| Deploy tx | `bc5801122d94f32df3fc892fdfa506c739f17083c821b3dc120606d15c88dec6` |
| Create tip (25 XLM) | `6bc68e034cfe3b826fe286a8effce0301ff631b222625fedb8dc6f4a837cfc14` |
| Claim by proof | `ae314cc75201499aaaa4adfb706ae3c2bccf421477db187aebd297617cb8768e` |
| Agent release (10 XLM) | `e2423e4adb14ffa8731c39a94b90de16dca64f64bfc553bb6816c51770d29802` |
| Refund after deadline | `e57f37d680c770002f0ca0a8cafa7eaf329842e1b1007218049eb48f417abfea` |

All three release paths were exercised end-to-end on testnet on 23 Dec 2026;
the creator balance moved 10,000 → 10,024.999 (claim) → 10,034.999 XLM
(agent release), and the expired tip refunded to the fan.

## How to run

```bash
npm install
# build the contract (Rust + wasm32 target)
cd contracts/escrow && cargo build --release --target wasm32-unknown-unknown && cd ../..
# deploy a fresh escrow to testnet and run the full tip lifecycle
node scripts/demo.mjs
# prove the refund path (short-TTL tip, wait, refund)
node scripts/refund-proof.mjs
# view the landing page (reads live tip count from testnet RPC)
npx serve app
```

Demo keys are generated on first run into `~/.saweraman/keys.json` (mode 600,
outside the repo) and funded by Friendbot. **Testnet only** — no real funds.

## Contract API (`contracts/escrow/src/lib.rs`)

- `init(agent, token)` — set verifying agent + escrow token (XLM SAC)
- `create_tip(sender, creator, amount, proof_hash, ttl_secs) -> id`
- `claim(id, proof)` — creator reveals preimage, funds release
- `agent_release(id)` — agent attests delivery, funds release
- `refund(id)` — fan reclaims after deadline
- `get_tip(id)`, `count()` — views

## Honest status

Working: contract, all three release paths on testnet, landing page with live
on-chain count. Not yet: wallet-connect UI for fans/creators (Freighter),
mainnet deployment, fiat on-ramp. The demo scripts drive the same contract
calls the UI will make.

## Who it's for

Indonesia's creator economy runs on tips and paid requests with zero buyer
protection. Stellar's fast, near-free settlement makes even a Rp10.000 tip
economical to escrow — something card rails and custodial platforms can't do
at this size.

MIT licensed.
