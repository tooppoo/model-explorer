module library_lending

// Library lending system: structural model.

// A registered library member who may borrow copies.
sig Member {}

// A bibliographic title. Several physical copies may share one book.
sig Book {}

// A physical, lendable copy of a book.
sig Copy {
  book: one Book
}

// An active loan: one member currently holds one copy.
sig Loan {
  member: one Member,
  copy: one Copy
}

// The same copy is never lent out twice at the same time.
fact NoDuplicateLoan {
  all c: Copy | lone l: Loan | l.copy = c
}

// A copy is available when no active loan refers to it.
pred available[c: Copy] {
  no l: Loan | l.copy = c
}

// Member m currently holds copy c.
pred holds[m: Member, c: Copy] {
  some l: Loan | l.member = m and l.copy = c
}

// Two distinct loans never refer to the same copy.
assert NoDoubleLending {
  all disj l1, l2: Loan | l1.copy != l2.copy
}

// Expected to fail (`expect 1` below): the model sets no borrowing limit
// per member, so Alloy reports a counterexample.
assert AtMostOneCopyPerMember {
  all m: Member | lone l: Loan | l.member = m
}

run available for 3 expect 1
run holds for 3 expect 1
check NoDoubleLending for 4 expect 0
check AtMostOneCopyPerMember for 3 expect 1
