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

Projects that run incentive campaigns on Cardano (liquidity rewards, usage rewards, airdrops) usually compute who gets what in a private script, distribute payouts manually from a single admin key, and cannot hand treasuries or users a verifiable reconciliation. Users cannot check the numbers, sponsors must trust a single operator key, and pushing payouts address by address is slow and expensive.

reward-proof addresses these gaps directly:
- **Reproducible attribution and auditable evidence:** anyone can recompute the reward split from on-chain LP history in the browser, verify the published Merkle root, and export a SHA-256 fingerprinted JSON evidence bundle. Outgoing LP transfers from a minter are deducted without crediting secondary recipients, preventing mint-transfer-burn gaming while keeping secondary purchases at zero.
- **No single-key failure mode:** a 2-of-3 quorum stake script publishes roots, the sponsor can veto a bad root during the dispute window, and protocol Settings can only pause *new* campaign creation—never freeze a live campaign's publish, veto, claim, or refund path.
- **Pull-based payouts:** each user claims their own share with an on-chain Merkle proof and receives a claim receipt token, keeping marginal operator transaction cost near zero as participant count grows.

## Who pays

- The sponsor funds the reward budget and pays the campaign setup transactions.
- Each user pays the network fee of their own claim transaction (pull model). Because the operator only submits one root transaction regardless of whether there are 50 or 16,384 leaves in a campaign, transaction cost does not scale with user count.
- Assumption: sponsors and DAOs value verifiable distribution, quorum governance, and audit-ready reconciliation enough to pay a protocol fee on top of the budget.

## Revenue model

- **Protocol fee on funded campaigns (primary, Merkl-style model):** a 2%–3% fee on the campaign budget at creation (following the established DeFi incentive benchmark, where Merkl charges a 3% standard fee on the first $1M). Not yet enforced on-chain in this hackathon build; planned for mainnet after external audit.
- **Managed attribution & quorum service (secondary, recurring B2B):** operated attribution pipelines, multi-signer quorum operation, and audit-ready reconciliation reports (SHA-256 evidence exports) for treasuries and DAOs that do not want to run their own indexers.
- **Grounded unit economics:** channeling $1M–$2M/year in Cardano incentive budgets at a 3% fee generates $30k–$60k/year with low infrastructure overhead (indexer/API + minimal compute), funding ongoing maintenance and security audits without relying on token speculation.

## Costs

- Building and maintaining the on-chain validators, the off-chain library and the frontend.
- Security audits of the validators before mainnet. Assumption: at least one external audit is required.
- Running the hosted attribution service: chain data access (for example Blockfrost), compute and storage.
- Support for sponsors setting up their first campaigns.

## Risks

- Validator bugs could lock or leak funds. Mitigated by audits, testnet runs and the sponsor refund path, but not removed.
- A wrong attribution that the sponsor does not veto in time is final for that campaign.
- The operator role is a point of trust and failure: it may not publish, or publish late. A campaign can name a quorum as operator, such as 2 of 3 signers, so no single key can publish a root. The sponsor refund path covers an operator that never publishes.
- A hostile sponsor can delay payouts with vetoes, up to `max_vetoes` times, but cannot avoid them: after the last veto the next root cannot be vetoed. A sponsor could try to veto at the last moment so that no time is left to publish again and then refund. The validator blocks this: a campaign must be created with a claim deadline that leaves room for every veto, a new root and the claim window. The operator must publish within one dispute window after each veto, which a quorum or an automated operator can do. Holders can read the terms on chain before they take part.
- Assumption: claim fees stay low enough that small rewards are still worth claiming.
- Adoption depends on sponsors moving away from manual distribution.

## Status

Four campaigns ran on Cardano preprod: three on the initial validator (covering wrong-root veto, republish, browser + CLI claims, and receipts) and the current campaign on the redeployed validator with a 2-of-3 quorum operator and full browser + CLI claims with receipts. Every script address, policy ID, and transaction hash is listed in the README.

## Next steps

- Let the quorum signers be a DAO or an independent set of watchers, and add a signer rotation process.

- DEX integration: compute rewards directly from DEX activity such as liquidity provision.
- Sharded budgets: split large campaigns across several budget outputs so many users can claim at the same time.
- Extend attribution to time-weighted liquidity (TWAP) and live DEX pool contracts.
- Run a pilot campaign with a real DEX partner on preprod.
- External audit before mainnet.
