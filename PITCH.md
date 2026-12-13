# reward-proof

Incentive campaigns on Cardano where every payout can be checked.

## How it works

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



1. A sponsor funds a campaign with a reward budget (split across `N` shard UTxOs, default `N = 16`, plus one Config UTxO).
2. An operator (single key or 2-of-3 quorum) computes the reward split off-chain (`v2` time-weighted LP × slots, with a `2 ADA` default `minRewardPerLeaf`) and publishes its Merkle root on the Config UTxO.
3. During the dispute window, the sponsor can veto the root OR any eligible holder can open a bonded dispute (default `5 ADA` bond + reason hash), pausing claims until the quorum upholds (bond returned, root replaced) or rejects (bond added to budget).
4. Once the window closes with no open disputes, each user claims from their leaf's shard UTxO (reading Config as a reference input, allowing up to `N` claims per block) with an on-chain Merkle proof and claim receipt.
5. After the claim deadline, the sponsor takes back unclaimed funds and reserves via a withdraw-zero batch refund (closing all 16 shards + Config in a single transaction).

## Problem

Projects that run incentive campaigns on Cardano (liquidity rewards, usage rewards, airdrops) usually compute who gets what in a private script, distribute payouts manually from a single key, and can't show anyone how they got the numbers. Users cannot check the math, sponsors have to trust one operator key, and pushing payouts address by address is slow and expensive.

Here is what reward-proof changes:
- Anyone can rebuild the split from the LP token's chain history in the browser, compare it with the published root, and download it as JSON with its SHA-256 hash. LP a minter sends away is subtracted from them, and the receiver gets nothing for it. This blocks the mint, transfer, burn trick. People who buy LP second-hand earn nothing.
- The operator can be a 2-of-3 quorum stake script instead of a single key, the sponsor can veto a bad root during the dispute window, and the admin pause only stops new campaigns. Live ones keep working.
- Each user claims their own share with an on-chain Merkle proof and receives a claim receipt token. The operator sends one transaction per root, whatever the number of users.

## Who pays

- The sponsor funds the reward budget and pays the campaign setup transactions.
- Each user pays the network fee of their own claim transaction (pull model). The operator submits one root transaction whether there are 50 or 16,384 leaves, while total network fees still scale with the number of claims.
- Assumption: sponsors will pay a small fee for payouts anyone can check.

## Revenue model

- **Protocol fee on funded campaigns (primary):** a 2% to 3% fee on the budget, taken at creation. Not in this build; planned for mainnet after external audit.
- **Managed attribution and quorum operation (secondary):** running the attribution indexer, multi-signer quorum, and JSON evidence exports for treasuries and DAOs that do not want to run their own infrastructure.
- **Example numbers:** if $1M to $2M of budgets used it each year, a 3% fee would bring $30k to $60k with low server costs. That is a rough estimate, not a forecast.

## Costs

- Building and maintaining the on-chain validators, the off-chain library and the frontend.
- Security audits of the validators before mainnet. Assumption: at least one external audit is required.
- Running the hosted attribution service: chain data access (for example Blockfrost), compute and storage.
- Support for sponsors setting up their first campaigns.

## Limits

A claim payout requires enough ADA to meet the ledger minimum for its serialized output (around 1.5 ADA with a receipt). New campaigns set `minRewardPerLeaf` to 2 ADA by default and fold smaller dust shares into eligible rewards before publishing, showing the folded holder count on the review screen and rewards table.

- Validator bugs could lock or leak funds. Mitigated by unit tests, property tests, Yaci devnet E2E runs, and the sponsor refund path, but an external security audit is still required before mainnet.
- On sharded campaigns, eligible holders can lock a 5 ADA bond during the dispute window to pause claims until the quorum resolves the dispute (capped at 3 open disputes to bound griefing). Because the quorum resolves disputes and publishes roots, independent watcher signers are still needed so a compromised quorum cannot dismiss a valid dispute.
- Attribution v2 (`LP × slots`) removes "mint just before the cut" gaming and is deployed live on preprod alongside verifiable legacy v1 campaigns. The current preprod demo still uses a self-minted LP token rather than a live DEX pool contract.
- Sharded campaigns (`N = 16` default) lift claim throughput from 1 claim/block to up to 16 claims/block (500 holders in ~10m 40s; 16,000 holders in ~5h 33m instead of ~3.7 days), and the withdraw-zero coordinator closes all 16 shards + Config in one refund transaction (~12.8 KB, ~3.37M mem, ~1.29B cpu). Larger campaigns (up to 64 shards) refund in multiple batches of up to 16 shards.
- A hostile sponsor can delay payouts with vetoes up to `max_vetoes` times, but cannot run out the clock as long as the operator publishes within one dispute window after each veto: creation reserves time for every veto round plus `min_claim_window`.
- Adoption depends on sponsors moving away from manual distribution.

## Status

Six campaigns ran on Cardano preprod across both validators: five on the legacy single-UTxO validator (covering wrong-root veto, 2-of-3 quorum publish, receipts, and transfer-adjusted v1 attribution, with legacy campaigns kept readable in the frontend) and the new 16-shard `sharded_campaign` deployment (`9463c1a8…`) running `v2` time-weighted attribution, `minRewardPerLeaf = 2 ADA`, 2-of-3 quorum root publish, a real 5 ADA holder dispute upheld by the quorum, republish, shard claim with receipt, plus a live 16-shard withdraw-zero batch refund. Every script address, policy ID, and transaction hash is listed in the README and `deployments/preprod.json`.

## Next steps

- External security audit of `sharded_campaign`, `sharded_receipt`, and `quorum` before mainnet.
- Replace the demo LP token with a live DEX pool integration (Minswap / Splash / SundaeSwap) on preprod and mainnet.
- Move quorum signers to independent watchers / DAO treasuries with a signer rotation process.
- Run a pilot campaign with a Cardano DEX partner.
