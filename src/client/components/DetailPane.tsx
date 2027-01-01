import { createSignal, For, Match, Show, Switch } from "solid-js";
import type { JSX } from "@solidjs/web";
import type { AlloyViewData, Correspondence, QuintTransition, QuintViewData, Span, ViewKind } from "../../shared/contract";
import { statementText, t } from "../i18n";
import {
  alloyAtom,
  alloyAtomField,
  identifierBeside,
  parameterName,
  shown,
  transitionArgs,
  stateLines,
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

type OriginKind = keyof typeof t.origin;

export function Origin(props: { origin: OriginKind }) {
  return (
    <span class={`badge origin-${props.origin}`} title={t.origin[props.origin].title}>
      {t.origin[props.origin].label}
    </span>
  );
}

export function Badge(props: { tone: "ok" | "bad" | "info" | "unknown"; title?: string; children: JSX.Element }) {
  return <span class={`badge tone-${props.tone}`} title={props.title}>{props.children}</span>;
}

export function Ref(props: { explorer: Explorer; view: ViewKind; id: string; known: boolean; children?: JSX.Element }) {
  return (
    <Show when={props.known} fallback={<span class="missing" title={t.detail.missingTitle}>{t.detail.missing(props.id)}</span>}>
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
            {whole() ? t.detail.showDefinition : t.detail.showWhole}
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
        {t.detail.correspondences} <Badge tone="unknown" title={t.detail.manualUnverifiedTitle}>{t.detail.manualUnverified}</Badge>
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

/** Text broken at the given lines and nowhere else. */
export function Lines(props: { of: string[] }) {
  return <For each={props.of}>{(line) => <span class="line">{line}</span>}</For>;
}

/** Rows of links, one cell per column; lines never wrap, so the table scrolls sideways instead, with its headings in view. */
function TransitionTable(props: { columns: string[]; rows: JSX.Element[][] }) {
  return (
    <div class="table-scroll">
      <table class="transitions">
        <thead>
          <tr>
            <For each={props.columns}>{(c) => <th scope="col"><span>{c}</span></th>}</For>
          </tr>
        </thead>
        <tbody>
          <For each={props.rows}>{(row) => <tr><For each={row}>{(cell) => <td>{cell}</td>}</For></tr>}</For>
        </tbody>
      </table>
    </div>
  );
}

function Header(props: { kind: string; name: string; identifier?: string; origin: OriginKind; children?: JSX.Element }) {
  return (
    <header class="detail-header">
      <span class="kind">{props.kind}</span>
      <h2>{props.name}</h2>
      <Show when={props.identifier}>
        {(id) => <code class="identifier" title={t.detail.identifierTitle}>{id()}</code>}
      </Show>
      <div class="badges">
        <Origin origin={props.origin} />
        {props.children}
      </div>
    </header>
  );
}

// ------------------------------------------------------------------- Alloy

type Outcome = AlloyViewData["commands"][number]["outcome"];

const OUTCOME_TONE: Record<Outcome, "ok" | "bad" | "info"> = {
  "instance-found": "info",
  "no-instance-found": "bad",
  "counterexample-found": "bad",
  "no-counterexample-found": "ok",
};

export function AlloyOutcome(props: { outcome: Outcome; scope: string[] }) {
  return (
    <Badge tone={OUTCOME_TONE[props.outcome]} title={t.outcome.title(props.scope.join(", "))}>
      {t.outcome[props.outcome]}
    </Badge>
  );
}

export function AlloyExpectation(props: { command: { outcome: string; expect: 0 | 1 | null } }) {
  return (
    <Show when={expectationMet(props.command) !== null}>
      <Show
        when={expectationMet(props.command)}
        fallback={<Badge tone="bad" title={t.expectation.unmetTitle(props.command.expect ?? 0)}>{t.expectation.unmet}</Badge>}
      >
        <Badge tone="ok" title={t.expectation.metTitle(props.command.expect ?? 0)}>{t.expectation.met}</Badge>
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
      {label ?? name(id)}
    </Ref>
  );
  const name = (id: string) => {
    const item = index().get(id)?.item;
    return item ? shown(item) : id;
  };
  const source = (span: Span) => <SourceExcerpt content={props.data.source.content} span={span} path={props.data.source.path} />;
  const corr = (id: string) => (
    <Correspondences explorer={props.explorer} items={props.data.correspondences.filter((c) => c.localId === id)} targetIds={props.quintIds} />
  );
  const as = <K extends AlloyElement["kind"]>(kind: K): ItemOf<AlloyElement, K> | undefined => {
    const e = element();
    return e?.kind === kind ? (e.item as ItemOf<AlloyElement, K>) : undefined;
  };

  return (
    <Switch fallback={<Overview generation={props.data.generation} source={props.data.source} title={t.viewTitle.alloy(props.data.title)} selectedMissing={selected()} />}>
      <Match when={as("signature")}>
        {(s) => (
          <article>
            <Header kind={t.detail.kind.signature} name={shown(s())} identifier={identifierBeside(s())} origin={s().origin}>
              <Show when={s().abstract}><Badge tone="info">{t.graph.tagAbstract}</Badge></Show>
              <Badge tone="info" title={t.detail.sigMultiplicityTitle}>{s().multiplicity}</Badge>
            </Header>
            <Show when={s().description}><p>{s().description}</p></Show>
            <dl>
              <Show when={s().parent}>{(p) => <Field label={t.detail.field.extends}>{ref(p())}</Field>}</Show>
            </dl>
            <h3>{t.detail.relations}</h3>
            <ul class="refs">
              <For each={props.data.relations.filter((r) => r.from === s().id || r.to === s().id)} fallback={<li class="muted">{t.detail.none}</li>}>
                {(r) => <li>{ref(r.id, `${name(r.from)}.${shown(r)}: ${r.multiplicity} ${name(r.to)}`)}</li>}
              </For>
            </ul>
            <h3>{t.detail.mentionedIn}</h3>
            <ul class="refs">
              <For each={props.data.paragraphs.filter((p) => p.references.includes(s().id))} fallback={<li class="muted">{t.detail.none}</li>}>
                {(p) => <li>{ref(p.id, `${p.kind} ${shown(p)}`)}</li>}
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
            <Header kind={t.detail.kind.relation} name={`${name(r().from)}.${shown(r())}`} identifier={identifierBeside(r())} origin={r().origin}>
              <Badge tone="info" title={t.detail.fieldMultiplicityTitle}>{r().multiplicity}</Badge>
            </Header>
            <Show when={r().description}><p>{r().description}</p></Show>
            <dl>
              <Field label={t.detail.field.from}>{ref(r().from)}</Field>
              <Field label={t.detail.field.to}>{ref(r().to)}</Field>
              <Field label={t.detail.field.multiplicity}>{t.detail.relatesTo(name(r().from), r().multiplicity, name(r().to))}</Field>
            </dl>
            <h3>{t.detail.mentionedIn}</h3>
            <ul class="refs">
              <For each={props.data.paragraphs.filter((p) => p.references.includes(r().id))} fallback={<li class="muted">{t.detail.none}</li>}>
                {(p) => <li>{ref(p.id, `${p.kind} ${shown(p)}`)}</li>}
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
            <Header kind={p().kind} name={shown(p())} identifier={identifierBeside(p())} origin={p().origin} />
            <Show when={p().description}><p>{p().description}</p></Show>
            <h3>{t.detail.mentions} <span class="muted" title={t.detail.lexicalTitle}>{t.detail.lexical}</span></h3>
            <ul class="refs">
              <For each={p().references} fallback={<li class="muted">{t.detail.none}</li>}>{(id) => <li>{ref(id)}</li>}</For>
            </ul>
            <h3>{t.detail.commands}</h3>
            <ul class="refs">
              <For
                each={props.data.commands.filter((c) => c.target === p().id)}
                fallback={<li class="muted">{p().kind === "fact" ? t.detail.factCommands : t.detail.noCommand}</li>}
              >
                {(c) => <li>{ref(c.id, c.displayName ?? c.source)} <AlloyOutcome outcome={c.outcome} scope={c.scope} /> <AlloyExpectation command={c} /></li>}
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
            <Header kind={t.detail.kind.command(c().kind)} name={c().displayName ?? c().source} identifier={c().displayName ? c().source : undefined} origin={c().origin}>
              <AlloyOutcome outcome={c().outcome} scope={c().scope} />
              <AlloyExpectation command={c()} />
            </Header>
            <dl>
              <Field label={t.detail.field.target}>{c().target ? ref(c().target!) : <span class="muted">{t.detail.inlineBlock}</span>}</Field>
              <Field label={t.detail.field.scope}>{c().scope.join(", ") || t.detail.defaultScope}</Field>
              <Field label={t.detail.field.expect}>
                {c().expect === null ? <span class="muted">{t.detail.expectUndeclared}</span> : c().expect === 1 ? t.detail.expectSolution : t.detail.expectNone}
              </Field>
              <Field label={t.detail.field.evidence}>{t.detail.boundedEvidence}</Field>
            </dl>
            <Show when={c().instance}>
              {(inst) => (
                <>
                  <h3>{c().kind === "check" ? t.detail.counterexample : t.detail.instance}</h3>
                  <table class="instance">
                    <tbody>
                      <For each={Object.entries(inst()).flatMap(([atom, fields]) => Object.entries(fields).map(([f, tuples]) => ({ atom, f, tuples })))}>
                        {(row) => (
                          <tr>
                            <td>{alloyAtom(props.data, row.atom)}.{alloyAtomField(props.data, row.atom, row.f)}</td>
                            <td>{row.tuples.map((tuple) => tuple.map((a) => alloyAtom(props.data, a)).join(" → ")).join(", ")}</td>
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
  const title = (s: SampledCheck) => t.invariantCheck.title(s.maxSamples, s.maxSteps, s.seed);
  return (
    <Show when={sampled()} fallback={<Badge tone="unknown">{t.invariantCheck.notChecked}</Badge>}>
      {(s) => (
        <Show when={s().outcome === "no-violation-found"} fallback={<Badge tone="bad" title={title(s())}>{t.invariantCheck.violation}</Badge>}>
          <Badge tone="ok" title={title(s())}>{t.invariantCheck.noViolation(s().maxSamples)}</Badge>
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
  const ref = (id: string, label?: JSX.Element) => (
    <Ref explorer={props.explorer} view="quint" id={id} known={index().has(id)}>
      {label ?? id}
    </Ref>
  );
  const actionName = (id: string) => {
    const a = props.data.actions.find((x) => x.id === id);
    return a ? shown(a) : id;
  };
  const variableName = (name: string) => {
    const v = props.data.variables.find((x) => x.name === name);
    return v ? shown(v) : name;
  };
  /** A row for the detail of the state `here`, which appears as "self". */
  const transitionRow = (here: string, x: QuintTransition) => [
    ref(x.from, <Lines of={x.from === here ? [t.detail.self] : stateLines(props.data, x.from)} />),
    ref(x.id, <Lines of={[actionName(x.action), ...transitionArgs(props.data, x)]} />),
    ref(x.to, <Lines of={x.to === here ? [t.detail.self] : stateLines(props.data, x.to)} />),
  ];
  const source = (span: Span) => <SourceExcerpt content={props.data.source.content} span={span} path={props.data.source.path} />;
  const corr = (id: string) => (
    <Correspondences explorer={props.explorer} items={props.data.correspondences.filter((c) => c.localId === id)} targetIds={props.alloyIds} />
  );
  const as = <K extends QuintElement["kind"]>(kind: K): ItemOf<QuintElement, K> | undefined => {
    const e = element();
    return e?.kind === kind ? (e.item as ItemOf<QuintElement, K>) : undefined;
  };
  const observed = (n: number) => (
    <Badge tone="info" title={t.detail.observedTimesTitle}>{t.detail.observedTimes(n)}</Badge>
  );

  return (
    <Switch fallback={<Overview generation={props.data.generation} source={props.data.source} title={t.viewTitle.quint(props.data.title)} selectedMissing={selected()} />}>
      <Match when={as("variable")}>
        {(v) => (
          <article>
            <Header kind={t.detail.kind.variable} name={shown(v())} identifier={identifierBeside(v())} origin={v().origin} />
            <Show when={v().description}><p>{v().description}</p></Show>
            <dl><Field label={t.detail.field.type}><code>{v().type}</code></Field></dl>
            {corr(v().id)}
            {source(v().span)}
          </article>
        )}
      </Match>
      <Match when={as("action")}>
        {(a) => {
          const transitions = () => props.data.transitions.filter((x) => x.action === a().id);
          return (
            <article>
              <Header kind={a().role === "action" ? t.detail.kind.action : t.detail.kind.roleAction(a().role)} name={shown(a())} identifier={identifierBeside(a())} origin={a().origin} />
              <Show when={a().description}><p>{a().description}</p></Show>
              <dl>
                <Field label={t.detail.field.parameters}>
                  {a().params.length ? a().params.map((p) => `${p.displayName ? `${p.displayName} (${p.name})` : p.name}: ${p.type}`).join(", ") : <span class="muted">{t.detail.none}</span>}
                </Field>
              </dl>
              <Show when={a().guards.length}>
                <h3>{t.detail.preconditions}</h3>
                <ul class="code-list"><For each={a().guards}>{(g) => <li><code>{g}</code></li>}</For></ul>
              </Show>
              <Show when={a().updates.length}>
                <h3>{t.detail.updates}</h3>
                <ul class="code-list"><For each={a().updates}>{(u) => <li><code>{u}</code></li>}</For></ul>
              </Show>
              <Show when={a().role === "action"}>
                <h3>{t.detail.observedTransitions}</h3>
                <Show when={transitions().length} fallback={<p class="muted">{t.detail.actionNotObserved}</p>}>
                  <TransitionTable
                    columns={[t.detail.column.from, t.detail.column.args, t.detail.column.to]}
                    rows={transitions().map((x) => [
                      ref(x.from, <Lines of={stateLines(props.data, x.from)} />),
                      ref(x.id, <Lines of={transitionArgs(props.data, x).length ? transitionArgs(props.data, x) : ["—"]} />),
                      ref(x.to, <Lines of={stateLines(props.data, x.to)} />),
                    ])}
                  />
                </Show>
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
            <Header kind={t.detail.kind.invariant} name={shown(inv())} identifier={identifierBeside(inv())} origin={inv().origin}>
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
              <Header kind={t.detail.kind.state} name={stateLabel(props.data, s().id)} origin={s().origin}>
                <Show when={s().initial}><Badge tone="info">{t.detail.initial}</Badge></Show>
                {observed(s().observedCount)}
              </Header>
              <dl>
                <For each={Object.entries(s().values)}>
                  {([k, v]) => <Field label={variableName(k)}><Ref explorer={props.explorer} view="quint" id={`var:${k}`} known={index().has(`var:${k}`)}><code>{v}</code></Ref></Field>}
                </For>
              </dl>
              <h3>{t.detail.nextStates}</h3>
              <Show when={activity().outgoing.length} fallback={<p class="muted">{t.detail.noOutgoing}</p>}>
                <TransitionTable
                  columns={[t.detail.column.from, t.detail.column.action, t.detail.column.to]}
                  rows={activity().outgoing.map((x) => transitionRow(s().id, x))}
                />
              </Show>
              <h3>{t.detail.actionsFromHere}</h3>
              <ul class="refs">
                <For each={[...new Set(activity().outgoing.map((x) => x.action))]} fallback={<li class="muted">{t.detail.none}</li>}>
                  {(id) => <li>{ref(id, actionName(id))} <Badge tone="ok" title={t.detail.executableTitle}>{t.detail.executable}</Badge></li>}
                </For>
                <For each={activity().notObserved}>
                  {(a) => (
                    <li>
                      {ref(a.id, shown(a))}{" "}
                      <Badge tone="unknown" title={t.detail.notObservedTitle}>
                        {t.detail.notObserved}
                      </Badge>
                    </li>
                  )}
                </For>
              </ul>
              <h3>{t.detail.previousStates}</h3>
              <Show when={activity().incoming.length} fallback={<p class="muted">{t.detail.onlyInitial}</p>}>
                <TransitionTable
                  columns={[t.detail.column.from, t.detail.column.action, t.detail.column.to]}
                  rows={activity().incoming.map((x) => transitionRow(s().id, x))}
                />
              </Show>
              <Show when={variablesSpan(props.data)}>{(span) => <>{source(span())}</>}</Show>
            </article>
          );
        }}
      </Match>
      <Match when={as("transition")}>
        {(tr) => (
          <article>
            <Header kind={t.detail.kind.transition} name={transitionLabel(props.data, tr())} origin={tr().origin}>
              {observed(tr().observedCount)}
            </Header>
            <dl>
              <Field label={t.detail.field.from}>{ref(tr().from, <Lines of={stateLines(props.data, tr().from)} />)}</Field>
              <Field label={t.detail.field.to}>{ref(tr().to, <Lines of={stateLines(props.data, tr().to)} />)}</Field>
              <Field label={t.detail.field.action}>{ref(tr().action, actionName(tr().action))}</Field>
              <Field label={t.detail.field.picks}>
                {Object.entries(tr().args).map(([k, v]) => `${parameterName(props.data, tr().action, k)} = ${v}`).join(", ") || <span class="muted">{t.detail.none}</span>}
              </Field>
            </dl>
            <Show when={props.data.actions.find((a) => a.id === tr().action)}>{(a) => <>{source(a().span)}</>}</Show>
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
        {(id) => <p class="error-inline">{t.overview.selectedMissing(id())}</p>}
      </Show>
      <header class="detail-header">
        <span class="kind">{t.detail.kind.overview}</span>
        <h2>{props.title}</h2>
      </header>
      <p class="muted">{t.overview.hint}</p>
      <h3>{t.overview.source}</h3>
      <p>
        <code>{props.source.path}</code> ({t.overview.module(props.source.moduleName)})
        <br />
        <span class="muted" title={t.overview.shaTitle}>sha256 </span>
        <code class="hash">{props.source.sha256}</code>
      </p>
      <h3>{t.overview.generatedBy}</h3>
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
      <h3>{t.overview.checks}</h3>
      <ul><For each={props.generation.checks}>{(c) => <li>{statementText(c)}</li>}</For></ul>
      <h3>{t.overview.notes}</h3>
      <ul><For each={props.generation.notes}>{(n) => <li>{statementText(n)}</li>}</For></ul>
      <h3>{t.overview.legend}</h3>
      <ul class="legend">
        <For each={["tool-output", "manual-annotation"] as const}>
          {(o) => <li><Origin origin={o} /> {t.origin[o].title}</li>}
        </For>
      </ul>
      <h3>{t.overview.wholeSource}</h3>
      <SourceExcerpt
        content={props.source.content}
        span={{ startLine: 1, endLine: props.source.content.split("\n").length }}
        path={props.source.path}
        toggle={false}
      />
    </article>
  );
}
