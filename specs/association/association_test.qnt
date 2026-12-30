// association.qnt のシナリオと、探索が読み込み内容を変えないことの検査。
module association_test {
  import association.* from "./association"

  type Snapshot = { models: ModelId -> LoadState, associations: LoadState }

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

  action bothLoaded = init
    .then(loadModel("構造", "初版"))
    .then(loadModel("振る舞い", "初版"))
    .then(loadAssociations("正常"))

  run followsAssociationInBothDirectionsTest = bothLoaded
    .then(selectElement(STRUCTURE_LOAN))
    .then(follow(BEHAVIOR_LOAN))
    .expect(selection == Focused(BEHAVIOR_LOAN))
    .then(follow(STRUCTURE_LOAN))
    .expect(selection == Focused(STRUCTURE_LOAN))

  run doesNotFollowWithoutAssociationTest = bothLoaded
    .then(selectElement(STRUCTURE_COPY))
    .then(follow(BEHAVIOR_LOAN))
    .fail()

  run duplicateElementIdRejectsModelTest = bothLoaded
    .then(loadModel("構造", "重複"))
    .expect(and {
      models.get("構造") == Rejected,
      lookup(models, STRUCTURE_COPY) == Set(),
    })

  run ambiguousReferenceDoesNotResolveTest = init
    .expect(not(resolves(Map("構造" -> Loaded("重複")), STRUCTURE_COPY)))

  run missingEndpointRejectsAssociationsTest = bothLoaded
    .then(loadAssociations("欠落"))
    .expect(and {
      associations == Rejected,
      declared == Set(),
    })

  run associationsBeforeModelsAreRejectedTest = init
    .then(loadAssociations("正常"))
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
    .then(selectElement(STRUCTURE_LOAN))
    .then(loadModel("構造", "改版"))
    .expect(and {
      selection == Unresolved(STRUCTURE_LOAN),
      associations == Loaded("正常"),
      stale == ASSOCIATION_FILES.get("正常"),
    })

  run staleAssociationCannotBeFollowedTest = bothLoaded
    .then(selectElement(BEHAVIOR_LOAN))
    .then(loadModel("構造", "改版"))
    .expect(selection == Focused(BEHAVIOR_LOAN))
    .then(follow(STRUCTURE_LOAN))
    .fail()

  run reloadRestoresReferencesTest = bothLoaded
    .then(selectElement(STRUCTURE_LOAN))
    .then(loadModel("構造", "改版"))
    .then(loadModel("構造", "初版"))
    .expect(and {
      selection == Focused(STRUCTURE_LOAN),
      stale == Set(),
    })

  /// 関連を辿れる状態。初期状態からの無作為な操作だけでは、ここに着くことが少ない。
  action associationSelected = all {
    models' = SOURCES.keys().mapBy(_ => Loaded("初版")),
    associations' = Loaded("正常"),
    selection' = Focused(STRUCTURE_LOAN),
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
