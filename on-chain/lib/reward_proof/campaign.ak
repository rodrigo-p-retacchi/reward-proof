use aiken/collection/dict
use aiken/collection/list
use aiken/interval.{Finite}
use aiken/primitive/bytearray
use cardano/address.{Address, Inline, Script, VerificationKey}
use cardano/assets.{AssetName, Assets, PolicyId}
use cardano/transaction.{
  InlineDatum, Input, Output, OutputReference, Transaction,
}
use contracts_library/authorization.{is_authorized}
use contracts_library/dao/utils.{token_name_from_ref}
use protocol_settings
use reward_proof/bitmap
use reward_proof/merkle
use reward_proof/types.{
  CampaignDatum, Claim, Funded, Proposed, PublishRoot, Refund, SpendRedeemer,
  Veto, Vetoed,
}

pub const max_leaves = 16384

pub fn create(
  settings_policy: PolicyId,
  settings_token_name: AssetName,
  seed: OutputReference,
  out_ix: Int,
  own_policy: PolicyId,
  tx: Transaction,
) -> Bool {
  let name = token_name_from_ref(seed)
  expect Some(_) = transaction.find_input(tx.inputs, seed)
  expect [Pair(minted_name, 1)] = dict.to_pairs(
    assets.tokens(tx.mint, own_policy),
  )
  expect Some(output) = list.at(tx.outputs, out_ix)
  expect  
      Output {
        address: Address { payment_credential, .. },
        value,
        datum: InlineDatum(data),
        reference_script: None,
      }
    = output
  expect datum: CampaignDatum = data
  expect Finite(upper) = tx.validity_range.upper_bound.bound_type
  let is_ada = datum.reward_policy == ""
  let funded = if is_ada {
    datum.reward_name == "" && assets.lovelace_of(value) > datum.reserve
  } else {
    datum.reward_policy != own_policy && assets.quantity_of(
      value,
      datum.reward_policy,
      datum.reward_name,
    ) > 0 && assets.lovelace_of(value) >= datum.reserve
  }
  let expected_tokens = if is_ada {
    assets.from_asset(own_policy, name, 1)
  } else {
    assets.from_asset(own_policy, name, 1)
      |> assets.add(
          datum.reward_policy,
          datum.reward_name,
          assets.quantity_of(value, datum.reward_policy, datum.reward_name),
        )
  }
  let settings = protocol_settings.read(
    tx,
    settings_policy,
    settings_token_name,
  )
  and {
    !settings.pause_protocol,
    minted_name == name,
    payment_credential == Script(own_policy),
    assets.without_lovelace(value) == expected_tokens,
    funded,
    datum.campaign_id == name,
    datum.phase == Funded,
    datum.claimed == "",
    datum.vetoes == 0,
    datum.max_vetoes >= 0,
    datum.reserve > 0,
    datum.dispute_window > 0,
    datum.min_claim_window > 0,
    datum.claim_deadline >= upper + datum.dispute_window + datum.min_claim_window,
    is_authorized(datum.sponsor, tx.extra_signatories, tx.withdrawals),
  }
}

pub fn close(own_policy: PolicyId, tx: Transaction) -> Bool {
  list.all(
    dict.to_pairs(assets.tokens(tx.mint, own_policy)),
    fn(token) { token.2nd < 0 },
  )
}

pub fn spend(
  settings_policy: PolicyId,
  settings_token_name: AssetName,
  datum: Option<CampaignDatum>,
  redeemer: SpendRedeemer,
  own_ref: OutputReference,
  tx: Transaction,
) -> Bool {
  expect Some(datum) = datum
  expect Some(own_input) = transaction.find_input(tx.inputs, own_ref)
  expect Script(own_hash) = own_input.output.address.payment_credential
  expect
    assets.quantity_of(own_input.output.value, own_hash, datum.campaign_id) == 1
  when redeemer is {
    PublishRoot { root, total_leaves, total_amount, out_ix } -> {
      let settings = protocol_settings.read(
        tx,
        settings_policy,
        settings_token_name,
      )
      expect !settings.pause_protocol
      publish(datum, root, total_leaves, total_amount, out_ix, own_input, tx)
    }
    Veto { out_ix } -> veto(datum, out_ix, own_input, tx)
    Claim { index, pkh, skh, amount, proof, out_ix, pay_ix } -> {
      expect Proposed { root, total_leaves, dispute_end, .. } = datum.phase
      expect Finite(lower) = tx.validity_range.lower_bound.bound_type
      expect Finite(upper) = tx.validity_range.upper_bound.bound_type
      expect and {
          lower >= dispute_end,
          upper <= datum.claim_deadline,
          index >= 0,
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
      let next = CampaignDatum {
        ..datum,
        claimed: bitmap.set(datum.claimed, index),
      }
      and {
        continues(datum, next, amount, out_ix, own_input, tx),
        pays(datum, pkh, skh, amount, pay_ix, own_ref, tx),
      }
    }
    Refund -> {
      expect Finite(lower) = tx.validity_range.lower_bound.bound_type
      and {
        lower > datum.claim_deadline,
        assets.quantity_of(tx.mint, own_hash, datum.campaign_id) == -1,
        is_authorized(datum.sponsor, tx.extra_signatories, tx.withdrawals),
      }
    }
  }
}

fn publish(
  datum: CampaignDatum,
  root: ByteArray,
  total_leaves: Int,
  total_amount: Int,
  out_ix: Int,
  own_input: Input,
  tx: Transaction,
) -> Bool {
  expect Finite(upper) = tx.validity_range.upper_bound.bound_type
  let next_data = continuation_data(out_ix, tx)
  expect next: CampaignDatum = next_data
  expect Proposed { dispute_end, .. } = next.phase
  let expected = CampaignDatum {
    ..datum,
    phase: Proposed { root, total_leaves, total_amount, dispute_end },
    claimed: bitmap.empty(total_leaves),
  }
  let available = if datum.reward_policy == "" {
    assets.lovelace_of(own_input.output.value) - datum.reserve
  } else {
    assets.quantity_of(
      own_input.output.value,
      datum.reward_policy,
      datum.reward_name,
    )
  }
  and {
    datum.phase == Funded || datum.phase == Vetoed,
    bytearray.length(root) == 32,
    total_leaves > 0,
    total_leaves <= max_leaves,
    total_amount > 0,
    total_amount <= available,
    dispute_end >= upper + datum.dispute_window,
    dispute_end + datum.min_claim_window <= datum.claim_deadline,
    is_authorized(datum.operator, tx.extra_signatories, tx.withdrawals),
    continues(datum, expected, 0, out_ix, own_input, tx),
  }
}

fn veto(
  datum: CampaignDatum,
  out_ix: Int,
  own_input: Input,
  tx: Transaction,
) -> Bool {
  expect Proposed { dispute_end, .. } = datum.phase
  expect Finite(upper) = tx.validity_range.upper_bound.bound_type
  let expected = CampaignDatum {
    ..datum,
    phase: Vetoed,
    vetoes: datum.vetoes + 1,
    claimed: "",
  }
  and {
    upper <= dispute_end,
    datum.vetoes < datum.max_vetoes,
    is_authorized(datum.sponsor, tx.extra_signatories, tx.withdrawals),
    continues(datum, expected, 0, out_ix, own_input, tx),
  }
}

fn continuation_data(out_ix: Int, tx: Transaction) -> Data {
  expect Some(output) = list.at(tx.outputs, out_ix)
  expect InlineDatum(data) = output.datum
  data
}

fn continues(
  datum: CampaignDatum,
  expected: CampaignDatum,
  paid: Int,
  out_ix: Int,
  own_input: Input,
  tx: Transaction,
) -> Bool {
  expect Some(output) = list.at(tx.outputs, out_ix)
  expect  
      Output {
        address,
        value,
        datum: InlineDatum(data),
        reference_script: None,
      }
    = output
  let expected_data: Data = expected
  let before: Assets = own_input.output.value
  let value_kept = if datum.reward_policy == "" {
    let lovelace = assets.lovelace_of(value)
    and {
      assets.without_lovelace(value) == assets.without_lovelace(before),
      lovelace >= assets.lovelace_of(before) - paid,
      lovelace >= datum.reserve,
    }
  } else {
    and {
      assets.without_lovelace(value) == assets.add(
        assets.without_lovelace(before),
        datum.reward_policy,
        datum.reward_name,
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

fn pays(
  datum: CampaignDatum,
  pkh: ByteArray,
  skh: ByteArray,
  amount: Int,
  pay_ix: Int,
  own_ref: OutputReference,
  tx: Transaction,
) -> Bool {
  expect Some(output) = list.at(tx.outputs, pay_ix)
  let stake = if skh == merkle.no_stake {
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
    assets.quantity_of(output.value, datum.reward_policy, datum.reward_name) >= amount,
  }
}
