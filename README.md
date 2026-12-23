# model-explorer

A web application for browsing formal models graphically and interactively. Models are analysed ahead of time. The browser reads the generated JSON and needs no model checker at view time.

- **Structure view (Alloy)**: signatures, relations with multiplicities, facts, predicates, assertions, and command outcomes with their counterexamples or instances.
- **State-transition view (Quint)**: state variables, actions with preconditions and updates, invariants with their sampled-check outcomes, and the state graph observed in simulation.

The sample model is a library lending system in `models/library-lending/`.

## Requirements

| Tool | Used for | Notes |
| --- | --- | --- |
| Node.js 26.15.1 | app, tests, Quint CLI | `mise install` installs the tools in `mise.toml`, which pins their versions. `.node-version` repeats the Node version for Cloudflare Workers Builds, which does not read `mise.toml`; a test keeps the two equal. Quint is a pinned dev dependency. |
| Python 3.11+ | data generator | Standard library only. Tests need `scripts/requirements-dev.txt`. |
| Alloy 6 CLI | data generator | [Alloy releases](https://github.com/AlloyTools/org.alloytools.alloy/releases). The Linux tarball bundles a JRE. Put `alloy` on `PATH` or set `ALLOY_BIN`. |

You only need Python and Alloy to regenerate the data. Browsing and building use the committed JSON.

## Commands

```sh
npm ci                      # install
npm run dev                 # Vite dev server with the committed data (http://localhost:5173)
npm run build               # static client into dist/ (includes data/); VITE_LOCALE=ja npm run build for Japanese
npm run preview             # serve dist/ locally
npm run generate:data       # regenerate public/data/*.json from models/ (needs Alloy)
npm run generate:schemas    # regenerate schemas/*.schema.json from src/shared/contract.ts
npm run typecheck
npm test                    # Vitest: data contract, client logic
npm run test:py             # generator unit and property tests (pip install -r scripts/requirements-dev.txt)
npm run test:cli            # reportage: generator CLI end to end, incl. regenerating the committed data (needs Alloy)
npm run test:e2e            # Playwright: the built app, and the dev server with no Solid diagnostics (npx playwright install chromium)
```

The app is a client-side SolidJS 2 application. `dist/` is self-contained, and any static file server can serve it, because the client fetches `data/*.json` relative to the page.

The UI language is fixed per build by `VITE_LOCALE` (`en`, the default, or `ja`; any other value fails the build). Model text — names, comments, source, and the model description — is shown as written.

The generator also takes `--dry-run` (report the changes without writing) and `--format json` (one result envelope). `python3 scripts/generate_data.py --help` lists its exit codes.

## Layout

| Path | Responsibility |
| --- | --- |
| `models/<id>/` | Model sources, `model.json` (generation settings), manual correspondences |
| `scripts/generate_data.py` | Runs the model tools, extracts the structure, writes `public/data/` |
| `tests/cli/`, `reportage.kdl` | reportage scenarios for the generator CLI, each run on a copy of the project in its own workspace |
| `public/data/` | Generated display JSON (committed; `npm run test:cli` checks that regeneration reproduces it) |
| `src/shared/contract.ts` | Authoritative JSON Schemas of the display data and the types derived from them |
| `src/shared/validate.ts` | Schema and referential-integrity validation of the display data |
| `schemas/` | JSON Schema files emitted from the contract for non-TypeScript consumers |
| `src/client/` | SolidJS client: data loading, selection state, graph layout (dagre) and SVG rendering, views |
| `src/client/i18n/` | UI messages per locale; `en.ts` defines the keys every locale must provide, and generator statements are translated by id |

## Where the data comes from

Each element carries an `origin`:

- `tool-output`: structured output of the model tool. Alloy: `alloy exec` receipt. Quint: `quint parse` IR with source map, and ITF traces from `quint run --mbt`.
- `builtin-extractor`: the generator's own scanner of the `.als` source. It supplies field multiplicities, `extends`, source spans, paragraphs, and lexical references. The generator fails when its signatures, fields, or commands disagree with the Alloy receipt.
- `manual-annotation`: `models/<id>/correspondences.manual.json`.

Each result says what kind of evidence it is:

- Alloy command outcomes are **bounded checks**: they hold only within the stated scope. A command may declare `expect 1` (a solution exists) or `expect 0` (none). The view shows whether the outcome met it, and `npm test` fails if committed data has an unmet expectation.
- Quint invariant outcomes are **sampled checks**: random simulation with the recorded seed, sample count, and step bound. They are not proofs.
- Quint states are named by their values: map-typed variables sharing a declared key type are listed per key (`c1: Loaned(m2) · c2: Available`).
- Quint states and transitions are **observed executions**. An action with no observed transition from a state was *not observed* there, which does not show that it is disabled. Unobserved states may be reachable.
- Paragraph references are names that occur in the text, not a semantic dependency analysis.
- Correspondences between Alloy and Quint elements are declared by hand and are always `semanticStatus: "unverified"`.

The data contains no formal proofs and no synthetic data.

## Supported model subset

The Alloy scanner accepts top-level `module`, signatures with optional `abstract`/`one`/`lone`/`some` and `extends`, fields of the form `name: [one|lone|some|set] Sig`, `fact`, `pred`, `assert`, and `run`/`check` commands with unique names and an optional trailing `expect 0|1`. Anything else (for example `fun`, `open`, subset or mutable signatures, signature facts, relational field types) stops generation with `MODEL_UNSUPPORTED_CONSTRUCT` and the source line.

A Quint model is one module per file. `model.json` names its `init` and `step` actions, its invariants, and the simulation settings. Steps are attributed to the top-level actions recorded in `mbt::actionTaken`.

## Adding a model

1. Create `models/<id>/` with an `.als` file, a `.qnt` file, and a `model.json` like `models/library-lending/model.json`.
2. Optionally add a correspondences file, using element ids as they appear in the generated JSON (for example `sig:Copy`, `var:status`).
3. Run `npm run generate:data` and commit `public/data/`.

## License

Apache License 2.0. See [LICENSE](LICENSE).
