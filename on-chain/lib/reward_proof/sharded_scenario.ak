use aiken/crypto.{blake2b_256}
use aiken/interval
use aiken/primitive/bytearray
use cardano/address.{Address, Script, VerificationKey}
use cardano/assets.{Assets, add, from_lovelace}
use cardano/transaction.{
  InlineDatum, Input, Output, OutputReference, Transaction, placeholder,
}
use contracts_library/dao/utils.{token_name_from_ref}
use reward_proof/bitmap
use reward_proof/merkle
use reward_proof/sharded
use reward_proof/sharded_types.{
  ClaimShard, Config, ConfigState, Dispute, OpenDispute, ResolveDispute, Shard,
  ShardState, ShardedDatum,
}
use reward_proof/types.{Proposed, Vetoed}

const script_hash =
  #"bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb"

const sponsor_key =
  #"51515151515151515151515151515151515151515151515151515151"

const operator_key =
  #"0b0b0b0b0b0b0b0b0b0b0b0b0b0b0b0b0b0b0b0b0b0b0b0b0b0b0b0b"

const no_stake =
  #"00000000000000000000000000000000000000000000000000000000"

const reason_hash =
  #"1111111111111111111111111111111111111111111111111111111111111111"

const config_reserve = 2_000_000

const shard_reserve = 2_000_000

const dispute_bond = 5_000_000

const dispute_end = 10_000

const deadline = 20_000

const leaf_amount = 10_000_000

fn cid() -> ByteArray {
  token_name_from_ref(
    OutputReference {
      transaction_id: #"1111111111111111111111111111111111111111111111111111111111111111",
      output_index: 0,
    },
  )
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

fn proof0() -> List<ByteArray> {
  [leaf(1), pair_hash(leaf(2), leaf(3))]
}

fn cfg_ref() -> OutputReference {
  OutputReference {
    transaction_id: #"2222222222222222222222222222222222222222222222222222222222222222",
    output_index: 0,
  }
}

fn sh_ref() -> OutputReference {
  OutputReference {
    transaction_id: #"3333333333333333333333333333333333333333333333333333333333333333",
    output_index: 0,
  }
}

fn addr() -> Address {
  Address { payment_credential: Script(script_hash), stake_credential: None }
}

fn cfg_val(lovelace: Int) -> Assets {
  from_lovelace(lovelace) |> add(script_hash, cid(), 1)
}

fn sh_val(lovelace: Int) -> Assets {
  from_lovelace(lovelace)
    |> add(script_hash, sharded.shard_token_name(cid(), 0), 1)
}

fn out_s(v: Assets, d: ShardedDatum) -> Output {
  Output { address: addr(), value: v, datum: InlineDatum(d), reference_script: None }
}

fn in_s(r: OutputReference, v: Assets, d: ShardedDatum) -> Input {
  Input { output_reference: r, output: out_s(v, d) }
}

fn pay_out(pkh: ByteArray, amount: Int, tag: OutputReference) -> Output {
  let tag_data: Data = tag
  Output {
    address: Address { payment_credential: VerificationKey(pkh), stake_credential: None },
    value: from_lovelace(amount),
    datum: InlineDatum(tag_data),
    reference_script: None,
  }
}

fn proposed() -> ConfigState {
  ConfigState {
    campaign_id: cid(),
    sponsor: VerificationKey(sponsor_key),
    operator: VerificationKey(operator_key),
    reward_policy: "",
    reward_name: "",
    config_reserve,
    dispute_window: 1_000,
    min_claim_window: 2_000,
    claim_deadline: deadline,
    max_vetoes: 2,
    vetoes: 0,
    shard_count: 2,
    total_leaves_cap: 4,
    dispute_bond,
    max_disputes: 2,
    disputes: [],
    phase: Proposed {
      root: root4(),
      total_leaves: 4,
      total_amount: 4 * leaf_amount,
      dispute_end,
    },
  }
}

fn disputed() -> ConfigState {
  ConfigState {
    ..proposed(),
    disputes: [
      Dispute { holder_pkh: user(0), holder_skh: no_stake, reason_hash, bond: dispute_bond },
    ],
  }
}

fn shard0(claimed: ByteArray) -> ShardedDatum {
  Shard(
    ShardState {
      campaign_id: cid(),
      shard_index: 0,
      leaf_start: 0,
      leaf_end: 2,
      reserve: shard_reserve,
      claimed,
    },
  )
}

pub fn scenario_dispute(step: Int) -> Bool {
  when step is {
    0 -> {
      let tx =
        Transaction {
          ..placeholder,
          inputs: [in_s(cfg_ref(), cfg_val(config_reserve), Config(proposed()))],
          outputs: [
            out_s(cfg_val(config_reserve + dispute_bond), Config(disputed())),
          ],
          validity_range: interval.between(9_000, dispute_end),
          extra_signatories: [user(0)],
        }
      sharded.spend(
        Some(Config(proposed())),
        OpenDispute {
          index: 0,
          pkh: user(0),
          skh: no_stake,
          amount: leaf_amount,
          proof: proof0(),
          reason_hash,
          out_ix: 0,
        },
        cfg_ref(),
        tx,
      )
    }
    1 -> {
      let tx =
        Transaction {
          ..placeholder,
          inputs: [in_s(sh_ref(), sh_val(shard_reserve + 2 * leaf_amount), shard0(#"00"))],
          reference_inputs: [
            in_s(cfg_ref(), cfg_val(config_reserve + dispute_bond), Config(disputed())),
          ],
          outputs: [
            out_s(sh_val(shard_reserve + leaf_amount), shard0(bitmap.set(#"00", 0))),
            pay_out(user(0), leaf_amount, sh_ref()),
          ],
          validity_range: interval.between(dispute_end, deadline),
        }
      sharded.spend(
        Some(shard0(#"00")),
        ClaimShard {
          index: 0,
          pkh: user(0),
          skh: no_stake,
          amount: leaf_amount,
          proof: proof0(),
          config_ref: cfg_ref(),
          out_ix: 0,
          pay_ix: 1,
        },
        sh_ref(),
        tx,
      )
    }
    2 -> {
      let next = Config(ConfigState { ..disputed(), disputes: [], phase: Vetoed })
      let tx =
        Transaction {
          ..placeholder,
          inputs: [
            in_s(cfg_ref(), cfg_val(config_reserve + dispute_bond), Config(disputed())),
          ],
          outputs: [
            out_s(cfg_val(config_reserve), next),
            pay_out(user(0), dispute_bond, cfg_ref()),
          ],
          validity_range: interval.between(9_000, dispute_end),
          extra_signatories: [operator_key],
        }
      sharded.spend(
        Some(Config(disputed())),
        ResolveDispute { dispute_index: 0, uphold: True, out_ix: 0, pay_ix: 1 },
        cfg_ref(),
        tx,
      )
    }
    _ -> {
      let tx =
        Transaction {
          ..placeholder,
          inputs: [
            in_s(cfg_ref(), cfg_val(config_reserve + dispute_bond), Config(disputed())),
          ],
          outputs: [
            out_s(cfg_val(config_reserve + dispute_bond), Config(proposed())),
          ],
          validity_range: interval.between(9_000, dispute_end),
          extra_signatories: [operator_key],
        }
      sharded.spend(
        Some(Config(disputed())),
        ResolveDispute { dispute_index: 0, uphold: False, out_ix: 0, pay_ix: 0 },
        cfg_ref(),
        tx,
      )
    }
  }
}
