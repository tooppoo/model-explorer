module association

// rhizome の関連付け：構造モデル。

// @label モデル識別子
// 形式モデルを指す名前。
sig ModelId {}

// @label 要素識別子
// 1 つのモデルの中で要素を指す名前。
sig ElementId {}

// @label モデル
// 1 つの形式手法で書かれた 1 つの形式モデル。
sig Model {
  // @label 識別子
  id: one ModelId,
  // @label 要素
  elements: set Element
}

// @label 要素
// モデルの中で、関連付けの端点として参照できる宣言。
sig Element {
  // @label 識別子
  id: one ElementId
}

// @label 参照
// 要素を名前で指すもの。指す先が存在するとは限らない。
sig Reference {
  // @label モデル
  model: one ModelId,
  // @label 要素
  element: one ElementId
}

// @label 出所
// 情報がどこから来たか。
abstract sig Origin {}

// @label ツール出力
// 形式手法のツールから得た情報。
one sig ToolOutput extends Origin {}

// @label 手動
// 利用者が明示的に書いた情報。
one sig ManualAnnotation extends Origin {}

// @label 関連付け
// 2 つの参照を結ぶ宣言。左右の区別に意味はなく、どちらの端点からも辿れる。
sig Association {
  // @label 左の端点
  left: one Reference,
  // @label 右の端点
  right: one Reference,
  // @label 出所
  origin: one Origin
}

// @label 意味的な対応
// 2 つの要素が実際に同じ事柄を表しているという事実。rhizome はこれを知らない。
// 関連付けの存在から導けないことを示すためだけに置く。
sig SemanticMatch {
  // @label 一方
  first: one Element,
  // @label 他方
  second: one Element
}

// @label 要素は 1 つのモデルに属する
// どの要素も、ちょうど 1 つのモデルに属する。
fact ElementBelongsToOneModel {
  all e: Element | one m: Model | e in m.elements
}

// @label モデル識別子は一意
// 異なるモデルは異なる識別子を持つ。
pred uniqueModelIds {
  all disj m1, m2: Model | m1.id != m2.id
}

// @label 要素識別子はモデル内で一意
// 同じモデルの異なる要素は異なる識別子を持つ。別のモデルの要素とは重なってよい。
pred uniqueElementIds {
  all m: Model | all disj e1, e2: m.elements | e1.id != e2.id
}

// @label 解決する
// 参照 r が要素 e を指す。モデル識別子でモデルを選び、その中で要素識別子を探す。
pred resolves[r: Reference, e: Element] {
  some m: Model | m.id = r.model and e in m.elements and e.id = r.element
}

// @label 端点は解決する
// どの関連付けの端点も、存在する要素を指す。
pred endpointsResolve {
  all a: Association {
    some e: Element | resolves[a.left, e]
    some e: Element | resolves[a.right, e]
  }
}

// @label 関連付けは明示的
// どの関連付けも利用者が書いたものであり、導出されたものではない。
pred explicitOrigin {
  all a: Association | a.origin = ManualAnnotation
}

// @label 整形式
// 関連付け機構が受け入れる構造。
pred wellFormed {
  uniqueModelIds
  uniqueElementIds
  endpointsResolve
  explicitOrigin
}

// @label 関連付けられている
// x と y を端点とする関連付けが宣言されている。
pred associated[x, y: Element] {
  some a: Association |
    (resolves[a.left, x] and resolves[a.right, y]) or
    (resolves[a.left, y] and resolves[a.right, x])
}

// @label 到達できる
// 関連付けを 1 回以上辿って x から y に着く。
pred reachable[x, y: Element] {
  y in x.^{p, q: Element | associated[p, q]}
}

// @label 正常例：異なるモデルの要素の関連付け
// 整形式で、2 つのモデルの要素が関連付けられている。
pred crossModelAssociation {
  wellFormed
  some disj m1, m2: Model, x: m1.elements, y: m2.elements | associated[x, y]
}

// @label 正常例：モデルごとの名前空間
// 整形式で、2 つのモデルが同じ要素識別子を使っている。
pred sameElementIdInTwoModels {
  wellFormed
  some disj m1, m2: Model, x: m1.elements, y: m2.elements | x.id = y.id
}

// @label 違反例：モデル識別子の衝突
// モデル識別子の一意性だけが破れ、2 つの要素を指す曖昧な参照が生じている。
pred modelIdCollision {
  not uniqueModelIds
  uniqueElementIds
  endpointsResolve
  explicitOrigin
  some r: Reference, disj x, y: Element | resolves[r, x] and resolves[r, y]
}

// @label 違反例：要素識別子の衝突
// 要素識別子の一意性だけが破れ、2 つの要素を指す曖昧な参照が生じている。
pred elementIdCollision {
  uniqueModelIds
  not uniqueElementIds
  endpointsResolve
  explicitOrigin
  some r: Reference, disj x, y: Element | resolves[r, x] and resolves[r, y]
}

// @label 指す先のない端点
// 端点の参照整合性だけが破れている。受け入れる前の関連付けなら拒否の理由になり、
// 受け入れた後なら陳腐化した状態にあたる。
pred danglingEndpoint {
  uniqueModelIds
  uniqueElementIds
  not endpointsResolve
  explicitOrigin
}

// @label 違反例：明示されていない関連付け
// 出所の制約だけが破れている。
pred inferredAssociation {
  uniqueModelIds
  uniqueElementIds
  endpointsResolve
  not explicitOrigin
}

// @label 参照解決は一意
// 識別子が一意なら、どの参照も高々 1 つの要素に解決する。
assert ResolutionIsUnique {
  (uniqueModelIds and uniqueElementIds) implies
    all r: Reference | lone e: Element | resolves[r, e]
}

// @label 端点は要素を特定する
// 整形式なら、どの端点もちょうど 1 つの要素に解決する。
assert EndpointsIdentifyOneElement {
  wellFormed implies all a: Association {
    one e: Element | resolves[a.left, e]
    one e: Element | resolves[a.right, e]
  }
}

// @label 明示されていない関連付けは整形式ではない
// 出所の制約だけが破れた構造も、整形式とは認めない。
assert InferredIsNotWellFormed {
  inferredAssociation implies not wellFormed
}

// @label 到達できれば関連付けられている
// 成り立たないことが想定どおり（下の `expect 1`）。グラフ上の到達可能性は
// 明示的な関連付けの代わりにならない。
assert ReachableIsAssociated {
  wellFormed implies all disj x, y: Element | reachable[x, y] implies associated[x, y]
}

// @label 関連付けられていれば意味的に対応する
// 成り立たないことが想定どおり（下の `expect 1`）。整形式であることは、
// 関連付けの意味的な正しさを保証しない。
assert AssociatedIsSemanticMatch {
  wellFormed implies all x, y: Element | associated[x, y] implies
    some s: SemanticMatch | x + y = s.first + s.second
}

// @label 異なるモデルの要素を関連付けられる
run crossModelAssociation for 4 expect 1

// @label 要素識別子は別のモデルと重なってよい
run sameElementIdInTwoModels for 4 expect 1

// @label モデル識別子の衝突を検出
run modelIdCollision for 4 expect 1

// @label 要素識別子の衝突を検出
run elementIdCollision for 4 expect 1

// @label 指す先のない端点を検出
run danglingEndpoint for 4 expect 1

// @label 明示されていない関連付けを検出
run inferredAssociation for 4 expect 1

// @label 参照解決の一意性を確認
check ResolutionIsUnique for 5 expect 0

// @label 端点が要素を特定することを確認
check EndpointsIdentifyOneElement for 5 expect 0

// @label 明示されていない関連付けを受け入れないことを確認
check InferredIsNotWellFormed for 4 expect 0

// @label 到達可能性は関連付けではない（反例が出る想定）
check ReachableIsAssociated for 4 expect 1

// @label 関連付けは意味的な対応を示さない（反例が出る想定）
check AssociatedIsSemanticMatch for 4 expect 1
