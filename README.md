# reward-proof

Incentive campaigns on Cardano where every payout can be checked. A sponsor funds a budget. An operator publishes the Merkle root of the reward split. The sponsor can veto the root during a dispute window. After the window, each user claims their reward with a proof. After the deadline, the sponsor takes back what is left. See [`PITCH.md`](PITCH.md) for the product case and [`spec/reward-proof.md`](spec/reward-proof.md) for the protocol.

**Try it:** [reward-proof.rpr-site.workers.dev](https://reward-proof.rpr-site.workers.dev). You can check a live campaign's split and try the Scenario lab without a wallet. To create a campaign, use a Cardano wallet such as Lace or Eternl on preprod (Cardano's public test network). Everything there uses test ADA with no real value.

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
    Vetoed --> [*]: sponsor refunds after the deadline
```

The operator can be one key or a quorum, for example 2 of 3 signers. A quorum needs the approval of enough signers to publish each root.

## Live on preprod

| Item | Value |
|---|---|
| **Sharded campaign script address (v2 / new campaigns)** | `addr_test1wpzvj4rc0zuze4epudgkwj4luwef0vm696fvuf4ttat3d0q6dxshc` |
| **Sharded campaign policy id (= script hash)** | `44c9547878b82cd721e351674abfe3b297b37a2e92ce26ab5f5716bc` |
| **Sharded refund coordinator reward address** | `stake_test17pzvj4rc0zuze4epudgkwj4luwef0vm696fvuf4ttat3d0q69cgqj` |
| **Sharded receipt policy id** | `ca5c8c8f3346726452ddccc9643aac045405c38b5129f75c4cab7d36` |
| **Active 16-shard campaign id (v2 time-weighted, 2-of-3 quorum)** | `9463c1a82e08eb2bd61041311cd24b2bf1fa27f61191aa1e628fec0d84fc29e3` |
| Legacy campaign script address (v1 / existing campaigns) | `addr_test1wrp753yrfqe73rf92cmx2eyzjx4xhl29mandwxzqr3u5rzg6v4a5a` |
| Legacy campaign policy id (= script hash) | `c3ea44834833e88d25563665648291aa6bfd45df66d718401c794189` |
| Legacy receipt policy id | `807fd8864d0517b22178a75fa2350af0d7794a91fa053eff1bfe7b24` |
| Legacy active campaign id (2-of-3 quorum) | `6df71a2d52e648ac4075871fa1443f302da1241b3a23fbeb4bfe40cfc1d3cc6d` |
| Settings address | `addr_test1wq2cutg8x750wpdhgsce52xh8jyjz6ngv9dautuasrhvnvc4pt5cq` |
| Settings NFT policy id | `158e2d0737a8f705b744319a28d73c89216a68615bde2f9d80eec9b3` |
| Quorum script hash | `1913bfc74815fc6940f864173171f3acbac268789af01284492bf03d` |
| First demo campaign id (previous validator) | `038c317a44b5c04ce7b69c8c48be5f6ca4060922dc0e7f479b9b736476c2a97f` |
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

A second campaign shows the claim receipt.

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

The campaigns above ran with an earlier version of the campaign validator, so they live at another script address. The current validator makes create reserve time for every veto round and runs with a 2 of 3 quorum as its operator.

An earlier quorum campaign (`ff064fd2…`) ran both claims on the current validator:

| Step | Transaction |
|---|---|
| Register the quorum stake credential | [`f0cd284b…`](https://preprod.cardanoscan.io/transaction/f0cd284b48baf423b572a6886b031c4dc40624a90448e54a5e6ec788dbe13a72) |
| Create campaign with the quorum as operator (100 ADA) | [`b8e46f92…`](https://preprod.cardanoscan.io/transaction/b8e46f92544f4afd3062bb9de01f0ea1c4e423e63e436f357a99160a7a0c0eea) |
| Publish the root with two approvals | [`aa41fad8…`](https://preprod.cardanoscan.io/transaction/aa41fad89aa9c4190500544a53ae4d85bf654aa99c99769be77ada65bebbd8c1) |
| Claim 66.666666 ADA from the browser, with a receipt | [`600caefc…`](https://preprod.cardanoscan.io/transaction/600caefc94d263e174e0e610384145b393e252646decbb2a62127565aa236a2f) |
| Claim 33.333333 ADA from the CLI, with a receipt | [`9189d449…`](https://preprod.cardanoscan.io/transaction/9189d44979c9abd19511cbd6545836898a5b4e553e5a905a1f720238efd34035) |

The current campaign (`6df71a2d…`), which the frontend points to, exercises the full lifecycle on the same validator with outgoing LP transfer deduction enabled (wallet A: 600 net LP → 70.588235 ADA; wallet B: 400 minted − 100 burned − 50 transferred out = 250 net LP → 29.411764 ADA):

### Preprod evidence

- Campaign created and funded (100 ADA, 2-of-3 quorum operator): [`e37317248578c15c58dd81a6da9c7f1a941927f80887ee11b7a1b3d285ea59c9`](https://preprod.cardanoscan.io/transaction/e37317248578c15c58dd81a6da9c7f1a941927f80887ee11b7a1b3d285ea59c9)
- Wrong root published (2-of-3 quorum): [`cfc299f18f375ac53ee191f2b504fdc732794c3a4b074acf283fb21a7dea2c0a`](https://preprod.cardanoscan.io/transaction/cfc299f18f375ac53ee191f2b504fdc732794c3a4b074acf283fb21a7dea2c0a)
- Sponsor vetoed the wrong root (1/2): [`324aa7fb720b3a10a001938f7a6f979848d517cf55cb7e4314e4ee801dc1cc33`](https://preprod.cardanoscan.io/transaction/324aa7fb720b3a10a001938f7a6f979848d517cf55cb7e4314e4ee801dc1cc33)
- Root published (`448c2999…`): [`448c299997d3eb9c9ae1d5b1fa4fe6e4d8fc4372d1970012cdb8118f93f0ca17`](https://preprod.cardanoscan.io/transaction/448c299997d3eb9c9ae1d5b1fa4fe6e4d8fc4372d1970012cdb8118f93f0ca17) — 2-of-3: S1 and S2 signed, S3 did not. Witness keys: S1 (`a24cdb…fa44`) and S2 (`136ef1…1964`). The third roster member is S3 (`433244…9135`). Check the transaction's witnesses on Cardanoscan.
- Claim 29.411764 ADA with a receipt: [`f917150168ab45009619236809a8d50b5a1e9da27b663396d9ce9da2a5fb7c81`](https://preprod.cardanoscan.io/transaction/f917150168ab45009619236809a8d50b5a1e9da27b663396d9ce9da2a5fb7c81)
- Rejected double claim. On Cardano a script-rejected transaction never enters a block, so it has no on-chain hash; it is verified by `claim_rejects_double_claim` in `on-chain/lib/reward_proof/campaign.test.ak`, `claim_shard_rejects_double_claim` in `on-chain/lib/reward_proof/sharded.test.ak`, and the Yaci DevKit end-to-end tests in `off-chain/src/contract.integration.test.ts` and `off-chain/src/sharded.integration.test.ts`.

70.588235 ADA remains open to claim for wallet A on legacy campaign `6df71a2d…`.

### Sharded campaign preprod evidence (`44c95478…`, 16 shards, v2 time-weighted, holder disputes)

Active 16-shard campaign `9463c1a82e08eb2bd61041311cd24b2bf1fa27f61191aa1e628fec0d84fc29e3` (`attributionVersion: 2`, `minRewardPerLeaf: 2 ADA`, 2-of-3 quorum operator, `5 ADA` dispute bond, `maxDisputes: 3`):

- Register withdraw-zero refund coordinator stake credential: [`add53008…`](https://preprod.cardanoscan.io/transaction/add53008bb1a7f0d09c87a6554907db039a6c485c3d8ac0cfe1897bc35df1b2f)
- Create 16-shard campaign (100 ADA, 1 Config + 16 Shard UTxOs): [`7073b1ac…`](https://preprod.cardanoscan.io/transaction/7073b1ac3d75fdb372efe2f904c3dcfa3aeef18afb0ba83a66e03992dbb64ae5)
- Publish root #1 (Config only, 2-of-3 quorum S1 + S2): [`c75b0acf…`](https://preprod.cardanoscan.io/transaction/c75b0acf187a797dcdb9e5c52053dfd79ff619b03baf7986a061908b27e9ba01)
- Holder opens dispute (locks 5 ADA bond + reason hash, blocks claims): [`41833401…`](https://preprod.cardanoscan.io/transaction/41833401624f0bcde1cca8e0f221523af4281c9cf6922c04817ed1aa0e4679e4)
- Quorum upholds dispute (returns 5 ADA bond to holder, sets phase `Vetoed`, S1 + S2): [`edc9c8a9…`](https://preprod.cardanoscan.io/transaction/edc9c8a963e425c7c0819b7e5aea4a2efa34b5411d474006e629e2c31f999727)
- Republish root #2 (Config only, 2-of-3 quorum S1 + S2): [`55439c47…`](https://preprod.cardanoscan.io/transaction/55439c4712cc3166edcbc087f39b5483be045eb043718709cdc9730ed486215e)
- Claim from shard #1 (leaf 1, Config as reference input, mints `sharded_receipt`): [`404aa591…`](https://preprod.cardanoscan.io/transaction/404aa5910621a72248d0b371ddd8076aac17d5a6454f540914a00902e3c0a312)

Withdraw-zero 16-shard batch refund proof on short-deadline campaign `a6c9a48289399063a37ca7a881468a27c15ac44fa22503fb342a66b59e1b80c3`:

- Create 16-shard campaign (20 ADA): [`e6ff5dab…`](https://preprod.cardanoscan.io/transaction/e6ff5dab2278e998a0a7f657d17d4fd7aa1d9aa3d1ee2b83253146de0b8c3cd6)
- Batch refund (all 16 shards + Config closed in one withdraw-zero transaction): [`3ad07e40…`](https://preprod.cardanoscan.io/transaction/3ad07e406d7243f807a561a18271017c6f974dcd3163773a3728508df9094105)

### Measured ExUnits and transaction sizes (`sharded_campaign`, 16 shards)

Measured on Cardano preprod and Yaci DevKit (`off-chain/src/sharded.integration.test.ts`):

| Operation | Tx size (bytes) | ExUnits mem | ExUnits CPU | Fee (ADA) |
|---|---:|---:|---:|---:|
| `create` (16 shards + Config) | 15,326 | 3,055,176 | 1,074,320,980 | 1.083 |
| `publishRoot` (2-of-3 quorum, Config only) | 12,858 | 417,133 | 141,578,100 | 0.755 |
| `veto` (sponsor, Config only — devnet) | 11,543 | 212,697 | 75,726,475 | 0.681 |
| `openDispute` (5 ADA bond + Merkle proof) | 12,288 | 297,200 | 106,169,732 | 0.721 |
| `resolveDispute` (uphold, 2-of-3 quorum) | 12,880 | 379,690 | 126,044,460 | 0.753 |
| `resolveDispute` (reject, 2-of-3 quorum — devnet) | 12,365 | 340,710 | 113,536,983 | 0.727 |
| `claim` (1 shard + Config ref + receipt) | 14,090 | 601,795 | 208,664,429 | 0.825 |
| `refundBatch` (16 shards + Config, withdraw-zero) | 12,837 | 3,352,065 | 1,283,292,926 | 1.006 |

## Security properties

- **Double satisfaction:** each claim payout must carry the spent campaign input's `OutputReference` as an inline datum (`on-chain/lib/reward_proof/campaign.ak`, tested by `claim_rejects_payment_tagged_for_other_input`).
- **No double claims:** each claimed leaf sets its bit in an on-chain bitmap stored in the campaign datum and mints a unique receipt token (`on-chain/lib/reward_proof/receipt.ak`).
- **No single-key root publishing:** a campaign operator can be a 2-of-3 quorum withdraw-zero script (`on-chain/lib/reward_proof/quorum.ak`), and the sponsor can veto any wrong root during the dispute window before claims open.
- **Pause cannot freeze funds:** the protocol Settings pause flag (`@contracts-library/meshjs`) blocks new campaign creation only; existing claims, vetoes and refunds remain open.
- **API keys stay off the client:** `BLOCKFROST_PROJECT_ID` is injected server-side by the Vite dev proxy or Cloudflare Worker (`frontend/worker.ts`) and never bundled into browser JS (verified by `frontend/src/bundle.secret.test.ts`).

## Architecture

```
reward-proof/
├── Justfile                    # Task orchestration
├── on-chain/                   # Aiken: campaign (mint + spend), receipt policy, quorum stake script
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

1. Copy `frontend/.env.example` to `frontend/.env.local` (or set `BLOCKFROST_PROJECT_ID` in `off-chain/.env.local`) with your Blockfrost preprod project id. The dev server adds it to requests, so it never reaches the browser bundle.
2. Run `just frontend`.
3. Connect a CIP-30 wallet set to preprod, with collateral enabled.
4. The page loads the campaign from `deployments/preprod.json`. Use *Verify root* to recompute the root from the attribution data and compare it with the one on chain.

## Try a full campaign yourself

You can run a whole campaign from the hosted app with a preprod wallet (Lace or Eternl) and free test ADA from the [Cardano faucet](https://docs.cardano.org/cardano-testnets/tools/faucet). It takes about 15 minutes, most of it waiting for the dispute window.

1. **Create.** Open [the app](https://reward-proof.rpr-site.workers.dev), choose *Try simulation, no wallet*, connect your wallet and press *Deploy to preprod*. Suggested values: budget 20 ADA, minimum reward 2 ADA, dispute window 600 s, duration 777600 s (9 days). Set the operator to *Single key hash* so your own wallet publishes the split. Sign. The campaign appears in the campaign list about a minute later.
2. **Publish the split.** Open the campaign, connect the same wallet and press *Publish the split*. The app computes every holder's share from the public history of the LP token and publishes the proof.
3. **Wait for the dispute window** (about 12 minutes: the 10 you chose plus a margin for the transaction to land). Anyone can check the split during that time with *Check the split*.
4. **Claim.** When the page says *Claims open*, holders press *Claim my reward*.

Only wallets that held the LP token have a share, because the split is computed from who held it. That is the rule the contract enforces: nobody can add themselves to a split. A wallet without that token can still create, fund, publish, check and, after the deadline, refund a campaign; the claims of the existing campaigns are on chain under [Live on preprod](#live-on-preprod).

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
just pause                             # block new campaigns; live campaigns keep working
just unpause
```

## Requirements and where they are

| Requirement | Where |
|---|---|
| Merkle root, dispute window with a sponsor veto, claims with an on-chain proof | `on-chain/validators/campaign.ak`, `on-chain/lib/reward_proof/`, `spec/reward-proof.md` |
| Validator tests, one per rule and per attack | `on-chain/lib/reward_proof/*.test.ak` and the table "Attacks and the rule that stops each" below |
| Only the sponsor can veto or refund | Aiken tests `veto_rejects_non_sponsor` and `refund_rejects_non_sponsor`. The devnet test sends a veto and a refund built by another wallet and expects both to be rejected. |
| Transaction building and submission | `off-chain/src/campaign.ts`, `off-chain/src/cli.ts` |
| Retry only after checking the hash | `off-chain/src/submit.ts`. The CLI and the browser look the hash up before they send again. |
| End-to-end test on a local devnet | `off-chain/src/contract.integration.test.ts` and `devnet/` |
| Deployed on preprod, with addresses, policy ids and transactions | "Live on preprod" in this README and `deployments/preprod.json` |
| Web app with one command | `just frontend`, code in `frontend/` |
| Provider chosen from `.env` | `off-chain/src/node.ts` picks a devnet, then Blockfrost, then Demeter. Blockfrost and Demeter need a key |
| Blockfrost key never in the browser bundle | The dev server adds it through `/blockfrost` (`frontend/vite.config.ts`). `frontend/src/bundle.secret.test.ts` builds the app with a fake key and fails if it appears. |
| Example environment file | `frontend/.env.example`, `off-chain/.env.example` |
| Protocol specification | `spec/reward-proof.md` |
| Business case and risks | `PITCH.md` |
| Build and test from a clean clone | `just clean && just build && just test` |

## Tests

`just test` runs more than 900 checks in four groups:

| Layer | What it does | Where |
|---|---|---|
| On-chain rules | One test per rule and per attack, plus 17 random Merkle trees generated by the TypeScript code. Aiken must compute the same root, and a changed amount must fail. | `on-chain/lib/reward_proof/*.test.ak` |
| Properties and fuzzing | Thousands of random inputs per property: any tree size, amounts up to 2^128 - 1, flipped bits, shuffled events, hostile proofs, malformed quorum terms. | `off-chain/src/stress.test.ts` |
| Screen matrix | 180 combinations of campaign phase, time, wallet role and data shape (no rows, 200 rows, huge amounts, token rewards). Each one is checked three ways: no broken text, the right buttons enabled, and 25 rapid clicks on every button. | `frontend/src/dashboard.matrix.dom.test.ts` |
| Monkey sessions | 60 seeded random sessions of 80 steps: time jumps forward and back, clicks and click bursts, connect and disconnect, remounts, hostile text in the claim check. After every step, no broken text, no injected markup, at most one transaction in flight, and claimed plus balance equals the budget. | `frontend/src/dashboard.monkey.dom.test.ts` |

To rebuild the Aiken parity cases, run `npx tsx scripts/gen-merkle-parity.ts` from `off-chain/`.

### Browser end-to-end tests

`just e2e` opens the app in Chromium against a simulated chain and walks it like a user: claiming (including a double click), a wallet outside the split, the dispute window, refunds after the deadline, every Scenario lab example, bad inputs, the lab intro, back and forward between pages, phone width and an axe accessibility check. It needs no wallet and makes no network calls; a test fails if the page tries to reach Blockfrost. On a failure, the trace, screenshot and video are in `frontend/e2e-results/`.

`frontend/e2e/preprod/` drives the same app against preprod in a visible Chromium, with real transactions. It needs the dev server (`just frontend`) and signs with the CLI wallet from `off-chain/.env` (loaded by the off-chain env loader, never printed), so it costs test ADA and is never run in CI. Run a script from `frontend/` with `npx vite-node --config e2e/preprod/vite.node.config.ts e2e/preprod/<script>.ts`:

- `web-ui.ts`: creates a campaign from the lab, publishes the split, waits for the dispute window and claims.
- `web-dispute.ts`: same start, then a holder disputes the split, claims pause, and the operator rejects the dispute.
- `claim-only.ts`, `check-state.ts`, `refund.ts`: claim, read the claimed state (also as a wallet outside the split with `STRANGER=1`), or refund after the deadline, on an existing campaign given as `CAMPAIGN=<id>`.

Screenshots go to `frontend/e2e-results/preprod/`.

## Design notes

- The Merkle root is the only thing the operator publishes. Anyone can recompute it from the attribution data, so the sponsor can check it before it becomes final.
- LP a minter sends away is subtracted from their balance, and the receiver gets no credit for it. This blocks the mint, transfer, burn trick while keeping second-hand purchases at zero.
- Versioned attribution (`attributionVersion: 2`) adds time-weighted LP-slot scoring to remove "mint just before the cut" gaming, while existing v1 campaigns remain verifiable with byte-identical roots.
- Claims need no signature. Anyone can submit a claim, and the payment always goes to the address in the leaf.
- The bitmap in the datum stops a second claim of the same leaf.
- The operator can be a quorum. It is a stake script that checks that at least `threshold` of its signers are in the required signers of the transaction. The campaign accepts it because a script operator is authorized by a withdrawal from that script. No change to the campaign validator was needed.
- A claim made with this app also mints a receipt token to the payee. The receipt policy accepts the mint only when the same transaction spends the campaign with a claim, so a receipt proves a real payment. The receipt is optional: a claim without one is still valid, and the claim check shows it as a note, not a failure.
- Settings from [contracts-library](https://github.com/input-output-hk/contracts-library) (beta) can pause the creation of new campaigns. It never blocks a live campaign: publish, veto, claim and refund keep working. The library is pre-release and not audited. Keep its Aiken and npm versions pinned.
- The Settings validator is precompiled in `@contracts-library/meshjs`, so it is not in `blueprint/plutus.json`.

## Attacks and the rule that stops each

Each row is covered by a test in `on-chain/lib/reward_proof/`. The names are the Aiken test names.

| Attack | Rule that stops it | Test |
|---|---|---|
| Claim the same leaf twice | The bitmap bit must be clear and the continuation must set it | `claim_rejects_double_claim`, `claim_rejects_unmarked_bitmap` |
| Claim before the dispute window ends | The lower bound of the validity range is at or after `dispute_end` | `claim_rejects_inside_dispute_window` |
| Claim after the deadline, or with an open range | The upper bound must exist and be at or before `claim_deadline` | `claim_rejects_after_deadline`, `claim_rejects_unbounded_range`, `claim_rejects_without_upper_bound` |
| Claim with a proof for another leaf, or a proof of the wrong size | The proof must rebuild the root and match the declared depth | `claim_rejects_proof_for_other_index`, `claim_rejects_short_proof`, `claim_rejects_long_proof`, `claim_rejects_tree_deeper_than_declared`, `claim_rejects_leaf_beyond_declared_total` |
| Claim a bigger amount than the leaf holds | The amount is part of the leaf hash | `claim_rejects_inflated_amount` |
| Send the reward to another address, or add a stake key | The payout address is rebuilt from the leaf | `claim_rejects_other_payee`, `claim_rejects_relayer_stake_key` |
| Pay less than the leaf says | The payout must hold at least the leaf amount | `claim_rejects_underpayment` |
| Reuse one payout for two campaign inputs | The payout datum carries the reference of the input it pays for | `claim_rejects_payment_tagged_for_other_input` |
| Drain more than the budget or eat the ADA reserve | The campaign output keeps the value minus the payout and at least the reserve | `claim_rejects_overdraw`, `claim_rejects_eating_the_reserve`, `claim_rejects_token_overdraw` |
| Change the datum, add junk tokens or move the campaign to another stake key | The continuation has the exact datum, value and address | `claim_rejects_altered_datum`, `claim_rejects_junk_tokens`, `claim_rejects_other_stake_on_continuation` |
| Spend a fake UTxO at the script address | The input must hold the campaign NFT | `claim_rejects_utxo_without_nft` |
| Publish a root without being the operator | The operator credential must authorize | `publish_rejects_non_operator` |
| Publish a root with one signer when the operator is a quorum | At least `threshold` distinct signers must approve | `one_signer_is_not_two`, `repeated_signatory_counts_once`, `duplicated_allowlist_is_rejected` |
| Backdate the dispute window or squeeze the claim window | `dispute_end` is anchored to the upper bound and leaves `min_claim_window` | `publish_rejects_backdated_window`, `publish_rejects_short_claim_window` |
| Veto at the last moment so no time is left to publish again, then refund | Create needs a claim deadline that leaves two dispute windows for every root and then the claim window | `late_vetoes_cannot_run_out_the_clock`, `create_rejects_room_for_one_round_with_vetoes_left`, `create_rejects_one_unit_below_every_round` |
| Replace a live root, preload the bitmap or promise more than the balance | Publish works only from `Funded` or `Vetoed`, with an empty bitmap and a total within the balance | `publish_rejects_replacing_a_live_root`, `publish_rejects_prefilled_bitmap`, `publish_rejects_total_above_balance` |
| Veto without being the sponsor, late, or too many times | Sponsor signature, the window and `max_vetoes` | `veto_rejects_non_sponsor`, `veto_rejects_after_window`, `veto_rejects_past_the_limit` |
| Refund early, without being the sponsor, or keep the NFT | After the deadline, sponsor signature and the NFT burn | `refund_rejects_at_deadline`, `refund_rejects_non_sponsor`, `refund_rejects_without_burn` |
| Bypass the pause with a fake Settings UTxO | Settings are read by NFT from a reference input | `create_rejects_fake_settings`, `create_rejects_without_settings`, `create_rejects_while_paused` |
| Pause after a veto so the operator cannot publish again, then refund | The pause blocks only new campaigns, never publish | `publish_after_veto_works_while_paused`, `publish_works_while_paused` |
| Publish the true root with a wrong leaf count so no proof fits | The root check compares the leaf count, so the sponsor vetoes | `fails when the true root is published with another leaf count` (frontend) |
| Earn staking rewards on the budget with a stake credential | Create needs a campaign address with no stake credential | `create_rejects_a_stake_credential` |
| Mint a second NFT or one with another name | One NFT, named from the seed, with the seed spent | `create_rejects_two_nfts`, `create_rejects_wrong_name`, `create_rejects_unspent_seed` |
| Forge a receipt | A receipt is minted only with a claim of that campaign and leaf, and sent with the payout | `a26_no_claim_in_the_tx_fails`, `a26_name_of_another_index_fails`, `a26_two_receipts_in_one_claim_fails`, `a26_receipt_not_sent_with_the_payout_fails` |

## Network

`CARDANO_NETWORK` in [`.env`](.env) selects the network. This project uses **preprod**. The off-chain code picks its provider in this order: a local devnet (`INDEXER_URL`), then Blockfrost (`BLOCKFROST_PROJECT_ID`), then Demeter (`DEMETER_API_KEY`).

## Pre-existing and open-source components

The protocol specification (`spec/reward-proof.md`), Aiken validators and libraries (`on-chain/validators/`, `on-chain/lib/reward_proof/`), off-chain SDK/CLI (`off-chain/src/`), and frontend (`frontend/src/`) were written for this project on top of these open-source tools and libraries:

- [`cardano-init`](https://github.com/input-output-hk/cardano-init) — initial multi-component repository scaffold (`Justfile`, `.env` seam, Yaci devnet integration wiring). It generated the first commit, `b49e128`.
- [`contracts-library`](https://github.com/input-output-hk/contracts-library) (`contracts-library-aiken` v0.1.0 and `@contracts-library/meshjs` 0.2.0) — precompiled Settings validator and shared authorization/DAO helpers
- [`aiken-lang/stdlib`](https://github.com/aiken-lang/stdlib) v4.0.0 — Aiken standard library
- [`@meshsdk/core`](https://meshjs.dev) 2.0.1 — Cardano transaction building, serialization, wallet and provider interfaces
- [Yaci DevKit](https://devkit.yaci.xyz) — local devnet for the end-to-end tests
- [Blockfrost](https://blockfrost.io) — preprod chain data, read through a proxy that keeps the key off the browser
- [Cloudflare Workers](https://workers.cloudflare.com) — hosts the web app and that proxy
- [`@noble/hashes`](https://github.com/paulmillr/noble-hashes) — BLAKE2b hashing for Merkle trees and receipt names
- [`Vite`](https://vite.dev) (with `vite-plugin-node-polyfills`), [`Vitest`](https://vitest.dev), [`fast-check`](https://fast-check.dev), and [`happy-dom`](https://github.com/capricorn86/happy-dom) — frontend bundler, proxy and test tooling

## Limits

This is an unaudited build for the Cardano DevX Hackathon 2026. It runs on preprod and a local devnet, and every campaign there uses test ADA with no real value. Do not use it with real funds before an independent security audit and a legal review. The contracts-library dependency is itself pre-release and not audited.

## Team

- **Rodrigo Peña Retacchi** — [@rodrigo-p-retacchi](https://github.com/rodrigo-p-retacchi)
