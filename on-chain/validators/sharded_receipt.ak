use cardano/assets.{PolicyId}
use cardano/transaction.{Transaction}
use reward_proof/sharded_receipt as logic
use reward_proof/types.{Burn, Issue, ReceiptRedeemer}

validator sharded_receipt(campaign_hash: PolicyId) {
  mint(redeemer: ReceiptRedeemer, policy_id: PolicyId, tx: Transaction) {
    when redeemer is {
      Issue -> logic.issue(campaign_hash, policy_id, tx)
      Burn -> logic.burn(policy_id, tx)
    }
  }

  else(_) {
    fail
  }
}
