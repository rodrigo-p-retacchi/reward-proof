use aiken/collection/dict
use aiken/collection/list
use aiken/collection/pairs
use aiken/crypto.{blake2b_256}
use aiken/interval.{Finite}
use aiken/primitive/bytearray
use cardano/address.{Address, Credential, Inline, Script, VerificationKey}
use cardano/assets.{AssetName, Assets, PolicyId}
use cardano/transaction.{
  InlineDatum, Input, Output, OutputReference, Transaction,
}
use contracts_library/authorization.{is_authorized}
use contracts_library/dao/utils.{token_name_from_ref}
use protocol_settings
use reward_proof/bitmap
use reward_proof/campaign.{max_leaves}
use reward_proof/merkle
use reward_proof/sharded_types.{
  BatchRefund, ClaimShard, Config, ConfigState, Dispute, OpenDispute,
  PublishShardedRoot, RefundBatch, RefundWithdrawRedeemer, ResolveDispute,
  Shard, ShardState, ShardedDatum, ShardedSpendRedeemer, VetoSharded,
}
use reward_proof/types.{Funded, Proposed, Vetoed}

pub const max_shards = 64

pub fn shard_token_name(campaign_id: ByteArray, shard_index: Int) -> AssetName {
  blake2b_256(
    bytearray.concat(campaign_id, bytearray.from_int_big_endian(shard_index, 4)),
  )
}

pub fn create(
  settings_policy: PolicyId,
  settings_token_name: AssetName,
  seed: OutputReference,
  shard_count: Int,
  out_start: Int,
  own_policy: PolicyId,
  tx: Transaction,
) -> Bool {
  let campaign_id = token_name_from_ref(seed)
  expect Some(_) = transaction.find_input(tx.inputs, seed)
  let minted = assets.tokens(tx.mint, own_policy)
  expect dict.size(minted) == shard_count + 1
  expect dict.get(minted, campaign_id) == Some(1)

  expect Some(cfg_out) = list.at(tx.outputs, out_start)
  expect Output {
    address: Address {
      payment_credential: cfg_pay,
      stake_credential: cfg_stake,
    },
    value: cfg_val,
    datum: InlineDatum(cfg_data),
    reference_script: None,
  } = cfg_out
  expect Config(cfg) = cfg_data

  expect Finite(upper) = tx.validity_range.upper_bound.bound_type
  let is_ada = cfg.reward_policy == ""
  let settings = protocol_settings.read(tx, settings_policy, settings_token_name)

  let (shards_ok, last_end, total_funded) =
    check_shards(
      tx.outputs,
      minted,
      own_policy,
      campaign_id,
      cfg.reward_policy,
      cfg.reward_name,
      is_ada,
      out_start + 1,
      0,
      shard_count,
      0,
      0,
    )

  and {
    !settings.pause_protocol,
    shard_count >= 1,
    shard_count <= max_shards,
    cfg.shard_count == shard_count,
    cfg_pay == Script(own_policy),
    cfg_stake == None,
    assets.without_lovelace(cfg_val) == assets.from_asset(
      own_policy,
      campaign_id,
      1,
    ),
    assets.lovelace_of(cfg_val) >= cfg.config_reserve,
    cfg.config_reserve > 0,
    cfg.campaign_id == campaign_id,
    cfg.phase == Funded,
    cfg.vetoes == 0,
    cfg.max_vetoes >= 0,
    cfg.dispute_window > 0,
    cfg.min_claim_window > 0,
    cfg.dispute_bond > 0,
    cfg.max_disputes >= 0,
    cfg.disputes == [],
    is_ada || ( cfg.reward_policy != own_policy ),
    !is_ada || ( cfg.reward_name == "" ),
    cfg.claim_deadline >= upper + 2 * ( cfg.max_vetoes + 1 ) * cfg.dispute_window + cfg.min_claim_window,
    shards_ok,
    last_end > 0,
    last_end <= max_leaves,
    last_end == cfg.total_leaves_cap,
    total_funded > 0,
    is_authorized(cfg.sponsor, tx.extra_signatories, tx.withdrawals),
  }
}

fn check_shards(
  outputs: List<Output>,
  minted: dict.Dict<AssetName, Int>,
  own_policy: PolicyId,
  campaign_id: ByteArray,
  reward_policy: PolicyId,
  reward_name: AssetName,
  is_ada: Bool,
  out_ix: Int,
  idx: Int,
  shard_count: Int,
  prev_end: Int,
  funded_acc: Int,
) -> (Bool, Int, Int) {
  if idx >= shard_count {
    (True, prev_end, funded_acc)
  } else {
    expect Some(out) = list.at(outputs, out_ix)
    expect Output {
      address: Address { payment_credential, stake_credential },
      value,
      datum: InlineDatum(data),
      reference_script: None,
    } = out
    expect Shard(shard) = data
    let token_name = shard_token_name(campaign_id, idx)
    let lovelace = assets.lovelace_of(value)
    let slice =
      if is_ada {
        lovelace - shard.reserve
      } else {
        assets.quantity_of(value, reward_policy, reward_name)
      }
    let expected_tokens =
      if is_ada || slice == 0 {
        assets.from_asset(own_policy, token_name, 1)
      } else {
        assets.from_asset(own_policy, token_name, 1)
          |> assets.add(reward_policy, reward_name, slice)
      }
    let range_size = shard.leaf_end - shard.leaf_start
    let ok = and {
        dict.get(minted, token_name) == Some(1),
        payment_credential == Script(own_policy),
        stake_credential == None,
        assets.without_lovelace(value) == expected_tokens,
        lovelace >= shard.reserve,
        shard.reserve > 0,
        slice >= 0,
        shard.campaign_id == campaign_id,
        shard.shard_index == idx,
        shard.leaf_start == prev_end,
        shard.leaf_end >= shard.leaf_start,
        shard.claimed == bitmap.empty(range_size),
      }
    if ok {
      check_shards(
        outputs,
        minted,
        own_policy,
        campaign_id,
        reward_policy,
        reward_name,
        is_ada,
        out_ix + 1,
        idx + 1,
        shard_count,
        shard.leaf_end,
        funded_acc + slice,
      )
    } else {
      (False, shard.leaf_end, funded_acc)
    }
  }
}

pub fn close(own_policy: PolicyId, tx: Transaction) -> Bool {
  let tokens = dict.to_pairs(assets.tokens(tx.mint, own_policy))
  and {
    tokens != [],
    list.all(tokens, fn(token) { token.2nd < 0 }),
    pairs.has_key(tx.withdrawals, Script(own_policy)),
  }
}

pub fn spend(
  datum: Option<ShardedDatum>,
  redeemer: ShardedSpendRedeemer,
  own_ref: OutputReference,
  tx: Transaction,
) -> Bool {
  expect Some(own_input) = transaction.find_input(tx.inputs, own_ref)
  expect Script(own_hash) = own_input.output.address.payment_credential

  when redeemer is {
    // Withdraw-zero coordinator checks refund rules once per transaction.
    RefundBatch -> pairs.has_key(tx.withdrawals, Script(own_hash))

    PublishShardedRoot { root, total_leaves, total_amount, out_ix } -> {
      expect Some(Config(cfg)) = datum
      expect
        assets.quantity_of(own_input.output.value, own_hash, cfg.campaign_id) == 1
      expect Finite(upper) = tx.validity_range.upper_bound.bound_type
      expect Some(out) = list.at(tx.outputs, out_ix)
      expect InlineDatum(next_data) = out.datum
      expect next_datum: ShardedDatum = next_data
      expect Config(next_cfg) = next_datum
      expect Proposed { dispute_end, .. } = next_cfg.phase
      let expected =
        Config(
          ConfigState {
            ..cfg,
            phase: Proposed { root, total_leaves, total_amount, dispute_end },
          },
        )
      and {
        cfg.phase == Funded || cfg.phase == Vetoed,
        cfg.disputes == [],
        bytearray.length(root) == 32,
        total_leaves > 0,
        total_leaves <= cfg.total_leaves_cap,
        total_amount > 0,
        dispute_end >= upper + cfg.dispute_window,
        dispute_end + cfg.min_claim_window <= cfg.claim_deadline,
        is_authorized(cfg.operator, tx.extra_signatories, tx.withdrawals),
        continues_config(cfg.config_reserve, expected, 0, out_ix, own_input, tx),
      }
    }

    VetoSharded { out_ix } -> {
      expect Some(Config(cfg)) = datum
      expect Proposed { dispute_end, .. } = cfg.phase
      expect
        assets.quantity_of(own_input.output.value, own_hash, cfg.campaign_id) == 1
      expect Finite(upper) = tx.validity_range.upper_bound.bound_type
      let expected =
        Config(ConfigState { ..cfg, phase: Vetoed, vetoes: cfg.vetoes + 1 })
      and {
        upper <= dispute_end,
        cfg.vetoes < cfg.max_vetoes,
        is_authorized(cfg.sponsor, tx.extra_signatories, tx.withdrawals),
        continues_config(cfg.config_reserve, expected, 0, out_ix, own_input, tx),
      }
    }

    OpenDispute { index, pkh, skh, amount, proof, reason_hash, out_ix } -> {
      expect Some(Config(cfg)) = datum
      expect Proposed { root, total_leaves, dispute_end, .. } = cfg.phase
      expect
        assets.quantity_of(own_input.output.value, own_hash, cfg.campaign_id) == 1
      expect Finite(upper) = tx.validity_range.upper_bound.bound_type
      expect and {
          upper <= dispute_end,
          list.length(cfg.disputes) < cfg.max_disputes,
          bytearray.length(reason_hash) == 32,
          index >= 0,
          index < total_leaves,
          amount > 0,
          list.length(proof) == merkle.depth(total_leaves),
          !list.any(
            cfg.disputes,
            fn(d) { d.holder_pkh == pkh && d.holder_skh == skh },
          ),
        }
      expect
        merkle.root_from_proof(
          merkle.leaf_hash(index, pkh, skh, amount),
          index,
          proof,
        ) == root
      let entry =
        Dispute {
          holder_pkh: pkh,
          holder_skh: skh,
          reason_hash,
          bond: cfg.dispute_bond,
        }
      let expected =
        Config(
          ConfigState { ..cfg, disputes: list.concat(cfg.disputes, [entry]) },
        )
      and {
        is_authorized(
          VerificationKey(pkh),
          tx.extra_signatories,
          tx.withdrawals,
        ),
        continues_config(
          cfg.config_reserve,
          expected,
          -cfg.dispute_bond,
          out_ix,
          own_input,
          tx,
        ),
      }
    }

    ResolveDispute { dispute_index, uphold, out_ix, pay_ix } -> {
      expect Some(Config(cfg)) = datum
      expect
        assets.quantity_of(own_input.output.value, own_hash, cfg.campaign_id) == 1
      expect Some((dispute, rest)) = remove_at(cfg.disputes, dispute_index)
      let next_phase =
        if uphold {
          Vetoed
        } else {
          cfg.phase
        }
      let expected =
        Config(ConfigState { ..cfg, disputes: rest, phase: next_phase })
      let bond_handled =
        if uphold {
          and {
            continues_config(
              cfg.config_reserve,
              expected,
              dispute.bond,
              out_ix,
              own_input,
              tx,
            ),
            pays_lovelace(
              dispute.holder_pkh,
              dispute.holder_skh,
              dispute.bond,
              pay_ix,
              own_ref,
              tx,
            ),
          }
        } else {
          continues_config(
            cfg.config_reserve,
            expected,
            0,
            out_ix,
            own_input,
            tx,
          )
        }
      and {
        is_authorized(cfg.operator, tx.extra_signatories, tx.withdrawals),
        bond_handled,
      }
    }

    ClaimShard { index, pkh, skh, amount, proof, config_ref, out_ix, pay_ix } -> {
      expect Some(Shard(shard)) = datum
      let shard_nft = shard_token_name(shard.campaign_id, shard.shard_index)
      expect
        assets.quantity_of(own_input.output.value, own_hash, shard_nft) == 1

      expect Some(cfg_in) =
        transaction.find_input(tx.reference_inputs, config_ref)
      expect cfg_in.output.address.payment_credential == Script(own_hash)
      expect
        assets.quantity_of(cfg_in.output.value, own_hash, shard.campaign_id) == 1
      expect InlineDatum(cfg_data) = cfg_in.output.datum
      expect cfg_datum: ShardedDatum = cfg_data
      expect Config(cfg) = cfg_datum
      expect Proposed { root, total_leaves, dispute_end, .. } = cfg.phase

      expect Finite(lower) = tx.validity_range.lower_bound.bound_type
      expect Finite(upper) = tx.validity_range.upper_bound.bound_type
      expect and {
          cfg.campaign_id == shard.campaign_id,
          cfg.disputes == [],
          lower >= dispute_end,
          upper <= cfg.claim_deadline,
          index >= shard.leaf_start,
          index < shard.leaf_end,
          index < total_leaves,
          amount > 0,
          list.length(proof) == merkle.depth(total_leaves),
        }
      expect
        merkle.root_from_proof(
          merkle.leaf_hash(index, pkh, skh, amount),
          index,
          proof,
        ) == root
      let local_index = index - shard.leaf_start
      let next_shard =
        Shard(
          ShardState { ..shard, claimed: bitmap.set(shard.claimed, local_index) },
        )
      and {
        continues_shard(
          cfg.reward_policy,
          cfg.reward_name,
          shard.reserve,
          next_shard,
          amount,
          out_ix,
          own_input,
          tx,
        ),
        pays_reward(
          cfg.reward_policy,
          cfg.reward_name,
          pkh,
          skh,
          amount,
          pay_ix,
          own_ref,
          tx,
        ),
      }
    }
  }
}

pub fn withdraw_refund(
  redeemer: RefundWithdrawRedeemer,
  account: Credential,
  tx: Transaction,
) -> Bool {
  expect Script(own_hash) = account
  let BatchRefund { config_ref } = redeemer

  let cfg_in =
    when transaction.find_input(tx.inputs, config_ref) is {
      Some(found) -> found
      None -> {
        expect Some(found) =
          transaction.find_input(tx.reference_inputs, config_ref)
        found
      }
    }
  expect cfg_in.output.address.payment_credential == Script(own_hash)
  expect InlineDatum(cfg_data) = cfg_in.output.datum
  expect cfg_datum: ShardedDatum = cfg_data
  expect Config(cfg) = cfg_datum
  expect
    assets.quantity_of(cfg_in.output.value, own_hash, cfg.campaign_id) == 1
  expect Finite(lower) = tx.validity_range.lower_bound.bound_type

  let own_inputs =
    list.filter(
      tx.inputs,
      fn(input) { input.output.address.payment_credential == Script(own_hash) },
    )
  let all_burned =
    list.all(
      own_inputs,
      fn(input) {
        expect InlineDatum(data) = input.output.datum
        expect d: ShardedDatum = data
        when d is {
          Config(c) ->
            c.campaign_id == cfg.campaign_id && assets.quantity_of(
              tx.mint,
              own_hash,
              c.campaign_id,
            ) == -1
          Shard(s) -> {
            let nft = shard_token_name(s.campaign_id, s.shard_index)
            s.campaign_id == cfg.campaign_id && assets.quantity_of(
              tx.mint,
              own_hash,
              nft,
            ) == -1
          }
        }
      },
    )

  and {
    lower > cfg.claim_deadline,
    own_inputs != [],
    all_burned,
    is_authorized(cfg.sponsor, tx.extra_signatories, tx.withdrawals),
  }
}

fn remove_at(items: List<a>, target: Int) -> Option<(a, List<a>)> {
  if target < 0 {
    None
  } else {
    remove_at_loop(items, target, [])
  }
}

fn remove_at_loop(
  items: List<a>,
  remaining: Int,
  prefix: List<a>,
) -> Option<(a, List<a>)> {
  when items is {
    [] -> None
    [head, ..tail] ->
      if remaining == 0 {
        Some((head, list.concat(list.reverse(prefix), tail)))
      } else {
        remove_at_loop(tail, remaining - 1, [head, ..prefix])
      }
  }
}

fn continues_config(
  config_reserve: Int,
  expected: ShardedDatum,
  lovelace_out: Int,
  out_ix: Int,
  own_input: Input,
  tx: Transaction,
) -> Bool {
  expect Some(output) = list.at(tx.outputs, out_ix)
  expect Output {
    address,
    value,
    datum: InlineDatum(data),
    reference_script: None,
  } = output
  let expected_data: Data = expected
  let before: Assets = own_input.output.value
  let lovelace_after = assets.lovelace_of(value)
  and {
    address == own_input.output.address,
    data == expected_data,
    assets.without_lovelace(value) == assets.without_lovelace(before),
    lovelace_after >= assets.lovelace_of(before) - lovelace_out,
    lovelace_after >= config_reserve,
  }
}

fn continues_shard(
  reward_policy: PolicyId,
  reward_name: AssetName,
  reserve: Int,
  expected: ShardedDatum,
  paid: Int,
  out_ix: Int,
  own_input: Input,
  tx: Transaction,
) -> Bool {
  expect Some(output) = list.at(tx.outputs, out_ix)
  expect Output {
    address,
    value,
    datum: InlineDatum(data),
    reference_script: None,
  } = output
  let expected_data: Data = expected
  let before: Assets = own_input.output.value
  let value_kept =
    if reward_policy == "" {
      let lovelace = assets.lovelace_of(value)
      and {
        assets.without_lovelace(value) == assets.without_lovelace(before),
        lovelace >= assets.lovelace_of(before) - paid,
        lovelace >= reserve,
      }
    } else {
      and {
        assets.without_lovelace(value) == assets.add(
          assets.without_lovelace(before),
          reward_policy,
          reward_name,
          -paid,
        ),
        assets.lovelace_of(value) >= assets.lovelace_of(before),
      }
    }
  and {
    address == own_input.output.address,
    data == expected_data,
    value_kept,
  }
}

fn pays_reward(
  reward_policy: PolicyId,
  reward_name: AssetName,
  pkh: ByteArray,
  skh: ByteArray,
  amount: Int,
  pay_ix: Int,
  own_ref: OutputReference,
  tx: Transaction,
) -> Bool {
  expect Some(output) = list.at(tx.outputs, pay_ix)
  let stake =
    if skh == merkle.no_stake {
      None
    } else {
      Some(Inline(VerificationKey(skh)))
    }
  let ref_data: Data = own_ref
  and {
    output.address == Address {
      payment_credential: VerificationKey(pkh),
      stake_credential: stake,
    },
    output.datum == InlineDatum(ref_data),
    assets.quantity_of(output.value, reward_policy, reward_name) >= amount,
  }
}

fn pays_lovelace(
  pkh: ByteArray,
  skh: ByteArray,
  amount: Int,
  pay_ix: Int,
  own_ref: OutputReference,
  tx: Transaction,
) -> Bool {
  pays_reward("", "", pkh, skh, amount, pay_ix, own_ref, tx)
}
