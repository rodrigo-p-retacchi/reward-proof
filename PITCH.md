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
```



1. A sponsor funds a campaign with a reward budget.
2. An operator computes the reward split off-chain, reproducibly, and publishes its Merkle root on-chain.
3. During a dispute window the sponsor can veto the root.
4. Once the window closes, each user claims their own reward with an on-chain Merkle proof.
5. After the claim deadline the sponsor takes back whatever was not claimed.

## Problem

Projects that run incentive campaigns (liquidity rewards, usage rewards, airdrops) usually compute who gets what in a private script and then send payments themselves. Users cannot check the numbers, the sponsor has to trust the operator, and paying many addresses one by one is slow and costly. reward-proof makes the split reproducible by anyone, gives the sponsor a veto before money moves, and lets each user pull their own reward instead of waiting for a push.

## Who pays

- The sponsor funds the reward budget and pays the campaign setup transactions.
- Each user pays the fee of their own claim transaction.
- Assumption: sponsors value verifiable distribution and the veto enough to pay a protocol fee on top of the budget.

## Revenue model

- Protocol fee per campaign, charged when the campaign is funded. Assumption: a flat or percentage fee is acceptable to sponsors; the level is not set yet.
- Hosted attribution service: the operator side as a service that ingests campaign data, computes the split, builds the tree and publishes the root, so sponsors do not run it themselves.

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

Three campaigns ran on preprod: funded, root published and every reward claimed, from the browser with a CIP-30 wallet and from the command line, with receipts. A fourth campaign has a 2 of 3 quorum as its operator. The transactions are listed in the README.

## Next steps

- Let the quorum signers be a DAO or an independent set of watchers, and add a signer rotation process.

- DEX integration: compute rewards directly from DEX activity such as liquidity provision.
- Sharded budgets: split large campaigns across several budget outputs so many users can claim at the same time.
- Count LP transfers between holders in the attribution, not only mints and burns.
- Run a pilot campaign with a real DEX partner on preprod.
- External audit before mainnet.
