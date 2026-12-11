use aiken/collection/list
use aiken/crypto.{VerificationKeyHash}
use aiken/primitive/bytearray

pub fn valid_terms(signers: List<VerificationKeyHash>, threshold: Int) -> Bool {
  and {
    threshold >= 1,
    threshold <= list.length(signers),
    list.all(signers, fn(signer) { bytearray.length(signer) == 28 }),
    list.length(signers) == list.length(list.unique(signers)),
  }
}

pub fn approved(
  signers: List<VerificationKeyHash>,
  threshold: Int,
  signatories: List<VerificationKeyHash>,
) -> Bool {
  and {
    valid_terms(signers, threshold),
    list.count(signers, fn(signer) { list.has(signatories, signer) }) >= threshold,
  }
}
