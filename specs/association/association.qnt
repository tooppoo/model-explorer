// rhizome の関連付け：状態遷移モデル。
module association {
  type ModelId = str
  type ElementId = str
  type Revision = str

  /// 要素を名前で指すもの。指す先が存在するとは限らない。
  type Reference = { model: ModelId, element: ElementId }

  /// モデルのソースにある 1 つの宣言。同じ識別子の宣言が 2 つあれば行で区別する。
  type Declaration = { element: ElementId, line: int }

  /// 2 つの参照を結ぶ、利用者が書いた宣言。どちらの端点からも辿れる。
  type Association = { left: Reference, right: Reference }

  /// @label NotLoaded = 未読込
  /// @label Loaded = 読込済
  /// @label Rejected = 拒否
  /// ファイル 1 つの読み込み状態。拒否したときは以前の内容も使わない。
  type LoadState = NotLoaded | Loaded(Revision) | Rejected

  /// @label NoSelection = 選択なし
  /// @label Focused = 選択中
  /// @label Unresolved = 未解決
  /// 選択。指す先のない参照は、別の要素に読み替えず未解決として保持する。
  type Selection = NoSelection | Focused(Reference) | Unresolved(Reference)

  /// 各モデルのソースが取りうる版。「重複」版は同じ識別子を 2 回宣言している。
  pure val SOURCES: ModelId -> (Revision -> Set[Declaration]) = Map(
    "構造" -> Map(
      "初版" -> Set({ element: "蔵書", line: 1 }, { element: "貸出", line: 2 }),
      "改版" -> Set({ element: "蔵書", line: 1 }),
      "重複" -> Set({ element: "蔵書", line: 1 }, { element: "蔵書", line: 2 })
    ),
    "振る舞い" -> Map(
      "初版" -> Set({ element: "貸出", line: 1 })
    )
  )

  pure val STRUCTURE_COPY: Reference = { model: "構造", element: "蔵書" }
  pure val STRUCTURE_LOAN: Reference = { model: "構造", element: "貸出" }
  pure val BEHAVIOR_LOAN: Reference = { model: "振る舞い", element: "貸出" }
  pure val UNKNOWN_ELEMENT: Reference = { model: "構造", element: "不明" }
  pure val UNKNOWN_MODEL: Reference = { model: "不明", element: "貸出" }

  pure val REFERENCES: Set[Reference] =
    Set(STRUCTURE_COPY, STRUCTURE_LOAN, BEHAVIOR_LOAN, UNKNOWN_ELEMENT, UNKNOWN_MODEL)

  /// 関連付けのファイルが取りうる版。「欠落」版は存在しない要素を指している。
  pure val ASSOCIATION_FILES: Revision -> Set[Association] = Map(
    "正常" -> Set({ left: STRUCTURE_LOAN, right: BEHAVIOR_LOAN }),
    "欠落" -> Set({ left: STRUCTURE_LOAN, right: BEHAVIOR_LOAN }, { left: UNKNOWN_ELEMENT, right: BEHAVIOR_LOAN })
  )

  /// @label モデル
  /// モデルごとの読み込み状態。
  var models: ModelId -> LoadState

  /// @label 関連付け
  /// 関連付けのファイルの読み込み状態。
  var associations: LoadState

  /// @label 選択
  /// 利用者が見ている要素。
  var selection: Selection

  /// 参照が指す宣言。読み込まれていないモデルからは何も見つからない。
  pure def lookup(loaded: ModelId -> LoadState, r: Reference): Set[Declaration] =
    if (loaded.keys().contains(r.model))
      match loaded.get(r.model) {
        | Loaded(revision) => SOURCES.get(r.model).get(revision).filter(d => d.element == r.element)
        | _ => Set()
      }
    else Set()

  /// 参照の解決は、指す宣言がちょうど 1 つのときだけ成功する。
  pure def resolves(loaded: ModelId -> LoadState, r: Reference): bool =
    lookup(loaded, r).size() == 1

  pure def locate(loaded: ModelId -> LoadState, r: Reference): Selection =
    if (resolves(loaded, r)) Focused(r) else Unresolved(r)

  pure def relocate(loaded: ModelId -> LoadState, s: Selection): Selection =
    match s {
      | NoSelection => NoSelection
      | Focused(r) => locate(loaded, r)
      | Unresolved(r) => locate(loaded, r)
    }

  pure def hasUniqueElements(declarations: Set[Declaration]): bool =
    declarations.map(d => d.element).size() == declarations.size()

  /// モデル m の版 r を読み込んだ後の読み込み状態。
  pure def load(loaded: ModelId -> LoadState, m: ModelId, r: Revision): ModelId -> LoadState =
    loaded.set(m, if (hasUniqueElements(SOURCES.get(m).get(r))) Loaded(r) else Rejected)

  /// 読み込まれている関連付け。
  val declared: Set[Association] = match associations {
    | Loaded(revision) => ASSOCIATION_FILES.get(revision)
    | _ => Set()
  }

  /// 受け入れた後のモデルの再読み込みで、端点の指す先がなくなった関連付け。
  val stale: Set[Association] =
    declared.filter(a => not(resolves(models, a.left) and resolves(models, a.right)))

  /// 選択中の要素と関連付けられている参照。
  val neighbours: Set[Reference] =
    declared.filter(a => selection == Focused(a.left)).map(a => a.right)
      .union(declared.filter(a => selection == Focused(a.right)).map(a => a.left))

  /// @label 初期化
  /// 何も読み込まれておらず、何も選択されていない。
  action init = all {
    models' = SOURCES.keys().mapBy(_ => NotLoaded),
    associations' = NotLoaded,
    selection' = NoSelection,
  }

  /// @label モデルを読み込む
  /// @label m = モデル
  /// @label r = 版
  /// モデル m の版 r を読み込む。再読み込みも同じ操作で、要素識別子が重複する版は拒否する。
  /// 選択は同じ参照のまま解決し直し、関連付けは書き換えない。
  action loadModel(m: ModelId, r: Revision): bool = all {
    models' = load(models, m, r),
    selection' = relocate(load(models, m, r), selection),
    associations' = associations,
  }

  /// @label 関連付けを読み込む
  /// @label r = 版
  /// 関連付けのファイルの版 r を読み込む。解決しない端点が 1 つでもあればファイル全体を拒否する。
  action loadAssociations(r: Revision): bool = all {
    associations' =
      if (ASSOCIATION_FILES.get(r).forall(a => resolves(models, a.left) and resolves(models, a.right))) Loaded(r)
      else Rejected,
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
  /// 共有されたリンクのように、解決するとは限らない参照を選ぶ。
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
  /// どの参照も、読み込まれているモデルの高々 1 つの宣言を指す。
  val resolutionIsUnique = REFERENCES.forall(r => lookup(models, r).size() <= 1)

  /// @label 選択中の要素は解決する
  /// 選択中として扱う参照は、現在のモデルで必ず解決する。
  val focusResolves = match selection {
    | Focused(r) => resolves(models, r)
    | _ => true
  }

  /// @label 未解決の選択は本当に解決しない
  /// 未解決として扱う参照は、現在のモデルで解決しない。
  val unresolvedDoesNotResolve = match selection {
    | Unresolved(r) => not(resolves(models, r))
    | _ => true
  }
}
