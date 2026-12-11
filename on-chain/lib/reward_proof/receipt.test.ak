use cardano/address
use cardano/assets.{Assets, add, from_asset, from_lovelace}
use cardano/transaction.{
  InlineDatum, Input, Output, OutputReference, Spend, Transaction, placeholder,
}
use helpers.{mock_input, mock_output_reference}
use reward_proof/receipt
use reward_proof/types.{Claim, SpendRedeemer, Veto}

const campaign_hash =
  #"aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"

const own_policy = #"bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb"

const other_hash = #"cccccccccccccccccccccccccccccccccccccccccccccccccccccccc"

const campaign_id =
  #"1111111111111111111111111111111111111111111111111111111111111111"

fn campaign_ref() -> OutputReference {
  mock_output_reference(5)
}

fn campaign_input(hash: ByteArray) -> Input {
  let base = mock_input(campaign_ref())
  Input {
    ..base,
    output: Output {
      ..base.output,
      address: address.from_script(hash),
      value: from_lovelace(50_000_000) |> add(hash, campaign_id, 1),
    },
  }
}

fn claim(index: Int, pay_ix: Int) -> SpendRedeemer {
  Claim {
    index,
    pkh: #"10101010101010101010101010101010101010101010101010101010",
    skh: #"00000000000000000000000000000000000000000000000000000000",
    amount: 10_000_000,
    proof: [],
    out_ix: 0,
    pay_ix,
  }
}

fn pay_output(value: Assets) -> Output {
  Output {
    address: address.from_verification_key(
      #"10101010101010101010101010101010101010101010101010101010",
    ),
    value,
    datum: InlineDatum(campaign_ref()),
    reference_script: None,
  }
}

fn receipt_value(index: Int) -> Assets {
  from_asset(own_policy, receipt.receipt_name(campaign_id, index), 1)
}

fn claim_tx(minted: Assets, paid: Assets, rdm: SpendRedeemer) -> Transaction {
  let redeemer: Data = rdm
  Transaction {
    ..placeholder,
    inputs: [campaign_input(campaign_hash)],
    outputs: [pay_output(from_lovelace(2_000_000)), pay_output(paid)],
    mint: minted,
    redeemers: [Pair(Spend(campaign_ref()), redeemer)],
  }
}

test issue_for_a_claim_passes() {
  let tx = claim_tx(
    receipt_value(3),
    from_lovelace(10_000_000) |> assets.merge(receipt_value(3)),
    claim(3, 1),
  )
  receipt.issue(campaign_hash, own_policy, tx)
}

test receipt_name_depends_on_the_index() {
  receipt.receipt_name(campaign_id, 1) != receipt.receipt_name(campaign_id, 2)
}

test a26_no_claim_in_the_tx_fails() fail {
  let tx = Transaction {
    ..placeholder,
    inputs: [],
    mint: receipt_value(3),
    outputs: [pay_output(receipt_value(3))],
  }
  receipt.issue(campaign_hash, own_policy, tx)
}

test a26_campaign_spent_with_another_action_fails() fail {
  let tx = claim_tx(
    receipt_value(3),
    from_lovelace(10_000_000) |> assets.merge(receipt_value(3)),
    Veto { out_ix: 0 },
  )
  receipt.issue(campaign_hash, own_policy, tx)
}

test a26_name_of_another_index_fails() fail {
  let tx = claim_tx(
    receipt_value(4),
    from_lovelace(10_000_000) |> assets.merge(receipt_value(4)),
    claim(3, 1),
  )
  receipt.issue(campaign_hash, own_policy, tx)
}

test a26_two_receipts_in_one_claim_fails() fail {
  let two = receipt_value(3) |> assets.merge(receipt_value(4))
  let tx = claim_tx(
    two,
    from_lovelace(10_000_000) |> assets.merge(two),
    claim(3, 1),
  )
  receipt.issue(campaign_hash, own_policy, tx)
}

test a26_quantity_two_fails() fail {
  let double = from_asset(own_policy, receipt.receipt_name(campaign_id, 3), 2)
  let tx = claim_tx(
    double,
    from_lovelace(10_000_000) |> assets.merge(double),
    claim(3, 1),
  )
  receipt.issue(campaign_hash, own_policy, tx)
}

test a26_receipt_not_sent_with_the_payout_fails() fail {
  let tx = claim_tx(receipt_value(3), from_lovelace(10_000_000), claim(3, 1))
  receipt.issue(campaign_hash, own_policy, tx)
}

test a26_input_of_another_script_fails() fail {
  let good = claim_tx(
    receipt_value(3),
    from_lovelace(10_000_000) |> assets.merge(receipt_value(3)),
    claim(3, 1),
  )
  let tx = Transaction { ..good, inputs: [campaign_input(other_hash)] }
  receipt.issue(campaign_hash, own_policy, tx)
}

test a26_nft_held_by_a_wallet_fails() fail {
  let base = campaign_input(campaign_hash)
  let faked = Input {
    ..base,
    output: Output {
      ..base.output,
      address: address.from_verification_key(
        #"10101010101010101010101010101010101010101010101010101010",
      ),
    },
  }
  let good = claim_tx(
    receipt_value(3),
    from_lovelace(10_000_000) |> assets.merge(receipt_value(3)),
    claim(3, 1),
  )
  let tx = Transaction { ..good, inputs: [faked] }
  receipt.issue(campaign_hash, own_policy, tx)
}

test burn_passes() {
  let tx = Transaction { ..placeholder, mint: from_asset(own_policy, "r", -1) }
  receipt.burn(own_policy, tx)
}

test burn_with_a_mint_fails() fail {
  let mixed = from_asset(own_policy, "r", -1) |> add(own_policy, "s", 1)
  let tx = Transaction { ..placeholder, mint: mixed }
  receipt.burn(own_policy, tx)
}

test receipt_name_matches_the_off_chain_vector() {
  receipt.receipt_name(campaign_id, 3) == #"c85f6c7086f4f0d5b48283261d7252b298d9db337402e32b0aca195b"
}
