// rhizome の関連付け：状態遷移モデル。
module association {
  type ModelId = str
  type ElementId = str
  type Revision = str

  /// 要素を名前で指すもの。指す先が存在するとは限らない。
  type Reference = { model: ModelId, element: ElementId }

  /// 2 つの参照を結ぶ、利用者が書いた宣言。どちらの端点からも辿れる。
  type Association = { left: Reference, right: Reference }

  /// @label NotLoaded = 未読込
  /// @label Valid = 有効
  /// @label Stale = 陳腐化
  /// @label Rejected = 拒否
  /// 関連付けのファイルの状態。有効なら、すべての端点が解決する。受け入れた後に解決しない端点が
  /// 1 つでも生じれば陳腐化となり、宣言は残る。拒否したときは以前の内容も使わない。
  type AssociationState = NotLoaded | Valid(Revision) | Stale(Revision) | Rejected

  /// @label NoSelection = 選択なし
  /// @label Focused = 選択中
  /// @label Unresolved = 未解決
  /// 選択。指す先のない参照は、別の要素に読み替えず未解決として保持する。
  type Selection = NoSelection | Focused(Reference) | Unresolved(Reference)

  /// 各モデルの版が宣言する要素識別子の並び。「重複」版は同じ識別子を 2 回宣言している。
  pure val SOURCES: ModelId -> (Revision -> List[ElementId]) = Map(
    "モデルA" -> Map(
      "初版" -> ["x", "y"],
      "改版" -> ["x"],
      "重複" -> ["x", "x"]
    ),
    "モデルB" -> Map(
      "初版" -> ["x"]
    )
  )

  pure val A_X: Reference = { model: "モデルA", element: "x" }
  pure val A_Y: Reference = { model: "モデルA", element: "y" }
  pure val B_X: Reference = { model: "モデルB", element: "x" }
  pure val UNKNOWN_ELEMENT: Reference = { model: "モデルA", element: "不明" }
  pure val UNKNOWN_MODEL: Reference = { model: "不明", element: "x" }

  pure val REFERENCES: Set[Reference] = Set(A_X, A_Y, B_X, UNKNOWN_ELEMENT, UNKNOWN_MODEL)

  /// 関連付けのファイルが取りうる版。「欠落」版は存在しない要素を指している。
  pure val ASSOCIATION_FILES: Revision -> Set[Association] = Map(
    "初版" -> Set({ left: A_X, right: B_X }, { left: A_Y, right: B_X }),
    "欠落" -> Set({ left: A_X, right: B_X }, { left: UNKNOWN_ELEMENT, right: B_X })
  )

  /// @label 関連付け
  /// 関連付けのファイルの状態。
  var associations: AssociationState

  /// @label 選択
  /// 利用者が見ている要素。
  var selection: Selection

  /// @label 参照できる要素
  /// モデルごとの、参照の解決先になる要素識別子。未読込のモデルと拒否したモデルでは空になる。
  var elements: ModelId -> List[ElementId]

  /// 参照が指す宣言の位置。
  pure def lookup(available: ModelId -> List[ElementId], r: Reference): Set[int] =
    if (available.keys().contains(r.model))
      available.get(r.model).indices().filter(i => available.get(r.model)[i] == r.element)
    else Set()

  /// 参照の解決は、指す宣言がちょうど 1 つのときだけ成功する。
  pure def resolves(available: ModelId -> List[ElementId], r: Reference): bool =
    lookup(available, r).size() == 1

  /// 関連付けのファイルの版 r の、すべての端点が解決する。
  pure def endpointsResolve(available: ModelId -> List[ElementId], r: Revision): bool =
    ASSOCIATION_FILES.get(r).forall(a => resolves(available, a.left) and resolves(available, a.right))

  pure def locate(available: ModelId -> List[ElementId], r: Reference): Selection =
    if (resolves(available, r)) Focused(r) else Unresolved(r)

  pure def relocate(available: ModelId -> List[ElementId], s: Selection): Selection =
    match s {
      | NoSelection => NoSelection
      | Focused(r) => locate(available, r)
      | Unresolved(r) => locate(available, r)
    }

  /// 受け入れ済みの関連付けは、参照できる要素が変わるたびに有効か陳腐化かを判定し直す。
  pure def recheck(available: ModelId -> List[ElementId], s: AssociationState): AssociationState =
    match s {
      | NotLoaded => NotLoaded
      | Rejected => Rejected
      | Valid(r) => if (endpointsResolve(available, r)) Valid(r) else Stale(r)
      | Stale(r) => if (endpointsResolve(available, r)) Valid(r) else Stale(r)
    }

  pure def hasUniqueElements(ids: List[ElementId]): bool =
    ids.indices().map(i => ids[i]).size() == ids.length()

  /// モデル m の版 r を読み込んだ後に参照できる要素。
  pure def load(available: ModelId -> List[ElementId], m: ModelId, r: Revision): ModelId -> List[ElementId] =
    available.set(m, if (hasUniqueElements(SOURCES.get(m).get(r))) SOURCES.get(m).get(r) else [])

  /// 受け入れ済みの関連付け。
  val declared: Set[Association] = match associations {
    | Valid(r) => ASSOCIATION_FILES.get(r)
    | Stale(r) => ASSOCIATION_FILES.get(r)
    | _ => Set()
  }

  /// 選択中の要素と関連付けられている参照。
  val neighbours: Set[Reference] =
    declared.filter(a => selection == Focused(a.left)).map(a => a.right)
      .union(declared.filter(a => selection == Focused(a.right)).map(a => a.left))

  /// @label 初期化
  /// 何も読み込まれておらず、何も選択されていない。
  action init = all {
    associations' = NotLoaded,
    selection' = NoSelection,
    elements' = SOURCES.keys().mapBy(_ => []),
  }

  /// @label モデルを読み込む
  /// @label m = モデル
  /// @label r = 版
  /// モデル m の版 r を読み込む。再読み込みも同じ操作で、要素識別子が重複する版は拒否する。
  /// 関連付けと選択は、同じ参照のまま解決し直す。
  action loadModel(m: ModelId, r: Revision): bool = all {
    elements' = load(elements, m, r),
    associations' = recheck(load(elements, m, r), associations),
    selection' = relocate(load(elements, m, r), selection),
  }

  /// @label 関連付けを読み込む
  /// @label r = 版
  /// 関連付けのファイルの版 r を読み込む。解決しない端点が 1 つでもあればファイル全体を拒否する。
  action loadAssociations(r: Revision): bool = all {
    associations' = if (endpointsResolve(elements, r)) Valid(r) else Rejected,
    elements' = elements,
    selection' = selection,
  }

  /// @label 要素を選ぶ
  /// @label r = 参照
  /// 読み込まれているモデルの要素を選ぶ。
  action selectElement(r: Reference): bool = all {
    resolves(elements, r),
    selection' = Focused(r),
    elements' = elements,
    associations' = associations,
  }

  /// @label リンクを開く
  /// @label r = 参照
  /// 共有されたリンクのように、解決するとは限らない参照を選ぶ。
  action openLink(r: Reference): bool = all {
    selection' = locate(elements, r),
    elements' = elements,
    associations' = associations,
  }

  /// @label 関連を辿る
  /// @label target = 移動先
  /// 選択中の要素から、関連付けられた要素へ移る。移動先が解決しなければ辿れない。
  action follow(target: Reference): bool = all {
    target.in(neighbours),
    resolves(elements, target),
    selection' = Focused(target),
    elements' = elements,
    associations' = associations,
  }

  /// @label 1 ステップ
  /// 読み込みか探索を 1 回行う。
  action step = any {
    nondet m = SOURCES.keys().oneOf()
    nondet r = SOURCES.get(m).keys().oneOf()
    loadModel(m, r),
    nondet r = ASSOCIATION_FILES.keys().oneOf()
    loadAssociations(r),
    nondet r = REFERENCES.oneOf()
    selectElement(r),
    nondet r = REFERENCES.oneOf()
    openLink(r),
    nondet target = REFERENCES.oneOf()
    follow(target),
  }

  /// @label 参照解決は一意
  /// どの参照も、高々 1 つの宣言を指す。
  val resolutionIsUnique = REFERENCES.forall(r => lookup(elements, r).size() <= 1)

  /// @label 選択中の要素は解決する
  /// 選択中として扱う参照は、必ず解決する。
  val focusResolves = match selection {
    | Focused(r) => resolves(elements, r)
    | _ => true
  }

  /// @label 未解決の選択は本当に解決しない
  /// 未解決として扱う参照は解決しない。
  val unresolvedDoesNotResolve = match selection {
    | Unresolved(r) => not(resolves(elements, r))
    | _ => true
  }

  /// @label 有効な関連付けの端点は解決する
  /// 有効として扱う関連付けは、すべての端点が解決する。
  val validAssociationsResolve = match associations {
    | Valid(r) => endpointsResolve(elements, r)
    | _ => true
  }

  /// @label 陳腐化した関連付けには解決しない端点がある
  /// 陳腐化として扱う関連付けは、解決しない端点を含む。
  val staleAssociationsDoNotResolve = match associations {
    | Stale(r) => not(endpointsResolve(elements, r))
    | _ => true
  }
}
