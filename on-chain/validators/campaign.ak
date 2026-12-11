use cardano/assets.{AssetName, PolicyId}
use cardano/transaction.{OutputReference, Transaction}
use reward_proof/campaign as logic
use reward_proof/types.{
  CampaignDatum, Close, Create, MintRedeemer, SpendRedeemer,
}

validator campaign(settings_policy: PolicyId, settings_token_name: AssetName) {
  mint(redeemer: MintRedeemer, policy_id: PolicyId, tx: Transaction) {
    when redeemer is {
      Create { seed, out_ix } ->
        logic.create(
          settings_policy,
          settings_token_name,
          seed,
          out_ix,
          policy_id,
          tx,
        )
      Close -> logic.close(policy_id, tx)
    }
  }

  spend(
    datum: Option<CampaignDatum>,
    redeemer: SpendRedeemer,
    own_ref: OutputReference,
    tx: Transaction,
  ) {
    logic.spend(
      settings_policy,
      settings_token_name,
      datum,
      redeemer,
      own_ref,
      tx,
    )
  }

  else(_) {
    fail
  }
}
