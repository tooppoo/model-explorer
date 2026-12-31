// association.qnt のシナリオと、探索が読み込み内容を変えないことの検査。
module association_test {
  import association.* from "./association"

  type Snapshot = { elements: ModelId -> List[ElementId], associations: AssociationState }

  /// 直前の操作を始める前の読み込み内容。
  var before: Snapshot

  val current: Snapshot = { elements: elements, associations: associations }

  action explore = any {
    nondet r = REFERENCES.oneOf()
    selectElement(r),
    nondet r = REFERENCES.oneOf()
    openLink(r),
    nondet target = REFERENCES.oneOf()
    follow(target),
  }

  action bothLoaded = init
    .then(loadModel("モデルA", "初版"))
    .then(loadModel("モデルB", "初版"))
    .then(loadAssociations("初版"))

  run followsAssociationInBothDirectionsTest = bothLoaded
    .then(selectElement(A_Y))
    .then(follow(B_X))
    .expect(selection == Focused(B_X))
    .then(follow(A_Y))
    .expect(selection == Focused(A_Y))

  run doesNotFollowWithoutAssociationTest = bothLoaded
    .then(selectElement(A_X))
    .then(follow(A_Y))
    .fail()

  run duplicateElementIdRejectsModelTest = bothLoaded
    .then(loadModel("モデルA", "重複"))
    .expect(and {
      elements.get("モデルA") == [],
      not(resolves(elements, A_X)),
    })

  run ambiguousReferenceDoesNotResolveTest = init
    .expect(not(resolves(Map("モデルA" -> ["x", "x"]), A_X)))

  run missingEndpointRejectsAssociationsTest = bothLoaded
    .then(loadAssociations("欠落"))
    .expect(and {
      associations == Rejected,
      declared == Set(),
    })

  run associationsBeforeModelsAreRejectedTest = init
    .then(loadAssociations("初版"))
    .expect(associations == Rejected)

  run unresolvedReferenceCannotBeSelectedTest = bothLoaded
    .then(selectElement(UNKNOWN_ELEMENT))
    .fail()

  run linkToUnknownTargetStaysUnresolvedTest = bothLoaded
    .then(openLink(UNKNOWN_ELEMENT))
    .expect(selection == Unresolved(UNKNOWN_ELEMENT))
    .then(openLink(UNKNOWN_MODEL))
    .expect(selection == Unresolved(UNKNOWN_MODEL))

  run reloadMakesSelectionAndAssociationStaleTest = bothLoaded
    .then(selectElement(A_Y))
    .then(loadModel("モデルA", "改版"))
    .expect(and {
      selection == Unresolved(A_Y),
      associations == Stale("初版"),
      declared == ASSOCIATION_FILES.get("初版"),
    })

  run staleAssociationCannotBeFollowedTest = bothLoaded
    .then(selectElement(B_X))
    .then(loadModel("モデルA", "改版"))
    .expect(selection == Focused(B_X))
    .then(follow(A_Y))
    .fail()

  run resolvedAssociationInStaleFileCanBeFollowedTest = bothLoaded
    .then(selectElement(B_X))
    .then(loadModel("モデルA", "改版"))
    .expect(associations == Stale("初版"))
    .then(follow(A_X))
    .expect(selection == Focused(A_X))

  run reloadRestoresReferencesTest = bothLoaded
    .then(selectElement(A_Y))
    .then(loadModel("モデルA", "改版"))
    .then(loadModel("モデルA", "初版"))
    .expect(and {
      selection == Focused(A_Y),
      associations == Valid("初版"),
    })

  /// 関連を辿れる状態。初期状態からの無作為な操作だけでは、ここに着くことが少ない。
  action associationSelected = all {
    associations' = Valid("初版"),
    selection' = Focused(A_Y),
    elements' = SOURCES.keys().mapBy(m => SOURCES.get(m).get("初版")),
  }

  run explorationKeepsLoadedContentTest = {
    nondet steps = 1.to(10).oneOf()
    any {
      all { init, before' = { elements: Map(), associations: NotLoaded } },
      all { associationSelected, before' = { elements: Map(), associations: NotLoaded } },
    }
      .then(steps.reps(_ => all { step, before' = current }))
      .then(all { explore, before' = current })
      .expect(before == current)
  }
}
