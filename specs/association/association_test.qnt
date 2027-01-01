// association.qnt のシナリオと、操作の前後で成り立つ規則の検査。
module association_test {
  import association.* from "./association"

  type Snapshot = { models: ModelId -> ModelState, associations: AssociationState }

  pure val LINKS: Set[Association] = Set((A_X, B_X), (A_Y, B_X))

  /// 直前の操作を始める前の読み込み内容。
  var before: Snapshot

  val current: Snapshot = { models: models, associations: associations }

  /// 関連付けのファイルを読む。受け入れるか拒否するかは内容とモデルで決まる。
  action loadAssociations(file: Set[Association]): bool = any {
    acceptAssociations(file),
    rejectAssociations(file),
  }

  action explore = any {
    nondet r = REFERENCES.oneOf()
    selectElement(r),
    nondet r = REFERENCES.oneOf()
    openLink(r),
    nondet target = REFERENCES.oneOf()
    follow(target),
  }

  action modelsLoaded = init
    .then(loadModel("モデルA", ["x", "y"]))
    .then(loadModel("モデルB", ["x"]))

  action allLoaded = modelsLoaded.then(loadAssociations(LINKS))

  run followsAssociationInBothDirectionsTest = allLoaded
    .then(selectElement(A_Y))
    .then(follow(B_X))
    .expect(selection == Focused(B_X))
    .then(follow(A_Y))
    .expect(selection == Focused(A_Y))

  run doesNotFollowWithoutAssociationTest = allLoaded
    .then(selectElement(A_X))
    .then(follow(A_Y))
    .fail()

  run duplicateElementIdRejectsModelTest = allLoaded
    .then(loadModel("モデルA", ["x", "x"]))
    .expect(and {
      models.get("モデルA") == ModelRejected,
      not(resolves(models, A_X)),
    })

  run ambiguousReferenceDoesNotResolveTest = init
    .expect(not(resolves(Map("モデルA" -> ModelLoaded(["x", "x"])), A_X)))

  run missingEndpointRejectsAssociationsTest = allLoaded
    .then(loadAssociations(Set((A_X, B_X), (UNKNOWN_ELEMENT, B_X))))
    .expect(and {
      associations == Rejected,
      declared == Set(),
    })

  run associationsNeedEveryModelTest = init
    .then(loadModel("モデルA", ["x", "y"]))
    .then(loadAssociations(LINKS))
    .fail()

  run associationsWithinLoadedModelAlsoWaitTest = init
    .then(loadModel("モデルA", ["x", "y"]))
    .then(loadAssociations(Set((A_X, A_Y))))
    .fail()

  run rejectedModelRejectsAssociationsTest = init
    .then(loadModel("モデルA", ["x", "x"]))
    .then(loadModel("モデルB", ["x"]))
    .then(loadAssociations(LINKS))
    .expect(associations == Rejected)

  run rejectedAssociationsReturnOnlyByReloadingTest = init
    .then(loadModel("モデルA", ["x"]))
    .then(loadModel("モデルB", ["x"]))
    .then(loadAssociations(LINKS))
    .then(loadModel("モデルA", ["x", "y"]))
    .expect(associations == Rejected)
    .then(loadAssociations(LINKS))
    .expect(associations == Valid(LINKS))

  run unresolvedReferenceCannotBeSelectedTest = allLoaded
    .then(selectElement(UNKNOWN_ELEMENT))
    .fail()

  run linkToUnknownTargetStaysUnresolvedTest = allLoaded
    .then(openLink(UNKNOWN_ELEMENT))
    .expect(selection == Unresolved(UNKNOWN_ELEMENT))
    .then(openLink(UNKNOWN_MODEL))
    .expect(selection == Unresolved(UNKNOWN_MODEL))

  run linkOpenedBeforeModelsResolvesOnceLoadedTest = init
    .then(openLink(A_X))
    .expect(selection == Unresolved(A_X))
    .then(loadModel("モデルA", ["x", "y"]))
    .expect(selection == Focused(A_X))

  run reloadMakesSelectionAndAssociationStaleTest = allLoaded
    .then(selectElement(A_Y))
    .then(loadModel("モデルA", ["x"]))
    .expect(and {
      selection == Unresolved(A_Y),
      associations == Stale(LINKS),
      declared == LINKS,
    })

  run reloadingStaleAssociationsRejectsThemTest = allLoaded
    .then(loadModel("モデルA", ["x"]))
    .expect(associations == Stale(LINKS))
    .then(loadAssociations(LINKS))
    .expect(associations == Rejected)

  run staleAssociationCannotBeFollowedTest = allLoaded
    .then(selectElement(B_X))
    .then(loadModel("モデルA", ["x"]))
    .expect(selection == Focused(B_X))
    .then(follow(A_Y))
    .fail()

  run resolvedAssociationInStaleFileCanBeFollowedTest = allLoaded
    .then(selectElement(B_X))
    .then(loadModel("モデルA", ["x"]))
    .expect(associations == Stale(LINKS))
    .then(follow(A_X))
    .expect(selection == Focused(A_X))

  run reloadRestoresReferencesTest = allLoaded
    .then(selectElement(A_Y))
    .then(loadModel("モデルA", ["x"]))
    .then(loadModel("モデルA", ["x", "y"]))
    .expect(and {
      selection == Focused(A_Y),
      associations == Valid(LINKS),
    })

  /// 関連を辿れる状態。初期状態からの無作為な操作だけでは、ここに着くことが少ない。
  action associationSelected = all {
    associations' = Valid(LINKS),
    selection' = Focused(A_Y),
    models' = Map("モデルA" -> ModelLoaded(["x", "y"]), "モデルB" -> ModelLoaded(["x"])),
  }

  /// モデルを読み込むと、受け入れ済みの関連付けは有効か陳腐化に決まり直し、未読込と拒否は変わらない。
  run modelLoadRechecksAcceptedAssociationsTest = {
    nondet steps = 1.to(10).oneOf()
    nondet m = MODEL_FILES.keys().oneOf()
    nondet ids = MODEL_FILES.get(m).oneOf()
    any {
      all { init, before' = { models: Map(), associations: NotLoaded } },
      all { associationSelected, before' = { models: Map(), associations: NotLoaded } },
    }
      .then(steps.reps(_ => all { step, before' = current }))
      .then(all { loadModel(m, ids), before' = current })
      .expect(match before.associations {
        | NotLoaded => associations == NotLoaded
        | Rejected => associations == Rejected
        | Valid(file) => associations == if (endpointsResolve(models, file)) Valid(file) else Stale(file)
        | Stale(file) => associations == if (endpointsResolve(models, file)) Valid(file) else Stale(file)
      })
  }

  /// 関連付けを読み込んだ結果は、内容とモデルだけで決まり、直前の関連付けの状態によらない。
  run associationLoadIgnoresPreviousAssociationsTest = {
    nondet steps = 1.to(10).oneOf()
    nondet file = ASSOCIATION_FILES.oneOf()
    associationSelected
      .then(steps.reps(_ => step))
      .then(loadAssociations(file))
      .expect(associations == if (endpointsResolve(models, file)) Valid(file) else Rejected)
  }

  /// どの状態からでも、端点の揃ったモデルと関連付けを読み直せば有効になる。
  run associationsCanAlwaysBecomeValidTest = {
    nondet steps = 1.to(20).oneOf()
    init
      .then(steps.reps(_ => step))
      .then(loadModel("モデルA", ["x", "y"]))
      .then(loadModel("モデルB", ["x"]))
      .then(loadAssociations(LINKS))
      .expect(associations == Valid(LINKS))
  }

  run explorationKeepsLoadedContentTest = {
    nondet steps = 1.to(10).oneOf()
    any {
      all { init, before' = { models: Map(), associations: NotLoaded } },
      all { associationSelected, before' = { models: Map(), associations: NotLoaded } },
    }
      .then(steps.reps(_ => all { step, before' = current }))
      .then(all { explore, before' = current })
      .expect(before == current)
  }
}
