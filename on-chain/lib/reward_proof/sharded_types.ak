use cardano/address.{Credential}
use cardano/assets.{AssetName, PolicyId}
use cardano/transaction.{OutputReference}
use reward_proof/types.{Phase}

pub type Dispute {
  holder_pkh: ByteArray,
  holder_skh: ByteArray,
  reason_hash: ByteArray,
  bond: Int,
}

pub type ConfigState {
  campaign_id: ByteArray,
  sponsor: Credential,
  operator: Credential,
  reward_policy: PolicyId,
  reward_name: AssetName,
  config_reserve: Int,
  dispute_window: Int,
  min_claim_window: Int,
  claim_deadline: Int,
  max_vetoes: Int,
  vetoes: Int,
  shard_count: Int,
  total_leaves_cap: Int,
  dispute_bond: Int,
  max_disputes: Int,
  disputes: List<Dispute>,
  phase: Phase,
}

pub type ShardState {
  campaign_id: ByteArray,
  shard_index: Int,
  leaf_start: Int,
  leaf_end: Int,
  reserve: Int,
  claimed: ByteArray,
}

pub type ShardedDatum {
  Config(ConfigState)
  Shard(ShardState)
}

pub type ShardedMintRedeemer {
  CreateSharded { seed: OutputReference, shard_count: Int, out_start: Int }
  CloseSharded
}

pub type ShardedSpendRedeemer {
  PublishShardedRoot {
    root: ByteArray,
    total_leaves: Int,
    total_amount: Int,
    out_ix: Int,
  }
  VetoSharded { out_ix: Int }
  ClaimShard {
    index: Int,
    pkh: ByteArray,
    skh: ByteArray,
    amount: Int,
    proof: List<ByteArray>,
    config_ref: OutputReference,
    out_ix: Int,
    pay_ix: Int,
  }
  OpenDispute {
    index: Int,
    pkh: ByteArray,
    skh: ByteArray,
    amount: Int,
    proof: List<ByteArray>,
    reason_hash: ByteArray,
    out_ix: Int,
  }
  ResolveDispute {
    dispute_index: Int,
    uphold: Bool,
    out_ix: Int,
    pay_ix: Int,
  }
  RefundBatch
}

pub type RefundWithdrawRedeemer {
  BatchRefund { config_ref: OutputReference }
}
