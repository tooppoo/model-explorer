import { createMemo, createSignal, Errored, For, Loading, Match, Show, Switch } from "solid-js";
import type { JSX } from "@solidjs/web";
import type { ModelManifest, ViewKind } from "../shared/contract";
import { parseAlloyView, parseManifest, parseQuintView } from "../shared/validate";
import { AlloyView } from "./components/AlloyView";
import { QuintView } from "./components/QuintView";
import { dataUrl, loadJson, type Loaded } from "./data/loader";
import { createExplorer } from "./state/explorer";

type Failed = Extract<Loaded<unknown>, { ok: false }>;

const VIEWS: { kind: ViewKind; label: string }[] = [
  { kind: "alloy", label: "Structure (Alloy)" },
  { kind: "quint", label: "State transitions (Quint)" },
];

function LoadError(props: { what: string; result: Failed }) {
  return (
    <div class="error" role="alert">
      <strong>Could not load {props.what}.</strong> {props.result.message}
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
    <Switch fallback={<p class="empty" role="status">This model has no {props.what} data.</p>}>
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
  const [modelId, setModelId] = createSignal<string | null>(null);

  // Async memos: each read below suspends until its fetch lands; <Loading> shows the fallback meanwhile.
  const manifest = createMemo(() => loadJson(dataUrl("manifest.json"), parseManifest));
  const models = (): ModelManifest["models"] => {
    const m = manifest();
    return m.ok ? m.data.models : [];
  };
  const model = createMemo(() => models().find((x) => x.id === modelId()) ?? models()[0]);
  const alloy = createMemo(() => {
    const file = model()?.views.alloy;
    return file ? loadJson(dataUrl(file), parseAlloyView) : undefined;
  });
  const quint = createMemo(() => {
    const file = model()?.views.quint;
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
        <h1>Model Explorer</h1>
        <nav class="tabs" role="tablist">
          <For each={VIEWS}>
            {(v) => (
              <button
                type="button"
                role="tab"
                aria-selected={explorer.view() === v.kind ? "true" : "false"}
                class={{ active: explorer.view() === v.kind }}
                onClick={() => explorer.switchView(v.kind)}
              >
                {v.label}
              </button>
            )}
          </For>
        </nav>
        <button type="button" class="back" disabled={!explorer.canGoBack()} onClick={() => explorer.back()}>
          ← Back
        </button>
      </header>
      <Errored fallback={(err) => <div class="error" role="alert">Unexpected error: {String(err())}</div>}>
        <Loading fallback={<p class="empty">Loading manifest…</p>}>
          <Switch>
            <Match when={manifestFailure()}>{(r) => <LoadError what="the model manifest" result={r()} />}</Match>
            <Match when={!model()}>
              <p class="empty" role="status">
                The manifest lists no models. Run <code>npm run generate:data</code>.
              </p>
            </Match>
            <Match when={model()}>
              {(m) => (
                <>
                  <div class="model-bar">
                    <Show when={models().length > 1} fallback={<strong class="model-title">{m().title}</strong>}>
                      <select aria-label="Model" value={m().id} onChange={(e) => setModelId(e.currentTarget.value)}>
                        <For each={models()}>{(x) => <option value={x.id}>{x.title}</option>}</For>
                      </select>
                    </Show>
                    <span class="model-description">{m().description}</span>
                  </div>
                  <Switch>
                    <Match when={explorer.view() === "alloy"}>
                      <Loading fallback={<p class="empty">Loading Alloy structure…</p>}>
                        <ViewSlot what="Alloy structure" result={alloy()}>
                          {(data) => <AlloyView data={data} quintIds={quintIds()} explorer={explorer} />}
                        </ViewSlot>
                      </Loading>
                    </Match>
                    <Match when={explorer.view() === "quint"}>
                      <Loading fallback={<p class="empty">Loading Quint state transitions…</p>}>
                        <ViewSlot what="Quint state-transition" result={quint()}>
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
