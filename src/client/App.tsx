import { createEffect, createMemo, Errored, For, Loading, Match, Show, Switch } from "solid-js";
import type { JSX } from "@solidjs/web";
import type { ModelManifest, ViewKind } from "../shared/contract";
import { parseAlloyView, parseManifest, parseQuintView } from "../shared/validate";
import { AlloyView } from "./components/AlloyView";
import { QuintView } from "./components/QuintView";
import { dataUrl, loadJson, type LoadFailure, type Loaded } from "./data/loader";
import { t } from "./i18n";
import { createExplorer } from "./state/explorer";

type Failed = Extract<Loaded<unknown>, { ok: false }>;

const VIEWS: ViewKind[] = ["alloy", "quint"];

function failureMessage(r: LoadFailure): string {
  switch (r.kind) {
    case "network":
      return t.load.reason.network(r.url, r.detail);
    case "http":
      return t.load.reason.http(r.url, r.status);
    case "json":
      return t.load.reason.json(r.url);
    case "contract":
      return t.load.reason.contract(r.url, r.subject);
  }
}

function LoadError(props: { what: string; result: Failed }) {
  return (
    <div class="error" role="alert">
      <strong>{t.load.couldNotLoad(props.what)}</strong> {failureMessage(props.result.reason)}
      <Show when={props.result.problems.length}>
        <ul>
          <For each={props.result.problems}>{(p) => <li><code>{p}</code></li>}</For>
        </ul>
      </Show>
    </div>
  );
}

/** A view's data slot: missing, failed, or the view itself. Pending reads are caught by the enclosing <Loading>. */
function ViewSlot<T>(props: { what: string; result: Loaded<T> | undefined; children: (data: T) => JSX.Element }) {
  const failed = () => (props.result && !props.result.ok ? props.result : undefined);
  const data = () => (props.result?.ok ? props.result.data : undefined);
  return (
    <Switch fallback={<p class="empty" role="status">{t.load.noData(props.what)}</p>}>
      <Match when={failed()}>{(r) => <LoadError what={props.what} result={r()} />}</Match>
      {/* keyed: the view is rebuilt from the raw value when new data arrives */}
      <Match when={data()} keyed>
        {(d) => props.children(d)}
      </Match>
    </Switch>
  );
}

export function App() {
  const explorer = createExplorer();

  // Async memos: each read below suspends until its fetch lands; <Loading> shows the fallback meanwhile.
  const manifest = createMemo(() => loadJson(dataUrl("manifest.json"), parseManifest));
  const projects = (): ModelManifest["models"] => {
    const m = manifest();
    return m.ok ? m.data.models : [];
  };
  createEffect(
    () => projects()[0]?.id,
    (id) => {
      if (id !== undefined) explorer.nameDefaultProject(id);
    },
  );
  const project = createMemo(() => {
    const id = explorer.project();
    return id === null ? projects()[0] : projects().find((x) => x.id === id);
  });
  const alloy = createMemo(() => {
    const file = project()?.views.alloy;
    return file ? loadJson(dataUrl(file), parseAlloyView) : undefined;
  });
  const quint = createMemo(() => {
    const file = project()?.views.quint;
    return file ? loadJson(dataUrl(file), parseQuintView) : undefined;
  });
  const ids = (lists: { id: string }[][]) => new Set(lists.flat().map((x) => x.id));
  const alloyIds = createMemo(() => {
    const r = alloy();
    return r?.ok ? ids([r.data.signatures, r.data.relations, r.data.paragraphs]) : null;
  });
  const quintIds = createMemo(() => {
    const r = quint();
    return r?.ok ? ids([r.data.variables, r.data.actions, r.data.invariants]) : null;
  });
  const manifestFailure = (): Failed | undefined => {
    const m = manifest();
    return m.ok ? undefined : m;
  };

  return (
    <div class="app">
      <header class="topbar">
        <div class="brand">
          <h1>{t.appTitle}</h1>
          <nav class="tabs" role="tablist">
            <For each={VIEWS}>
              {(v) => (
                <button
                  type="button"
                  role="tab"
                  aria-selected={explorer.view() === v ? "true" : "false"}
                  class={{ active: explorer.view() === v }}
                  onClick={() => explorer.switchView(v)}
                >
                  {t.tabs[v]}
                </button>
              )}
            </For>
          </nav>
        </div>
        <nav class="history-nav" aria-label={t.historyNav}>
          <button type="button" disabled={!explorer.canGoBack()} onClick={() => explorer.back()}>
            {t.back}
          </button>
          <button type="button" disabled={!explorer.canGoForward()} onClick={() => explorer.forward()}>
            {t.forward}
          </button>
        </nav>
      </header>
      <Errored fallback={(err) => <div class="error" role="alert">{t.load.unexpected(String(err()))}</div>}>
        <Loading fallback={<p class="empty">{t.load.loadingManifest}</p>}>
          <Switch>
            <Match when={manifestFailure()}>{(r) => <LoadError what={t.load.manifest} result={r()} />}</Match>
            <Match when={!projects().length}>
              <p class="empty" role="status">
                {t.load.noProjects}
              </p>
            </Match>
            <Match when={!project()}>
              <div class="error" role="alert">
                {t.load.unknownProject(explorer.project() ?? "")}
                <ul>
                  <For each={projects()}>
                    {(x) => (
                      <li>
                        <button type="button" class="link" onClick={() => explorer.switchProject(x.id)}>
                          {x.title}
                        </button>
                      </li>
                    )}
                  </For>
                </ul>
              </div>
            </Match>
            <Match when={project()}>
              {(p) => (
                <>
                  <div class="project-bar">
                    <Show when={projects().length > 1} fallback={<strong>{p().title}</strong>}>
                      <label for="project-select">{t.projectSelect}</label>
                      <select id="project-select" value={p().id} onChange={(e) => explorer.switchProject(e.currentTarget.value)}>
                        <For each={projects()}>{(x) => <option value={x.id}>{x.title}</option>}</For>
                      </select>
                    </Show>
                    <span class="project-description">{p().description}</span>
                  </div>
                  <Switch>
                    <Match when={explorer.view() === "alloy"}>
                      <Loading on={p().id} fallback={<p class="empty">{t.load.loadingView(t.load.alloy)}</p>}>
                        <ViewSlot what={t.load.alloy} result={alloy()}>
                          {(data) => <AlloyView data={data} quintIds={quintIds()} explorer={explorer} />}
                        </ViewSlot>
                      </Loading>
                    </Match>
                    <Match when={explorer.view() === "quint"}>
                      <Loading on={p().id} fallback={<p class="empty">{t.load.loadingView(t.load.quint)}</p>}>
                        <ViewSlot what={t.load.quint} result={quint()}>
                          {(data) => <QuintView data={data} alloyIds={alloyIds()} explorer={explorer} />}
                        </ViewSlot>
                      </Loading>
                    </Match>
                  </Switch>
                </>
              )}
            </Match>
          </Switch>
        </Loading>
      </Errored>
    </div>
  );
}
