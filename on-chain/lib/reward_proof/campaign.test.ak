use aiken/collection/list
use aiken/interval
use cardano/address.{Address, Inline, Script, VerificationKey}
use cardano/assets.{Assets, add, from_asset, from_lovelace}
use cardano/transaction.{
  InlineDatum, Input, Output, OutputReference, Transaction, placeholder,
}
use contracts_library/dao/utils.{token_name_from_ref}
use helpers.{
  mock_input, mock_output_reference, test_settings_policy,
  test_settings_token_name, with_settings,
}
use reward_proof/bitmap
use reward_proof/campaign
use reward_proof/merkle.{no_stake}
use reward_proof/quorum
use reward_proof/sharded_scenario
use reward_proof/types.{
  CampaignDatum, Claim, Funded, Proposed, PublishRoot, Refund, SpendRedeemer,
  Veto, Vetoed,
}

const script_hash = #"aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"

const sponsor_key = #"51515151515151515151515151515151515151515151515151515151"

const operator_key = #"0b0b0b0b0b0b0b0b0b0b0b0b0b0b0b0b0b0b0b0b0b0b0b0b0b0b0b0b"

const attacker_key = #"eeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee"

const stake_key = #"57575757575757575757575757575757575757575757575757575757"

const token_policy = #"cccccccccccccccccccccccccccccccccccccccccccccccccccccccc"

const junk_policy = #"dddddddddddddddddddddddddddddddddddddddddddddddddddddddd"

const reserve = 5_000_000

const budget = 50_000_000

const amount = 10_000_000

const deadline = 100_000

const dispute_end = 10_000

fn seed() -> OutputReference {
  mock_output_reference(1)
}

fn own_ref() -> OutputReference {
  mock_output_reference(5)
}

fn name() -> ByteArray {
  token_name_from_ref(seed())
}

fn user(index: Int) -> ByteArray {
  when index is {
    0 -> #"10101010101010101010101010101010101010101010101010101010"
    1 -> #"11111111111111111111111111111111111111111111111111111112"
    2 -> #"12121212121212121212121212121212121212121212121212121212"
    3 -> #"13131313131313131313131313131313131313131313131313131313"
    _ -> #"14141414141414141414141414141414141414141414141414141414"
  }
}

fn user_stake(index: Int) -> ByteArray {
  if index == 3 {
    stake_key
  } else {
    no_stake
  }
}

fn leaf(index: Int) -> ByteArray {
  merkle.leaf_hash(index, user(index), user_stake(index), amount)
}

fn pad() -> ByteArray {
  #"0000000000000000000000000000000000000000000000000000000000000000"
}

fn level_0() -> List<ByteArray> {
  [leaf(0), leaf(1), leaf(2), leaf(3), leaf(4), pad(), pad(), pad()]
}

fn up(nodes: List<ByteArray>) -> List<ByteArray> {
  when nodes is {
    [left, right, ..rest] -> [merkle.node_hash(left, right), ..up(rest)]
    _ -> []
  }
}

fn root() -> ByteArray {
  expect [top] = up(up(up(level_0())))
  top
}

fn sibling(nodes: List<ByteArray>, position: Int) -> ByteArray {
  let other = if position % 2 == 0 {
    position + 1
  } else {
    position - 1
  }
  expect Some(node) = list.at(nodes, other)
  node
}

fn proof(index: Int) -> List<ByteArray> {
  [
    sibling(level_0(), index),
    sibling(up(level_0()), index / 2),
    sibling(up(up(level_0())), index / 4),
  ]
}

fn funded() -> CampaignDatum {
  CampaignDatum {
    campaign_id: name(),
    sponsor: VerificationKey(sponsor_key),
    operator: VerificationKey(operator_key),
    reward_policy: "",
    reward_name: "",
    reserve,
    dispute_window: 1_000,
    min_claim_window: 2_000,
    claim_deadline: deadline,
    max_vetoes: 2,
    vetoes: 0,
    phase: Funded,
    claimed: "",
  }
}

fn proposed() -> CampaignDatum {
  CampaignDatum {
    ..funded(),
    phase: Proposed {
      root: root(),
      total_leaves: 5,
      total_amount: budget,
      dispute_end,
    },
    claimed: #"00",
  }
}

fn campaign_value(lovelace: Int) -> Assets {
  from_lovelace(lovelace) |> add(script_hash, name(), 1)
}

fn campaign_output(value: Assets, datum: CampaignDatum) -> Output {
  let data: Data = datum
  Output {
    address: address.from_script(script_hash),
    value,
    datum: InlineDatum(data),
    reference_script: None,
  }
}

fn campaign_input(value: Assets, datum: CampaignDatum) -> Input {
  Input { output_reference: own_ref(), output: campaign_output(value, datum) }
}

fn run(datum: CampaignDatum, redeemer: SpendRedeemer, tx: Transaction) -> Bool {
  campaign.spend(Some(datum), redeemer, own_ref(), tx)
}

fn payment(pkh: ByteArray, skh: ByteArray, value: Assets) -> Output {
  let stake = if skh == no_stake {
    None
  } else {
    Some(Inline(VerificationKey(skh)))
  }
  let data: Data = own_ref()
  Output {
    address: Address {
      payment_credential: VerificationKey(pkh),
      stake_credential: stake,
    },
    value,
    datum: InlineDatum(data),
    reference_script: None,
  }
}

fn claim(index: Int) -> SpendRedeemer {
  Claim {
    index,
    pkh: user(index),
    skh: user_stake(index),
    amount,
    proof: proof(index),
    out_ix: 0,
    pay_ix: 1,
  }
}

fn after_claim() -> CampaignDatum {
  CampaignDatum { ..proposed(), claimed: #"80" }
}

fn claim_tx(next: Output, paid: Output) -> Transaction {
  Transaction {
    ..placeholder,
    inputs: [campaign_input(campaign_value(reserve + budget), proposed())],
    outputs: [next, paid],
    validity_range: interval.between(dispute_end, dispute_end + 500),
  }
}

fn good_next() -> Output {
  campaign_output(campaign_value(reserve + budget - amount), after_claim())
}

fn good_payment() -> Output {
  payment(user(0), no_stake, from_lovelace(amount))
}

fn good_claim_tx() -> Transaction {
  claim_tx(good_next(), good_payment())
}

test claim_succeeds() {
  run(proposed(), claim(0), good_claim_tx())
}

test claim_succeeds_with_stake_key_leaf() {
  let next = campaign_output(
    campaign_value(reserve + budget - amount),
    CampaignDatum { ..proposed(), claimed: #"10" },
  )
  run(
    proposed(),
    claim(3),
    claim_tx(next, payment(user(3), stake_key, from_lovelace(amount))),
  )
}

test claim_rejects_double_claim() fail {
  run(after_claim(), claim(0), good_claim_tx())
}

test claim_rejects_proof_for_other_index() fail {
  let redeemer = Claim {
    index: 1,
    pkh: user(0),
    skh: no_stake,
    amount,
    proof: proof(0),
    out_ix: 0,
    pay_ix: 1,
  }
  let next = campaign_output(
    campaign_value(reserve + budget - amount),
    CampaignDatum { ..proposed(), claimed: #"40" },
  )
  run(proposed(), redeemer, claim_tx(next, good_payment()))
}

fn claim_with_proof(nodes: List<ByteArray>) -> SpendRedeemer {
  Claim {
    index: 0,
    pkh: user(0),
    skh: no_stake,
    amount,
    proof: nodes,
    out_ix: 0,
    pay_ix: 1,
  }
}

test claim_rejects_short_proof() fail {
  run(proposed(), claim_with_proof(list.take(proof(0), 2)), good_claim_tx())
}

test claim_rejects_long_proof() fail {
  run(proposed(), claim_with_proof([pad(), ..proof(0)]), good_claim_tx())
}

test claim_rejects_index_out_of_range() fail {
  let redeemer = Claim {
    index: 5,
    pkh: user(0),
    skh: no_stake,
    amount,
    proof: proof(0),
    out_ix: 0,
    pay_ix: 1,
  }
  run(proposed(), redeemer, good_claim_tx())
}

test claim_rejects_inflated_amount() fail {
  let redeemer = Claim {
    index: 0,
    pkh: user(0),
    skh: no_stake,
    amount: amount + 1,
    proof: proof(0),
    out_ix: 0,
    pay_ix: 1,
  }
  run(proposed(), redeemer, good_claim_tx())
}

test claim_rejects_other_payee() fail {
  run(
    proposed(),
    claim(0),
    claim_tx(
      good_next(),
      payment(attacker_key, no_stake, from_lovelace(amount)),
    ),
  )
}

test claim_rejects_underpayment() fail {
  run(
    proposed(),
    claim(0),
    claim_tx(good_next(), payment(user(0), no_stake, from_lovelace(amount - 1))),
  )
}

test claim_rejects_relayer_stake_key() fail {
  run(
    proposed(),
    claim(0),
    claim_tx(good_next(), payment(user(0), attacker_key, from_lovelace(amount))),
  )
}

test claim_rejects_payment_tagged_for_other_input() fail {
  let other: Data = mock_output_reference(6)
  let paid = Output { ..good_payment(), datum: InlineDatum(other) }
  run(proposed(), claim(0), claim_tx(good_next(), paid))
}

test claim_rejects_overdraw() fail {
  let next = campaign_output(
    campaign_value(reserve + budget - amount - 1),
    after_claim(),
  )
  run(proposed(), claim(0), claim_tx(next, good_payment()))
}

test claim_rejects_unmarked_bitmap() fail {
  let next = campaign_output(
    campaign_value(reserve + budget - amount),
    proposed(),
  )
  run(proposed(), claim(0), claim_tx(next, good_payment()))
}

test claim_rejects_altered_datum() fail {
  let next = campaign_output(
    campaign_value(reserve + budget - amount),
    CampaignDatum { ..after_claim(), sponsor: VerificationKey(attacker_key) },
  )
  run(proposed(), claim(0), claim_tx(next, good_payment()))
}

test claim_rejects_other_stake_on_continuation() fail {
  let next = Output {
    ..good_next(),
    address: Address {
      payment_credential: Script(script_hash),
      stake_credential: Some(Inline(VerificationKey(attacker_key))),
    },
  }
  run(proposed(), claim(0), claim_tx(next, good_payment()))
}

test claim_rejects_junk_tokens() fail {
  let value = campaign_value(reserve + budget - amount)
    |> add(junk_policy, "junk", 1)
  run(
    proposed(),
    claim(0),
    claim_tx(campaign_output(value, after_claim()), good_payment()),
  )
}

test claim_rejects_utxo_without_nft() fail {
  let tx = Transaction {
    ..good_claim_tx(),
    inputs: [campaign_input(from_lovelace(reserve + budget), proposed())],
    outputs: [
      campaign_output(from_lovelace(reserve + budget - amount), after_claim()),
      good_payment(),
    ],
  }
  run(proposed(), claim(0), tx)
}

fn claim_in(from: Int, to: Int) -> Bool {
  let tx = Transaction {
    ..good_claim_tx(),
    validity_range: interval.between(from, to),
  }
  run(proposed(), claim(0), tx)
}

test claim_succeeds_at_time_limits() {
  claim_in(dispute_end, deadline)
}

test claim_rejects_inside_dispute_window() fail {
  claim_in(dispute_end - 1, dispute_end + 500)
}

test claim_rejects_after_deadline() fail {
  claim_in(deadline - 10, deadline + 1)
}

test claim_rejects_unbounded_range() fail {
  let tx = Transaction {
    ..good_claim_tx(),
    validity_range: interval.everything,
  }
  run(proposed(), claim(0), tx)
}

test claim_rejects_without_upper_bound() fail {
  let tx = Transaction {
    ..good_claim_tx(),
    validity_range: interval.after(dispute_end),
  }
  run(proposed(), claim(0), tx)
}

test claim_works_while_paused() {
  run(proposed(), claim(0), good_claim_tx() |> with_settings(True))
}

test claim_last_leaf_leaves_reserve() {
  let before = CampaignDatum { ..proposed(), claimed: #"78" }
  let after = CampaignDatum { ..proposed(), claimed: #"f8" }
  let tx = Transaction {
    ..good_claim_tx(),
    inputs: [campaign_input(campaign_value(reserve + amount), before)],
    outputs: [campaign_output(campaign_value(reserve), after), good_payment()],
  }
  run(before, claim(0), tx)
}

test claim_rejects_eating_the_reserve() fail {
  let tx = Transaction {
    ..good_claim_tx(),
    inputs: [campaign_input(campaign_value(reserve + amount - 1), proposed())],
    outputs: [
      campaign_output(campaign_value(reserve - 1), after_claim()),
      good_payment(),
    ],
  }
  run(proposed(), claim(0), tx)
}

fn token_datum(datum: CampaignDatum) -> CampaignDatum {
  CampaignDatum { ..datum, reward_policy: token_policy, reward_name: "RWD" }
}

fn token_value(tokens: Int) -> Assets {
  campaign_value(reserve) |> add(token_policy, "RWD", tokens)
}

fn token_claim(left: Int) -> Bool {
  let tx = Transaction {
    ..good_claim_tx(),
    inputs: [campaign_input(token_value(budget), token_datum(proposed()))],
    outputs: [
      campaign_output(token_value(left), token_datum(after_claim())),
      payment(
        user(0),
        no_stake,
        from_lovelace(1_500_000) |> add(token_policy, "RWD", amount),
      ),
    ],
  }
  run(token_datum(proposed()), claim(0), tx)
}

test claim_succeeds_with_token_reward() {
  token_claim(budget - amount)
}

test claim_rejects_token_overdraw() fail {
  token_claim(budget - amount - 1)
}

fn published(from_datum: CampaignDatum, end: Int) -> CampaignDatum {
  CampaignDatum {
    ..from_datum,
    phase: Proposed {
      root: root(),
      total_leaves: 5,
      total_amount: budget,
      dispute_end: end,
    },
    claimed: #"00",
  }
}

fn publish_with(total: Int) -> SpendRedeemer {
  PublishRoot { root: root(), total_leaves: 5, total_amount: total, out_ix: 0 }
}

fn publish_tx(
  before: CampaignDatum,
  next: CampaignDatum,
  signer: ByteArray,
  upper: Int,
) -> Transaction {
  Transaction {
    ..placeholder,
    inputs: [campaign_input(campaign_value(reserve + budget), before)],
    outputs: [campaign_output(campaign_value(reserve + budget), next)],
    validity_range: interval.between(upper - 500, upper),
    extra_signatories: [signer],
  }
    |> with_settings(False)
}

fn publish_at(
  before: CampaignDatum,
  signer: ByteArray,
  upper: Int,
  end: Int,
) -> Bool {
  let tx = publish_tx(before, published(before, end), signer, upper)
  run(before, publish_with(budget), tx)
}

test publish_succeeds() {
  publish_at(funded(), operator_key, 5_000, 6_000)
}

test publish_succeeds_after_veto() {
  let vetoed = CampaignDatum { ..funded(), phase: Vetoed, vetoes: 2 }
  publish_at(vetoed, operator_key, 5_000, 6_000)
}

test publish_rejects_non_operator() fail {
  publish_at(funded(), attacker_key, 5_000, 6_000)
}

test publish_rejects_backdated_window() fail {
  publish_at(funded(), operator_key, 5_000, 5_999)
}

test publish_succeeds_with_exact_claim_window() {
  publish_at(funded(), operator_key, deadline - 3_000, deadline - 2_000)
}

test publish_rejects_short_claim_window() fail {
  publish_at(funded(), operator_key, deadline - 2_999, deadline - 1_999)
}

test publish_rejects_replacing_a_live_root() fail {
  publish_at(proposed(), operator_key, 5_000, 6_000)
}

test publish_rejects_total_above_balance() fail {
  let next = CampaignDatum {
    ..funded(),
    phase: Proposed {
      root: root(),
      total_leaves: 5,
      total_amount: budget + 1,
      dispute_end: 6_000,
    },
    claimed: #"00",
  }
  let tx = publish_tx(funded(), next, operator_key, 5_000)
  run(funded(), publish_with(budget + 1), tx)
}

test publish_rejects_prefilled_bitmap() fail {
  let next = CampaignDatum { ..published(funded(), 6_000), claimed: #"ff" }
  let tx = publish_tx(funded(), next, operator_key, 5_000)
  run(funded(), publish_with(budget), tx)
}

test publish_works_while_paused() {
  let tx = publish_tx(funded(), published(funded(), 6_000), operator_key, 5_000)
    |> with_settings(True)
  run(funded(), publish_with(budget), tx)
}

test publish_after_veto_works_while_paused() {
  let vetoed = CampaignDatum { ..funded(), phase: Vetoed, vetoes: 1 }
  let tx = publish_tx(vetoed, published(vetoed, 6_000), operator_key, 5_000)
    |> with_settings(True)
  run(vetoed, publish_with(budget), tx)
}

test publish_needs_no_settings() {
  let tx = Transaction {
    ..publish_tx(funded(), published(funded(), 6_000), operator_key, 5_000),
    reference_inputs: [],
  }
  run(funded(), publish_with(budget), tx)
}

test create_rejects_without_settings() fail {
  create(Transaction { ..good_create_tx(), reference_inputs: [] })
}

test create_rejects_fake_settings() fail {
  let tx = good_create_tx()
  expect [settings] = tx.reference_inputs
  let fake = Input {
    ..settings,
    output: Output { ..settings.output, value: from_lovelace(2_000_000) },
  }
  create(Transaction { ..tx, reference_inputs: [fake] })
}

test create_rejects_a_stake_credential() fail {
  let tx = good_create_tx()
  expect [output] = tx.outputs
  let staked = Output {
    ..output,
    address: Address {
      ..output.address,
      stake_credential: Some(Inline(VerificationKey(sponsor_key))),
    },
  }
  create(Transaction { ..tx, outputs: [staked] })
}

fn vetoed_from(datum: CampaignDatum) -> CampaignDatum {
  CampaignDatum {
    ..datum,
    phase: Vetoed,
    vetoes: datum.vetoes + 1,
    claimed: "",
  }
}

fn veto_with(before: CampaignDatum, signer: ByteArray, upper: Int) -> Bool {
  let tx = Transaction {
    ..placeholder,
    inputs: [campaign_input(campaign_value(reserve + budget), before)],
    outputs: [
      campaign_output(campaign_value(reserve + budget), vetoed_from(before)),
    ],
    validity_range: interval.between(upper - 500, upper),
    extra_signatories: [signer],
  }
  run(before, Veto { out_ix: 0 }, tx)
}

test veto_succeeds_at_window_end() {
  veto_with(proposed(), sponsor_key, dispute_end)
}

test veto_rejects_non_sponsor() fail {
  veto_with(proposed(), operator_key, 9_000)
}

test veto_rejects_after_window() fail {
  veto_with(proposed(), sponsor_key, dispute_end + 1)
}

test veto_rejects_past_the_limit() fail {
  veto_with(CampaignDatum { ..proposed(), vetoes: 2 }, sponsor_key, 9_000)
}

fn refund_with(signer: ByteArray, from: Int, burned: Int) -> Bool {
  let tx = Transaction {
    ..placeholder,
    inputs: [campaign_input(campaign_value(reserve + budget), proposed())],
    mint: from_asset(script_hash, name(), burned),
    validity_range: interval.between(from, from + 500),
    extra_signatories: [signer],
  }
  run(proposed(), Refund, tx)
}

test refund_succeeds_after_deadline() {
  refund_with(sponsor_key, deadline + 1, -1) && campaign.close(
    script_hash,
    Transaction { ..placeholder, mint: from_asset(script_hash, name(), -1) },
  )
}

test refund_rejects_at_deadline() fail {
  refund_with(sponsor_key, deadline, -1)
}

test refund_rejects_non_sponsor() fail {
  refund_with(operator_key, deadline + 1, -1)
}

test refund_rejects_without_burn() fail {
  refund_with(sponsor_key, deadline + 1, 0)
}

test close_rejects_minting() fail {
  campaign.close(
    script_hash,
    Transaction { ..placeholder, mint: from_asset(script_hash, name(), 1) },
  )
}

fn create_tx(
  value: Assets,
  datum: CampaignDatum,
  minted: Assets,
  inputs: List<Input>,
) -> Transaction {
  Transaction {
    ..placeholder,
    inputs,
    outputs: [campaign_output(value, datum)],
    mint: minted,
    validity_range: interval.between(500, 1_000),
    extra_signatories: [sponsor_key],
  }
    |> with_settings(False)
}

fn create(tx: Transaction) -> Bool {
  campaign.create(
    test_settings_policy,
    test_settings_token_name,
    seed(),
    0,
    script_hash,
    tx,
  )
}

fn good_create_tx() -> Transaction {
  create_tx(
    campaign_value(reserve + budget),
    funded(),
    from_asset(script_hash, name(), 1),
    [mock_input(seed())],
  )
}

fn create_with_datum(datum: CampaignDatum) -> Bool {
  create(
    create_tx(
      campaign_value(reserve + budget),
      datum,
      from_asset(script_hash, name(), 1),
      [mock_input(seed())],
    ),
  )
}

test create_succeeds() {
  create(good_create_tx())
}

test create_succeeds_with_token_reward() {
  create(
    create_tx(
      token_value(budget),
      token_datum(funded()),
      from_asset(script_hash, name(), 1),
      [mock_input(seed())],
    ),
  )
}

test create_rejects_two_nfts() fail {
  create(
    Transaction { ..good_create_tx(), mint: from_asset(script_hash, name(), 2) },
  )
}

test create_rejects_wrong_name() fail {
  create(
    Transaction {
      ..good_create_tx(),
      mint: from_asset(script_hash, "other", 1),
    },
  )
}

test create_rejects_unspent_seed() fail {
  create(Transaction { ..good_create_tx(), inputs: [] })
}

test create_rejects_junk_tokens() fail {
  create(
    create_tx(
      campaign_value(reserve + budget) |> add(junk_policy, "junk", 1),
      funded(),
      from_asset(script_hash, name(), 1),
      [mock_input(seed())],
    ),
  )
}

test create_rejects_empty_budget() fail {
  create(
    create_tx(
      campaign_value(reserve),
      funded(),
      from_asset(script_hash, name(), 1),
      [mock_input(seed())],
    ),
  )
}

test create_rejects_preset_root() fail {
  create_with_datum(proposed())
}

test create_rejects_deadline_too_close() fail {
  create_with_datum(CampaignDatum { ..funded(), claim_deadline: 3_999 })
}

test create_rejects_room_for_one_round_with_vetoes_left() fail {
  create_with_datum(
    CampaignDatum { ..funded(), max_vetoes: 1, claim_deadline: 4_000 },
  )
}

test create_rejects_one_unit_below_every_round() fail {
  create_with_datum(CampaignDatum { ..funded(), claim_deadline: 8_999 })
}

test create_succeeds_with_room_for_every_round() {
  create_with_datum(CampaignDatum { ..funded(), claim_deadline: 9_000 })
}

test create_reserves_room_without_vetoes() {
  and {
    create_with_datum(
      CampaignDatum { ..funded(), max_vetoes: 0, claim_deadline: 5_000 },
    ),
    !create_with_datum(
      CampaignDatum { ..funded(), max_vetoes: 0, claim_deadline: 4_999 },
    ),
  }
}

test late_vetoes_cannot_run_out_the_clock() {
  let created = CampaignDatum { ..funded(), claim_deadline: 9_000 }
  let first = published(created, 3_000)
  let after_first = vetoed_from(first)
  let second = published(after_first, 5_000)
  let after_second = vetoed_from(second)
  let third = published(after_second, 7_000)
  and {
    create_with_datum(created),
    publish_at(created, operator_key, 2_000, 3_000),
    veto_with(first, sponsor_key, 3_000),
    publish_at(after_first, operator_key, 4_000, 5_000),
    veto_with(second, sponsor_key, 5_000),
    publish_at(after_second, operator_key, 6_000, 7_000),
    !veto_with(third, sponsor_key, 7_000),
    7_000 + created.min_claim_window <= created.claim_deadline,
  }
}

test create_rejects_without_sponsor() fail {
  create(Transaction { ..good_create_tx(), extra_signatories: [] })
}

test create_rejects_while_paused() fail {
  create(good_create_tx() |> with_settings(True))
}

test claim_rejects_tree_deeper_than_declared() fail {
  let datum = CampaignDatum {
    ..proposed(),
    phase: Proposed {
      root: merkle.node_hash(root(), pad()),
      total_leaves: 5,
      total_amount: budget,
      dispute_end,
    },
  }
  let next = CampaignDatum { ..datum, claimed: #"80" }
  let tx = Transaction {
    ..good_claim_tx(),
    inputs: [campaign_input(campaign_value(reserve + budget), datum)],
    outputs: [
      campaign_output(campaign_value(reserve + budget - amount), next),
      good_payment(),
    ],
  }
  run(datum, claim_with_proof(list.concat(proof(0), [pad()])), tx)
}

test claim_rejects_leaf_beyond_declared_total() fail {
  let extra = merkle.leaf_hash(5, user(4), no_stake, amount)
  let tail = merkle.node_hash(
    merkle.node_hash(leaf(4), extra),
    merkle.node_hash(pad(), pad()),
  )
  let head = sibling(up(up(level_0())), 1)
  let datum = CampaignDatum {
    ..proposed(),
    phase: Proposed {
      root: merkle.node_hash(head, tail),
      total_leaves: 5,
      total_amount: budget,
      dispute_end,
    },
  }
  let next = CampaignDatum { ..datum, claimed: #"04" }
  let redeemer = Claim {
    index: 5,
    pkh: user(4),
    skh: no_stake,
    amount,
    proof: [leaf(4), merkle.node_hash(pad(), pad()), head],
    out_ix: 0,
    pay_ix: 1,
  }
  let tx = Transaction {
    ..good_claim_tx(),
    inputs: [campaign_input(campaign_value(reserve + budget), datum)],
    outputs: [
      campaign_output(campaign_value(reserve + budget - amount), next),
      payment(user(4), no_stake, from_lovelace(amount)),
    ],
  }
  run(datum, redeemer, tx)
}

test claim_rejects_second_claim_of_leaf_one() fail {
  let before = CampaignDatum { ..proposed(), claimed: #"40" }
  let next = campaign_output(
    campaign_value(reserve + budget - amount),
    CampaignDatum { ..proposed(), claimed: #"80" },
  )
  let tx = Transaction {
    ..claim_tx(next, payment(user(1), no_stake, from_lovelace(amount))),
    inputs: [campaign_input(campaign_value(reserve + budget), before)],
  }
  run(before, claim(1), tx)
}

test create_rejects_zero_dispute_window() fail {
  create_with_datum(CampaignDatum { ..funded(), dispute_window: 0 })
}

test create_rejects_zero_claim_window() fail {
  create_with_datum(CampaignDatum { ..funded(), min_claim_window: 0 })
}

test create_rejects_zero_reserve() fail {
  create_with_datum(CampaignDatum { ..funded(), reserve: 0 })
}

test create_rejects_negative_veto_limit() fail {
  create_with_datum(CampaignDatum { ..funded(), max_vetoes: -1 })
}

test create_rejects_used_vetoes() fail {
  create_with_datum(CampaignDatum { ..funded(), vetoes: 1 })
}

test create_rejects_prefilled_bitmap() fail {
  create_with_datum(CampaignDatum { ..funded(), claimed: #"00" })
}

test create_rejects_its_own_policy_as_reward() fail {
  create(
    create_tx(
      campaign_value(reserve) |> add(script_hash, "reward", budget),
      CampaignDatum {
        ..funded(),
        reward_policy: script_hash,
        reward_name: "reward",
      },
      from_asset(script_hash, name(), 1),
      [mock_input(seed())],
    ),
  )
}

const quorum_hash = #"abababababababababababababababababababababababababababab"

fn script_operated() -> CampaignDatum {
  CampaignDatum { ..funded(), operator: Script(quorum_hash) }
}

test publish_succeeds_for_a_script_operator_with_its_withdrawal() {
  let before = script_operated()
  let tx = Transaction {
    ..publish_tx(before, published(before, 6_000), attacker_key, 5_000),
    withdrawals: [Pair(Script(quorum_hash), 0)],
  }
  run(before, publish_with(budget), tx)
}

test publish_rejects_a_script_operator_without_its_withdrawal() fail {
  let before = script_operated()
  run(
    before,
    publish_with(budget),
    publish_tx(before, published(before, 6_000), attacker_key, 5_000),
  )
}

test publish_rejects_a_withdrawal_from_another_script() fail {
  let before = script_operated()
  let tx = Transaction {
    ..publish_tx(before, published(before, 6_000), attacker_key, 5_000),
    withdrawals: [Pair(Script(junk_policy), 0)],
  }
  run(before, publish_with(budget), tx)
}

test publish_rejects_zero_leaves() fail {
  let next = CampaignDatum {
    ..funded(),
    phase: Proposed {
      root: root(),
      total_leaves: 0,
      total_amount: budget,
      dispute_end: 6_000,
    },
    claimed: #"",
  }
  run(
    funded(),
    PublishRoot {
      root: root(),
      total_leaves: 0,
      total_amount: budget,
      out_ix: 0,
    },
    publish_tx(funded(), next, operator_key, 5_000),
  )
}

test publish_rejects_more_than_the_leaf_limit() fail {
  let next = CampaignDatum {
    ..funded(),
    phase: Proposed {
      root: root(),
      total_leaves: 16385,
      total_amount: budget,
      dispute_end: 6_000,
    },
    claimed: bitmap.empty(16385),
  }
  run(
    funded(),
    PublishRoot {
      root: root(),
      total_leaves: 16385,
      total_amount: budget,
      out_ix: 0,
    },
    publish_tx(funded(), next, operator_key, 5_000),
  )
}

test publish_rejects_a_short_root() fail {
  let next = CampaignDatum {
    ..funded(),
    phase: Proposed {
      root: #"abcd",
      total_leaves: 5,
      total_amount: budget,
      dispute_end: 6_000,
    },
    claimed: #"00",
  }
  run(
    funded(),
    PublishRoot {
      root: #"abcd",
      total_leaves: 5,
      total_amount: budget,
      out_ix: 0,
    },
    publish_tx(funded(), next, operator_key, 5_000),
  )
}

test veto_rejects_a_funded_campaign() fail {
  veto_with(funded(), sponsor_key, 5_000)
}

test refund_succeeds_from_a_vetoed_campaign() {
  let vetoed = CampaignDatum { ..funded(), phase: Vetoed, vetoes: 1 }
  let tx = Transaction {
    ..placeholder,
    inputs: [campaign_input(campaign_value(reserve + budget), vetoed)],
    mint: from_asset(script_hash, name(), -1),
    validity_range: interval.between(deadline + 1, deadline + 500),
    extra_signatories: [sponsor_key],
  }
  run(vetoed, Refund, tx)
}

/// Offline examples use the same transaction contexts and validator entry points as the protocol tests.
pub fn scenario_check(action: Int, prior: Int) -> Void {
  expect
    when action is {
      0 ->
        if prior == 0 {
          run(proposed(), claim(0), good_claim_tx())
        } else {
          run(after_claim(), claim(0), good_claim_tx())
        }
      1 ->
        veto_with(
          CampaignDatum { ..proposed(), vetoes: prior },
          sponsor_key,
          9_000,
        )
      2 -> refund_with(sponsor_key, deadline + 1, -1)
      3 ->
        quorum.approved(
          [sponsor_key, operator_key, attacker_key],
          2,
          if prior == 1 {
            [operator_key]
          } else {
            [operator_key, sponsor_key]
          },
        )
      4 ->
        publish_at(
          CampaignDatum { ..funded(), phase: Vetoed, vetoes: prior },
          operator_key,
          5_000,
          6_000,
        )
      5 -> sharded_scenario.scenario_dispute(prior)
      6 -> sharded_scenario.scenario_dispute(3)
      _ -> False
    }
  Void
}
