use aiken/crypto.{VerificationKeyHash}
use cardano/address.{Credential}
use cardano/certificate.{Certificate, RegisterCredential}
use cardano/transaction.{Transaction}
use reward_proof/quorum as logic

validator quorum(signers: List<VerificationKeyHash>, threshold: Int) {
  withdraw(_redeemer: Data, _account: Credential, tx: Transaction) {
    logic.approved(signers, threshold, tx.extra_signatories)
  }

  publish(_redeemer: Data, certificate: Certificate, _tx: Transaction) {
    when certificate is {
      RegisterCredential { .. } -> True
      _ -> False
    }
  }

  else(_) {
    fail
  }
}
