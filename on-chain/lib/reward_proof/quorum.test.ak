use reward_proof/quorum

const a = #"aa000000000000000000000000000000000000000000000000000000"

const b = #"bb000000000000000000000000000000000000000000000000000000"

const c = #"cc000000000000000000000000000000000000000000000000000000"

const outsider = #"dd000000000000000000000000000000000000000000000000000000"

test two_of_three_met() {
  quorum.approved([a, b, c], 2, [a, c])
}

test two_of_three_all_sign() {
  quorum.approved([a, b, c], 2, [c, b, a])
}

test one_signer_is_not_two() {
  !quorum.approved([a, b, c], 2, [b])
}

test outsiders_do_not_count() {
  !quorum.approved([a, b, c], 2, [a, outsider])
}

test repeated_signatory_counts_once() {
  !quorum.approved([a, b, c], 2, [a, a, a])
}

test duplicated_allowlist_is_rejected() {
  !quorum.approved([a, a, b], 2, [a])
}

test threshold_zero_is_rejected() {
  !quorum.approved([a, b], 0, [])
}

test threshold_above_signers_is_rejected() {
  !quorum.approved([a, b], 3, [a, b])
}

test short_key_hash_is_rejected() {
  !quorum.approved([#"aa", b], 1, [b])
}

test empty_allowlist_is_rejected() {
  !quorum.approved([], 1, [a])
}

test exact_threshold_boundary() {
  and {
    quorum.approved([a, b, c], 3, [a, b, c]),
    !quorum.approved([a, b, c], 3, [a, b]),
  }
}
