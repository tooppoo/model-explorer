import { createSignal, For, Match, Show, Switch } from "solid-js";
import type { JSX } from "@solidjs/web";
import type { AlloyViewData, Correspondence, QuintViewData, Span, ViewKind } from "../../shared/contract";
import {
  expectationMet,
  indexAlloy,
  stateLabel,
  variablesSpan,
  indexQuint,
  stateActivity,
  transitionLabel,
  type AlloyElement,
  type Explorer,
  type QuintElement,
} from "../state/explorer";

// ----------------------------------------------------------- shared pieces

type ItemOf<E, K> = Extract<E, { kind: K }> extends { item: infer I } ? I : never;

const ORIGIN_TEXT = {
  "tool-output": ["tool output", "Taken from the model tool's structured output."],
  "builtin-extractor": ["builtin extractor", "Found by this repository's source scanner, not by the model tool."],
  "manual-annotation": ["manual", "Hand-written auxiliary data."],
} as const;

export function Origin(props: { origin: keyof typeof ORIGIN_TEXT }) {
  return (
    <span class={`badge origin-${props.origin}`} title={ORIGIN_TEXT[props.origin][1]}>
      {ORIGIN_TEXT[props.origin][0]}
    </span>
  );
}

export function Badge(props: { tone: "ok" | "bad" | "info" | "unknown"; title?: string; children: JSX.Element }) {
  return <span class={`badge tone-${props.tone}`} title={props.title}>{props.children}</span>;
}

export function Ref(props: { explorer: Explorer; view: ViewKind; id: string; known: boolean; children?: JSX.Element }) {
  return (
    <Show when={props.known} fallback={<span class="missing" title="Referenced element is not in the data">⚠ missing: {props.id}</span>}>
      <button type="button" class="ref" onClick={() => props.explorer.navigate(props.view, props.id)}>
        {props.children ?? props.id}
      </button>
    </Show>
  );
}

export function SourceExcerpt(props: { content: string; span: Span; path: string; toggle?: boolean }) {
  const [whole, setWhole] = createSignal(false);
  const lines = () => props.content.split("\n");
  const shown = () =>
    whole()
      ? lines().map((text, i) => ({ n: i + 1, text }))
      : lines()
          .slice(props.span.startLine - 1, props.span.endLine)
          .map((text, i) => ({ n: props.span.startLine + i, text }));
  const inSpan = (n: number) => n >= props.span.startLine && n <= props.span.endLine;
  return (
    <section class="source">
      <header>
        <span>
          {props.path}:{props.span.startLine}
          {props.span.endLine !== props.span.startLine ? `–${props.span.endLine}` : ""}
        </span>
        <Show when={props.toggle !== false}>
          <button type="button" class="link" onClick={() => setWhole(!whole())}>
            {whole() ? "Show definition only" : "Show whole file"}
          </button>
        </Show>
      </header>
      <pre>
        <For each={shown()}>
          {(l) => (
            <div class={{ "in-span": whole() && inSpan(l.n) }}>
              <span class="ln">{l.n}</span>
              {l.text || " "}
            </div>
          )}
        </For>
      </pre>
    </section>
  );
}

function Field(props: { label: string; children: JSX.Element }) {
  return (
    <div class="field">
      <dt>{props.label}</dt>
      <dd>{props.children}</dd>
    </div>
  );
}

function Correspondences(props: { explorer: Explorer; items: Correspondence[]; targetIds: ReadonlySet<string> | null }) {
  return (
    <Show when={props.items.length}>
      <h3>
        Correspondences <Badge tone="unknown" title="Declared by hand. Not evidence of semantic agreement.">manual · unverified</Badge>
      </h3>
      <ul class="refs">
        <For each={props.items}>
          {(c) => (
            <li>
              <Ref explorer={props.explorer} view={c.targetView} id={c.targetId} known={props.targetIds?.has(c.targetId) ?? false}>
                {c.targetView}: {c.targetId}
              </Ref>{" "}
              <span class="muted">— {c.label}</span>
            </li>
          )}
        </For>
      </ul>
    </Show>
  );
}

function Header(props: { kind: string; name: string; origin: keyof typeof ORIGIN_TEXT; children?: JSX.Element }) {
  return (
    <header class="detail-header">
      <span class="kind">{props.kind}</span>
      <h2>{props.name}</h2>
      <div class="badges">
        <Origin origin={props.origin} />
        {props.children}
      </div>
    </header>
  );
}

// ------------------------------------------------------------------- Alloy

const OUTCOME: Record<string, [string, "ok" | "bad" | "info"]> = {
  "instance-found": ["instance found", "info"],
  "no-instance-found": ["no instance within scope", "bad"],
  "counterexample-found": ["counterexample found", "bad"],
  "no-counterexample-found": ["no counterexample within scope", "ok"],
};

export function AlloyOutcome(props: { outcome: string; scope: string[] }) {
  const entry = () => OUTCOME[props.outcome] ?? [props.outcome, "info"];
  return (
    <Badge tone={entry()[1]} title={`Bounded check by Alloy (scope: ${props.scope.join(", ")}). Not a proof beyond the scope.`}>
      {entry()[0]}
    </Badge>
  );
}

export function AlloyExpectation(props: { command: { outcome: string; expect: 0 | 1 | null } }) {
  return (
    <Show when={expectationMet(props.command) !== null}>
      <Show
        when={expectationMet(props.command)}
        fallback={<Badge tone="bad" title={`Declared expect ${props.command.expect}; Alloy reported otherwise.`}>unexpected</Badge>}
      >
        <Badge tone="ok" title={`Matches the declared expect ${props.command.expect}.`}>as expected</Badge>
      </Show>
    </Show>
  );
}

export function AlloyDetail(props: { data: AlloyViewData; quintIds: ReadonlySet<string> | null; explorer: Explorer }) {
  const index = () => indexAlloy(props.data);
  const selected = () => props.explorer.selected("alloy");
  const element = () => {
    const id = selected();
    return id ? index().get(id) : undefined;
  };
  const ref = (id: string, label?: string) => (
    <Ref explorer={props.explorer} view="alloy" id={id} known={index().has(id)}>
      {label ?? index().get(id)?.item.name ?? id}
    </Ref>
  );
  const name = (id: string) => index().get(id)?.item.name ?? id;
  const source = (span: Span) => <SourceExcerpt content={props.data.source.content} span={span} path={props.data.source.path} />;
  const corr = (id: string) => (
    <Correspondences explorer={props.explorer} items={props.data.correspondences.filter((c) => c.localId === id)} targetIds={props.quintIds} />
  );
  const as = <K extends AlloyElement["kind"]>(kind: K): ItemOf<AlloyElement, K> | undefined => {
    const e = element();
    return e?.kind === kind ? (e.item as ItemOf<AlloyElement, K>) : undefined;
  };

  return (
    <Switch fallback={<Overview generation={props.data.generation} source={props.data.source} title={`${props.data.title} — ${props.data.kind === "alloy" ? "structure" : "state transitions"}`} selectedMissing={selected()} />}>
      <Match when={as("signature")}>
        {(s) => (
          <article>
            <Header kind="signature" name={s().name} origin={s().origin}>
              <Show when={s().abstract}><Badge tone="info">abstract</Badge></Show>
              <Badge tone="info" title="Signature multiplicity">{s().multiplicity}</Badge>
            </Header>
            <Show when={s().description}><p>{s().description}</p></Show>
            <dl>
              <Show when={s().parent}>{(p) => <Field label="extends">{ref(p())}</Field>}</Show>
            </dl>
            <h3>Relations</h3>
            <ul class="refs">
              <For each={props.data.relations.filter((r) => r.from === s().id || r.to === s().id)} fallback={<li class="muted">none</li>}>
                {(r) => <li>{ref(r.id, `${name(r.from)}.${r.name}: ${r.multiplicity} ${name(r.to)}`)}</li>}
              </For>
            </ul>
            <h3>Mentioned in</h3>
            <ul class="refs">
              <For each={props.data.paragraphs.filter((p) => p.references.includes(s().id))} fallback={<li class="muted">none</li>}>
                {(p) => <li>{ref(p.id, `${p.kind} ${p.name}`)}</li>}
              </For>
            </ul>
            {corr(s().id)}
            {source(s().span)}
          </article>
        )}
      </Match>
      <Match when={as("relation")}>
        {(r) => (
          <article>
            <Header kind="relation" name={`${name(r().from)}.${r().name}`} origin={r().origin}>
              <Badge tone="info" title="Field multiplicity">{r().multiplicity}</Badge>
            </Header>
            <Show when={r().description}><p>{r().description}</p></Show>
            <dl>
              <Field label="from">{ref(r().from)}</Field>
              <Field label="to">{ref(r().to)}</Field>
              <Field label="multiplicity">each {name(r().from)} relates to {r().multiplicity} {name(r().to)}</Field>
            </dl>
            <h3>Mentioned in</h3>
            <ul class="refs">
              <For each={props.data.paragraphs.filter((p) => p.references.includes(r().id))} fallback={<li class="muted">none</li>}>
                {(p) => <li>{ref(p.id, `${p.kind} ${p.name}`)}</li>}
              </For>
            </ul>
            {corr(r().id)}
            {source(r().span)}
          </article>
        )}
      </Match>
      <Match when={as("paragraph")}>
        {(p) => (
          <article>
            <Header kind={p().kind} name={p().name} origin={p().origin} />
            <Show when={p().description}><p>{p().description}</p></Show>
            <h3>Mentions <span class="muted" title="Names occurring in the text; not a semantic dependency analysis">(lexical)</span></h3>
            <ul class="refs">
              <For each={p().references} fallback={<li class="muted">none</li>}>{(id) => <li>{ref(id)}</li>}</For>
            </ul>
            <h3>Commands</h3>
            <ul class="refs">
              <For
                each={props.data.commands.filter((c) => c.target === p().id)}
                fallback={<li class="muted">{p().kind === "fact" ? "facts constrain every command" : "no command runs or checks this"}</li>}
              >
                {(c) => <li>{ref(c.id, c.source)} <AlloyOutcome outcome={c.outcome} scope={c.scope} /> <AlloyExpectation command={c} /></li>}
              </For>
            </ul>
            {corr(p().id)}
            {source(p().span)}
          </article>
        )}
      </Match>
      <Match when={as("command")}>
        {(c) => (
          <article>
            <Header kind={`${c().kind} command`} name={c().source} origin={c().origin}>
              <AlloyOutcome outcome={c().outcome} scope={c().scope} />
              <AlloyExpectation command={c()} />
            </Header>
            <dl>
              <Field label="target">{c().target ? ref(c().target!) : <span class="muted">inline block</span>}</Field>
              <Field label="scope">{c().scope.join(", ") || "default"}</Field>
              <Field label="expect">
                {c().expect === null ? <span class="muted">not declared</span> : c().expect === 1 ? "a solution exists (expect 1)" : "no solution (expect 0)"}
              </Field>
              <Field label="evidence">bounded check by Alloy; holds only within the scope</Field>
            </dl>
            <Show when={c().instance}>
              {(inst) => (
                <>
                  <h3>{c().kind === "check" ? "Counterexample" : "Instance"} (first solution)</h3>
                  <table class="instance">
                    <tbody>
                      <For each={Object.entries(inst()).flatMap(([atom, fields]) => Object.entries(fields).map(([f, tuples]) => ({ atom, f, tuples })))}>
                        {(row) => (
                          <tr>
                            <td>{row.atom}.{row.f}</td>
                            <td>{row.tuples.map((t) => t.join(" → ")).join(", ")}</td>
                          </tr>
                        )}
                      </For>
                    </tbody>
                  </table>
                </>
              )}
            </Show>
            {source(c().span)}
          </article>
        )}
      </Match>
    </Switch>
  );
}

// ------------------------------------------------------------------- Quint

type InvariantCheckData = QuintViewData["invariants"][number]["check"];
type SampledCheck = Extract<InvariantCheckData, { evidence: "sampled-check" }>;

export function InvariantCheck(props: { check: InvariantCheckData }) {
  const sampled = (): SampledCheck | undefined => (props.check.evidence === "sampled-check" ? props.check : undefined);
  const title = (s: SampledCheck) =>
    `Random simulation: ${s.maxSamples} samples of at most ${s.maxSteps} steps, seed ${s.seed}. Not a proof.`;
  return (
    <Show when={sampled()} fallback={<Badge tone="unknown">not checked</Badge>}>
      {(s) => (
        <Show when={s().outcome === "no-violation-found"} fallback={<Badge tone="bad" title={title(s())}>violation found</Badge>}>
          <Badge tone="ok" title={title(s())}>no violation in {s().maxSamples} samples</Badge>
        </Show>
      )}
    </Show>
  );
}

export function QuintDetail(props: { data: QuintViewData; alloyIds: ReadonlySet<string> | null; explorer: Explorer }) {
  const index = () => indexQuint(props.data);
  const selected = () => props.explorer.selected("quint");
  const element = () => {
    const id = selected();
    return id ? index().get(id) : undefined;
  };
  const ref = (id: string, label?: string) => (
    <Ref explorer={props.explorer} view="quint" id={id} known={index().has(id)}>
      {label ?? id}
    </Ref>
  );
  const actionName = (id: string) => props.data.actions.find((a) => a.id === id)?.name ?? id;
  const stateName = (id: string) => stateLabel(props.data, id);
  const source = (span: Span) => <SourceExcerpt content={props.data.source.content} span={span} path={props.data.source.path} />;
  const corr = (id: string) => (
    <Correspondences explorer={props.explorer} items={props.data.correspondences.filter((c) => c.localId === id)} targetIds={props.alloyIds} />
  );
  const as = <K extends QuintElement["kind"]>(kind: K): ItemOf<QuintElement, K> | undefined => {
    const e = element();
    return e?.kind === kind ? (e.item as ItemOf<QuintElement, K>) : undefined;
  };
  const observed = (n: number) => (
    <Badge tone="info" title="Times observed in the simulation traces">observed {n}×</Badge>
  );

  return (
    <Switch fallback={<Overview generation={props.data.generation} source={props.data.source} title={`${props.data.title} — ${props.data.kind === "alloy" ? "structure" : "state transitions"}`} selectedMissing={selected()} />}>
      <Match when={as("variable")}>
        {(v) => (
          <article>
            <Header kind="state variable" name={v().name} origin={v().origin} />
            <Show when={v().description}><p>{v().description}</p></Show>
            <dl><Field label="type"><code>{v().type}</code></Field></dl>
            {corr(v().id)}
            {source(v().span)}
          </article>
        )}
      </Match>
      <Match when={as("action")}>
        {(a) => {
          const transitions = () => props.data.transitions.filter((t) => t.action === a().id);
          return (
            <article>
              <Header kind={a().role === "action" ? "action" : `${a().role} action`} name={a().name} origin={a().origin} />
              <Show when={a().description}><p>{a().description}</p></Show>
              <dl>
                <Field label="parameters">
                  {a().params.length ? a().params.map((p) => `${p.name}: ${p.type}`).join(", ") : <span class="muted">none</span>}
                </Field>
              </dl>
              <Show when={a().guards.length}>
                <h3>Preconditions</h3>
                <ul class="code-list"><For each={a().guards}>{(g) => <li><code>{g}</code></li>}</For></ul>
              </Show>
              <Show when={a().updates.length}>
                <h3>Updates</h3>
                <ul class="code-list"><For each={a().updates}>{(u) => <li><code>{u}</code></li>}</For></ul>
              </Show>
              <Show when={a().role === "action"}>
                <h3>Observed transitions</h3>
                <ul class="refs">
                  <For each={transitions()} fallback={<li class="muted">not observed in the simulation (not shown to be impossible)</li>}>
                    {(t) => <li>{ref(t.id, `${stateName(t.from)} → ${stateName(t.to)}  ${transitionLabel(props.data, t)}`)}</li>}
                  </For>
                </ul>
              </Show>
              {corr(a().id)}
              {source(a().span)}
            </article>
          );
        }}
      </Match>
      <Match when={as("invariant")}>
        {(inv) => (
          <article>
            <Header kind="invariant" name={inv().name} origin={inv().origin}>
              <InvariantCheck check={inv().check} />
            </Header>
            <Show when={inv().description}><p>{inv().description}</p></Show>
            {corr(inv().id)}
            {source(inv().span)}
          </article>
        )}
      </Match>
      <Match when={as("state")}>
        {(s) => {
          const activity = () => stateActivity(props.data, s().id);
          return (
            <article>
              <Header kind="observed state" name={stateName(s().id)} origin={s().origin}>
                <Show when={s().initial}><Badge tone="info">initial</Badge></Show>
                {observed(s().observedCount)}
              </Header>
              <dl>
                <For each={Object.entries(s().values)}>
                  {([k, v]) => <Field label={k}><Ref explorer={props.explorer} view="quint" id={`var:${k}`} known={index().has(`var:${k}`)}><code>{v}</code></Ref></Field>}
                </For>
              </dl>
              <h3>Observed next states</h3>
              <ul class="refs">
                <For each={activity().outgoing} fallback={<li class="muted">no observed outgoing step</li>}>
                  {(t) => (
                    <li>
                      {ref(t.id, transitionLabel(props.data, t))} → {ref(t.to, stateName(t.to))}
                    </li>
                  )}
                </For>
              </ul>
              <h3>Actions observed from here</h3>
              <ul class="refs">
                <For each={[...new Set(activity().outgoing.map((t) => t.action))]} fallback={<li class="muted">none</li>}>
                  {(id) => <li>{ref(id, actionName(id))} <Badge tone="ok" title="At least one step of this action was observed from this state">executable (observed)</Badge></li>}
                </For>
                <For each={activity().notObserved}>
                  {(a) => (
                    <li>
                      {ref(a.id, a.name)}{" "}
                      <Badge tone="unknown" title="No step of this action was observed from this state. The simulation samples behaviour, so this does not show the action is disabled here.">
                        not observed — unknown
                      </Badge>
                    </li>
                  )}
                </For>
              </ul>
              <h3>Observed previous states</h3>
              <ul class="refs">
                <For each={activity().incoming} fallback={<li class="muted">none (reached only as an initial state)</li>}>
                  {(t) => <li>{ref(t.from, stateName(t.from))} → {ref(t.id, transitionLabel(props.data, t))}</li>}
                </For>
              </ul>
              <Show when={variablesSpan(props.data)}>{(span) => <>{source(span())}</>}</Show>
            </article>
          );
        }}
      </Match>
      <Match when={as("transition")}>
        {(t) => (
          <article>
            <Header kind="observed transition" name={transitionLabel(props.data, t())} origin={t().origin}>
              {observed(t().observedCount)}
            </Header>
            <dl>
              <Field label="from">{ref(t().from, stateName(t().from))}</Field>
              <Field label="to">{ref(t().to, stateName(t().to))}</Field>
              <Field label="action">{ref(t().action, actionName(t().action))}</Field>
              <Field label="nondeterministic picks">
                {Object.entries(t().args).map(([k, v]) => `${k} = ${v}`).join(", ") || <span class="muted">none</span>}
              </Field>
            </dl>
            <Show when={props.data.actions.find((a) => a.id === t().action)}>{(a) => <>{source(a().span)}</>}</Show>
          </article>
        )}
      </Match>
    </Switch>
  );
}

// ---------------------------------------------------------------- overview

function Overview(props: {
  title: string;
  source: AlloyViewData["source"];
  generation: AlloyViewData["generation"];
  selectedMissing: string | null;
}) {
  return (
    <article>
      <Show when={props.selectedMissing}>
        <p class="error-inline">⚠ The selected element <code>{props.selectedMissing}</code> is not in this view's data.</p>
      </Show>
      <header class="detail-header">
        <span class="kind">overview</span>
        <h2>{props.title}</h2>
      </header>
      <p class="muted">Select a node, an edge, or an item in the list.</p>
      <h3>Source</h3>
      <p>
        <code>{props.source.path}</code> (module <code>{props.source.moduleName}</code>)
        <br />
        <span class="muted" title="SHA-256 of the model source this data was generated from">sha256 </span>
        <code class="hash">{props.source.sha256}</code>
      </p>
      <h3>Generated by</h3>
      <ul>
        <For each={props.generation.tools}>
          {(t) => (
            <li>
              {t.name} {t.version} — <code>{t.invocation}</code>
            </li>
          )}
        </For>
        <li>
          <code>{props.generation.generator}</code>
        </li>
      </ul>
      <h3>Checks passed during generation</h3>
      <ul><For each={props.generation.checks}>{(c) => <li>{c.text}</li>}</For></ul>
      <h3>Notes</h3>
      <ul><For each={props.generation.notes}>{(n) => <li>{n.text}</li>}</For></ul>
      <h3>Legend</h3>
      <ul class="legend">
        <li><Origin origin="tool-output" /> {ORIGIN_TEXT["tool-output"][1]}</li>
        <li><Origin origin="builtin-extractor" /> {ORIGIN_TEXT["builtin-extractor"][1]}</li>
        <li><Origin origin="manual-annotation" /> {ORIGIN_TEXT["manual-annotation"][1]}</li>
      </ul>
      <h3>Whole source</h3>
      <SourceExcerpt
        content={props.source.content}
        span={{ startLine: 1, endLine: props.source.content.split("\n").length }}
        path={props.source.path}
        toggle={false}
      />
    </article>
  );
}
