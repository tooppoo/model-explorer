// 図書館の貸出：状態遷移モデル。
module library_lending {
  /// @label 貸出状態
  /// @label Available = 貸出可能
  /// @label Loaned = 貸出中
  /// 蔵書 1 冊ごとの貸出状態。
  type CopyStatus = Available | Loaned

  type MemberId = str
  type CopyId = str

  /// 登録済みの会員。
  pure val MEMBERS: Set[MemberId] = Set("会員1", "会員2")

  /// 貸し出せる蔵書（物理的な 1 冊）。
  pure val COPIES: Set[CopyId] = Set("蔵書1", "蔵書2")

  /// @label 貸出状態
  /// 蔵書ごとの貸出状態。
  var status: CopyId -> CopyStatus

  /// @label 借り手
  /// 貸出中の蔵書を持っている会員。
  var borrower: CopyId -> MemberId

  /// @label 初期化
  /// すべての蔵書が貸出可能で、誰も何も借りていない。
  action init = all {
    status' = COPIES.mapBy(_ => Available),
    borrower' = Map(),
  }

  /// @label 借りる
  /// @label m = 会員
  /// @label c = 蔵書
  /// 会員 m が貸出可能な蔵書 c を借りる。
  action borrow(m: MemberId, c: CopyId): bool = all {
    m.in(MEMBERS),
    c.in(COPIES),
    status.get(c) == Available,
    status' = status.set(c, Loaned),
    borrower' = borrower.put(c, m),
  }

  /// @label 返す
  /// @label c = 蔵書
  /// 蔵書 c を借りている会員が返却する。
  action returnCopy(c: CopyId): bool = all {
    c.in(COPIES),
    status.get(c) == Loaned,
    status' = status.set(c, Available),
    borrower' = borrower.keys().exclude(Set(c)).mapBy(k => borrower.get(k)),
  }

  /// @label 1 ステップ
  /// いずれかの会員と蔵書について、借りるか返すかを 1 回行う。
  action step = any {
    nondet m = MEMBERS.oneOf()
    nondet c = COPIES.oneOf()
    borrow(m, c),
    nondet c = COPIES.oneOf()
    returnCopy(c),
  }

  /// @label 貸出中なら借り手がいる
  /// 貸出中の蔵書には、必ず借り手が記録されている。
  val loanedHasBorrower = COPIES.forall(c =>
    status.get(c) == Loaned implies borrower.keys().contains(c)
  )

  /// @label 借り手は貸出中の蔵書だけ
  /// 借り手が記録されているのは、貸出中の蔵書だけ。
  val borrowerOnlyForLoaned = borrower.keys().forall(c =>
    c.in(COPIES) and status.get(c) == Loaned
  )

  /// @label 借り手は会員
  /// 借り手は必ず登録済みの会員。
  val borrowerIsMember = borrower.keys().forall(c =>
    borrower.get(c).in(MEMBERS)
  )
}
