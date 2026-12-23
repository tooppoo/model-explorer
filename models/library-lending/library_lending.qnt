// Library lending system: state-transition model.
module library_lending {
  // Lending status of a physical copy.
  type CopyStatus = Available | Loaned

  type MemberId = str
  type CopyId = str

  // Registered members.
  pure val MEMBERS: Set[MemberId] = Set("m1", "m2")

  // Physical, lendable copies.
  pure val COPIES: Set[CopyId] = Set("c1", "c2")

  // Lending status of every copy.
  var status: CopyId -> CopyStatus

  // The member holding each loaned copy.
  var borrower: CopyId -> MemberId

  // Every copy starts available and nobody holds anything.
  action init = all {
    status' = COPIES.mapBy(_ => Available),
    borrower' = Map(),
  }

  // Member m borrows copy c, which must be available.
  action borrow(m: MemberId, c: CopyId): bool = all {
    m.in(MEMBERS),
    c.in(COPIES),
    status.get(c) == Available,
    status' = status.set(c, Loaned),
    borrower' = borrower.put(c, m),
  }

  // The holder of copy c returns it.
  action returnCopy(c: CopyId): bool = all {
    c.in(COPIES),
    status.get(c) == Loaned,
    status' = status.set(c, Available),
    borrower' = borrower.keys().exclude(Set(c)).mapBy(k => borrower.get(k)),
  }

  action step = any {
    nondet m = MEMBERS.oneOf()
    nondet c = COPIES.oneOf()
    borrow(m, c),
    nondet c = COPIES.oneOf()
    returnCopy(c),
  }

  // Every loaned copy has a recorded borrower.
  val loanedHasBorrower = COPIES.forall(c =>
    status.get(c) == Loaned implies borrower.keys().contains(c)
  )

  // Only loaned copies have a recorded borrower.
  val borrowerOnlyForLoaned = borrower.keys().forall(c =>
    c.in(COPIES) and status.get(c) == Loaned
  )

  // Every borrower is a registered member.
  val borrowerIsMember = borrower.keys().forall(c =>
    borrower.get(c).in(MEMBERS)
  )
}
