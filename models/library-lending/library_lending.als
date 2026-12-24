module library_lending

// 図書館の貸出：構造モデル。

// @label 会員
// 蔵書を借りられる、登録済みの図書館会員。
sig Member {}

// @label 書誌
// 本のタイトル。1 つの書誌に複数の蔵書がありうる。
sig Book {}

// @label 蔵書
// 貸し出せる、物理的な 1 冊。
sig Copy {
  // @label 書誌
  // この蔵書が属する書誌。
  book: one Book
}

// @label 貸出
// 進行中の貸出：1 人の会員が 1 冊の蔵書を持っている。
sig Loan {
  // @label 借り手
  member: one Member,
  // @label 貸出中の蔵書
  copy: one Copy
}

// @label 同じ蔵書の二重貸出はない
// 同じ蔵書が同時に 2 回貸し出されることはない。
fact NoDuplicateLoan {
  all c: Copy | lone l: Loan | l.copy = c
}

// @label 貸出可能
// どの貸出も参照していない蔵書は貸出可能。
pred available[c: Copy] {
  no l: Loan | l.copy = c
}

// @label 借りている
// 会員 m が蔵書 c を今借りている。
pred holds[m: Member, c: Copy] {
  some l: Loan | l.member = m and l.copy = c
}

// @label 二重貸出がない
// 異なる 2 つの貸出が同じ蔵書を参照することはない。
assert NoDoubleLending {
  all disj l1, l2: Loan | l1.copy != l2.copy
}

// @label 会員 1 人につき 1 冊まで
// 成り立たないことが想定どおり（下の `expect 1`）。会員ごとの貸出上限を
// モデル化していないので、Alloy は反例を報告する。
assert AtMostOneCopyPerMember {
  all m: Member | lone l: Loan | l.member = m
}

// @label 貸出可能な蔵書がある
run available for 3 expect 1

// @label 蔵書を借りている会員がいる
run holds for 3 expect 1

// @label 二重貸出がないことを確認
check NoDoubleLending for 4 expect 0

// @label 1 人 1 冊までを確認（反例が出る想定）
check AtMostOneCopyPerMember for 3 expect 1
