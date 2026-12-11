# reward-proof

Incentive campaigns on Cardano where every payout can be checked. A sponsor funds a budget. An operator publishes the Merkle root of the reward split. The sponsor can veto the root during a dispute window. After the window, each user claims their reward with a proof. After the deadline, the sponsor takes back what is left. See [`PITCH.md`](PITCH.md) for the product case and [`spec/reward-proof.md`](spec/reward-proof.md) for the protocol.

## Live on preprod

| Item | Value |
|---|---|
| Campaign script address | `addr_test1wzftay3yvv7qu60uwpkm4pemgr0e2as4fvg9dckegdqhtuczh7svr` |
| Campaign policy id (= script hash) | `92be9224633c0e69fc706dba873b40df9576154b1056e2d9434175f3` |
| Settings address | `addr_test1wq2cutg8x750wpdhgsce52xh8jyjz6ngv9dautuasrhvnvc4pt5cq` |
| Settings NFT policy id | `158e2d0737a8f705b744319a28d73c89216a68615bde2f9d80eec9b3` |
| Demo campaign id (NFT name) | `f2e4532b2432cc52291ed4b06e4edf26f7e3c54787bbc607ae989c0a16c6a43c` |

Transactions of the demo campaign (100 ADA budget, two holders):

| Step | Transaction |
|---|---|
| Launch Settings | [`cf7c3632…`](https://preprod.cardanoscan.io/transaction/cf7c363278323cb935a2d1ab9cc393bcc0454037489a991b93666911d5537a2e) |
| Create campaign | [`b093cab4…`](https://preprod.cardanoscan.io/transaction/b093cab494d2685e9a39721a8dc6ce7544845ed2161d4f93008093c4444af6df) |
| Publish root | [`7104b9f8…`](https://preprod.cardanoscan.io/transaction/7104b9f8838e5ff29b11f78e03d801e3e143acd225e7c8ff25691ab1e1c7a213) |
| Claim 60 ADA (from the browser, with a CIP-30 wallet) | [`96f3d595…`](https://preprod.cardanoscan.io/transaction/96f3d595f0d73151d49ecc9a596b6ddfbe3a03eb91fecb6d187aab327f2232a6) |
| Claim 40 ADA (from the CLI) | [`edafd02f…`](https://preprod.cardanoscan.io/transaction/edafd02fcf8498ce0dd138e7da9387d9b4c34dcc971783d699cf394175cf0a0a) |

The sponsor can take back the 5 ADA reserve after the claim deadline (2026-12-14 19:34 UTC).

## Architecture

```
reward-proof/
├── Justfile                    # Task orchestration
├── on-chain/                   # Aiken: campaign validator (mint + spend)
├── off-chain/                  # MeshJS: transaction builders, Merkle tree, attribution, CLI
├── frontend/                   # Vite + TypeScript: claim, veto and refund in the browser
├── devnet/                     # Yaci DevKit: local chain for the end-to-end test
├── deployments/                # Public preprod data used by the frontend
├── blueprint/                  # CIP-57 Plutus blueprint (built from on-chain)
├── spec/                       # Protocol specification
└── PITCH.md
```

## Requirements

- [`just`](https://just.systems) and Node.js 22 or newer.
- [Aiken](https://aiken-lang.org) 1.1.24 on your `PATH` (install it with `aikup`).
- [Yaci DevKit](https://devkit.yaci.xyz) (`npm i -g @bloxbean/yaci-devkit`). Without it, `just test` skips the end-to-end test and still passes. With it, the test runs the full campaign cycle on a local chain and takes about 7 minutes.

## Quick start

```bash
just build       # Aiken blueprint, off-chain library, frontend
just test        # Aiken tests, unit tests, end-to-end test on a local devnet
just frontend    # Open the web app on http://localhost:5173
just clean
```

## Use the frontend

1. Put your Blockfrost preprod project id in `off-chain/.env` as `BLOCKFROST_PROJECT_ID`. The dev server adds it to requests, so it never reaches the browser bundle.
2. Run `just frontend`.
3. Connect a CIP-30 wallet set to preprod, with collateral enabled.
4. The page loads the campaign from `deployments/preprod.json`. Use *Verify root* to recompute the root from the attribution data and compare it with the one on chain.

## Use the CLI

Put `MNEMONIC` and `BLOCKFROST_PROJECT_ID` in `off-chain/.env.local`. Run these from `off-chain/`:

```bash
just settings-init                     # launch Settings (saves settings.json)
just create <lovelace> <disputeSec> <durationSec>
just publish leaves.json               # leaves: [{ pkh, skh, amount }]
just veto                              # sponsor only, inside the dispute window
just claim <index> leaves.json
just refund                            # sponsor only, after the deadline
just show
just pause                             # block create and publish; claims still work
just unpause
```

## Design notes

- The Merkle root is the only thing the operator publishes. Anyone can recompute it from the attribution data, so the sponsor can check it before it becomes final.
- Claims need no signature. Anyone can submit a claim, and the payment always goes to the address in the leaf.
- The bitmap in the datum stops a second claim of the same leaf.
- Settings from [contracts-library](https://github.com/input-output-hk/contracts-library) (beta) can pause campaign creation and root publication. It never blocks claims or refunds. The library is pre-release and not audited. Keep its Aiken and npm versions pinned.
- The Settings validator is precompiled in `@contracts-library/meshjs`, so it is not in `blueprint/plutus.json`.

## Network

`CARDANO_NETWORK` in [`.env`](.env) selects the network. This project uses **preprod**. The off-chain code picks its provider in this order: a local devnet (`INDEXER_URL`), then Blockfrost (`BLOCKFROST_PROJECT_ID`), then Demeter (`DEMETER_API_KEY`).
