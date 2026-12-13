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



1. A sponsor funds a campaign with a reward budget.
2. An operator computes the reward split off-chain, reproducibly, and publishes its Merkle root on-chain.
3. During a dispute window the sponsor can veto the root.
4. Once the window closes, each user claims their own reward with an on-chain Merkle proof.
5. After the claim deadline the sponsor takes back whatever was not claimed.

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

A claim payout requires enough ADA to meet the ledger minimum for its serialized output. Around 1.5 ADA is a planning estimate. The actual minimum depends on the assets, datum and protocol parameters.


- Validator bugs could lock or leak funds. Mitigated by audits, testnet runs and the sponsor refund path, but not removed.
- A wrong attribution that the sponsor does not veto in time is final for that campaign.
- Holders can check every payout, but only the sponsor can veto, so the design assumes the sponsor and operator do not collude.
- Attribution v1 (used on the live preprod campaigns) counts net LP without time-weighting; attribution v2 (`attributionVersion: 2`, now implemented in off-chain and frontend) removes "mint just before the cut" gaming while keeping all v1 campaigns verifiable.
- The current client waits for each spend of the shared campaign UTxO before building the next claim. At one claim per block and a modeled 20 seconds per block, that is about 180 claims/hour, which works for hundreds of users but requires sharded UTxOs for tens of thousands.
- The operator role is a point of trust and failure: it may not publish, or publish late. A campaign can name a quorum as operator, such as 2 of 3 signers, so no single key can publish a root. The sponsor refund path covers an operator that never publishes.
- A hostile sponsor can delay payouts with vetoes, up to `max_vetoes` times, but cannot avoid them as long as the operator publishes within one dispute window after each veto: a campaign must be created with a claim deadline that leaves room for every veto, a new root and the claim window, and after the last veto the next root stands. Holders can read the terms on chain before they take part.
- Assumption: claim fees stay low enough that small rewards are still worth claiming.
- Adoption depends on sponsors moving away from manual distribution.

## Status

Five campaigns ran on Cardano preprod: three on the initial validator (covering wrong-root veto, republish, browser + CLI claims, and receipts) and two on the current validator with a 2-of-3 quorum operator (one settled with both claims and receipts, and the current active campaign with wrong-root veto, quorum republish, transfer-adjusted attribution, and an open claim). Every script address, policy ID, and transaction hash is listed in the README.

## Next steps

- Let the quorum signers be a DAO or an independent set of watchers, and add a signer rotation process.

- DEX integration: compute rewards directly from DEX activity such as liquidity provision.
- Sharded budgets: split large campaigns across several budget outputs so many users can claim at the same time.
- Extend attribution to time-weighted liquidity (TWAP) and live DEX pool contracts.
- Run a pilot campaign with a real DEX partner on preprod.
- External audit before mainnet.
