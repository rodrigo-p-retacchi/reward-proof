use aiken/collection/dict
use aiken/collection/list
use aiken/crypto.{blake2b_224}
use aiken/primitive/bytearray
use cardano/address.{Script}
use cardano/assets.{AssetName, PolicyId}
use cardano/transaction.{Transaction}
use contracts_library/dao/utils.{
  find_input_by_policy, get_unique_token_name, spend_redeemer,
}
use reward_proof/types.{Claim, SpendRedeemer}

pub fn receipt_name(campaign_id: ByteArray, index: Int) -> AssetName {
  blake2b_224(
    bytearray.concat(campaign_id, bytearray.from_int_big_endian(index, 8)),
  )
}

pub fn issue(
  campaign_hash: PolicyId,
  own_policy: PolicyId,
  tx: Transaction,
) -> Bool {
  expect [Pair(name, 1)] = dict.to_pairs(assets.tokens(tx.mint, own_policy))
  let input = find_input_by_policy(tx.inputs, campaign_hash)
  expect Script(input_hash) = input.output.address.payment_credential
  let campaign_id = get_unique_token_name(input.output.value, campaign_hash)
  expect redeemer: SpendRedeemer = spend_redeemer(tx, input.output_reference)
  expect Claim { index, pay_ix, .. } = redeemer
  expect Some(paid) = list.at(tx.outputs, pay_ix)
  and {
    input_hash == campaign_hash,
    name == receipt_name(campaign_id, index),
    assets.quantity_of(paid.value, own_policy, name) == 1,
  }
}

pub fn burn(own_policy: PolicyId, tx: Transaction) -> Bool {
  list.all(
    dict.to_pairs(assets.tokens(tx.mint, own_policy)),
    fn(token) { token.2nd < 0 },
  )
}
