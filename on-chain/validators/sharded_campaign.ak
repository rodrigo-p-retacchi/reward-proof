use cardano/address.{Credential}
use cardano/assets.{AssetName, PolicyId}
use cardano/certificate.{Certificate, RegisterCredential}
use cardano/transaction.{OutputReference, Transaction}
use reward_proof/sharded as logic
use reward_proof/sharded_types.{
  CloseSharded, CreateSharded, RefundWithdrawRedeemer, ShardedDatum,
  ShardedMintRedeemer, ShardedSpendRedeemer,
}

validator sharded_campaign(
  settings_policy: PolicyId,
  settings_token_name: AssetName,
) {
  mint(redeemer: ShardedMintRedeemer, policy_id: PolicyId, tx: Transaction) {
    when redeemer is {
      CreateSharded { seed, shard_count, out_start } ->
        logic.create(
          settings_policy,
          settings_token_name,
          seed,
          shard_count,
          out_start,
          policy_id,
          tx,
        )
      CloseSharded -> logic.close(policy_id, tx)
    }
  }

  spend(
    datum: Option<ShardedDatum>,
    redeemer: ShardedSpendRedeemer,
    own_ref: OutputReference,
    tx: Transaction,
  ) {
    logic.spend(datum, redeemer, own_ref, tx)
  }

  withdraw(
    redeemer: RefundWithdrawRedeemer,
    account: Credential,
    tx: Transaction,
  ) {
    logic.withdraw_refund(redeemer, account, tx)
  }

  publish(_redeemer: Data, certificate: Certificate, _tx: Transaction) {
    when certificate is {
      RegisterCredential { .. } -> True
      _ -> False
    }
  }

  else(_) {
    fail
  }
}
