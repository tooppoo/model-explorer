// association.qnt のシナリオと、探索が読み込み内容を変えないことの検査。
module association_test {
  import association.* from "./association"

  type Snapshot = { models: ModelId -> ModelState, associations: AssociationState }

  pure val LINKS: Set[Association] = Set((A_X, B_X), (A_Y, B_X))

  /// 直前の操作を始める前の読み込み内容。
  var before: Snapshot

  val current: Snapshot = { models: models, associations: associations }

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
