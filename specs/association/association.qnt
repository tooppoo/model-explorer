// rhizome の関連付け：状態遷移モデル。
module association {
  type ModelId = str
  type ElementId = str

  /// 要素を、モデル識別子と要素識別子の組で指すもの。指す先が存在するとは限らない。
  type Reference = (ModelId, ElementId)

  /// 2 つの参照を結ぶ、利用者が書いた宣言。どちらの端点からも辿れる。
  type Association = (Reference, Reference)

  /// @label ModelNotLoaded = 未読込
  /// @label ModelLoaded = 読込済
  /// @label ModelRejected = 拒否
  /// モデルの状態。読込済なら、参照の解決先になる要素識別子の並びを持つ。
  /// 拒否したときは以前の内容も使わない。
  type ModelState = ModelNotLoaded | ModelLoaded(List[ElementId]) | ModelRejected

  /// @label NotLoaded = 未読込
  /// @label Valid = 有効
  /// @label Stale = 陳腐化
  /// @label Rejected = 拒否
  /// 関連付けのファイルの状態。有効なら、すべての端点が解決する。受け入れた後に解決しない端点が
  /// 1 つでも生じれば陳腐化となり、宣言は残る。拒否したときは以前の内容も使わない。
  type AssociationState = NotLoaded | Valid(Set[Association]) | Stale(Set[Association]) | Rejected

  /// @label NoSelection = 選択なし
  /// @label Focused = 選択中
  /// @label Unresolved = 未解決
  /// 選択。指す先のない参照は、別の要素に読み替えず未解決として保持する。
  type Selection = NoSelection | Focused(Reference) | Unresolved(Reference)

  /// 各モデルのファイルが取りうる内容。要素識別子を宣言の順に並べたもの。
  pure val MODEL_FILES: ModelId -> Set[List[ElementId]] = Map(
    "モデルA" -> Set(["x", "y"], ["x"], ["x", "x"]),
    "モデルB" -> Set(["x"])
  )

  pure val A_X: Reference = ("モデルA", "x")
  pure val A_Y: Reference = ("モデルA", "y")
  pure val B_X: Reference = ("モデルB", "x")
  pure val UNKNOWN_ELEMENT: Reference = ("モデルA", "不明")
  pure val UNKNOWN_MODEL: Reference = ("不明", "x")

  pure val REFERENCES: Set[Reference] = Set(A_X, A_Y, B_X, UNKNOWN_ELEMENT, UNKNOWN_MODEL)

  /// 関連付けのファイルが取りうる内容。
  pure val ASSOCIATION_FILES: Set[Set[Association]] = Set(
    Set((A_X, B_X), (A_Y, B_X)),
    Set((UNKNOWN_ELEMENT, B_X))
  )

  /// @label 関連付け
  /// 関連付けのファイルの状態。
  var associations: AssociationState

  /// @label 選択
  /// 利用者が見ている要素。
  var selection: Selection

  /// @label モデル
  /// モデルごとの状態。
  var models: ModelId -> ModelState

  /// 参照が指す宣言の位置。読み込まれていないモデルからは何も見つからない。
  pure def lookup(loaded: ModelId -> ModelState, r: Reference): Set[int] =
    if (loaded.keys().contains(r._1))
      match loaded.get(r._1) {
        | ModelLoaded(ids) => ids.indices().filter(i => ids[i] == r._2)
        | _ => Set()
      }
    else Set()

  /// 参照の解決は、指す宣言がちょうど 1 つのときだけ成功する。
  pure def resolves(loaded: ModelId -> ModelState, r: Reference): bool =
    lookup(loaded, r).size() == 1

  /// モデルと関連付け file が合致する。すべての端点が解決することをいい、1 つでも解決しなければ食い違う。
  pure def endpointsResolve(loaded: ModelId -> ModelState, file: Set[Association]): bool =
    file.forall(a => resolves(loaded, a._1) and resolves(loaded, a._2))

  /// 関連付けの状態 s が、モデルとの合致・食い違いを正しく表している。
  pure def agrees(loaded: ModelId -> ModelState, s: AssociationState): bool =
    match s {
      | Valid(file) => endpointsResolve(loaded, file)
      | Stale(file) => not(endpointsResolve(loaded, file))
      | _ => true
    }

  pure def locate(loaded: ModelId -> ModelState, r: Reference): Selection =
    if (resolves(loaded, r)) Focused(r) else Unresolved(r)

  pure def relocate(loaded: ModelId -> ModelState, s: Selection): Selection =
    match s {
      | NoSelection => NoSelection
      | Focused(r) => locate(loaded, r)
      | Unresolved(r) => locate(loaded, r)
    }

  pure def hasUniqueElements(ids: List[ElementId]): bool =
    ids.indices().map(i => ids[i]).size() == ids.length()

  /// モデル m を内容 ids で読み込んだ後のモデルの状態。
  pure def load(loaded: ModelId -> ModelState, m: ModelId, ids: List[ElementId]): ModelId -> ModelState =
    loaded.set(m, if (hasUniqueElements(ids)) ModelLoaded(ids) else ModelRejected)

  /// どのモデルも、読込済か拒否のどちらかに決まっている。
  val allModelsDecided: bool = models.keys().forall(m => models.get(m) != ModelNotLoaded)

  /// 受け入れ済みの関連付け。
  val declared: Set[Association] = match associations {
    | Valid(file) => file
    | Stale(file) => file
    | _ => Set()
  }

  /// 選択中の要素と関連付けられている参照。
  val neighbours: Set[Reference] =
    declared.filter(a => selection == Focused(a._1)).map(a => a._2)
      .union(declared.filter(a => selection == Focused(a._2)).map(a => a._1))

  /// @label 初期化
  /// 何も読み込まれておらず、何も選択されていない。
  action init = all {
    associations' = NotLoaded,
    selection' = NoSelection,
    models' = MODEL_FILES.keys().mapBy(_ => ModelNotLoaded),
  }

  /// @label モデルを読み込む
  /// @label m = モデル
  /// @label ids = 要素
  /// モデル m のファイルを読み、内容を ids に置き換える。再読み込みも同じ操作で、
  /// 要素識別子が重複する内容は拒否する。選択は、同じ参照のまま解決し直す。
  /// 関連付けの状態は、読み込んだ後のモデルとも合うので変わらない。
  action loadModel(m: ModelId, ids: List[ElementId]): bool = all {
    agrees(load(models, m, ids), associations),
    associations' = associations,
    models' = load(models, m, ids),
    selection' = relocate(load(models, m, ids), selection),
  }

  /// @label モデルを読み込み、関連付けが陳腐化する
  /// @label m = モデル
  /// @label ids = 要素
  /// モデルを読み込んだ結果、有効だった関連付けがモデルと食い違う。宣言は残る。
  action loadModelMakingStale(m: ModelId, ids: List[ElementId]): bool = all {
    associations == Valid(declared),
    not(endpointsResolve(load(models, m, ids), declared)),
    associations' = Stale(declared),
    models' = load(models, m, ids),
    selection' = relocate(load(models, m, ids), selection),
  }

  /// @label モデルを読み込み、関連付けが有効に戻る
  /// @label m = モデル
  /// @label ids = 要素
  /// モデルを読み込んだ結果、陳腐化していた関連付けがモデルと合致する。
  action loadModelMakingValid(m: ModelId, ids: List[ElementId]): bool = all {
    associations == Stale(declared),
    endpointsResolve(load(models, m, ids), declared),
    associations' = Valid(declared),
    models' = load(models, m, ids),
    selection' = relocate(load(models, m, ids), selection),
  }

  /// @label 関連付けを受け入れる
  /// @label file = 内容
  /// 関連付けのファイルを読み、すべての端点が解決するので、内容を file に置き換えて有効とする。
  /// 未読込のモデルがある間は読み込めない。
  action acceptAssociations(file: Set[Association]): bool = all {
    allModelsDecided,
    endpointsResolve(models, file),
    associations' = Valid(file),
    models' = models,
    selection' = selection,
  }

  /// @label 関連付けを拒否する
  /// @label file = 内容
  /// 関連付けのファイルを読み、解決しない端点が 1 つでもあるので、ファイル全体を拒否する。
  /// 未読込のモデルがある間は読み込めない。
  action rejectAssociations(file: Set[Association]): bool = all {
    allModelsDecided,
    not(endpointsResolve(models, file)),
    associations' = Rejected,
    models' = models,
    selection' = selection,
  }

  /// @label 要素を選ぶ
  /// @label r = 参照
  /// 読み込まれているモデルの要素を選ぶ。
  action selectElement(r: Reference): bool = all {
    resolves(models, r),
    selection' = Focused(r),
    models' = models,
    associations' = associations,
  }

  /// @label リンクを開く
  /// @label r = 参照
  /// 共有されたリンクのように、解決するとは限らない参照を選ぶ。モデルの読み込みを待たない。
  action openLink(r: Reference): bool = all {
    selection' = locate(models, r),
    models' = models,
    associations' = associations,
  }

  /// @label 関連を辿る
  /// @label target = 移動先
  /// 選択中の要素から、関連付けられた要素へ移る。移動先が解決しなければ辿れない。
  action follow(target: Reference): bool = all {
    target.in(neighbours),
    resolves(models, target),
    selection' = Focused(target),
    models' = models,
    associations' = associations,
  }

  /// @label 1 ステップ
  /// 読み込みか探索を 1 回行う。
  action step = any {
    nondet m = MODEL_FILES.keys().oneOf()
    nondet ids = MODEL_FILES.get(m).oneOf()
    loadModel(m, ids),
    nondet m = MODEL_FILES.keys().oneOf()
    nondet ids = MODEL_FILES.get(m).oneOf()
    loadModelMakingStale(m, ids),
    nondet m = MODEL_FILES.keys().oneOf()
    nondet ids = MODEL_FILES.get(m).oneOf()
    loadModelMakingValid(m, ids),
    nondet file = ASSOCIATION_FILES.oneOf()
    acceptAssociations(file),
    nondet file = ASSOCIATION_FILES.oneOf()
    rejectAssociations(file),
    nondet r = REFERENCES.oneOf()
    selectElement(r),
    nondet r = REFERENCES.oneOf()
    openLink(r),
    nondet target = REFERENCES.oneOf()
    follow(target),
  }

  /// @label 参照解決は一意
  /// どの参照も、読み込まれているモデルの高々 1 つの宣言を指す。
  val resolutionIsUnique = REFERENCES.forall(r => lookup(models, r).size() <= 1)

  /// @label 選択中の要素は解決する
  /// 選択中として扱う参照は、必ず解決する。
  val focusResolves = match selection {
    | Focused(r) => resolves(models, r)
    | _ => true
  }

  /// @label 未解決の選択は本当に解決しない
  /// 未解決として扱う参照は解決しない。
  val unresolvedDoesNotResolve = match selection {
    | Unresolved(r) => not(resolves(models, r))
    | _ => true
  }

  /// @label 合致していれば有効、食い違えば陳腐化
  /// 受け入れ済みの関連付けは、モデルと合致するとき、そのときに限り有効であり、食い違えば陳腐化している。
  val associationsAgreeWithModels = agrees(models, associations)

  /// @label 関連付けの判定はモデルが出そろってから
  /// 未読込のモデルがある間は、関連付けも未読込である。
  val associationsWaitForModels = allModelsDecided or associations == NotLoaded
}
