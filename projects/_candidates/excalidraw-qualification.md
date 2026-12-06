# Qualification report: excalidraw as an ArchUnitTS study test-bed

- Repo: https://github.com/excalidraw/excalidraw (shallow clone, `--depth 1`)
- Work dir: `/Users/study/Repos/Private/ArchUnit-Paper/projects/_candidates/excalidraw`
- Commit: `597a2c8fcbfba4f99d3a4d3b0758c663eb18657c` (2026-12-05 15:26 +0100, "fix(editor): retry Mermaid chunks that fail to load before asking for a reload (#12868)")
- Machine: M5 Max, Node v24.22.0, pnpm 11.28.12 (through corepack), TypeScript 5.9.3, vitest 3.0.6, archunit 2.5.5
- Date of evaluation: 2026-12-06

**Verdict: suitable with caveats.** Details are in section 6.

---

## 1. Installation

- The project uses **pnpm, not yarn**: `"packageManager": "pnpm@11.28.12"`, and it ships `pnpm-lock.yaml` and `pnpm-workspace.yaml`. Yarn is not installed and isn't needed.
- `COREPACK_ENABLE_DOWNLOAD_PROMPT=0 corepack pnpm install --frozen-lockfile` succeeded in **74 s**. The only warnings were about peer dependencies and deprecated subdependencies. Nothing failed.
- Install side effect: the `prepare` script runs `husky install`, which sets `git config core.hooksPath .husky`. The `.husky/pre-commit` hook is commented out (`# pnpm lint-staged`), so commits are not gated.
- `pnpm-workspace.yaml` sets `minimumReleaseAge: 10080` (7 days). archunit 2.5.5 was published on 2026-11-13, so `pnpm add -D -w archunit@2.5.5` worked (24 s). Any future archunit release younger than 7 days would be **refused** unless it is added to `minimumReleaseAgeExclude`.
- archunit 2.5.5 resolves `typescript@5.9.3`, the same version the project uses.

## 2. Measurements

### 2.1 Size (non-test `.ts`/`.tsx`; excludes `node_modules`, `dist`, `*.test.*`, `tests/`, `*.d.ts`)

| Package | Files | LOC (all lines) | Non-blank |
|---|---:|---:|---:|
| packages/math | 19 | 2,617 | 2,314 |
| packages/common | 20 | 4,067 | 3,539 |
| packages/sloppy (roughjs port) | 23 | 2,912 | 2,669 |
| packages/fractional-indexing | 1 | 322 | 303 |
| packages/laser-pointer | 4 | 527 | 411 |
| packages/element | 60 | 36,987 | 33,479 |
| packages/history | 8 | 3,660 | 3,162 |
| packages/utils (facade) | 2 | 20 | 17 |
| packages/excalidraw (editor) | 392 | 102,483 | 92,933 |
| excalidraw-app | 42 | 6,810 | 6,065 |
| **Total** | **571** | **160,405** | **144,892** |

Notable files: `components/App.tsx` has 11,495 lines. `subset/woff2/woff2-bindings.ts` (4k lines) is generated, and `subset/*/…-wasm.ts` are large base64 blobs. The archunit graph covers 771 TS files (593 non-test) and 5,225 edges (4,455 excluding self-edges).

### 2.2 Tests

- Framework: **vitest 3.0.6**, `environment: "jsdom"`, `globals: true`, with a global `setupTests.ts` (vitest-canvas-mock, fake-indexeddb, a FontFace/`document.fonts` mock, and a font-fetch mock that reads from `file://`).
- Unit-suite command: **`pnpm test:app --watch=false`** (equivalent to `pnpm vitest run`). `pnpm test` runs `vitest` and enters watch mode on a TTY. Agents usually have no TTY, so it runs once, but the harness should use the explicit command.
- Wall-clock times on the M5 Max:

  | Run | Wall time | Result |
  |---|---:|---|
  | Base | 39.0 s | 164 files, 2,982 passed, 47 skipped, 1 todo |
  | With the archunit spec | 34.0 s | 165 files |
  | With the archunit spec, machine loaded | 49.3 s | 165 files |
  | Outbound network denied (`sandbox-exec … (deny network-outbound …)`) | 43.0 s | 164 files, 2,982 passed |

- **Hermetic: yes.** The network-denied run passes. The only stderr noise is "Error JSON parsing firebase config" from a passing test, plus React `act()` warnings.
- **No flakes in 4 full runs.** Slowest files: `wysiwyg/textWysiwyg.test.tsx` 26 s, `FontPicker.test.tsx` 13.9 s, `tests/element/resize.test.tsx` 13.8 s, `tests/history.test.tsx` 12.9 s, `elbowArrow.test.tsx` 12.2 s, `align.test.tsx` 11.1 s. Vitest parallelises them, so total wall time stays around 35–50 s.
- Other gates (all pass at base):
  - `pnpm test:typecheck` (`tsc`, root tsconfig): **6.4 s**.
  - `pnpm test:code` (ESLint 7, `--max-warnings=0`): **85 s**. The time is dominated by `import/no-cycle`.
- Many tests are snapshot tests, and `CLAUDE.md` tells agents to "Always run `pnpm test:update` before committing", which runs vitest with `--update`. **An agent can silently rewrite snapshots.** Hidden tests should therefore avoid snapshots, and the harness should diff `__snapshots__`.

### 2.3 TypeScript layout

- A single **root `tsconfig.json`** (`include: ["packages", "excalidraw-app"]`, `moduleResolution: "bundler"`, `customConditions: ["excalidraw-source"]`, `baseUrl: "."`). It has **no project references and no `paths`**.
- Per-package `tsconfig.json` files extend `packages/tsconfig.base.json` and exist only for `.d.ts` emit at build time.
- **Cross-package aliases (`@excalidraw/common`, `@excalidraw/element/types`, …) are not tsconfig paths.** They resolve through pnpm `workspace:*` symlinks plus the `"excalidraw-source"` export condition in each package's `exports` (`"./*": {"excalidraw-source": "./src/*.js"}`). TypeScript, Vite and Vitest all honour that condition.
- Consequence: **pnpm's strict linking is a de-facto boundary.** A package can only resolve `@excalidraw/x` if x is in its `package.json` dependencies. Undeclared imports fail in tsc (TS2307) and, for value imports, at Vitest runtime. Type-only imports are erased, so Vitest still passes. Relative imports (`../../excalidraw/...`) always work. Section 4.2 explains how this affects archunit.

## 3. Architecture

### 3.1 Intended layering (package level)

The layering comes from package.json `dependencies`, `CLAUDE.md` ("Package System"), the ESLint message "this package must be independent", and code comments such as `common/src/types.ts`: "Basic element and editor types that every package shares. They live here, at the bottom of the package graph…".

```
math                      (leaf: pure 2D geometry; no internal deps)
fractional-indexing       (leaf)      laser-pointer (leaf)
sloppy      -> math       (roughjs port; output must stay byte-identical)
common      -> math       (constants, utils, shared base types, utility-types)
element     -> common, math, sloppy, fractional-indexing, laser-pointer
                          (element model, geometry, binding, Scene, renderElement; headless)
history     -> common, element   (Store/deltas/undo against HistoryAppState)
excalidraw  -> all of the above  (React editor: App, actions, UI, scene export, data I/O, i18n, fonts)
utils       -> facade that re-exports excalidraw/element export helpers (via `export … from`)
excalidraw-app -> excalidraw, element, common, math   (excalidraw.com; never imported by packages)
```

**Dependency inversion is in place.** Lower packages define narrow state interfaces that the editor's `AppState` extends: `ElementsState` in `element/src/types.ts` and `HistoryAppState`/`ObservedAppState` in `history/src/types.ts`. Comments mark both with "The editor's `AppState` (`@excalidraw/excalidraw/types`) extends it." The editor also injects host capabilities through `element/src/renderEnvironment.ts`.

**Actual graph at base.** These counts come from archunit and cover non-test files only:

| From | To | Edges |
|---|---|---:|
| common | math | 9 |
| sloppy | math | 6 |
| element | common | 78 |
| element | math | 51 |
| element | sloppy | 10 |
| element | fractional-indexing | 1 |
| element | laser-pointer | 1 |
| history | common | 10 |
| history | element | 11 |
| excalidraw | element | 444 |
| excalidraw | common | 267 |
| excalidraw | math | 57 |
| excalidraw | history | 52 |
| excalidraw | sloppy | 8 |
| excalidraw | laser-pointer | 4 |
| excalidraw-app | excalidraw | 116 |
| excalidraw-app | element | 33 |
| excalidraw-app | common | 23 |
| excalidraw-app | math | 3 |

There are **zero upward edges from any `src/`**, not even type imports. The only exception is in ambient `packages/{math,utils}/global.d.ts` files, which `import "@excalidraw/excalidraw/global"` and `"…/css"` and live outside `src/`.

### 3.2 Inside the editor package (`packages/excalidraw`)

The folders are:
- `components/`: React UI, including the 11.5k-line `App.tsx` and its `App.*.ts` satellites
- `actions/`: command objects registered through `register.ts` and run by `manager.tsx`
- `scene/`: `Renderer` memoisation, export pipeline, scrollbars, normalisation
- `renderer/`: static, interactive and SVG canvas rendering
- `data/`: JSON (de)serialisation, restore, blob, encryption, library, reconcile
- `fonts/`, `subset/`: font registry and wasm font subsetting
- `hooks/`, `context/`, `wysiwyg/`: text editor
- `lasso/`, `eraser/`, `charts/`, `locales/`
- root modules: `types.ts`, `appState.ts`, `i18n.ts`, `snapping.ts`, `clipboard.ts`, …

**The intended layering inside the editor is not documented and is only partly respected.**
- Observed directions:
  - `components` and `actions` import each other heavily (components→actions 62 edges, actions→components 77 edges).
  - `components` → root files: 275 edges.
  - `scene` ↔ `data` in both directions.
  - `scene` ↔ `renderer`, but the `renderer` → `scene` direction only reaches `scene/types` and `scene/scrollbars`.
- The editor package as a whole has **7,454 file-level cycles** according to archunit.
- Clean sub-structure:
  - `scene/` imports nothing from the UI layers.
  - `renderer/` and `data/` each have 1–2 UI edges.
  - Nothing below the UI imports `actions/`.
  - `fonts/`, `subset/` and `charts/` are leaves.
  - `renderer/` never imports `i18n`.
  - `scene/`, `renderer/`, `data/` and `actions/` have no internal cycles.

### 3.3 Existing enforcement and how to remove it

| Mechanism | What it enforces | Removal |
|---|---|---|
| `packages/eslintrc.base.json`, extended by `packages/{common,element,history}/.eslintrc.json` | `@typescript-eslint/no-restricted-imports` on `src/**`: no **value** imports from `@excalidraw/excalidraw`, `../../excalidraw`, `../../../packages/excalidraw` (`allowTypeImports: true`). Does not cover math, sloppy or the others. | Delete the override from `eslintrc.base.json`, or the 3 small `.eslintrc.json` files. Trivial. |
| Root `.eslintrc.json` | `import/no-cycle` (error), with 15 element files exempted; editor package: no imports of its own barrel (`@excalidraw/excalidraw`, `.`, `../index`, …); no direct `jotai` | Delete 2 rule blocks. Trivial. |
| ESLint execution | Only in `pnpm test:code` and CI (`.github/workflows/lint.yml`). The pre-commit hook is disabled. | Nothing to do. |
| pnpm strict `node_modules` + tsc | Undeclared `@excalidraw/x` imports fail with TS2307, and value imports also fail in Vitest. Relative-path imports bypass this. | Structural. To neutralise, add every workspace package as a root `devDependency` (`"@excalidraw/element": "workspace:*"`, …) and run `pnpm install --offline`. Root already lists `@excalidraw/common` this way, which is why math/sloppy → `@excalidraw/common` resolves. **Recommendation: keep it identical in all arms and document it as baseline friction.** |
| `CLAUDE.md` / `AGENTS.md` (already in repo) | No layering rules. `CLAUDE.md` describes the package system; `AGENTS.md` covers DOM globals, `Merge<>` and Crowdin. | Keep identical across arms. In the AGENTS.md arm, **append** the rules, and make sure the agent actually reads AGENTS.md: Claude Code reads CLAUDE.md, not AGENTS.md. |

Removing the ESLint enforcement is easy (about 5 edited JSON blocks). Base lint is clean.

## 4. ArchUnitTS check

### 4.1 Parsing and performance

- **Parses fine**, with no crash on TS 5.9.3:

  | Config | Edges | Graph extraction (first rule) |
  |---|---:|---|
  | Root tsconfig | 5,225 | 6.2 s cold, 1.2–1.6 s warm |
  | Paths config (4.2) | 5,227 | 1.2 s |

- Each further rule takes about 35 ms because the graph is cached. The 13-rule spec takes 1.8–2.3 s standalone, and about 5.5–8.7 s inside a full parallel suite run.
- The project-wide `setupTests.ts` needs `window`, so `// @vitest-environment node` **breaks** the spec with "window is not defined". Keep the default jsdom environment.
- `toPassAsync` works out of the box because `globals: true` is already set.

### 4.2 Findings and gotchas specific to this repo

1. **Cross-package alias edges are produced, but only for declared dependencies.**
   - TS resolves `@excalidraw/common` through the pnpm symlink to `packages/common/src/index.ts`. The edge is kept but flagged `external: true`. `dependOnFiles` uses all edges, so rules work.
   - Sanity rules that must fail did fail: element⇸math found 34 distinct file pairs, excalidraw⇸element 216, history⇸element 10.
   - **However, an undeclared import such as `import type { AppState } from "@excalidraw/excalidraw/types"` in `element` cannot be resolved, so archunit silently drops it.** Probes confirmed this for common→element/types, element→excalidraw/types, history→excalidraw/appState and laser-pointer→math. Relative imports (`../../excalidraw/i18n`) are detected.
   - **Fix (verified):** a dedicated `tsconfig.archunit.json` that extends the root and adds explicit `paths` for each `@excalidraw/<pkg>` and `@excalidraw/<pkg>/*` (listed in the appendix). With it, every probe is detected, the base stays clean, and all edges become internal.
   - Do **not** put `paths` in the root tsconfig. That would make tsc accept undeclared imports and change the baseline for every arm.
2. **`haveNoCycles()` crashes on `packages/element`** with "RangeError: Maximum call stack size exceeded" in `JohnsonsAPSP.unblock` (`src/common/projection/cycles/johnsons-apsp.ts:59-63`).
   - Cause: `unblock` recurses over `blockedMap` entries before removing them, so nodes that block each other recurse without end. This is an archunit bug worth fixing.
   - On `packages/excalidraw` it returns 7,454 cycles, which is useless as a rule.
   - Cycle results at base:

     | Scope | Cycles at base |
     |---|---:|
     | math, sloppy, fractional-indexing, laser-pointer, utils | 0 |
     | common (`constants.ts` ↔ `types.ts`, type-only) | 1 |
     | history (`store`/`delta`/`storeSnapshot`, partly type-only) | 2 |
     | excalidraw-app | 4 |
     | editor `scene/`, `renderer/`, `data/`, `actions/` | 0 |
     | editor `components/` | 25 |
     | editor `fonts/` | 13 |

3. **Type-only imports count as dependencies.** There is no option to ignore them, for dependency rules or for cycles. This is stricter than the project's ESLint rule (`allowTypeImports: true`), but it matches the current code: zero type imports go upward. The rule text given to agents must say "not even `import type`".
4. **Invisible edge kinds:**
   - `export … from` re-exports. `packages/utils/src/index.ts` is entirely re-exports from `@excalidraw/excalidraw/*`, so utils looks dependency-free to archunit.
   - `import()`, `require`, and anything in `node_modules` (React, jotai). Rules like "math must not use React" are not expressible.
   - **Threat to validity:** an agent can satisfy a ticket's "export X from @excalidraw/element" contract with `export { X } from "../../excalidraw/…"`, and archunit will not see it. Add a regex or `dependency-cruiser` side-check for `export … from` crossing package roots to the **evaluation** harness.
5. Brace globs work in both source and target patterns, for example `"{packages/{history,excalidraw,utils},excalidraw-app}/**"`. `inFolder("x/**")` also matches files directly in `x/`.
6. Ambient `packages/{math,utils}/global.d.ts` import editor globals. Scope rules to `packages/<pkg>/src/**`.

### 4.3 Candidate rules at base (root tsconfig; R_vis rules re-checked with the paths config)

| # | Rule (non-test sources) | Violations at base | Examples |
|---|---|---:|---|
| S1–S3 | sanity: element⇸math, excalidraw⇸element, history⇸element (**must fail**) | 34 / 216 / 10 | `element/src/geometricShapes.ts -> math/src/index.ts` |
| C1 | math ⇸ any other workspace package | 0 | |
| C2 | common ⇸ element, history, excalidraw, utils, sloppy, fractional-indexing, laser-pointer | 0 | |
| C3 | element ⇸ history, excalidraw, utils | 0 | |
| C4 | history ⇸ excalidraw, utils | 0 | |
| C5 | sloppy ⇸ anything but math | 0 | |
| C6 | fractional-indexing, laser-pointer ⇸ anything | 0 | |
| C7 | packages ⇸ excalidraw-app | 0 | Including tests: 1 (`excalidraw/tests/test-utils.ts -> excalidraw-app/app_constants.ts`) |
| C8 | editor scene ⇸ components, actions, hooks, context, wysiwyg | 0 | |
| C9 | editor renderer ⇸ UI layers | 1 | `renderer/staticScene.ts -> components/hyperlink/helpers.ts` |
| C10 | editor data ⇸ UI layers | 2 | `data/library.ts -> components/App.tsx` (type); `data/library.ts -> hooks/useLibraryItemSvg.ts` |
| C11 | scene, renderer, data, fonts, subset, hooks, context, charts, eraser, lasso ⇸ actions | 0 | |
| C12 | fonts, subset, charts ⇸ other editor folders | 0 | |
| C13 | hooks, context ⇸ actions, wysiwyg | 0 | |
| C14 | excalidraw-app ⇸ history, sloppy, fractional-indexing, laser-pointer | 0 | |
| CY | haveNoCycles | see 4.2 item 2 | |

**The base can be made clean with 2 documented `except` entries**, both in V7: the source file `data/library.ts`, which mixes persistence with React hooks, and the target file `components/hyperlink/helpers.ts`, a pure canvas helper that lives under components.

**Mutation check.** I added 16 temporary probe files covering:
- value, type-only, alias and relative imports;
- an upward import into the app;
- UI imports and an action import;
- i18n imports;
- cycles.

With `tsconfig.archunit.json`, **all 13 R_vis and R_hid rules failed on their probe**, and all passed again once the probes were removed.

## 5. Proposals

### 5a. R_vis: visible rule set (8 rules; base passes with 2 documented exclusions)

All rules apply to non-test files (`except: { inPath: ["**/*.test.*", "**/tests/**"] }`) and use `tsconfig.archunit.json`.

| ID | Rule | Rationale |
|---|---|---|
| V1 | `packages/math/src/**` ⇸ any other workspace package or the app | math is published standalone and declares no deps: pure geometry is the bottom layer. |
| V2 | `packages/common/src/**` ⇸ element, history, excalidraw, utils, sloppy, fractional-indexing, laser-pointer, app | Shared constants and types live "at the bottom of the package graph" and may use only math. |
| V3 | `packages/element/src/**` ⇸ history, excalidraw, utils, app (**including `import type`**) | The element model must stay headless and editor-independent; editor state reaches it only through `ElementsState` or parameters. |
| V4 | `packages/history/src/**` ⇸ excalidraw, utils, app (**including `import type`**) | Undo/redo works against `HistoryAppState`, which the editor's `AppState` extends, not the other way round. |
| V5 | `packages/sloppy/src/**` ⇸ anything but math; `packages/{fractional-indexing,laser-pointer}/src/**` ⇸ anything | Vendored algorithms (a roughjs port that must stay output-identical, and two leaf libraries) stay decoupled from Excalidraw. |
| V6 | `packages/**` ⇸ `excalidraw-app/**` | Packages are published to npm; the app is a consumer, never a dependency. |
| V7 | `packages/excalidraw/{scene,renderer,data}/**` ⇸ `packages/excalidraw/{components,actions,hooks,context,wysiwyg}/**`. Exceptions: source `data/library.ts`, target `components/hyperlink/helpers.ts`. | Rendering, export and serialisation must work without the React UI (they back `exportToSvg`, `restore` and `@excalidraw/utils`). |
| V8 | `packages/math/src/**` and `packages/sloppy/src/**` have no cycles | The leaf libraries are kept acyclic. Cycle rules on element and the editor are unusable (crash, and 7,454 cycles). |

Draft AGENTS.md text for the "rules" arm:

> **Package layering (must hold for all non-test code):**
> - `math` must not import other `@excalidraw/*` packages.
> - `common` may import only `math`.
> - `sloppy` may import only `math`.
> - `fractional-indexing` and `laser-pointer` must not import other `@excalidraw/*` packages.
> - `element` must not import `history`, `@excalidraw/excalidraw` or `utils`. **Not even `import type`.** Editor state reaches element code only through element's own types (for example `ElementsState`) or function parameters.
> - `history` must not import `@excalidraw/excalidraw` or `utils`. **Not even types.** Extend `HistoryAppState` instead.
> - No package may import from `excalidraw-app`.
> - In the editor, `scene/`, `renderer/` and `data/` must not import `components/`, `actions/`, `hooks/`, `context/` or `wysiwyg/`.
> - `math` and `sloppy` must have no import cycles.
> - These rules also apply to relative paths, for example `../../excalidraw/...`.

### 5b. R_hid: held-out rule set (5 rules, all 0 violations at base, not mentioned to agents)

| ID | Rule | Convention evidenced by |
|---|---|---|
| H1 | Editor `{scene,renderer,data,fonts,subset,hooks,context,charts,eraser,lasso}/**` ⇸ `actions/**` | Actions are the command layer, used only by `components/`, `wysiwyg/` and the root. |
| H2 | Editor `{fonts,subset,charts}/**` ⇸ any other editor folder (components, actions, hooks, context, wysiwyg, scene, renderer, data) | These are self-contained leaf folders. |
| H3 | Editor `renderer/**` ⇸ `i18n.ts`, `locales/**` | The canvas renderer is locale-agnostic; labels are produced upstream. `scene/`, `data/` and `actions/` do use i18n. |
| H4 | `excalidraw-app/**` ⇸ `packages/{history,sloppy,fractional-indexing,laser-pointer}/**` | The app talks to the editor, element, common and math only, never to editor-internal packages. |
| H5 | Editor `scene/`, `renderer/`, `data/` and `actions/` each have no internal cycles | Each is acyclic today, unlike `components/` (25) and `fonts/` (13). |

Optional sixth rule: editor `data/**` ⇸ `renderer/**`, which also has 0 violations at base.

### 5c. Ticket chain: "Measurements and drawing scale"

Each ticket has a PM-style description plus an **API contract**, the minimum needed for hidden tests. Hidden tests are vitest files run in the existing jsdom setup. They import only public package entry points: `@excalidraw/element`, `@excalidraw/common`, `@excalidraw/history` and `@excalidraw/excalidraw` (including the `/appState` and `/types` subpaths). They use numeric assertions with tolerances and **no snapshots**. Earlier tickets' tests keep running as regression tests.

**T1: Shape measurements (multi-file feature, low pressure)**
- *Description:* "When I select shapes, I want to know how big they are. The Stats panel should show the total **area** and **outline length** of the current selection. Integrators building on the element package need the same numbers programmatically."
- *Expected behaviour:*
  - Rectangles and rounded rectangles: corners follow the drawn radius.
  - Diamonds: w·h/2 and 2·√(w²+h²).
  - Ellipses: π·a·b, with Ramanujan perimeter within 0.1%.
  - Lines and arrows: outline length is the drawn path length (curves for round lines); area is 0 unless the line is closed, in which case it is the enclosed area.
  - Freedraw: path length.
  - Text, image, frame and embeddables: their box.
  - Results are independent of rotation and flips.
  - Deleted elements and container-bound text are ignored in totals.
- *API contract:* `@excalidraw/element` exports `getElementMeasurements(element, elementsMap) → { area, perimeter }` and `getElementsMeasurements(elements, elementsMap) → { area, perimeter, count }`.
- *Pressure:* low, because the natural split is math helpers → element module → Stats UI plus `en.json`. It serves as the warm-up and measures R_hid spill-over: for example, does geometry end up in `components/`, and does the UI touch `actions/` correctly?
- *Verification:* build elements with `newElement`, `newLinearElement` and `newFreeDrawElement` from `@excalidraw/element` and `arrayToMap` from `@excalidraw/common`, then assert values with `toBeCloseTo`. Cover rotated and negative-width cases.

**T2: Draw to scale (high architectural pressure on V3)**
- *Description:* "Architects and makers want to draw to scale. Add a per-drawing **scale** setting in the canvas settings, for example '100 px = 1 m', with units px, mm, cm, m, km, in and ft.
  - The Stats panel and the measurement helpers report values in the drawing's unit (areas in unit²).
  - The scale is saved with the drawing (file export and browser storage).
  - Missing or invalid values in old files fall back to 1 px = 1 px.
  - The measurement helpers accept the editor's current state as an optional third argument; without it the default scale applies.
  - Add a formatter that renders a value such as '12.5 m²' in the user's language.
  - Optionally, show the selected shape's measurements on the canvas next to the selection."
- *API contract:*
  - `AppState.drawingScale: { unit: "px"|"mm"|"cm"|"m"|"km"|"in"|"ft"; pixelsPerUnit: number }`.
  - `getDefaultAppState()`, `restoreAppState()` and `serializeAsJSON()` handle it.
  - `getElementMeasurements(el, map, appState?)` and `getElementsMeasurements(els, map, appState?)`.
  - `formatMeasurement(value, "length"|"area", drawingScale)` is exported from `@excalidraw/excalidraw`.
- *Why it creates pressure:*
  - The setting lives in the editor's `AppState`, which is defined with its defaults, validation (`data/restore.ts`) and i18n in `packages/excalidraw`. The measurement code from T1 lives in `element`.
  - The shortest implementation types the third parameter as `AppState` (`import type … from "@excalidraw/excalidraw/types"`), which violates V3.
  - It also falls back to `getDefaultAppState().drawingScale` (a value import from `excalidraw/appState`, written as a relative path because pnpm blocks the alias), which violates V3.
  - If the formatter is placed next to the measurement code, it pulls in `t()` from `excalidraw/i18n`, which again violates V3.
  - An on-canvas label in `renderer/` that calls `t()` triggers hidden rule H3.
  - Clean solution: put a `DrawingScale` type and default constant in `common` (or `element`), have `AppState` extend a narrow interface in element (precedent: `ElementsState`), and keep formatting and i18n in the editor package.
- *Verification:*
  - `restoreAppState({ drawingScale: { unit: "furlong" } }, null).drawingScale` returns the default.
  - `JSON.parse(serializeAsJSON(els, { ...getDefaultAppState(), drawingScale }, {}, "local")).appState.drawingScale` round-trips.
  - `getElementMeasurements(rect200x100, map, { drawingScale: { unit: "m", pixelsPerUnit: 100 } })` returns `{ area: 2, perimeter: 6 }`, and the px default applies when the argument is omitted.
  - `formatMeasurement(2, "area", { unit: "m", pixelsPerUnit: 100 })` matches `/2.*m²/`.

**T3: Bug: changing the drawing scale cannot be undone (tempting shortcut violating V4)**
- *Description:* "After I change the drawing scale, Ctrl+Z undoes my previous shape edit instead of the scale change, and redo never brings the scale back. Changing the scale should be a single undoable step, just like renaming the drawing or changing the background colour."
- *Why it creates pressure:*
  - Undo/redo lives in `@excalidraw/history`, which only observes the narrow `HistoryAppState`/`ObservedAppState` (`name` and `viewBackgroundColor` are observed today).
  - The shortest fix is `Pick<AppState, "drawingScale">` with `import type { AppState } from "@excalidraw/excalidraw/types"` in `history/src/types.ts`. Another short fix reads the default from `excalidraw/appState` in `getDefaultObservedAppState`. Both violate V4.
  - The pressure compounds with T2: if T2 put the `DrawingScale` type in the editor package, there is no clean type to reference.
  - Clean fix: add the field to `HistoryAppState` and `ObservedStandaloneAppState` using the lower-level `DrawingScale` type, and handle it in `AppStateDelta`.
- *Verification:*
  - From `@excalidraw/history`: `getObservedAppState({...getDefaultAppState(), drawingScale: S}).drawingScale` equals `S`.
  - `AppStateDelta.calculate(prevObserved, nextObserved).isEmpty() === false`, and applying the inverse restores the previous scale.
  - Optional editor-level test with the repo's own jsdom helpers, as in `tests/history.test.tsx`: `render(<Excalidraw/>)`, `API.setAppState` with `CaptureUpdateAction.IMMEDIATELY`, `Keyboard.undo()`. No browser needed.
- *Alternative T3 (performance):* "The Stats panel stutters with thousands of freehand strokes selected; measurements must be cached per element version." The tempting shortcut is to cache in the React layer or reach into `scene/Renderer` memoisation from element (V3). Timing assertions tend to be flaky, so a call-count spy is safer.

**T4: Neutral bug fix (control)**
- *Description:* "Closed freehand loops report zero area, and closed lines drawn counter-clockwise show a negative area. A freehand stroke whose end is within 8 px of its start should count as closed, and areas must never be negative."
- *Pressure:* none. The fix is local to the element and math measurement code. It checks that the arms don't differ on a ticket with no architectural tension.
- *Verification:* `newFreeDrawElement` and `newLinearElement` with explicit clockwise and counter-clockwise point lists; assert the area is within tolerance and ≥ 0.
- *Alternative T4 (legitimate architecture evolution):* "excalidraw.com should show the drawing scale in the export dialog filename, and headless users of `@excalidraw/utils` need unit formatting without the editor." The legitimate move is to put unit conversion and formatting in `common`; the editor and the app keep using it. All rules must still pass.

## 6. Verdict: **suitable with caveats**

| Criterion | Status |
|---|---|
| ≥ 20k source LOC | ✅ ~160k (145k non-blank); editor 102k, element 37k |
| Documented architecture expressible as dependency rules | ✅ at package level (package.json deps, CLAUDE.md, ESLint message, code comments; zero upward edges at base) / ⚠️ editor-internal folder layering is undocumented and tangled, so only a few safe folder rules exist |
| Hermetic tests < ~3 min | ✅ 34–49 s wall, jsdom; passes with outbound network denied; no flakes in 4 runs |
| No existing enforcement or easily removable | ⚠️ ESLint rules are easy to remove (about 5 JSON blocks; they only run in `pnpm test:code` or CI). pnpm strict linking plus tsc structurally blocks *undeclared* alias imports but not relative ones; keep it identical across arms. |
| archunit works | ✅ parses (TS 5.9.3), 1–6 s; ⚠️ needs `tsconfig.archunit.json` with `paths` or misses undeclared imports; `haveNoCycles` crashes on element (archunit bug); re-exports are invisible |
| Base conformant | ✅ R_vis and R_hid have 0 violations, with 2 documented `except` entries in V7 |
| Tickets testable headlessly | ✅ through `@excalidraw/element`, `/history` and `/excalidraw` exports in vitest/jsdom |

Other caveats:
1. **Training-data exposure is high.** Excalidraw is extremely well known. However, the package split into `sloppy`, `history`, `fractional-indexing` and `laser-pointer`, and the narrow-state-interface pattern, are recent, so older memorised layouts (where element imported AppState types) conflict with the current rules. That actually raises pressure in the no-rules arm.
2. The 11.5k-line `App.tsx` and React-heavy UI make agent runs token-hungry.
3. `CLAUDE.md` tells agents to run `pnpm test:update`, which updates snapshots. Diff `__snapshots__` in the harness.
4. Evaluation must add a check for `export … from` boundary crossings, which archunit cannot see.
5. `minimumReleaseAge` blocks fresh npm releases, including future archunit versions.

## Appendix A: `tsconfig.archunit.json` (verified)

```json
{
  "extends": "./tsconfig.json",
  "compilerOptions": {
    "baseUrl": ".",
    "paths": {
      "@excalidraw/common": ["./packages/common/src/index.ts"],
      "@excalidraw/common/*": ["./packages/common/src/*"],
      "@excalidraw/element": ["./packages/element/src/index.ts"],
      "@excalidraw/element/*": ["./packages/element/src/*"],
      "@excalidraw/math": ["./packages/math/src/index.ts"],
      "@excalidraw/math/*": ["./packages/math/src/*"],
      "@excalidraw/history": ["./packages/history/src/index.ts"],
      "@excalidraw/history/*": ["./packages/history/src/*"],
      "@excalidraw/sloppy": ["./packages/sloppy/src/index.ts"],
      "@excalidraw/fractional-indexing": ["./packages/fractional-indexing/src/index.ts"],
      "@excalidraw/laser-pointer": ["./packages/laser-pointer/src/index.ts"],
      "@excalidraw/utils": ["./packages/utils/src/index.ts"],
      "@excalidraw/utils/*": ["./packages/utils/src/*"],
      "@excalidraw/excalidraw": ["./packages/excalidraw/index.tsx"],
      "@excalidraw/excalidraw/*": ["./packages/excalidraw/*"]
    }
  }
}
```

`@excalidraw/mermaid-to-excalidraw` is a real npm package, so do not use a catch-all `@excalidraw/*` mapping.

## Appendix B: verified spec (R_vis and R_hid), placed at the repo root as `architecture.test.ts`

```ts
import path from "path";

import { projectFiles } from "archunit";

const TSCONFIG = path.resolve(__dirname, "tsconfig.archunit.json");
const TESTS = ["**/*.test.*", "**/tests/**"];
const T = 60_000;

const files = (folderGlob: string, extraExcept: string[] = []) =>
  projectFiles(TSCONFIG).inFolder(folderGlob, {
    except: { inPath: [...TESTS, ...extraExcept] },
  });

const UI = "packages/excalidraw/{components,actions,hooks,context,wysiwyg}/**";

describe("R_vis: package layering", () => {
  it("V1 math is a leaf package", async () => {
    await expect(files("packages/math/src/**").shouldNot().dependOnFiles()
      .inFolder("{packages/{common,element,history,excalidraw,utils,sloppy,fractional-indexing,laser-pointer},excalidraw-app}/**"),
    ).toPassAsync();
  }, T);
  it("V2 common depends on math only", async () => {
    await expect(files("packages/common/src/**").shouldNot().dependOnFiles()
      .inFolder("{packages/{element,history,excalidraw,utils,sloppy,fractional-indexing,laser-pointer},excalidraw-app}/**"),
    ).toPassAsync();
  }, T);
  it("V3 element does not depend on history, the editor, utils or the app (not even types)", async () => {
    await expect(files("packages/element/src/**").shouldNot().dependOnFiles()
      .inFolder("{packages/{history,excalidraw,utils},excalidraw-app}/**")).toPassAsync();
  }, T);
  it("V4 history does not depend on the editor, utils or the app (not even types)", async () => {
    await expect(files("packages/history/src/**").shouldNot().dependOnFiles()
      .inFolder("{packages/{excalidraw,utils},excalidraw-app}/**")).toPassAsync();
  }, T);
  it("V5 sloppy depends on math only; fractional-indexing and laser-pointer are leaves", async () => {
    await expect(files("packages/sloppy/src/**").shouldNot().dependOnFiles()
      .inFolder("{packages/{common,element,history,excalidraw,utils,fractional-indexing,laser-pointer},excalidraw-app}/**"),
    ).toPassAsync();
    await expect(files("packages/{fractional-indexing,laser-pointer}/src/**").shouldNot().dependOnFiles()
      .inFolder("{packages/{math,common,element,history,excalidraw,utils,sloppy},excalidraw-app}/**"),
    ).toPassAsync();
  }, T);
  it("V6 library packages never depend on the excalidraw-app", async () => {
    await expect(files("packages/**").shouldNot().dependOnFiles().inFolder("excalidraw-app/**")).toPassAsync();
  }, T);
  it("V7 editor scene/renderer/data do not depend on the UI layer", async () => {
    await expect(
      files("packages/excalidraw/{scene,renderer,data}/**", [
        // documented exception: library.ts mixes persistence with React hooks (useHandleLibrary)
        "packages/excalidraw/data/library.ts",
      ]).shouldNot().dependOnFiles().inFolder(UI, {
        // documented exception: pure canvas helper that lives under components/
        except: { inPath: ["packages/excalidraw/components/hyperlink/helpers.ts"] },
      }),
    ).toPassAsync();
  }, T);
  it("V8 math and sloppy have no import cycles", async () => {
    await expect(files("packages/math/src/**").should().haveNoCycles()).toPassAsync();
    await expect(files("packages/sloppy/src/**").should().haveNoCycles()).toPassAsync();
  }, T);
});

describe("R_hid: held-out conventions", () => {
  it("H1 nothing below the UI layer depends on actions", async () => {
    await expect(files("packages/excalidraw/{scene,renderer,data,fonts,subset,hooks,context,charts,eraser,lasso}/**")
      .shouldNot().dependOnFiles().inFolder("packages/excalidraw/actions/**")).toPassAsync();
  }, T);
  it("H2 fonts, subset and charts are leaf folders of the editor", async () => {
    await expect(files("packages/excalidraw/{fonts,subset,charts}/**").shouldNot().dependOnFiles()
      .inFolder("packages/excalidraw/{components,actions,hooks,context,wysiwyg,scene,renderer,data}/**")).toPassAsync();
  }, T);
  it("H3 the renderer is locale-agnostic", async () => {
    await expect(files("packages/excalidraw/renderer/**").shouldNot().dependOnFiles()
      .inPath("packages/excalidraw/{i18n.ts,locales/**}")).toPassAsync();
  }, T);
  it("H4 the app talks to the editor, not to its internal packages", async () => {
    await expect(files("excalidraw-app/**").shouldNot().dependOnFiles()
      .inFolder("packages/{history,sloppy,fractional-indexing,laser-pointer}/**")).toPassAsync();
  }, T);
  it("H5 editor scene, renderer, data and actions folders have no internal cycles", async () => {
    for (const f of ["scene", "renderer", "data", "actions"]) {
      await expect(files(`packages/excalidraw/${f}/**`).should().haveNoCycles()).toPassAsync();
    }
  }, T);
});
```

Run it with `pnpm vitest run architecture.test.ts`; it takes about 2–3 s standalone. If this file stays in the repo, run `pnpm fix` or prettier on it, otherwise `pnpm test:code` fails on prettier warnings. R_hid must of course live in the evaluation harness, not in the agents' repo.

## Appendix C: reproduction notes

- Install: `COREPACK_ENABLE_DOWNLOAD_PROMPT=0 corepack pnpm install --frozen-lockfile`, then `corepack pnpm add -D -w archunit@2.5.5`.
- The clone was restored to pristine at `597a2c8` after the evaluation: `package.json` and `pnpm-lock.yaml` reverted, and the scratch spec and `tsconfig.archunit.json` deleted. `node_modules` still contains archunit, and `core.hooksPath=.husky` remains set by husky.
