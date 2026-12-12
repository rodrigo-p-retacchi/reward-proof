use reward_proof/merkle.{no_stake}

test golden_vectors_match_off_chain() {
  let leaf = merkle.leaf_hash(
    3,
    #"13131313131313131313131313131313131313131313131313131313",
    #"57575757575757575757575757575757575757575757575757575757",
    10_000_000,
  )
  let proof = [
    #"c1c8f91085d9e17aaa6574bd099a1a4503fb9e9cfd268d617bb71c26706b961f",
    #"c39bdd0316bb417ca015b4c6952bdac631c46b9523eac52ec61ea4a3cfb58bcf",
    #"17bf9a540a15d631c6f784b7b4d291efb26f90f1b93cd680bc0658bc30489d01",
  ]
  and {
    leaf == #"e80cee69e033e3d9d260d412577a2e3a814dcb84a88851af9307d856a89e9c23",
    merkle.leaf_hash(
      0,
      #"10101010101010101010101010101010101010101010101010101010",
      no_stake,
      10_000_000,
    ) == #"3a7d5200fe29d595e0a807c80f4ab0c372260e0d6493102bf850f31fd53233d6",
    merkle.root_from_proof(leaf, 3, proof) == #"9b28094f3fe19f2449d75141b279eaf9e7f407bab8dfb482bab2334888a5bc35",
  }
}

test depth_matches_the_tree_height() {
  and {
    merkle.depth(1) == 0,
    merkle.depth(2) == 1,
    merkle.depth(3) == 2,
    merkle.depth(4) == 2,
    merkle.depth(5) == 3,
    merkle.depth(8) == 3,
    merkle.depth(9) == 4,
    merkle.depth(16384) == 14,
    merkle.depth(16385) == 15,
  }
}

test leaf_hash_rejects_a_short_payment_key() fail {
  merkle.leaf_hash(0, #"1010", no_stake, 1) == #""
}

test leaf_hash_rejects_a_short_stake_key() fail {
  merkle.leaf_hash(
    0,
    #"10101010101010101010101010101010101010101010101010101010",
    #"00",
    1,
  ) == #""
}
