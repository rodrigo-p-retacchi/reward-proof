# Reward campaign protocol

A sponsor locks a budget. An operator publishes a Merkle root of the rewards,
computed off-chain in a reproducible way. The sponsor can veto the root during
a dispute window. After the window, each user claims with a proof. After the
claim deadline, the sponsor takes back what is left.

## Actors

| Actor | Role |
|---|---|
| Sponsor | Creates and funds the campaign, vetoes roots, takes the refund. |
| Operator | Publishes the Merkle root. It is one key or a quorum script. |
| User | Receives a reward. Anyone can submit the claim on their behalf. |
| Admin | Can pause the creation of new campaigns through Settings. |

Sponsor and operator are credentials: a key signs, a script runs as a
withdrawal.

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

## Assets

- **Campaign NFT**: policy is the `campaign` script hash. Name is
  `blake2b_256(serialise_data(seed))`, where `seed` is spent at creation.
- **Reward**: ADA or one native token per campaign.
- **Receipt**: one token per paid claim. The policy is the `receipt` script,
  parameterised by the `campaign` script hash. The name is
  `blake2b_224(campaign_id ++ index)`, with the index as 8 bytes big endian.

## Datum

| Field | Meaning |
|---|---|
| `campaign_id` | NFT name |
| `sponsor`, `operator` | Credentials |
| `reward_policy`, `reward_name` | Reward asset, both empty for ADA |
| `reserve` | Lovelace that claims cannot take, for the minimum UTxO value |
| `dispute_window` | Minimum time between publication and the first claim, ms |
| `min_claim_window` | Minimum time left to claim after the dispute window, ms |
| `claim_deadline` | Last moment to claim, POSIX ms |
| `max_vetoes`, `vetoes` | Veto limit and count |
| `phase` | `Funded`, `Proposed { root, total_leaves, total_amount, dispute_end }`, `Vetoed` |
| `claimed` | Bitmap, one bit per leaf, most significant bit first |

## Merkle tree

```
leaf = blake2b_256(0x00 ++ index:8 ++ pkh:28 ++ skh:28 ++ amount:16)
node = blake2b_256(0x01 ++ left ++ right)
```

Integers are big endian. `skh` is 28 zero bytes when there is no stake key.
The tree is padded with 32 zero bytes to the next power of two. The proof
length is the tree depth for `total_leaves`.

## Attribution

The reward split comes from the history of one LP token (`lpUnit`) over the
inclusive slot window `[fromSlot, toSlot]`. A holder is a payment key hash and
a stake key hash, as in the leaf. Every campaign manifest sets an
`attributionVersion` (omitted means `1`).

For each transaction that moves the LP token, the off-chain code compares the
LP each holder puts in with the LP each holder gets back:

- A mint adds to `minted` for the holders that receive the new LP.
- A burn adds to `burned` for the holders that give it up.
- Any other transfer adds to `transferredOut` for the holders that end with
  less LP than they started with. Nobody is credited for LP they receive.

The historical deployment with `includeTransfers: false` reads mint and burn
transactions only. Ordinary transfers do not affect that deployment's split.
The current campaign includes outgoing transfers.

### Version 1 (`attributionVersion: 1`, net mint)

`net = max(0, minted - burned - transferredOut)` inside `[fromSlot, toSlot]`
and `amount = budget * net / sum(net)`, rounded down. A holder with an amount
of zero gets no leaf. Leaves are sorted by payment key hash, then stake key
hash, and indexed from 0. The rounding dust stays in the campaign and goes back
to the sponsor with the refund.

Example, from the current preprod campaign with 100 ADA: wallet A mints 600 LP.
Wallet B mints 400, burns 100 and sends 50 to another wallet. The nets are 600
and 250, so A gets 70.588235 ADA and B gets 29.411764 ADA. The wallet that
received the 50 LP gets no credit for it.

### Version 2 (`attributionVersion: 2`, time-weighted)

Version 2 keeps the same anti-gaming rules (only minted LP counts; burns and
outgoing transfers subtract from the slot they occur; received transfers earn
nothing) and weights each holder's counted LP balance by the number of slots
held inside `[fromSlot, toSlot]`:

- Counted balance from events before `fromSlot` carries into `fromSlot`.
- At each slot `s` in `[fromSlot, toSlot]` with an event, the previous counted
  balance is multiplied by `s - cursor`, then updated to `max(0, balance + delta)`.
- After the last event, the remaining counted balance is multiplied by
  `(toSlot + 1) - cursor`.
- With a positive `minRewardPerLeaf`, holders whose share rounds below the minimum are dropped from the lowest weight up and their weight is
  redistributed before final floor division.
- `amount = budget * weight / sum(weight)`, rounded down (all `bigint`, no
  floating point). Same leaf sort and indexing as v1; dust stays for the refund.

Worked example (`budget = 100 ADA`, window `[100, 199]`, 100 slots):
- Wallet A mints `600 LP` at slot `100` and holds until slot `199`:
  `weight = 600 * 100 = 60,000`.
- Wallet B mints `600 LP` at slot `198` (1 slot before `toSlot`) and holds
  through slot `199` (2 slots): `weight = 600 * 2 = 1,200`.
- Total weight = `61,200`. A receives `100,000,000 * 60,000 / 61,200 =
  98,039,215` lovelace (`98.04 ADA`); B receives `1,960,784` lovelace (`1.96 ADA`).
- Without a minimum, a floor-to-zero share produces no leaf. Its fractional
  entitlement stays in the rounding dust. Dust is strictly less than the
  number of positive-weight participants before rounding.
- If both hold from `fromSlot` through `toSlot`, v2 produces the exact same
  split as v1.

## Transactions

| Action | Signed by | Time | Effect |
|---|---|---|---|
| Create | Sponsor | `claim_deadline >= upper + 2 * (max_vetoes + 1) * dispute_window + min_claim_window` | Spends the seed, mints the NFT, locks the budget |
| PublishRoot | Operator | `dispute_end >= upper + dispute_window` and `dispute_end + min_claim_window <= claim_deadline` | `Funded` or `Vetoed` to `Proposed` |
| Veto | Sponsor | `upper <= dispute_end` | `Proposed` to `Vetoed` |
| Claim | Nobody required | `lower >= dispute_end` and `upper <= claim_deadline` | Sets the bit, pays the leaf address |
| Refund | Sponsor | `lower > claim_deadline` | Burns the NFT, releases the funds |

`lower` and `upper` are the finite bounds of the transaction validity range.

The claim payment goes to the exact payment and stake credentials of the leaf,
with the spent campaign output reference as inline datum.

### Receipt

A claim can mint one receipt. The `receipt` policy accepts the mint only when
all of these hold:

- the transaction spends a campaign output with a `Claim` redeemer;
- the minted name is the receipt name of that claim's index;
- exactly one receipt is minted;
- the claim payment output holds the receipt.

A receipt is a proof of payment. It does not prevent a second claim: the
bitmap does. Anyone can burn a receipt they hold.

### Quorum operator

The operator credential can be the `quorum` stake script. It has two
parameters: the list of signer key hashes and a threshold.

- The withdraw handler passes when at least `threshold` signers are in the
  required signers of the transaction. Each signer counts once.
- The terms must be valid: every signer is a 28-byte key hash, the signers are
  distinct, and the threshold is between 1 and the number of signers.
- The publish handler accepts only the registration of the credential. It
  refuses de-registration and delegation.
- The stake credential must be registered once before it can be used.
- The campaign validator is unchanged. A script operator is authorized by a
  withdrawal from that script in the same transaction.

## Invariants

1. One campaign NFT per seed. It never leaves the campaign state.
2. The campaign output holds the NFT, the reward and ADA, with no other asset.
3. Funds leave only through a proven claim or the refund after the deadline.
4. Each leaf index is paid at most once.
5. No claim happens before the dispute window ends.
6. The sponsor vetoes only inside the window, at most `max_vetoes` times.
7. A published root always leaves at least `min_claim_window` to claim.
8. The pause blocks Create only. It never blocks PublishRoot, Veto, Claim or
   Refund, so a pause cannot freeze one side of a live campaign.
9. With a quorum operator, a root needs the approval of `threshold` distinct signers.
10. A sponsor cannot run out the clock with late vetoes. Create reserves two
    dispute windows for each of the `max_vetoes + 1` roots: one for the
    operator to publish and one for the sponsor to check. If the operator
    publishes each root within one dispute window after the campaign is
    created or vetoed, the last root still leaves `min_claim_window` before
    `claim_deadline`, even when the sponsor vetoes at the last moment of
    every window.
11. The campaign address has no stake credential, so nobody earns staking
    rewards on the budget.

## Trust and limits

- The chain does not check that the root matches the attribution rules or that
  the leaf amounts add up to `total_amount`. Anyone can recompute the root, and
  the sponsor vetoes a wrong one. After the last veto, the next root stands.
- A claim pays at most the budget above `reserve`.
- One campaign UTxO allows one claim per block.
- `total_leaves` is limited to 16384.
- The bitmap grows with `total_leaves`, and so does the minimum ADA of the
  campaign output: about 2 ADA for a few leaves, 2.6 ADA for 1000, 4.8 ADA
  for 5000 and 11.1 ADA for 16384. In an ADA campaign the reserve must cover
  it. The off-chain code refuses to publish a root when the reserve is too
  small. If it did, claims would fail, and the sponsor would still get the
  funds back with the refund after the deadline.
- A small ADA reward is raised to the minimum ADA of the payout output (about
  1.5 ADA with a receipt). The campaign releases only the leaf amount; the
  wallet that submits the claim pays the difference.
- The chain checks the proof against `total_leaves`, not the count of the
  real tree. A true root published with a wrong `total_leaves` blocks the
  claims. The root check in the frontend compares the leaf count too, so the
  sponsor sees a mismatch and vetoes.
- Invariant 10 counts time from the upper bound of each publish transaction.
  The off-chain code keeps that bound within half a dispute window and
  refuses windows shorter than the transaction validity.
- When a campaign does not name an operator, the off-chain code makes the
  sponsor the operator. Name a quorum or another party for a campaign where
  the sponsor must not publish.
- ADA or tokens sent to the campaign address without the campaign NFT are
  locked forever. They do not affect the campaign.
- Attribution v1 counts net LP mints, burns and outgoing transfers inside the
  slot window without time-weighting. Attribution v2 (`attributionVersion: 2`)
  weights counted LP by slots held so minting right before `toSlot` cannot
  capture a full-window share. In both versions, LP bought second-hand earns
  nothing and LP sent to a script, such as a farm, counts as sent away.
- The off-chain code refuses a mint or burn transaction that moves LP through
  a script address, or that moves other LP in the same transaction.
- A reward leaf holds a key stake credential or none. An address with a
  script stake credential cannot be a reward holder.
- The receipt is optional. A claim built by another tool can pay the leaf
  without a receipt, and it is still valid.
- The quorum credential is registered with the legacy registration
  certificate, which needs no script witness, so the publish handler does not
  run then. The publish handler refuses de-registration, so the 2 ADA
  registration deposit stays locked. This is a choice: a quorum that could
  de-register could be replaced under a live campaign.
- Validity bounds follow the ledger: the upper bound is exclusive. A
  transaction built close to a deadline must end its validity before it.
- CIP-30 wallets report network 0 for every test network. The frontend checks
  that the wallet is on a test network. A wallet on preview will fail when it
  builds the transaction, with a provider error.
- Amounts are integers of any size on chain. The off-chain client refuses
  datum integers above the safe JavaScript range for times and counts; the
  reward amounts are bigint and have no limit.

## Implementation

`on-chain/validators/campaign.ak`, `on-chain/validators/receipt.ak`,
`on-chain/validators/quorum.ak` and `on-chain/lib/reward_proof/`.
