# reward-proof

Incentive campaigns on Cardano where every payout can be checked. A sponsor funds a budget. An operator publishes the Merkle root of the reward split. The sponsor can veto the root during a dispute window. After the window, each user claims their reward with a proof. After the deadline, the sponsor takes back what is left. See [`PITCH.md`](PITCH.md) for the product case and [`spec/reward-proof.md`](spec/reward-proof.md) for the protocol.

## Live on preprod

| Item | Value |
|---|---|
| Campaign script address | `addr_test1wzftay3yvv7qu60uwpkm4pemgr0e2as4fvg9dckegdqhtuczh7svr` |
| Campaign policy id (= script hash) | `92be9224633c0e69fc706dba873b40df9576154b1056e2d9434175f3` |
| Settings address | `addr_test1wq2cutg8x750wpdhgsce52xh8jyjz6ngv9dautuasrhvnvc4pt5cq` |
| Settings NFT policy id | `158e2d0737a8f705b744319a28d73c89216a68615bde2f9d80eec9b3` |
| Demo campaign id (NFT name) | `038c317a44b5c04ce7b69c8c48be5f6ca4060922dc0e7f479b9b736476c2a97f` |
| Demo LP token (unit) | `66e79db2f7348df706229a3d033c8eb06992ecd9c2919b7539dcbef34c5044454d4f` |

The reward split comes from the chain. Anyone can read the mint and burn history of the LP token from Blockfrost and recompute the root. The *Verify root* button in the frontend does exactly that.

| Step | Transaction |
|---|---|
| Launch Settings | [`cf7c3632…`](https://preprod.cardanoscan.io/transaction/cf7c363278323cb935a2d1ab9cc393bcc0454037489a991b93666911d5537a2e) |
| Mint LP: 600 to wallet A, 400 to wallet B | [`1fb61afb…`](https://preprod.cardanoscan.io/transaction/1fb61afbdf5ae2bbe0144292e3b52c65996100c3851b17c6e15e0464ceb498ae) |
| Transfer 50 LP (worth 0 in the split) | [`504ebef8…`](https://preprod.cardanoscan.io/transaction/504ebef8e466580ef5bad450044aa1ef36e71ab771b255cc7d5002b1ba6d3a2b) |
| Burn 100 LP from wallet B | [`e173d901…`](https://preprod.cardanoscan.io/transaction/e173d90183e82359ef907cc9a47d139e0498f5f4921786297abef08c2f2aa3ca) |
| Create campaign (100 ADA) | [`1005661c…`](https://preprod.cardanoscan.io/transaction/1005661c89c3c445d35b2e6437f2515dbf6dc1aed787564cd96a0fe165069f6f) |
| Publish a wrong root | [`bb5a15c6…`](https://preprod.cardanoscan.io/transaction/bb5a15c6a0fc0e9defed083873d58b5a26d4fe57b2347aced4da732ec2e64db0) |
| Sponsor vetoes it | [`1d5b2146…`](https://preprod.cardanoscan.io/transaction/1d5b21462d68520235d9ca489220c5881f2d16f69a23801aa102c85ceda2a28a) |
| Publish the right root | [`060bc0d9…`](https://preprod.cardanoscan.io/transaction/060bc0d9309679071467dc5c8d6a63de1cf2fbf5f5453430ee0c7d12133828b1) |
| Claim 66.666666 ADA (from the browser, with a CIP-30 wallet) | [`3d568322…`](https://preprod.cardanoscan.io/transaction/3d568322bab2f43478238780ac20d6d04063fe651b85f2056aa10156bc71dc09) |
| Claim 33.333333 ADA (from the CLI) | [`31b08c41…`](https://preprod.cardanoscan.io/transaction/31b08c41a43fa2bc1e169e6d61c1ddd3781699e669cf799f94b86d74b4eec8c3) |

The split is 600 LP for wallet A and 300 LP for wallet B, so wallet A gets 66.666666 ADA and wallet B gets 33.333333 ADA.

The sponsor can take back the unclaimed budget and the 5 ADA reserve after the claim deadline (2026-12-18 21:14 UTC).

A second campaign shows the claim receipt. The frontend points to it.

| Step | Transaction |
|---|---|
| Create campaign (100 ADA) | [`9843693e…`](https://preprod.cardanoscan.io/transaction/9843693e3021b60b5db62477a6f9fded3ce55f3ad7fb9ae0b4d12200764bc835) |
| Publish the root | [`68fcbe12…`](https://preprod.cardanoscan.io/transaction/68fcbe12a8e5f3d121e2aa6ce0ca6d8a80a87733c69d564102e88b6ccf253ff7) |
| Claim 33.333333 ADA, with a receipt in the payout | [`ec2d29e9…`](https://preprod.cardanoscan.io/transaction/ec2d29e92b69f16436d3946aff6f47a4d2dd9c14a177e18a5534ede177de8b9c) |

The receipt policy is `333d4bd4d6e609b1bc4fca909013e7a05a53263a36ed00ce9e3937f7`. Its asset name is `2319b66b0c910a43dfd01cefbf0ec501d7f5c1b5b2be9ec39c690ee0`. The claim deadline of this campaign is 2026-12-18 22:13 UTC.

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
- Each claim also mints a receipt token to the payee. The receipt policy accepts the mint only when the same transaction spends the campaign with a claim, so a receipt proves a real payment.
- Settings from [contracts-library](https://github.com/input-output-hk/contracts-library) (beta) can pause campaign creation and root publication. It never blocks claims or refunds. The library is pre-release and not audited. Keep its Aiken and npm versions pinned.
- The Settings validator is precompiled in `@contracts-library/meshjs`, so it is not in `blueprint/plutus.json`.

## Network

`CARDANO_NETWORK` in [`.env`](.env) selects the network. This project uses **preprod**. The off-chain code picks its provider in this order: a local devnet (`INDEXER_URL`), then Blockfrost (`BLOCKFROST_PROJECT_ID`), then Demeter (`DEMETER_API_KEY`).
