use cardano/address.{Credential}
use cardano/assets.{AssetName, PolicyId}
use cardano/transaction.{OutputReference}

pub type Phase {
  Funded
  Proposed {
    root: ByteArray,
    total_leaves: Int,
    total_amount: Int,
    dispute_end: Int,
  }
  Vetoed
}

pub type CampaignDatum {
  campaign_id: ByteArray,
  sponsor: Credential,
  operator: Credential,
  reward_policy: PolicyId,
  reward_name: AssetName,
  reserve: Int,
  dispute_window: Int,
  min_claim_window: Int,
  claim_deadline: Int,
  max_vetoes: Int,
  vetoes: Int,
  phase: Phase,
  claimed: ByteArray,
}

pub type SpendRedeemer {
  PublishRoot {
    root: ByteArray,
    total_leaves: Int,
    total_amount: Int,
    out_ix: Int,
  }
  Veto { out_ix: Int }
  Claim {
    index: Int,
    pkh: ByteArray,
    skh: ByteArray,
    amount: Int,
    proof: List<ByteArray>,
    out_ix: Int,
    pay_ix: Int,
  }
  Refund
}

pub type MintRedeemer {
  Create { seed: OutputReference, out_ix: Int }
  Close
}

pub type ReceiptRedeemer {
  Issue
  Burn
}
