use aiken/collection/dict
use aiken/collection/list
use cardano/address.{Script}
use cardano/assets.{PolicyId}
use cardano/transaction.{InlineDatum, Transaction}
use contracts_library/dao/utils.{find_input_by_policy, spend_redeemer}
use reward_proof/receipt.{receipt_name}
use reward_proof/sharded_types.{
  ClaimShard, Shard, ShardedDatum, ShardedSpendRedeemer,
}

pub fn issue(
  campaign_hash: PolicyId,
  own_policy: PolicyId,
  tx: Transaction,
) -> Bool {
  expect [Pair(name, 1)] = dict.to_pairs(assets.tokens(tx.mint, own_policy))
  let input = find_input_by_policy(tx.inputs, campaign_hash)
  expect Script(input_hash) = input.output.address.payment_credential
  expect InlineDatum(data) = input.output.datum
  expect datum: ShardedDatum = data
  expect Shard(shard) = datum
  expect redeemer: ShardedSpendRedeemer =
    spend_redeemer(tx, input.output_reference)
  expect ClaimShard { index, pay_ix, .. } = redeemer
  expect Some(paid) = list.at(tx.outputs, pay_ix)
  and {
    input_hash == campaign_hash,
    name == receipt_name(shard.campaign_id, index),
    assets.quantity_of(paid.value, own_policy, name) == 1,
  }
}

pub fn burn(own_policy: PolicyId, tx: Transaction) -> Bool {
  list.all(
    dict.to_pairs(assets.tokens(tx.mint, own_policy)),
    fn(token) { token.2nd < 0 },
  )
}
