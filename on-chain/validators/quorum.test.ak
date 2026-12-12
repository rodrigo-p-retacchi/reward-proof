use cardano/address.{Script}
use cardano/certificate.{
  AlwaysAbstain, DelegateCredential, DelegateVote, RegisterCredential,
  UnregisterCredential,
}
use cardano/transaction.{Transaction, placeholder}
use quorum

const alice = #"aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"

const bob = #"bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb"

const carol = #"cccccccccccccccccccccccccccccccccccccccccccccccccccccccc"

const signers = [alice, bob, carol]

const own = Script(#"0123456789abcdef0123456789abcdef0123456789abcdef01234567")

test publish_accepts_registration() {
  quorum.quorum.publish(
    signers,
    2,
    Void,
    RegisterCredential { credential: own, deposit: Never },
    placeholder,
  )
}

test publish_rejects_deregistration() fail {
  quorum.quorum.publish(
    signers,
    2,
    Void,
    UnregisterCredential { credential: own, refund: Never },
    placeholder,
  )
}

test publish_rejects_delegation() fail {
  quorum.quorum.publish(
    signers,
    2,
    Void,
    DelegateCredential {
      credential: own,
      delegate: DelegateVote(AlwaysAbstain),
    },
    placeholder,
  )
}

test withdraw_follows_the_threshold() {
  let tx = Transaction { ..placeholder, extra_signatories: [alice, carol] }
  quorum.quorum.withdraw(signers, 2, Void, own, tx)
}

test withdraw_rejects_below_the_threshold() fail {
  let tx = Transaction { ..placeholder, extra_signatories: [alice] }
  quorum.quorum.withdraw(signers, 2, Void, own, tx)
}
