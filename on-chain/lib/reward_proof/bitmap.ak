use aiken/builtin
use aiken/math
use aiken/primitive/bytearray

pub fn empty(size: Int) -> ByteArray {
  bytearray.replicate(( size + 7 ) / 8, 0)
}

pub fn is_set(bitmap: ByteArray, index: Int) -> Bool {
  bytearray.test_bit(bitmap, index)
}

pub fn set(bitmap: ByteArray, index: Int) -> ByteArray {
  expect !is_set(bitmap, index)
  let position = index / 8
  let byte = builtin.index_bytearray(bitmap, position) + math.pow2(
    7 - index % 8,
  )
  bytearray.concat(
    bytearray.take(bitmap, position),
    bytearray.push(bytearray.drop(bitmap, position + 1), byte),
  )
}
