use aiken/primitive/bytearray
use reward_proof/bitmap

test empty_rounds_up_to_whole_bytes() {
  and {
    bitmap.empty(1) == #"00",
    bitmap.empty(8) == #"00",
    bitmap.empty(9) == #"0000",
    bytearray.length(bitmap.empty(16384)) == 2048,
  }
}

test set_marks_the_bit_most_significant_first() {
  and {
    bitmap.set(#"00", 0) == #"80",
    bitmap.set(#"00", 7) == #"01",
    bitmap.set(#"80", 1) == #"c0",
  }
}

test set_in_a_later_byte_keeps_the_earlier_bytes() {
  and {
    bitmap.set(#"0000", 8) == #"0080",
    bitmap.set(#"ff00", 15) == #"ff01",
    bitmap.set(#"a5000f", 9) == #"a5400f",
    bitmap.set(#"ffff00", 23) == #"ffff01",
  }
}

test set_and_read_the_last_leaf_of_the_largest_tree() {
  let full = bitmap.set(bitmap.empty(16384), 16383)
  and {
    bitmap.is_set(full, 16383),
    !bitmap.is_set(full, 16382),
    bytearray.length(full) == 2048,
  }
}

test set_twice_on_bit_one_fails() fail {
  bitmap.set(#"40", 1) == #"80"
}

test set_twice_on_bit_zero_fails() fail {
  bitmap.set(#"80", 0) == #"00"
}

test set_twice_in_a_later_byte_fails() fail {
  bitmap.set(#"0040", 9) == #"0080"
}
