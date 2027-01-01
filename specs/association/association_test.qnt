// association.qnt のシナリオと、操作の前後で成り立つ規則の検査。
module association_test {
  import association.* from "./association"

  type Snapshot = { models: ModelId -> ModelState, associations: AssociationState }

  pure val LINKS: Set[Association] = Set((A_X, B_X), (A_Y, B_X))

  /// 直前の操作を始める前の読み込み内容。
  var before: Snapshot

  val current: Snapshot = { models: models, associations: associations }

  /// モデルのファイルを読む。関連付けの状態が変わるかどうかは、内容と関連付けで決まる。
  action readModel(m: ModelId, ids: List[ElementId]): bool = any {
    loadModel(m, ids),
    loadModelMakingStale(m, ids),
    loadModelMakingValid(m, ids),
  }

  /// 関連付けのファイルを読む。受け入れるか拒否するかは内容とモデルで決まる。
  action readAssociations(file: Set[Association]): bool = any {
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
    .then(readModel("モデルA", ["x", "y"]))
    .then(readModel("モデルB", ["x"]))

  action allLoaded = modelsLoaded.then(readAssociations(LINKS))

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
    .then(readModel("モデルA", ["x", "x"]))
    .expect(and {
      models.get("モデルA") == ModelRejected,
      not(resolves(models, A_X)),
    })

  run ambiguousReferenceDoesNotResolveTest = init
    .expect(not(resolves(Map("モデルA" -> ModelLoaded(["x", "x"])), A_X)))

  run missingEndpointRejectsAssociationsTest = allLoaded
    .then(readAssociations(Set((A_X, B_X), (UNKNOWN_ELEMENT, B_X))))
    .expect(and {
      associations == Rejected,
      declared == Set(),
    })

  run associationsNeedEveryModelTest = init
    .then(readModel("モデルA", ["x", "y"]))
    .then(readAssociations(LINKS))
    .fail()

  run associationsWithinLoadedModelAlsoWaitTest = init
    .then(readModel("モデルA", ["x", "y"]))
    .then(readAssociations(Set((A_X, A_Y))))
    .fail()

  run rejectedModelRejectsAssociationsTest = init
    .then(readModel("モデルA", ["x", "x"]))
    .then(readModel("モデルB", ["x"]))
    .then(readAssociations(LINKS))
    .expect(associations == Rejected)

  run rejectedModelRecoversByReloadingTest = init
    .then(readModel("モデルA", ["x", "x"]))
    .then(readModel("モデルB", ["x"]))
    .then(readAssociations(LINKS))
    .then(readModel("モデルA", ["x", "y"]))
    .expect(models.get("モデルA") == ModelLoaded(["x", "y"]))
    .then(readAssociations(LINKS))
    .expect(associations == Valid(LINKS))

  run rejectedAssociationsReturnOnlyByReloadingTest = init
    .then(readModel("モデルA", ["x"]))
    .then(readModel("モデルB", ["x"]))
    .then(readAssociations(LINKS))
    .then(readModel("モデルA", ["x", "y"]))
    .expect(associations == Rejected)
    .then(readAssociations(LINKS))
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
    .then(readModel("モデルA", ["x", "y"]))
    .expect(selection == Focused(A_X))

  run reloadMakesSelectionAndAssociationStaleTest = allLoaded
    .then(selectElement(A_Y))
    .then(readModel("モデルA", ["x"]))
    .expect(and {
      selection == Unresolved(A_Y),
      associations == Stale(LINKS),
      declared == LINKS,
    })

  run staleAssociationsDoNotBecomeStaleAgainTest = allLoaded
    .then(loadModelMakingStale("モデルA", ["x"]))
    .then(loadModelMakingStale("モデルA", ["x"]))
    .fail()

  run reloadingStaleAssociationsRejectsThemTest = allLoaded
    .then(readModel("モデルA", ["x"]))
    .expect(associations == Stale(LINKS))
    .then(readAssociations(LINKS))
    .expect(associations == Rejected)

  run staleAssociationCannotBeFollowedTest = allLoaded
    .then(selectElement(B_X))
    .then(readModel("モデルA", ["x"]))
    .expect(selection == Focused(B_X))
    .then(follow(A_Y))
    .fail()

  run resolvedAssociationInStaleFileCanBeFollowedTest = allLoaded
    .then(selectElement(B_X))
    .then(readModel("モデルA", ["x"]))
    .expect(associations == Stale(LINKS))
    .then(follow(A_X))
    .expect(selection == Focused(A_X))

  run reloadRestoresReferencesTest = allLoaded
    .then(selectElement(A_Y))
    .then(readModel("モデルA", ["x"]))
    .then(readModel("モデルA", ["x", "y"]))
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
      .then(all { readModel(m, ids), before' = current })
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
      .then(readAssociations(file))
      .expect(associations == if (endpointsResolve(models, file)) Valid(file) else Rejected)
  }

  /// どの状態からでも、端点の揃ったモデルと関連付けを読み直せば有効になる。
  run associationsCanAlwaysBecomeValidTest = {
    nondet steps = 1.to(20).oneOf()
    init
      .then(steps.reps(_ => step))
      .then(readModel("モデルA", ["x", "y"]))
      .then(readModel("モデルB", ["x"]))
      .then(readAssociations(LINKS))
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
