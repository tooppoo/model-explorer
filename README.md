# rhizome

A web application for browsing formal models graphically and interactively. Models are analysed ahead of time. The browser reads the generated JSON and needs no model checker at view time.

- **Structure view (Alloy)**: signatures, relations with multiplicities, facts, predicates, assertions, and command outcomes with their counterexamples or instances.
- **State-transition view (Quint)**: state variables, actions with preconditions and updates, invariants with their sampled-check outcomes, and the state graph observed in simulation.

A project is a directory with an Alloy and a Quint model of one subject. `rhizome.json` lists the projects to show, and the explorer switches between them. Two are listed: a sample library lending system in `models/library-lending/`, and rhizome's own specification of how it refers to and associates model elements in [`specs/association/`](specs/association/README.md). Run `npm run dev` and pick one from the project list, or open `#project=rhizome-association`.

## Commands

```sh
mise install                # tools pinned in mise.toml
npm ci                      # install
npm run dev                 # Vite dev server with the committed data (http://localhost:5173)
npm run build               # static client into dist/ (includes data/); VITE_LOCALE=ja npm run build for Japanese
npm run preview             # serve dist/ locally
npm run generate:data       # regenerate public/data/*.json from the projects in rhizome.json (needs Alloy)
npm run generate:schemas    # regenerate schemas/*.schema.json from src/shared/contract.ts
npm run typecheck
npm test                    # Vitest: data contract, client logic, generator unit and property tests (generator tests need Alloy)
npm run test:spec           # Quint scenarios of rhizome's own specification
npm run test:cli            # reportage: generator CLI end to end, incl. regenerating the committed data (needs Alloy)
npm run test:e2e            # Playwright: the built app, and the dev server with no Solid diagnostics (npx playwright install chromium)
```

The app is a client-side SolidJS 2 application. `dist/` is self-contained, and any static file server can serve it, because the client fetches `data/*.json` relative to the page. The URL hash records the project, the active view and the selection (for example `#project=library-lending&view=quint&sel=state%3A2`; without `project`, the first one listed), so browser back and forward, reloads and shared links show the same element.

The UI language is fixed per build by `VITE_LOCALE` (`en`, the default, or `ja`; any other value fails the build). Model text — names, comments, source, and the model description — is shown as written.

The generator also takes `--dry-run` (report the changes without writing) and `--format json` (one result envelope). `node scripts/generate-data.ts --help` lists its exit codes.

## Layout

| Path | Responsibility |
| --- | --- |
| `rhizome.json` | The project directories to show, in display order |
| `models/<name>/` | Sample projects: sources, `model.json` (generation settings), manual correspondences |
| `specs/<name>/` | rhizome's own specifications, in the same form as the samples |
| `scripts/generate-data.ts` | Runs the model tools, extracts the structure, writes `public/data/` |
| `tests/cli/`, `reportage.kdl` | reportage scenarios for the generator CLI, each run on a copy of the project in its own workspace |
| `public/data/` | Generated display JSON (committed; `npm run test:cli` checks that regeneration reproduces it) |
| `src/shared/contract.ts` | Authoritative JSON Schemas of the display data and the types derived from them |
| `src/shared/validate.ts` | Schema and referential-integrity validation of the display data |
| `schemas/` | JSON Schema files emitted from the contract for non-TypeScript consumers |
| `src/client/` | SolidJS client: data loading, selection state, graph layout (dagre) and SVG rendering, views |
| `src/client/i18n/` | UI messages per locale; `en.ts` defines the keys every locale must provide, and generator statements are translated by id |

## Where the data comes from

Each element carries an `origin`:

- `tool-output`: structured output of the model tool.
  - Alloy: Alloy's parser, run through `scripts/alloy/AlloyStructure.java`, gives signatures, fields, multiplicities, `extends`, source spans, paragraphs, and the references they resolve to. The `alloy exec` receipt gives command outcomes and instances.
  - Quint: `quint parse` IR with source map, and ITF traces from `quint run --mbt`.
- `manual-annotation`: the correspondences file named in `model.json`.

Each result says what kind of evidence it is:

- Alloy command outcomes are **bounded checks**: they hold only within the stated scope. A command may declare `expect 1` (a solution exists) or `expect 0` (none). The view shows whether the outcome met it, and `npm test` fails if committed data has an unmet expectation.
- Quint invariant outcomes are **sampled checks**: random simulation with the recorded seed, sample count, and step bound. They are not proofs.
- Quint states are named by their values: map-typed variables sharing a declared key type are listed per key (`c1: Loaned(m2) · c2: Available`), with variants shown by their display names.
- Quint states and transitions are **observed executions**. An action with no observed transition from a state was *not observed* there, which does not show that it is disabled. Unobserved states may be reachable.
- Paragraph references are the signatures and fields a paragraph names, as Alloy resolves them. Predicates it calls are not followed.
- Correspondences between Alloy and Quint elements are declared by hand and are always `semanticStatus: "unverified"`.

The data contains no formal proofs and no synthetic data.

## Supported model subset

The explorer shows Alloy signatures with optional `abstract`/`one`/`lone`/`some` and `extends`, fields of the form `name: [one|lone|some|set] Sig` where `Sig` is declared in the same file, `fact`, `pred`, `assert`, and `run`/`check` commands. Generation stops with `MODEL_UNSUPPORTED_CONSTRUCT` and the source line at anything else: `fun`, `open`, `let`, `enum`, subset (`in`) or mutable (`var`) signatures, mutable fields, signature facts, and relational field types. A model that Alloy itself rejects stops generation with `TOOL_FAILED` and Alloy's message.

A Quint model is one module per file. `model.json` names its `init` and `step` actions, its invariants, and the simulation settings. Invariants are checked on `maxSamples` samples; `traces`, when given, limits the state graph to that many. Steps are attributed to the top-level actions recorded in `mbt::actionTaken`.

## Descriptions and display names

The comment lines directly above a declaration become its description (`//` or `--` in Alloy, `//` or `///` in Quint). Inside that comment, `@label` lines set the names the explorer shows; the identifier is still shown in the detail pane.

```quint
/// @label Lending status
/// @label Available = On the shelf
/// @label Loaned = Lent out
/// Lending status of one copy.
type CopyStatus = Available | Loaned
```

- `@label <name>` names the declaration: an Alloy signature, field, `fact`, `pred`, `assert` or command; a Quint variable, action or invariant.
- `@label <member> = <name>` names a Quint sum-type variant in the type's comment, or an action parameter in the action's comment. Neither can carry a comment of its own.
- An `@label` with no name, a second `@label` for the same target, or a member the declaration does not have stops generation with `MODEL_INVALID_LABEL` and the comment line.

## Adding a project

1. Create a directory with an `.als` file, a `.qnt` file, and a `model.json` like `models/library-lending/model.json`. Its `id` must differ from every other project's.
2. Optionally add a correspondences file, using element ids as they appear in the generated JSON (for example `sig:Copy`, `var:status`).
3. Add the directory, relative to the repository root, to `projects` in `rhizome.json`. The explorer lists projects in this order and opens the first by default.
4. Run `npm run generate:data` and commit `public/data/`.

## License

Apache License 2.0. See [LICENSE](LICENSE).
