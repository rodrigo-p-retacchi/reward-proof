# reward-proof

Incentive campaigns on Cardano where every payout can be checked. A sponsor funds a budget. An operator publishes the Merkle root of the reward split. The sponsor can veto the root during a dispute window. After the window, each user claims their reward with a proof. After the deadline, the sponsor takes back what is left. See [`PITCH.md`](PITCH.md) for the product case and [`spec/reward-proof.md`](spec/reward-proof.md) for the protocol.

## How a campaign moves

```mermaid
stateDiagram-v2
    [*] --> Funded: sponsor creates and funds
    Funded --> Proposed: operator publishes the root
    Proposed --> Vetoed: sponsor vetoes inside the dispute window
    Vetoed --> Proposed: operator publishes a new root
    Proposed --> Proposed: holder claims after the window
    Funded --> [*]: sponsor refunds after the deadline
    Proposed --> [*]: sponsor refunds what is left after the deadline
```

The operator can be one key or a quorum, for example 2 of 3 signers. A quorum needs the approval of enough signers to publish each root.

## Live on preprod

| Item | Value |
|---|---|
| Campaign script address | `addr_test1wzftay3yvv7qu60uwpkm4pemgr0e2as4fvg9dckegdqhtuczh7svr` |
| Campaign policy id (= script hash) | `92be9224633c0e69fc706dba873b40df9576154b1056e2d9434175f3` |
| Settings address | `addr_test1wq2cutg8x750wpdhgsce52xh8jyjz6ngv9dautuasrhvnvc4pt5cq` |
| Settings NFT policy id | `158e2d0737a8f705b744319a28d73c89216a68615bde2f9d80eec9b3` |
| Current campaign id (operator is a 2 of 3 quorum) | `df99638585123efc6065dfba5e080b576144987037197a0111c2c16fe9d14170` |
| Quorum script hash | `1913bfc74815fc6940f864173171f3acbac268789af01284492bf03d` |
| Receipt policy id | `333d4bd4d6e609b1bc4fca909013e7a05a53263a36ed00ce9e3937f7` |
| First demo campaign id | `038c317a44b5c04ce7b69c8c48be5f6ca4060922dc0e7f479b9b736476c2a97f` |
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

A third campaign had both claims made with the receipt, one from the browser and one from the CLI.

| Step | Transaction |
|---|---|
| Create campaign (100 ADA) | [`8a2860a3…`](https://preprod.cardanoscan.io/transaction/8a2860a38ea82dc3fd186be7a0111db939d5a8535c70d1feec422eb1963ab534) |
| Publish the root | [`a580c77a…`](https://preprod.cardanoscan.io/transaction/a580c77a1569ed9ea04443b8646166605ba3c360f443415574f354cb3f39ddc4) |
| Claim 66.666666 ADA from the browser, with a receipt | [`983b9b7f…`](https://preprod.cardanoscan.io/transaction/983b9b7fcc25278c7b5729d0cd45b68baf9d3bf057407898b7c4d51d0c914637) |
| Claim 33.333333 ADA from the CLI, with a receipt | [`4ef40b5b…`](https://preprod.cardanoscan.io/transaction/4ef40b5b8803f2be4d560423ea18dad0a3e844e714d809ebb7eb7429642638c8) |

The current campaign has a 2 of 3 quorum as its operator. The root needs the approval of two of the three signers.

| Step | Transaction |
|---|---|
| Register the quorum stake credential | [`f0cd284b…`](https://preprod.cardanoscan.io/transaction/f0cd284b48baf423b572a6886b031c4dc40624a90448e54a5e6ec788dbe13a72) |
| Create campaign with the quorum as operator (100 ADA) | [`6d0d3ad7…`](https://preprod.cardanoscan.io/transaction/6d0d3ad726c29bd79722498f682ff163bda57eb175604be9da4a98ce968b93f8) |
| Publish the root with two approvals | [`24987381…`](https://preprod.cardanoscan.io/transaction/24987381bbac39ef72064b97b798a8fa53165264911484966eb44e4bcfbf71d3) |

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
just quorum-init 2                     # 3 signers, 2 must approve (saves quorum.json)
just quorum-register                   # once, before the first use
just create-quorum <lovelace> <disputeSec> <durationSec>
just publish leaves.json               # leaves: [{ pkh, skh, amount }]; a quorum campaign signs with every approver
just veto                              # sponsor only, inside the dispute window
just claim <index> leaves.json
just refund                            # sponsor only, after the deadline
just show
just pause                             # block create and publish; claims still work
just unpause
```

## Tests

`just test` runs about 835 checks. They attack the project from four sides.

| Layer | What it does | Where |
|---|---|---|
| On-chain rules | One test per rule and per attack, plus 17 random Merkle trees generated by the TypeScript code. Aiken must compute the same root, and a changed amount must fail. | `on-chain/lib/reward_proof/*.test.ak` |
| Properties and fuzzing | Thousands of random inputs per property: any tree size, amounts up to 2^128 - 1, flipped bits, shuffled events, hostile proofs, malformed quorum terms. | `off-chain/src/stress.test.ts` |
| Screen matrix | 180 combinations of campaign phase, time, wallet role and data shape (no rows, 200 rows, huge amounts, token rewards). Each one is checked three ways: no broken text, the right buttons enabled, and 25 rapid clicks on every button. | `frontend/src/dashboard.matrix.dom.test.ts` |
| Monkey sessions | 60 seeded random sessions of 80 steps: time jumps forward and back, clicks and click bursts, connect and disconnect, remounts, hostile text in the claim check. After every step, no broken text, no injected markup, at most one transaction in flight, and claimed plus balance equals the budget. | `frontend/src/dashboard.monkey.dom.test.ts` |

To rebuild the Aiken parity cases, run `npx tsx scripts/gen-merkle-parity.ts` from `off-chain/`.

## Design notes

- The Merkle root is the only thing the operator publishes. Anyone can recompute it from the attribution data, so the sponsor can check it before it becomes final.
- Claims need no signature. Anyone can submit a claim, and the payment always goes to the address in the leaf.
- The bitmap in the datum stops a second claim of the same leaf.
- The operator can be a quorum. It is a stake script that checks that at least `threshold` of its signers are in the required signers of the transaction. The campaign accepts it because a script operator is authorized by a withdrawal from that script. No change to the campaign validator was needed.
- Each claim also mints a receipt token to the payee. The receipt policy accepts the mint only when the same transaction spends the campaign with a claim, so a receipt proves a real payment.
- Settings from [contracts-library](https://github.com/input-output-hk/contracts-library) (beta) can pause campaign creation and root publication. It never blocks claims or refunds. The library is pre-release and not audited. Keep its Aiken and npm versions pinned.
- The Settings validator is precompiled in `@contracts-library/meshjs`, so it is not in `blueprint/plutus.json`.

## Network

`CARDANO_NETWORK` in [`.env`](.env) selects the network. This project uses **preprod**. The off-chain code picks its provider in this order: a local devnet (`INDEXER_URL`), then Blockfrost (`BLOCKFROST_PROJECT_ID`), then Demeter (`DEMETER_API_KEY`).
