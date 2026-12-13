use aiken/collection/list
use aiken/collection/pairs
use aiken/crypto.{blake2b_256}
use aiken/interval
use aiken/primitive/bytearray
use cardano/address.{Address, Script, VerificationKey}
use cardano/assets.{Assets, add, from_asset, from_lovelace}
use cardano/transaction.{
  InlineDatum, Input, NoDatum, Output, OutputReference, Transaction, placeholder,
}
use contracts_library/dao/utils.{token_name_from_ref}
use helpers.{test_settings_policy, test_settings_token_name, with_settings}
use reward_proof/bitmap
use reward_proof/merkle
use reward_proof/sharded
use reward_proof/sharded_types.{
  BatchRefund, ClaimShard, Config, ConfigState, Dispute, OpenDispute,
  PublishShardedRoot, RefundBatch, ResolveDispute, Shard, ShardState,
  ShardedDatum, ShardedSpendRedeemer, VetoSharded,
}
use reward_proof/types.{Funded, Proposed, Vetoed}

const script_hash =
  #"bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb"

const sponsor_key =
  #"51515151515151515151515151515151515151515151515151515151"

const operator_key =
  #"0b0b0b0b0b0b0b0b0b0b0b0b0b0b0b0b0b0b0b0b0b0b0b0b0b0b0b0b"

const attacker_key =
  #"aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"

const no_stake =
  #"00000000000000000000000000000000000000000000000000000000"

const reason_hash =
  #"1111111111111111111111111111111111111111111111111111111111111111"

const config_reserve = 2_000_000

const shard_reserve = 2_000_000

const dispute_bond = 5_000_000

const dispute_window = 1_000

const min_claim_window = 2_000

const dispute_end = 10_000

const deadline = 20_000

const leaf_amount = 10_000_000

fn seed() -> OutputReference {
  OutputReference {
    transaction_id: #"1111111111111111111111111111111111111111111111111111111111111111",
    output_index: 0,
  }
}

fn cid() -> ByteArray {
  token_name_from_ref(seed())
}

fn user(n: Int) -> ByteArray {
  bytearray.concat(
    #"000000000000000000000000000000000000000000000000000000",
    bytearray.from_int_big_endian(n + 1, 1),
  )
}

fn leaf(i: Int) -> ByteArray {
  merkle.leaf_hash(i, user(i), no_stake, leaf_amount)
}

fn pair_hash(a: ByteArray, b: ByteArray) -> ByteArray {
  blake2b_256(bytearray.concat(#"01", bytearray.concat(a, b)))
}

fn root4() -> ByteArray {
  pair_hash(pair_hash(leaf(0), leaf(1)), pair_hash(leaf(2), leaf(3)))
}

fn proof_for(i: Int) -> List<ByteArray> {
  let left = pair_hash(leaf(0), leaf(1))
  let right = pair_hash(leaf(2), leaf(3))
  when i is {
    0 -> [leaf(1), right]
    1 -> [leaf(0), right]
    2 -> [leaf(3), left]
    _ -> [leaf(2), left]
  }
}

fn script_address() -> Address {
  Address { payment_credential: Script(script_hash), stake_credential: None }
}

fn config_ref() -> OutputReference {
  OutputReference {
    transaction_id: #"2222222222222222222222222222222222222222222222222222222222222222",
    output_index: 0,
  }
}

fn shard_ref(idx: Int) -> OutputReference {
  OutputReference {
    transaction_id: #"3333333333333333333333333333333333333333333333333333333333333333",
    output_index: idx,
  }
}

fn funded_state() -> ConfigState {
  ConfigState {
    campaign_id: cid(),
    sponsor: VerificationKey(sponsor_key),
    operator: VerificationKey(operator_key),
    reward_policy: "",
    reward_name: "",
    config_reserve,
    dispute_window,
    min_claim_window,
    claim_deadline: deadline,
    max_vetoes: 2,
    vetoes: 0,
    shard_count: 2,
    total_leaves_cap: 4,
    dispute_bond,
    max_disputes: 2,
    disputes: [],
    phase: Funded,
  }
}

fn funded_config() -> ShardedDatum {
  Config(funded_state())
}

fn proposed_state() -> ConfigState {
  ConfigState {
    ..funded_state(),
    phase: Proposed {
      root: root4(),
      total_leaves: 4,
      total_amount: 4 * leaf_amount,
      dispute_end,
    },
  }
}

fn proposed_config() -> ShardedDatum {
  Config(proposed_state())
}

fn shard_datum(idx: Int, claimed: ByteArray) -> ShardedDatum {
  Shard(
    ShardState {
      campaign_id: cid(),
      shard_index: idx,
      leaf_start: idx * 2,
      leaf_end: ( idx + 1 ) * 2,
      reserve: shard_reserve,
      claimed,
    },
  )
}

fn config_value(lovelace: Int) -> Assets {
  from_lovelace(lovelace) |> add(script_hash, cid(), 1)
}

fn shard_value(idx: Int, lovelace: Int) -> Assets {
  from_lovelace(lovelace)
    |> add(script_hash, sharded.shard_token_name(cid(), idx), 1)
}

fn out_script(val: Assets, datum: ShardedDatum) -> Output {
  Output {
    address: script_address(),
    value: val,
    datum: InlineDatum(datum),
    reference_script: None,
  }
}

fn in_script(ref: OutputReference, val: Assets, datum: ShardedDatum) -> Input {
  Input { output_reference: ref, output: out_script(val, datum) }
}

fn pay_out(pkh: ByteArray, amount: Int, tag: OutputReference) -> Output {
  let tag_data: Data = tag
  Output {
    address: Address {
      payment_credential: VerificationKey(pkh),
      stake_credential: None,
    },
    value: from_lovelace(amount),
    datum: InlineDatum(tag_data),
    reference_script: None,
  }
}

fn seed_input() -> Input {
  Input {
    output_reference: seed(),
    output: Output {
      address: Address {
        payment_credential: VerificationKey(sponsor_key),
        stake_credential: None,
      },
      value: from_lovelace(5_000_000),
      datum: NoDatum,
      reference_script: None,
    },
  }
}

fn good_create_tx() -> Transaction {
  let mint =
    from_asset(script_hash, cid(), 1)
      |> add(script_hash, sharded.shard_token_name(cid(), 0), 1)
      |> add(script_hash, sharded.shard_token_name(cid(), 1), 1)
  Transaction {
    ..placeholder,
    inputs: [seed_input()],
    outputs: [
      out_script(config_value(config_reserve), funded_config()),
      out_script(
        shard_value(0, shard_reserve + 2 * leaf_amount),
        shard_datum(0, #"00"),
      ),
      out_script(
        shard_value(1, shard_reserve + 2 * leaf_amount),
        shard_datum(1, #"00"),
      ),
    ],
    mint,
    validity_range: interval.between(500, 1_000),
    extra_signatories: [sponsor_key],
  }
    |> with_settings(False)
}

test create_sharded_succeeds() {
  sharded.create(
    test_settings_policy,
    test_settings_token_name,
    seed(),
    2,
    0,
    script_hash,
    good_create_tx(),
  )
}

test create_sharded_rejects_overlapping_ranges() fail {
  let tx = good_create_tx()
  expect [c_out, s0, _s1] = tx.outputs
  let bad_s1 =
    out_script(
      shard_value(1, shard_reserve + 2 * leaf_amount),
      Shard(
        ShardState {
          campaign_id: cid(),
          shard_index: 1,
          leaf_start: 1,
          leaf_end: 4,
          reserve: shard_reserve,
          claimed: #"00",
        },
      ),
    )
  sharded.create(
    test_settings_policy,
    test_settings_token_name,
    seed(),
    2,
    0,
    script_hash,
    Transaction { ..tx, outputs: [c_out, s0, bad_s1] },
  )
}

test publish_sharded_root_spends_only_config() {
  let tx =
    Transaction {
      ..placeholder,
      inputs: [
        in_script(config_ref(), config_value(config_reserve), funded_config()),
      ],
      outputs: [out_script(config_value(config_reserve), proposed_config())],
      validity_range: interval.between(8_500, 9_000),
      extra_signatories: [operator_key],
    }
  sharded.spend(
    Some(funded_config()),
    PublishShardedRoot {
      root: root4(),
      total_leaves: 4,
      total_amount: 4 * leaf_amount,
      out_ix: 0,
    },
    config_ref(),
    tx,
  )
}

test veto_sharded_spends_only_config() {
  let next =
    Config(ConfigState { ..proposed_state(), phase: Vetoed, vetoes: 1 })
  let tx =
    Transaction {
      ..placeholder,
      inputs: [
        in_script(config_ref(), config_value(config_reserve), proposed_config()),
      ],
      outputs: [out_script(config_value(config_reserve), next)],
      validity_range: interval.between(9_000, dispute_end),
      extra_signatories: [sponsor_key],
    }
  sharded.spend(
    Some(proposed_config()),
    VetoSharded { out_ix: 0 },
    config_ref(),
    tx,
  )
}

fn claim_tx(
  shard_idx: Int,
  leaf_idx: Int,
  cfg: ShardedDatum,
  before_claimed: ByteArray,
  after_claimed: ByteArray,
) -> Transaction {
  let s_in =
    in_script(
      shard_ref(shard_idx),
      shard_value(shard_idx, shard_reserve + 2 * leaf_amount),
      shard_datum(shard_idx, before_claimed),
    )
  let s_out =
    out_script(
      shard_value(shard_idx, shard_reserve + leaf_amount),
      shard_datum(shard_idx, after_claimed),
    )
  Transaction {
    ..placeholder,
    inputs: [s_in],
    reference_inputs: [
      in_script(config_ref(), config_value(config_reserve), cfg),
    ],
    outputs: [s_out, pay_out(user(leaf_idx), leaf_amount, shard_ref(shard_idx))],
    validity_range: interval.between(dispute_end, deadline),
  }
}

fn claim_redeemer(leaf_idx: Int) -> ShardedSpendRedeemer {
  ClaimShard {
    index: leaf_idx,
    pkh: user(leaf_idx),
    skh: no_stake,
    amount: leaf_amount,
    proof: proof_for(leaf_idx),
    config_ref: config_ref(),
    out_ix: 0,
    pay_ix: 1,
  }
}

test claim_shard_0_and_shard_1_succeed_independently() {
  let ok0 =
    sharded.spend(
      Some(shard_datum(0, #"00")),
      claim_redeemer(0),
      shard_ref(0),
      claim_tx(0, 0, proposed_config(), #"00", bitmap.set(#"00", 0)),
    )
  let ok1 =
    sharded.spend(
      Some(shard_datum(1, #"00")),
      claim_redeemer(2),
      shard_ref(1),
      claim_tx(1, 2, proposed_config(), #"00", bitmap.set(#"00", 0)),
    )
  ok0 && ok1
}

test claim_shard_rejects_leaf_belonging_to_other_shard() fail {
  sharded.spend(
    Some(shard_datum(0, #"00")),
    claim_redeemer(2),
    shard_ref(0),
    claim_tx(0, 2, proposed_config(), #"00", bitmap.set(#"00", 0)),
  )
}

test claim_shard_rejects_double_claim() fail {
  let already = bitmap.set(#"00", 0)
  sharded.spend(
    Some(shard_datum(0, already)),
    claim_redeemer(0),
    shard_ref(0),
    claim_tx(0, 0, proposed_config(), already, already),
  )
}

fn disputed_state() -> ConfigState {
  ConfigState {
    ..proposed_state(),
    disputes: [
      Dispute {
        holder_pkh: user(0),
        holder_skh: no_stake,
        reason_hash,
        bond: dispute_bond,
      },
    ],
  }
}

fn disputed_config() -> ShardedDatum {
  Config(disputed_state())
}

test claim_shard_blocked_by_open_dispute() fail {
  sharded.spend(
    Some(shard_datum(0, #"00")),
    claim_redeemer(0),
    shard_ref(0),
    claim_tx(0, 0, disputed_config(), #"00", bitmap.set(#"00", 0)),
  )
}

test open_dispute_succeeds_for_holder_locking_bond() {
  let tx =
    Transaction {
      ..placeholder,
      inputs: [
        in_script(config_ref(), config_value(config_reserve), proposed_config()),
      ],
      outputs: [
        out_script(
          config_value(config_reserve + dispute_bond),
          disputed_config(),
        ),
      ],
      validity_range: interval.between(9_000, dispute_end),
      extra_signatories: [user(0)],
    }
  sharded.spend(
    Some(proposed_config()),
    OpenDispute {
      index: 0,
      pkh: user(0),
      skh: no_stake,
      amount: leaf_amount,
      proof: proof_for(0),
      reason_hash,
      out_ix: 0,
    },
    config_ref(),
    tx,
  )
}

test open_dispute_rejects_underfunded_bond() fail {
  let tx =
    Transaction {
      ..placeholder,
      inputs: [
        in_script(config_ref(), config_value(config_reserve), proposed_config()),
      ],
      outputs: [
        out_script(
          config_value(config_reserve + dispute_bond - 1),
          disputed_config(),
        ),
      ],
      validity_range: interval.between(9_000, dispute_end),
      extra_signatories: [user(0)],
    }
  sharded.spend(
    Some(proposed_config()),
    OpenDispute {
      index: 0,
      pkh: user(0),
      skh: no_stake,
      amount: leaf_amount,
      proof: proof_for(0),
      reason_hash,
      out_ix: 0,
    },
    config_ref(),
    tx,
  )
}

test open_dispute_rejects_above_max_disputes() fail {
  let full =
    ConfigState {
      ..proposed_state(),
      max_disputes: 1,
      disputes: [
        Dispute {
          holder_pkh: user(1),
          holder_skh: no_stake,
          reason_hash,
          bond: dispute_bond,
        },
      ],
    }
  let next =
    ConfigState {
      ..full,
      disputes: list.concat(
        full.disputes,
        [
          Dispute {
            holder_pkh: user(0),
            holder_skh: no_stake,
            reason_hash,
            bond: dispute_bond,
          },
        ],
      ),
    }
  let tx =
    Transaction {
      ..placeholder,
      inputs: [
        in_script(
          config_ref(),
          config_value(config_reserve + dispute_bond),
          Config(full),
        ),
      ],
      outputs: [
        out_script(
          config_value(config_reserve + 2 * dispute_bond),
          Config(next),
        ),
      ],
      validity_range: interval.between(9_000, dispute_end),
      extra_signatories: [user(0)],
    }
  sharded.spend(
    Some(Config(full)),
    OpenDispute {
      index: 0,
      pkh: user(0),
      skh: no_stake,
      amount: leaf_amount,
      proof: proof_for(0),
      reason_hash,
      out_ix: 0,
    },
    config_ref(),
    tx,
  )
}

test resolve_dispute_uphold_returns_bond_and_vetoes_root() {
  let next =
    Config(ConfigState { ..disputed_state(), disputes: [], phase: Vetoed })
  let tx =
    Transaction {
      ..placeholder,
      inputs: [
        in_script(
          config_ref(),
          config_value(config_reserve + dispute_bond),
          disputed_config(),
        ),
      ],
      outputs: [
        out_script(config_value(config_reserve), next),
        pay_out(user(0), dispute_bond, config_ref()),
      ],
      validity_range: interval.between(9_000, dispute_end),
      extra_signatories: [operator_key],
    }
  sharded.spend(
    Some(disputed_config()),
    ResolveDispute { dispute_index: 0, uphold: True, out_ix: 0, pay_ix: 1 },
    config_ref(),
    tx,
  )
}

test resolve_dispute_reject_keeps_bond_and_unblocks_claims() {
  let tx =
    Transaction {
      ..placeholder,
      inputs: [
        in_script(
          config_ref(),
          config_value(config_reserve + dispute_bond),
          disputed_config(),
        ),
      ],
      outputs: [
        out_script(
          config_value(config_reserve + dispute_bond),
          proposed_config(),
        ),
      ],
      validity_range: interval.between(9_000, dispute_end),
      extra_signatories: [operator_key],
    }
  sharded.spend(
    Some(disputed_config()),
    ResolveDispute { dispute_index: 0, uphold: False, out_ix: 0, pay_ix: 0 },
    config_ref(),
    tx,
  )
}

test resolve_dispute_rejects_non_operator() fail {
  let tx =
    Transaction {
      ..placeholder,
      inputs: [
        in_script(
          config_ref(),
          config_value(config_reserve + dispute_bond),
          disputed_config(),
        ),
      ],
      outputs: [
        out_script(
          config_value(config_reserve + dispute_bond),
          proposed_config(),
        ),
      ],
      validity_range: interval.between(9_000, dispute_end),
      extra_signatories: [attacker_key],
    }
  sharded.spend(
    Some(disputed_config()),
    ResolveDispute { dispute_index: 0, uphold: False, out_ix: 0, pay_ix: 0 },
    config_ref(),
    tx,
  )
}

test refund_batch_withdraw_zero_succeeds_for_shards_and_config() {
  let withdraw_map =
    pairs.insert_by_ascending_key([], Script(script_hash), 0, fn(_, _) { Equal })
  let batch1 =
    Transaction {
      ..placeholder,
      inputs: [
        in_script(
          shard_ref(0),
          shard_value(0, shard_reserve + 2 * leaf_amount),
          shard_datum(0, #"00"),
        ),
      ],
      reference_inputs: [
        in_script(config_ref(), config_value(config_reserve), proposed_config()),
      ],
      mint: from_asset(script_hash, sharded.shard_token_name(cid(), 0), -1),
      withdrawals: withdraw_map,
      validity_range: interval.between(deadline + 1, deadline + 500),
      extra_signatories: [sponsor_key],
    }
  let ok_spend =
    sharded.spend(
      Some(shard_datum(0, #"00")),
      RefundBatch,
      shard_ref(0),
      batch1,
    )
  let ok_withdraw =
    sharded.withdraw_refund(
      BatchRefund { config_ref: config_ref() },
      Script(script_hash),
      batch1,
    )
  let ok_mint = sharded.close(script_hash, batch1)

  let batch2 =
    Transaction {
      ..placeholder,
      inputs: [
        in_script(
          shard_ref(1),
          shard_value(1, shard_reserve + 2 * leaf_amount),
          shard_datum(1, #"00"),
        ),
        in_script(config_ref(), config_value(config_reserve), proposed_config()),
      ],
      mint: from_asset(script_hash, sharded.shard_token_name(cid(), 1), -1)
        |> add(script_hash, cid(), -1),
      withdrawals: withdraw_map,
      validity_range: interval.between(deadline + 1, deadline + 500),
      extra_signatories: [sponsor_key],
    }
  let ok_final =
    sharded.withdraw_refund(
      BatchRefund { config_ref: config_ref() },
      Script(script_hash),
      batch2,
    ) && sharded.close(script_hash, batch2)
  ok_spend && ok_withdraw && ok_mint && ok_final
}

test refund_batch_rejects_without_withdraw_coordinator() fail {
  let tx =
    Transaction {
      ..placeholder,
      inputs: [
        in_script(
          shard_ref(0),
          shard_value(0, shard_reserve + 2 * leaf_amount),
          shard_datum(0, #"00"),
        ),
      ],
      validity_range: interval.between(deadline + 1, deadline + 500),
      extra_signatories: [sponsor_key],
    }
  sharded.spend(Some(shard_datum(0, #"00")), RefundBatch, shard_ref(0), tx)
}

test refund_batch_rejects_before_deadline() fail {
  let withdraw_map =
    pairs.insert_by_ascending_key([], Script(script_hash), 0, fn(_, _) { Equal })
  let tx =
    Transaction {
      ..placeholder,
      inputs: [
        in_script(
          shard_ref(0),
          shard_value(0, shard_reserve + 2 * leaf_amount),
          shard_datum(0, #"00"),
        ),
      ],
      reference_inputs: [
        in_script(config_ref(), config_value(config_reserve), proposed_config()),
      ],
      mint: from_asset(script_hash, sharded.shard_token_name(cid(), 0), -1),
      withdrawals: withdraw_map,
      validity_range: interval.between(deadline, deadline + 500),
      extra_signatories: [sponsor_key],
    }
  sharded.withdraw_refund(
    BatchRefund { config_ref: config_ref() },
    Script(script_hash),
    tx,
  )
}
