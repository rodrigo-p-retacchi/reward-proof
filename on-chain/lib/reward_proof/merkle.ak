use aiken/collection/list
use aiken/crypto.{blake2b_256}
use aiken/primitive/bytearray

pub const no_stake = #"00000000000000000000000000000000000000000000000000000000"

pub fn leaf_hash(
  index: Int,
  pkh: ByteArray,
  skh: ByteArray,
  amount: Int,
) -> ByteArray {
  expect bytearray.length(pkh) == 28
  expect bytearray.length(skh) == 28
  let payload = bytearray.from_int_big_endian(index, 8)
    |> bytearray.concat(pkh, _)
    |> bytearray.concat(skh)
    |> bytearray.concat(bytearray.from_int_big_endian(amount, 16))
  blake2b_256(bytearray.concat(#"00", payload))
}

pub fn node_hash(left: ByteArray, right: ByteArray) -> ByteArray {
  blake2b_256(bytearray.concat(#"01", bytearray.concat(left, right)))
}

pub fn depth(total_leaves: Int) -> Int {
  depth_from(total_leaves, 1, 0)
}

fn depth_from(total_leaves: Int, capacity: Int, level: Int) -> Int {
  if capacity >= total_leaves {
    level
  } else {
    depth_from(total_leaves, capacity * 2, level + 1)
  }
}

pub fn root_from_proof(
  leaf: ByteArray,
  index: Int,
  proof: List<ByteArray>,
) -> ByteArray {
  let walked = list.foldl(
    proof,
    (leaf, index),
    fn(sibling, state) {
      let (node, position) = state
      if position % 2 == 0 {
        (node_hash(node, sibling), position / 2)
      } else {
        (node_hash(sibling, node), position / 2)
      }
    },
  )
  walked.1st
}
