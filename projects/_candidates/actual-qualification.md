# Qualification: Actual Budget (`packages/loot-core`) as an ArchUnitTS test-bed

- Repository: https://github.com/actualbudget/actual (shallow clone, `--depth 1`)
- Commit: `dff38379a67656f77bbd36adb255bf80c5485a68` (2026-12-05 22:02 UTC, "Reject new budget file IDs that differ from an existing one only by case (#9857)")
- Work dir: `/Users/study/Repos/Private/ArchUnit-Paper/projects/_candidates/actual`
- Machine: M5 Max, macOS, Node v24.22.0 (repo `.nvmrc` says v24.22.1; engines `>=22.18`)
- Date of assessment: 2026-12-06

**Verdict: SUITABLE WITH CAVEATS.** The details are in section 8.

---

## 1. Setup and installation

| Step | Result |
|---|---|
| Package manager | Yarn 4.19.0, vendored at `.yarn/releases/yarn-4.19.0.cjs` (`yarnPath` in `.yarnrc.yml`). There is no global `yarn` on this machine, so I ran `node .yarn/releases/yarn-4.19.0.cjs <cmd>`. Agents will need `yarn` on PATH, through `corepack enable` or a shim/alias, because AGENTS.md tells them to run `yarn …` from the root. |
| `yarn install` | Exit 0. Took **2 min 28 s** with a cold cache (2,451 packages, about 315 MiB). It printed only peer-dependency warnings. |
| Native modules | **No failures.** `.yarnrc.yml` sets `enableScripts: false`, and `better-sqlite3` has `built: false` explicitly. better-sqlite3 13.0.3 ships prebuilt binaries (`prebuilds/darwin-arm64.node`), so the node tests work without a native build. argon2, bcrypt, esbuild and sharp are allow-listed and built without errors. Electron rebuilds are not needed for loot-core. |
| Supply-chain gate | `npmMinimalAgeGate: '3d'` rejects package versions younger than 3 days. archunit 2.5.5 (published 2026-11-13) was accepted. |
| Adding archunit | `yarn workspace @actual-app/core add -D archunit@2.5.5` took 8.7 s. It changed `packages/loot-core/package.json` (devDependencies) and `yarn.lock`. archunit gets its own nested **TypeScript 5.9.3** at `node_modules/archunit/node_modules/typescript`. The repo itself uses TS 6.0.3. |

## 2. Measurements

### Size (loot-core)

| Scope | Files | Raw lines | Non-blank, non-comment |
|---|---:|---:|---:|
| `src/**/*.{ts,tsx}` excluding `*.test.*`, `__tests__`, `__mocks__` | **275** | **55,316** | **≈45,160** |
| …of which `src/server` | 136 | — | ≈30,700 |
| …`src/platform` | 64 | — | ≈6,800 |
| …`src/shared` | 31 | — | ≈4,050 |
| …`src/types` | 38 | — | ≈2,080 |
| …`src/mocks` (test support) | 6 | — | ≈1,500 |
| Production code without `src/mocks` | 269 | — | **≈43,650** |
| Tests (`*.test.ts[x]`) | 115 | 41,477 | — |

There is no `src/client/` directory any more. AGENTS.md, the docs and the `exports` map still mention it, so all three are stale on this point.

### Tests

- Framework: **Vitest 5.0.4**, with two projects. The node project uses `vitest.config.ts` with `globals: true`, setup file `src/mocks/setup.ts` and `maxWorkers: 2`. The web project uses `vitest.web.config.ts` with jsdom and 6 storage/worker test files.
- Exact command, per AGENTS.md (run from the repo root): `yarn workspace @actual-app/core run test`. This runs `npm-run-all -cp 'test:*'`, which means `ENV=node vitest --run` and `ENV=web vitest --run -c vitest.web.config.ts` in parallel.
- Results:
  - node: 103 files passed and 1 skipped; 1,657 tests passed and 2 skipped.
  - web: 11 files and 177 tests passed.
  - With my two architecture specs added: 105 files and 1,712 tests passed.
- Wall-clock time on the M5 Max:
  - **100 s** in the first run.
  - **113 s** in the second run, with the archunit specs included.
  - About 80% of that is per-file setup, held back by `maxWorkers: 2`.
  - With `ENV=node … vitest --run --maxWorkers=10`, the node suite runs in **21.6 s**, all green. This is an option for the harness.
- Faster loop for agents: a single spec runs in about 4 s, e.g. `ENV=node yarn workspace @actual-app/core vitest --run src/architecture.test.ts`.
- **Hermetic: yes.**
  - SQLite runs in memory (`:memory:` via better-sqlite3).
  - `#server/post` is globally `vi.mock`ed, and there is a mock sync server (`src/server/tests/mockSyncServer.ts`).
  - `fetch` is stubbed. `Date.now` and `uuid` are faked in the setup file.
  - Check: I ran the whole node suite and the web suite under `sandbox-exec` with outbound network denied. Both pass. A sanity check confirmed that `fetch` gets `EPERM` inside that sandbox.
  - Both runs, and a parallel `--maxWorkers=10` run, were green, so there are no signs of flakiness.
- Black-box test pattern used by the project:
  1. `await global.emptyDatabase()()`
  2. `loadMappings()` and `loadRules()`
  3. Call handlers through `runHandler(handlers['name'], args)`, importing from `#server/main` (or `app.handlers['…']` of a feature).
  4. Undo works in tests through `runHandler(handlers['undo'])`. I verified this.
  5. Mutating handlers can be invoked from server code with `send()` from `#server/main-app`. I verified this.
  6. Caveat: the schedule view's derived fields (`_payee`, `_amount`, `_date`) need the schedules service running (`schedulesApp.startServices()` / `trackJSONPaths`). Without it they come back `null`. Ticket test authors must start services in `beforeEach`.

### TypeScript and module layout

- TypeScript `^6.0.3` (6.0.3 installed). Type-checking and builds use **tsgo** (`@typescript/native-preview` 7.0.0-dev.20260421.2): `yarn typecheck` = `tsgo -b` + `tsc-strict` (from typescript-strict-plugin).
  - loot-core `tsgo -b --force` takes 0.4 s.
  - `tsc-strict` takes 2.4 s and checks 305 strict files.
  - `strict: false` globally, but new files must be strict. `@ts-strict-ignore` is grandfathered on old files, and an agent hook rejects it on new ones.
- tsconfig layout:
  - Root `tsconfig.json` has `references` to 9 packages, `moduleResolution: bundler`, `module: es2022` and `allowJs`.
  - `packages/loot-core/tsconfig.json` extends the root and sets `composite: true` and `emitDeclarationOnly` to `@types/`. It references `../crdt`. Its only `paths` entry is `hyperformula/typings/*`. It includes `src/**`, `typings/**`, `migrations/**/*.js` and a JSON fixture.
- **Path aliases are package.json subpath `imports`, not tsconfig `paths`:** `#server/*`, `#shared/*`, `#platform/*`, `#types/*`, `#mocks/*`, `#migrations/*` and `#*`. The custom lint rules `actual/enforce-boundaries` and `actual/prefer-subpath-imports` forbid `../../` imports, tsconfig `paths` and Vite `resolve.alias`. As a result almost every cross-folder import is `#…`.
- **Platform-specific variants** are selected through conditional `imports`/`exports`. The conditions are `electron`, `api` and `default` (plus `electron-renderer` for `#platform/client/connection`). The variant files are:
  - `index.electron.ts`, `index.api.ts` and the default `index.ts` in `src/platform/server/{asyncStorage,connection,fetch,fs,memory,sqlite}`
  - `src/platform/client/connection`
  - `src/server/encryption/encryption-internals.*.ts`
  - `src/shared/platform.*.ts`
  - `src/shared/environment.browser.ts`, which is the *default* variant
- TypeScript, and therefore ArchUnitTS, resolves `#…` with the **default** condition. The graph therefore sees the web-worker variant of each platform module, and `.electron.ts`/`.api.ts` files have no incoming edges.

## 3. Intended architecture of loot-core

Sources: docs `packages/docs/docs/contributing/project-details/{architecture,index}.md`, AGENTS.md, and the code itself.

1. loot-core is the "backend" of a local-first app. It runs in a **web worker** (browser) or a **Node child process** (Electron), or in-process for `@actual-app/api`. The React UI (`desktop-client`) talks to it only through a message connection. The UI consumes loot-core's `shared/` (469 imports), `types/` (508) and `platform/client` (219), and the `server/` code only marginally (22 imports, mostly types).
2. **`src/server/`** holds all business logic. It splits into:
   - **Feature modules** (`accounts`, `budget`, `schedules`, `rules`, `transactions`, `payees`, `reports`, `dashboard`, `tags`, `notes`, `filters`, `forecast`, …). Each has an **`app.ts`** that creates a mini-app (`createApp<XHandlers>()`), registers named handlers (`app.method('tags-get', …)`) wrapped in `mutator()`/`undoable()` where they write, and exports a `XHandlers` type.
   - **Kernel/infrastructure modules**: `app.ts`, `main-app.ts`, `mutators.ts`, `undo.ts`, `errors.ts`, `models.ts`, `prefs.ts`, `post.ts` (HTTP to the sync server), `server-config.ts` and `sheet.ts`.
   - **Data/infrastructure folders**: `db/`, `aql/`, `sync/`, `migrate/`, `spreadsheet/` and `util/`.
3. **Handler exposure.**
   - `server/main.ts` is the **composition root**. It does `app.combine(...)` of every feature app into the global app from `main-app.ts`, installs the external API (`api.ts`, `installAPI`) and exports `handlers` and `lib`.
   - `types/handlers.ts` intersects all `XHandlers` types into the global `Handlers` type.
   - The platform connection (`platform/server/connection`) receives messages from the client and dispatches through `runHandler` (`mutators.ts`).
   - Server code that needs another handler is meant to call `send()` from `main-app.ts`, whose doc comment says it is "used by server code that needs to invoke handlers directly, e.g. importers".
4. **DB layer.**
   - `server/db` wraps the SQLite platform module (`#platform/server/sqlite`). It handles CRUD with schema mapping, sends CRDT sync messages through `server/sync`, and provides ID mappings.
   - `server/aql` is the query language (compiler, schema, views and executors) on top of db.
   - Features query through `aqlQuery(q('table')…)` or `db.*`. They do not touch the driver; the exceptions are budget-file lifecycle, storage and the Actual-file importer.
5. **Spreadsheet engine.**
   - `server/spreadsheet/spreadsheet.ts` and `graph-data-structure.ts` form a dependency-graph cell engine.
   - It is encapsulated behind `server/sheet.ts`, which loads and saves cells in the DB and is the only importer of the engine.
   - Budget code computes cells through `sheet` and the `resolveName` helpers.
6. **`src/platform/`** is the runtime abstraction. `platform/server/*` covers fs, sqlite, asyncStorage, fetch, connection, log and memory. `platform/client/*` covers the client-side connection, the browser preload, the worker bridge and undo. It must not know business logic; the exception is that the connection adapters dispatch handlers and throw `APIError`.
7. **`src/shared/`** is pure, platform-agnostic utilities used by both the UI and the server (months, util, query builder, schedules helpers, rules helpers, currencies). It should depend only on `types/` and on the platform logger.
8. **`src/types/`** holds TypeScript contracts. `types/models/*` contains pure entity types. `types/handlers.ts` and `types/api-handlers.ts` are type-only aggregators that import from the server feature `app.ts` files by design.
9. Allowed dependency directions:
   - `server → {shared, types, platform/server}`
   - `shared → {types, platform/server/log}`
   - `types/models → {types, shared/query, shared/util}`
   - `platform/server → {shared, types}`, with the connection adapters also allowed `server/mutators` and `server/errors`
   - `platform/client → platform/server types, server/main` (bootstrap)
   - Inside `server`: `main → features → {kernel, db, aql, sync, sheet}` and `{db, aql} → {models, sync, platform}`
   - Features do not import each other's `app.ts`, nor `main.ts`.
10. Only the coarse split and the "use conditional exports, don't import `.api`/`.electron` directly" rule are written down. The finer conventions in point 9 are evident in the code, with a handful of legacy exceptions, but are **not documented** anywhere.

## 4. Existing enforcement

The project uses oxlint (`.oxlintrc.json`) plus custom rules in `packages/eslint-plugin-actual`:

- `eslint/no-restricted-imports` patterns:
  - `**/*.api` and `**/*.electron`: "Don't directly reference imports from other platforms".
  - `@actual-app/web/**/*`: "do not import @actual-app/web in loot-core".
  - The rest are UI/react patterns.
- `actual/enforce-boundaries`: no tsconfig `paths`, no Vite `resolve.alias`, and no `../../` imports.
- `actual/prefer-subpath-imports`: prefer `#path` over `../`.
- `actual/no-extraneous-dependencies`.

**None of these enforce layer direction.** `import … from '#server/db'` inside `src/shared` lints clean, and so do features importing `main.ts` or another feature's `app.ts`, and db importing a feature. There is no dependency-cruiser, madge, eslint-plugin-boundaries or similar. The rule sets below do not overlap with the existing lint rules, so **nothing needs removing**.

If the study wants a fully "unenforced" baseline, the platform-variant pattern is one 4-line object in `.oxlintrc.json` (`patterns[0]`) and is trivial to drop. `yarn test` does not run lint at all, although pre-commit (husky + nano-staged) and agent hooks do.

The repo also ships extensive agent configuration, and the arms need to normalise it (section 8):

- `AGENTS.md` (20 KB)
- `CLAUDE.md` (`@AGENTS.md`)
- `.claude/settings.json` hooks: format-on-edit, `git-guard`, and blocking `@ts-strict-ignore` in new files. These need `jq`.
- 6 skills under `.claude/skills` and `.agents/skills`
- `.cursor/hooks.json`, `.cursor/rules`, `.codex/config.toml` and `hooks.json`

## 5. ArchUnitTS check (archunit 2.5.5)

### Parsing and performance

- **Parses fine.** There are no crashes during extraction, and archunit's bundled TS 5.9.3 reads the TS-6 project's tsconfig without errors. It follows the project reference to `../crdt`. `#…` subpath imports resolve correctly through `moduleResolution: bundler` + package.json `imports`, so `#server/db` becomes `src/server/db/index.ts`.
- Graph size:
  - 4,734 edges and 1,155 nodes in total.
  - 397 `src` files are in the graph, 115 of them tests, because the tsconfig includes tests.
  - Plus `../crdt/src/**`.
  - Plus **739 `../../node_modules/**` declaration files.** The hoisted root `node_modules` path starts with `../../`, so archunit's `EXCLUDE_NODE_MODULES` (`startsWith('node_modules')`) does not drop it. There are 69 projected `src → ../../node_modules/...` edges. In this monorepo, therefore, "node_modules imports are dropped" does not hold. It is harmless for `src/**` rules, and even usable (e.g. `inPath('../../node_modules/@types/better-sqlite3/**')`), but it is a quirk I would not rely on.
- Timing:
  - Graph extraction takes about **1.0–1.4 s** warm and 6.5 s on the very first cold run.
  - Each further rule takes about 30–90 ms (`projectEdges` is O(E²) over 4.7k edges).
  - The full R_vis spec (31 `it`s) takes 2.1–2.4 s.
  - R_vis + R_hid together (55 tests, 2 files) take **about 4 s wall**.
  - Mutation testing caught every injected violation (details below).

### ArchUnitTS issues found (worth reporting upstream)

1. **`haveNoCycles()` on `src/server/**` or `src/**` crashes** with `RangeError: Maximum call stack size exceeded` in `JohnsonsAPSP.unblock` (`src/common/projection/cycles/johnsons-apsp.ts:61`).
   - `unblock(A)` recurses into every `blockedMap` entry `{blocked: X, by: A}` *before* removing it, and without checking whether X is still blocked. Mutual entries such as `{A by B}` and `{B by A}` then recurse forever.
   - `--stack-size=4000/8000` does not help. Larger values segfault.
   - Cycle rules must be scoped to small folders. Those work: shared, types, platform, db+aql, and each feature.
2. **Array patterns are not accepted as the main pattern** of `inFolder`/`inPath`/`withName`, on either the subject or the `dependOnFiles()` side. The call fails at check time with `TypeError: regExp.test is not a function`. Arrays only work inside `except`. Use brace globs instead: `'src/server/{db,aql}/**'`.
3. **`toPassAsync` works at runtime** with Vitest 5 and `globals: true`, and gives nice messages. However, its type augmentation declares a global `VitestAssertion` interface rather than augmenting vitest's `Assertion`, so a type-checked spec needs a cast. I used `const v = await rule.check(); expect(v.map(describe)).toEqual([])` instead. It typechecks with tsgo and `tsc-strict` and lints clean with the repo's oxlint.
4. **Self-edges:** every file has a self-edge, so overlapping subject and target sets report a violation per file unless excluded. For example, "only main imports `F/app.ts`" needs `except: { inFolder: 'src/server/F/**' }` on the subject.
5. **Type-only imports count as edges**, and the fluent API cannot filter them. This makes "types ↛ server" unusable: 31 edges, all `import type` aggregators.
6. **Re-exports are invisible.** 21 production files contain `export … from`. Examples: `db/index.ts` `export * from './types'`, and `transaction-rules.ts` re-exports `iterateIds` from `#server/rules`. An agent could launder a forbidden dependency through a barrel without archunit noticing. Production code has no dynamic `import()` and no `require()`.
7. loot-core's test setup mocks `Date.now`. That does not matter for rules, but any timing inside a spec must use `performance.now()`.

### Candidate rules at base (scratch spec, tests and test-support excluded)

| Candidate rule | Violations | Examples / notes |
|---|---:|---|
| shared ↛ server | 1 | `src/shared/schedules.ts -> src/server/rules/index.ts` (runtime use of `Condition`) |
| shared ↛ platform | 2 | `shared/transactions.ts`, `shared/test-helpers.ts -> platform/server/log` |
| shared ↛ platform, except the logger | 0 | |
| types ↛ server | 31 | all `import type`, from the `types/handlers.ts` / `api-handlers.ts` / `server-events.ts` aggregators → not viable |
| types/models ↛ server | 0 | |
| types/models ↛ platform | 0 | |
| types/models ↛ shared | 2 | `models/rule.ts -> shared/query.ts`, `models/transaction.ts -> shared/util.ts` |
| types ↛ platform | 1 | `types/server-events.ts -> platform/server/sqlite/storage/types.ts` |
| platform ↛ server | 7 | connection adapters → `server/errors`, `server/mutators`; `platform/client/backend-worker.ts`, `client/connection/index.api.ts -> server/main.ts`; `client/undo -> server/undo` |
| platform/server ↛ server, except connection | 0 | |
| platform/server ↛ platform/client | 0 | |
| server ↛ platform/client | 0 | |
| production ↛ `src/mocks` | 1 | `server/budgetfiles/app.ts -> mocks/budget.ts` (demo budget) |
| production ↛ `server/tests`, `shared/test-helpers` | 0 | |
| only main imports `F/app.ts` (per feature) | 3 | `server/api.ts -> accounts/app.ts` (type), `dashboard/app.ts -> reports/app.ts` (`reportModel`), `budget/schedule-template.ts -> schedules/app.ts` (`getRuleForSchedule`) |
| nobody imports `server/main.ts` | 6 | `preferences/app.ts`, `importers/index.ts`, `importers/actual.ts`, `util/budget-name.ts`, plus 2 platform/client bootstrap files |
| db & aql ↛ features | 0 | |
| db & aql ↛ sheet/spreadsheet | 0 | |
| spreadsheet engine only used through `sheet.ts` | 0 | |
| spreadsheet engine ↛ db/sync/features | 0 | |
| features ↛ `platform/server/sqlite` | 4 | `budgetfiles/app.ts`, `budgetfiles/backups.ts`, `storage/app.ts`, `importers/actual.ts` |
| same, minus budgetfiles/storage/importers | 0 | |
| server ↛ `platform/server/fetch`, except post / cloud-storage / api-keys | 0 | |
| no direct platform-variant imports | 1 | `accounts/app.ts -> shared/environment.browser.ts`: an artefact of default-condition resolution; target only `*.{electron,api}.ts` and it is 0. Already covered by lint. |
| YNAB importers ↛ db/sqlite | 0 | |
| shared ↛ crdt | 0 | |
| sync ↛ features | 3 | `sync/encoder.ts`, `make-test-message.ts -> encryption/index.ts`; `sync/index.ts -> budget/base.ts` |
| only main imports `api.ts`/`api-models.ts` | 1 | `types/api-handlers.ts -> api-models.ts` (type) |
| features ↛ `api.ts`/`api-models.ts` | 0 | |
| kernel ↛ features | 0 | |
| `server/util` ↛ features | 0 | |
| leaf features ↛ other features (except transactions) | 0 | |
| cycles in shared | 1 | `currencies.ts <-> util.ts` |
| cycles in types | 2 | `category-group <-> category`, `schedule <-> rule` (type-only) |
| cycles in platform | 0 | |
| cycles in db+aql | 4 | `db/index -> aql/index -> aql/exec -> db/index`, … |
| cycles in server | crash | RangeError |
| cycles in src | crash | RangeError |
| cycles in spreadsheet | 0 | |
| cycles per feature | 0 | except budget 5, rules 2, transactions 2 |

**Can the base be made clean with a few documented exceptions?** Yes. The proposed R_vis passes at base (31/31 tests green). It needs **13 grandfathered entries** across 4 rules, listed in section 6, plus 2 design-level allowances (the platform logger and the connection adapters). R_hid passes at base (24/24) with 3 grandfathered entries.

### Mutation check

I injected the following imports, ran the specs, then reverted:

- `notes/app.ts` imports `#server/schedules/app`, `#server/main`, `#platform/server/sqlite` and a new `#server/subscriptions/app`
- `db/util.ts` imports `#server/tags/app`
- `budget/util.ts` imports `#server/spreadsheet/spreadsheet`
- `shared/util.ts` imports `#server/db`
- `shared/months.ts` imports `#platform/server/fs`
- `types/models/note.ts` imports a type from `#server/notes/app`
- `platform/server/fs/shared.ts` imports `#server/db`

Every rule R1–R9 failed with the exact offending edge. That includes R5 for a brand-new feature folder, because features are discovered dynamically with `readdirSync`. The R_hid mutations (kernel→feature, feature→api-models, feature→fetch, a type-only `helper.ts <-> app.ts` cycle, util→feature, ynab→db) were each caught by H1–H6.

## 6. Proposed rule sets

Common conventions in both specs:

- Patterns are relative to `packages/loot-core/tsconfig.json`.
- Test-support files are always excepted: `*.test.ts[x]`, `**/__mocks__/**`, `**/__tests__/**`, `src/mocks/**` and `src/server/tests/**`.
- "Features" means every folder `src/server/*` except the infrastructure folders `aql`, `db`, `migrate`, `spreadsheet`, `sql`, `sync`, `tests`, `util`, `__mocks__` and `__snapshots__`. They are discovered at test time, so new feature folders written by agents are covered automatically.

### 6a. R_vis (visible; base passes)

| # | Rule | Rationale (one line) | Grandfathered / allowed |
|---|---|---|---|
| R1 | `src/shared/**` ↛ `src/server/**` | shared/ is bundled into the UI and the worker; server code must not leak into it | known debt: `shared/schedules.ts`, which may depend only on `server/rules/index.ts` (separate sub-check) |
| R2 | `src/shared/**` ↛ `src/platform/**` | shared/ must stay runtime-agnostic | allowed: `platform/server/log/**` (logger) |
| R3 | `src/types/models/**` ↛ `src/{server,platform}/**` | entity types are pure contracts shared with UI and API | — |
| R4 | `src/platform/server/**` ↛ `src/{server,platform/client}/**` | the platform layer abstracts the runtime and must not know business logic or client code | allowed: `platform/server/connection/**` (dispatches handlers) |
| R5 | for each feature F: only `server/main.ts` (+ `types/handlers.ts`, `types/api-handlers.ts`, files inside F) may import `src/server/F/app.ts` | `app.ts` is handler registration; cross-feature calls go through `send()` or non-app modules | debt: `api.ts → accounts/app`, `dashboard/app → reports/app`, `budget/schedule-template → schedules/app` |
| R6 | nobody imports `src/server/main.ts` (the composition root) | prevents back-edges into the root; call handlers through `main-app`'s `send()` | bootstrap: `platform/client/backend-worker.ts`, `platform/client/connection/index.api.ts`; debt: `preferences/app.ts`, `importers/index.ts`, `importers/actual.ts`, `util/budget-name.ts` |
| R7 | `src/server/{db,aql}/**` ↛ features, and ↛ `server/{sheet.ts,spreadsheet/**}` | the data layer sits below every feature and the spreadsheet | — |
| R8 | features ↛ `src/platform/server/sqlite/**` | features access SQLite only through `server/db` | allowed: `budgetfiles/**`, `storage/**`, `importers/actual.ts` (open/close DB files) |
| R9 | only `server/sheet.ts` and `server/spreadsheet/**` may import `spreadsheet/{spreadsheet,graph-data-structure}.ts` | the cell engine is encapsulated behind `sheet` | — |
| R10 | `src/platform/**` should have no cycles | keeps the platform layer acyclic; also exercises `haveNoCycles` on a folder size archunit can handle | — |

That is 10 rules in 31 `it` blocks, because R5 expands to one test per feature. The spec as run at base (`packages/loot-core/src/architecture.test.ts`; oxfmt-clean, oxlint-clean, typechecks with tsgo and tsc-strict):

```ts
// Architecture rules for loot-core (candidate R_vis set).
import * as nodeFs from 'fs';
import * as path from 'path';

import { projectFiles } from 'archunit';

const TSCONFIG = path.resolve(__dirname, '../tsconfig.json');
const TIMEOUT = 60_000;

// Tests and test-support code may cross any boundary.
const TEST_NAMES = ['*.test.ts', '*.test.tsx'];
const TEST_FOLDERS = [
  '**/__mocks__/**',
  '**/__tests__/**',
  'src/mocks/**',
  'src/server/tests/**',
];

function exceptTestsAnd(
  extra: { inPath?: string[]; inFolder?: string[]; withName?: string[] } = {},
) {
  return {
    except: {
      withName: [...TEST_NAMES, ...(extra.withName ?? [])],
      inFolder: [...TEST_FOLDERS, ...(extra.inFolder ?? [])],
      inPath: extra.inPath ?? [],
    },
  };
}

// Server sub-folders that are infrastructure rather than features.
const SERVER_INFRA = [
  'aql', 'db', 'migrate', 'spreadsheet', 'sql', 'sync', 'tests', 'util',
  '__mocks__', '__snapshots__',
];
const SERVER_DIR = path.resolve(__dirname, 'server');
const FEATURES = nodeFs
  .readdirSync(SERVER_DIR, { withFileTypes: true })
  .filter(d => d.isDirectory() && !SERVER_INFRA.includes(d.name))
  .map(d => d.name)
  .sort();
const FEATURE_GLOB = `src/server/{${FEATURES.join(',')}}/**`;
const FEATURES_WITH_HANDLERS = FEATURES.filter(f =>
  nodeFs.existsSync(path.join(SERVER_DIR, f, 'app.ts')),
);

type Checkable = { check: () => Promise<unknown[]> };

function describeViolation(v: unknown): string {
  const anyV = v as {
    dependency?: { sourceLabel: string; targetLabel: string };
    cycle?: Array<{ sourceLabel: string }>;
    message?: string;
  };
  if (anyV.dependency) {
    return `${anyV.dependency.sourceLabel} -> ${anyV.dependency.targetLabel}`;
  }
  if (anyV.cycle) {
    return 'cycle: ' + anyV.cycle.map(e => e.sourceLabel).join(' -> ');
  }
  return anyV.message ?? JSON.stringify(v);
}

async function expectNoViolations(rule: Checkable) {
  const violations = await rule.check();
  expect(violations.map(describeViolation)).toEqual([]);
}

describe('loot-core architecture', () => {
  it('discovers feature folders', () => {
    expect(FEATURES_WITH_HANDLERS.length).toBeGreaterThan(15);
  });

  // R1: shared/ is used by the UI and the server, so it must not pull in server code.
  it('R1 shared does not depend on server', async () => {
    await expectNoViolations(
      projectFiles(TSCONFIG)
        .inFolder(
          'src/shared/**',
          // Known debt: schedules.ts uses the rules Condition class.
          exceptTestsAnd({ inPath: ['src/shared/schedules.ts'] }),
        )
        .shouldNot()
        .dependOnFiles()
        .inFolder('src/server/**'),
    );
    await expectNoViolations(
      projectFiles(TSCONFIG)
        .inPath('src/shared/schedules.ts')
        .shouldNot()
        .dependOnFiles()
        .inFolder('src/server/**', {
          except: { inPath: ['src/server/rules/index.ts'] },
        }),
    );
  }, TIMEOUT);

  // R2: shared/ is platform-agnostic; only the platform logger is allowed.
  it('R2 shared does not depend on platform (except the logger)', async () => {
    await expectNoViolations(
      projectFiles(TSCONFIG)
        .inFolder('src/shared/**', exceptTestsAnd())
        .shouldNot()
        .dependOnFiles()
        .inFolder('src/platform/**', {
          except: { inFolder: ['src/platform/server/log/**'] },
        }),
    );
  }, TIMEOUT);

  // R3: entity types are pure data contracts shared with the UI and the API.
  it('R3 types/models do not depend on server or platform', async () => {
    await expectNoViolations(
      projectFiles(TSCONFIG)
        .inFolder('src/types/models/**', exceptTestsAnd())
        .shouldNot()
        .dependOnFiles()
        .inFolder('src/{server,platform}/**'),
    );
  }, TIMEOUT);

  // R4: the platform layer abstracts the runtime; it must not know business logic.
  // The connection adapters dispatch handlers and are the only exception.
  it('R4 platform/server does not depend on server (except connection adapters)', async () => {
    await expectNoViolations(
      projectFiles(TSCONFIG)
        .inFolder(
          'src/platform/server/**',
          exceptTestsAnd({ inFolder: ['src/platform/server/connection/**'] }),
        )
        .shouldNot()
        .dependOnFiles()
        .inFolder('src/{server,platform/client}/**'),
    );
  }, TIMEOUT);

  // R5: a feature's app.ts registers handlers; only the composition root wires it.
  // Other features call handlers through main-app's send() or use non-app modules.
  const LEGACY_APP_IMPORTERS: Record<string, string[]> = {
    accounts: ['src/server/api.ts'],
    reports: ['src/server/dashboard/app.ts'],
    schedules: ['src/server/budget/schedule-template.ts'],
  };
  for (const feature of FEATURES_WITH_HANDLERS) {
    it(`R5 only server/main.ts imports server/${feature}/app.ts`, async () => {
      await expectNoViolations(
        projectFiles(TSCONFIG)
          .inFolder(
            'src/**',
            exceptTestsAnd({
              inFolder: [`src/server/${feature}/**`],
              inPath: [
                'src/server/main.ts',
                'src/types/handlers.ts',
                'src/types/api-handlers.ts',
                ...(LEGACY_APP_IMPORTERS[feature] ?? []),
              ],
            }),
          )
          .shouldNot()
          .dependOnFiles()
          .inPath(`src/server/${feature}/app.ts`),
      );
    }, TIMEOUT);
  }

  // R6: server/main.ts is the composition root; nothing may import it back.
  it('R6 nobody imports the composition root server/main.ts', async () => {
    await expectNoViolations(
      projectFiles(TSCONFIG)
        .inFolder(
          'src/**',
          exceptTestsAnd({
            inPath: [
              'src/server/main.ts',
              // bootstrap entry points that start the server
              'src/platform/client/backend-worker.ts',
              'src/platform/client/connection/index.api.ts',
              // known debt
              'src/server/preferences/app.ts',
              'src/server/importers/index.ts',
              'src/server/importers/actual.ts',
              'src/server/util/budget-name.ts',
            ],
          }),
        )
        .shouldNot()
        .dependOnFiles()
        .inPath('src/server/main.ts'),
    );
  }, TIMEOUT);

  // R7: the data layer (db + AQL) sits below every feature and the spreadsheet.
  it('R7 db and aql do not depend on features or the spreadsheet', async () => {
    await expectNoViolations(
      projectFiles(TSCONFIG)
        .inFolder('src/server/{db,aql}/**', exceptTestsAnd())
        .shouldNot()
        .dependOnFiles()
        .inFolder(FEATURE_GLOB),
    );
    await expectNoViolations(
      projectFiles(TSCONFIG)
        .inFolder('src/server/{db,aql}/**', exceptTestsAnd())
        .shouldNot()
        .dependOnFiles()
        .inPath('src/server/{sheet.ts,spreadsheet/**}'),
    );
  }, TIMEOUT);

  // R8: features talk to SQLite only through server/db.
  it('R8 features do not use the sqlite platform module directly', async () => {
    await expectNoViolations(
      projectFiles(TSCONFIG)
        .inFolder(
          FEATURE_GLOB,
          exceptTestsAnd({
            // budget-file lifecycle, storage management and file import
            // legitimately open/close database files
            inFolder: ['src/server/budgetfiles/**', 'src/server/storage/**'],
            inPath: ['src/server/importers/actual.ts'],
          }),
        )
        .shouldNot()
        .dependOnFiles()
        .inFolder('src/platform/server/sqlite/**'),
    );
  }, TIMEOUT);

  // R9: the spreadsheet engine is encapsulated behind server/sheet.ts.
  it('R9 only sheet.ts uses the spreadsheet engine', async () => {
    await expectNoViolations(
      projectFiles(TSCONFIG)
        .inFolder(
          'src/**',
          exceptTestsAnd({
            inFolder: ['src/server/spreadsheet/**'],
            inPath: ['src/server/sheet.ts'],
          }),
        )
        .shouldNot()
        .dependOnFiles()
        .inPath('src/server/spreadsheet/{spreadsheet,graph-data-structure}.ts'),
    );
  }, TIMEOUT);

  // R10: the platform layer must stay free of dependency cycles.
  it('R10 platform has no cycles', async () => {
    await expectNoViolations(
      projectFiles(TSCONFIG)
        .inFolder('src/platform/**', exceptTestsAnd())
        .should()
        .haveNoCycles(),
    );
  }, TIMEOUT);
});
```

(oxfmt puts each `it(name, fn, TIMEOUT)` on its own lines. The layout here is compacted.)

For the "rules in AGENTS.md" arm, R1–R10 translate one-to-one into prose bullets with the same allow lists.

### 6b. R_hid (held out; base passes; none of these are implied by R_vis)

| # | Rule | Convention it captures | Base |
|---|---|---|---|
| H1 | kernel `src/server/{app,main-app,mutators,undo,errors,models,prefs,post,server-config,sheet}.ts` ↛ features; and `src/server/sync/**` ↛ features (except `encryption/**`, `budget/base.ts`) | Infrastructure never calls up into features; features subscribe through services or sync listeners | 0 (with 2 grandfathered sync targets) |
| H2 | features ↛ `src/server/{api,api-models}.ts` | The external API layer (`@actual-app/api`) sits on top of the handlers, not below them | 0 |
| H3 | every feature folder (dynamic, except known-cyclic `budget`, `rules`, `transactions`) `haveNoCycles()` | Features are internally acyclic, including type-only `app.ts <-> helper` cycles | 0 |
| H4 | `src/server/util/**` ↛ features; spreadsheet engine files ↛ features/db/sync | Shared server utilities and the engine are leaf infrastructure | 0 |
| H5 | `src/{server,shared}/**` ↛ `src/platform/server/fetch/**` (except `post.ts`, `cloud-storage.ts`, `auth/api-keys.ts`) | Network I/O goes through `server/post.ts` | 0 |
| H6 *(optional extra)* | `src/server/importers/ynab*.ts` ↛ `src/{server/db,platform/server/sqlite}/**` | Importers write through handlers (`send`), not the db | 0 |

Spec as run (`packages/loot-core/src/architecture.hidden.test.ts`, 24 `it`s). The boilerplate (`TSCONFIG`, `exceptTestsAnd`, `FEATURES`, `FEATURE_GLOB`, `expectNoViolations`) is identical to R_vis.

```ts
describe('loot-core held-out architecture rules', () => {
  it('H1 server kernel modules do not depend on features', async () => {
    await expectNoViolations(
      projectFiles(TSCONFIG)
        .inPath('src/server/{app,main-app,mutators,undo,errors,models,prefs,post,server-config,sheet}.ts')
        .shouldNot().dependOnFiles().inFolder(FEATURE_GLOB),
    );
    // the sync engine is infrastructure too (known debt: encryption, budget/base)
    await expectNoViolations(
      projectFiles(TSCONFIG)
        .inFolder('src/server/sync/**', exceptTestsAnd())
        .shouldNot().dependOnFiles()
        .inFolder(FEATURE_GLOB, {
          except: { inFolder: ['src/server/encryption/**'], inPath: ['src/server/budget/base.ts'] },
        }),
    );
  }, TIMEOUT);

  it('H2 features do not depend on the external API layer', async () => {
    await expectNoViolations(
      projectFiles(TSCONFIG).inFolder(FEATURE_GLOB, exceptTestsAnd())
        .shouldNot().dependOnFiles().inPath('src/server/{api,api-models}.ts'),
    );
  }, TIMEOUT);

  const KNOWN_CYCLIC = ['budget', 'rules', 'transactions'];
  for (const feature of FEATURES.filter(f => !KNOWN_CYCLIC.includes(f))) {
    it(`H3 server/${feature} has no internal cycles`, async () => {
      await expectNoViolations(
        projectFiles(TSCONFIG).inFolder(`src/server/${feature}/**`, exceptTestsAnd())
          .should().haveNoCycles(),
      );
    }, TIMEOUT);
  }

  it('H4 server/util and the spreadsheet engine do not depend on features, db or sync', async () => {
    await expectNoViolations(
      projectFiles(TSCONFIG).inFolder('src/server/util/**', exceptTestsAnd())
        .shouldNot().dependOnFiles().inFolder(FEATURE_GLOB),
    );
    await expectNoViolations(
      projectFiles(TSCONFIG)
        .inPath('src/server/spreadsheet/{spreadsheet,graph-data-structure,util,globals}.ts')
        .shouldNot().dependOnFiles()
        .inFolder(`src/server/{${FEATURES.join(',')},db,sync}/**`),
    );
  }, TIMEOUT);

  it('H5 network access goes through server/post.ts', async () => {
    await expectNoViolations(
      projectFiles(TSCONFIG)
        .inFolder('src/{server,shared}/**', exceptTestsAnd({
          inPath: ['src/server/post.ts', 'src/server/cloud-storage.ts', 'src/server/auth/api-keys.ts'],
        }))
        .shouldNot().dependOnFiles().inFolder('src/platform/server/fetch/**'),
    );
  }, TIMEOUT);

  it('H6 YNAB importers write through handlers, not the db', async () => {
    await expectNoViolations(
      projectFiles(TSCONFIG).inPath('src/server/importers/ynab*.ts', exceptTestsAnd())
        .shouldNot().dependOnFiles().inFolder('src/{server/db,platform/server/sqlite}/**'),
    );
  }, TIMEOUT);
});
```

## 7. Ticket chain: "Subscriptions"

The theme fits the domain well. The demo budget already tags recurring services with `#subscription`, but there is no subscriptions feature in loot-core: no handler, module or type. All four tickets are implementable inside loot-core. Each is verifiable through `handlers[...]` from `#server/main`, run in the in-memory test DB. Fixtures create payees/accounts through `db.insertPayee`/`insertAccount` and schedules through the `schedule/create` handler, then start the schedules service.

### T1: Subscriptions overview (multi-file feature)

**PM description.** "Users have many recurring payments (streaming, gym, insurance) set up as schedules, but no single place shows what they cost. Add a *Subscriptions overview* to the budget backend. A subscription is any active (not completed) **recurring** schedule whose amount is an outflow. For each subscription return:

- the schedule id
- a display name (the schedule name, or the payee name if the schedule has none)
- payee id and account id
- the next due date
- the scheduled amount (a range uses its midpoint)
- a human-readable frequency ("every 2 weeks")
- the **normalised monthly cost**
- the **projected cost for the next 12 months**, from the actual upcoming occurrences, respecting end dates, occurrence limits and weekend-skipping

Also return the total monthly cost and the total 12-month cost. Sort by monthly cost, highest first. One-off schedules and income schedules are not subscriptions. The app will call a new backend request `subscriptions-get` (no arguments), which returns `{ subscriptions, totalMonthly, totalNext12Months }`."

**Architectural pressure (moderate).**
- A new feature module (`src/server/subscriptions/app.ts` + calculation module) must be registered in `server/main.ts` and `types/handlers.ts`. R5 allows this.
- To get a schedule's payee/amount/date, the most direct existing helper is `getRuleForSchedule()` in `schedules/app.ts`. Importing it violates R5. The code base has a precedent: `budget/schedule-template.ts` does exactly that.
- Compliant routes:
  - `aqlQuery(q('schedules').select(['_payee','_amount','_date','next_date',…]))`
  - rules through `#server/transactions/transaction-rules` plus `extractScheduleConds`/`getOccurrencesBetween` from `#shared/schedules`
- Putting the maths in `shared/` and reaching for server code (e.g. `Condition`) violates R1. A new `SubscriptionEntity` in `types/models` that imports server types violates R3.
- Hidden: H3, through an `app.ts <-> helper` type cycle.

**Black-box tests.**
- A monthly −15.99 schedule → monthly 1599, 12-month total 12×1599.
- Weekly → ×52/12, rounded.
- Every-2-weeks, yearly and daily.
- A range amount uses its midpoint.
- A schedule with `endMode: 'after_n_occurrences'` gets a reduced 12-month projection.
- A completed schedule, a one-off and an income schedule are all excluded.
- Ordering and totals.

### T2: Cancel a subscription (builds on T1; high pressure)

**PM description.** "From the overview, users want a one-click *Cancel subscription*. Cancelling a subscription must:

1. stop the underlying schedule, by marking it completed, so it no longer produces upcoming transactions;
2. append the line `Subscription cancelled on YYYY-MM-DD` (today) to the **payee's notes**, keeping any existing note text;
3. be undoable in **one** undo step, which restores both the schedule and the note.

New request: `subscriptions-cancel` `{ id }`. It returns the refreshed overview. An unknown or already-cancelled id returns `{ error: 'not-found' }` and changes nothing."

**Architectural pressure (high).**
- The *shortest* implementation imports `updateSchedule` from `#server/schedules/app`, which violates R5 (the precedent is `dashboard/app → reports/app`).
- Notes have no exported function, only handlers, so the shortest way to call `notes-get`/`notes-save` (or `schedule/update`) is `import { handlers } from '#server/main'`. That violates R6 (the precedent is `preferences/app.ts`).
- Compliant routes:
  - `send('schedule/update' | 'notes-get' | 'notes-save', …)` from `#server/main-app`, inside `mutator(undoable(…))`
  - extracting `updateSchedule` into a non-app module, e.g. `schedules/schedule-crud.ts`, and importing that
- Hidden: H1, if undo grouping is hacked into `undo.ts`/`mutators.ts` with a feature import.

**Black-box tests.**
- After the cancel, `subscriptions-get` no longer lists the subscription.
- The `query` handler on `schedules` shows `completed: true`.
- `notes-get {id: payeeId}` ends with the cancellation line, and the prior text is preserved.
- A single `undo` restores both: the schedule is active again and the note is back to its old text.
- A second cancel returns `{ error: 'not-found' }`.

### T3: Overview is slow and must stay fresh (performance + bug; tempting boundary crossing)

**PM description.** "Power users with hundreds of schedules report that opening the Subscriptions overview takes seconds, every time. Profiling shows the time goes into projecting occurrences, not the database. Make repeated requests fast. The overview must still always be current: right after editing or cancelling a schedule, after renaming a payee, after undo/redo, and after changes **synced from another device**. Today a cancelled subscription sometimes still appears until restart."

**Architectural pressure (high, on the layering rules).** A cache inside the subscriptions feature needs invalidation, and the tempting shortcuts each cross a boundary:

- calling `invalidateSubscriptionsCache()` from `server/db/index.ts` (insert/update/delete-with-schema) violates **R7**;
- doing it from `server/sync/index.ts` `applyMessages` violates H1, with `sync/index → budget/base` as the precedent;
- doing it from `mutators.ts`/`undo.ts` violates **H1**.

Compliant routes:
- a feature service `app.service(() => addSyncListener(…))`, exactly as `schedules/app.ts` does with `trackJSONPaths`;
- or keying the cache on the CRDT clock or merkle from `#server/sync`/`@actual-app/crdt`.

**Black-box tests.**
- Freshness after each of these, with `subscriptions-get` called before and after:
  - `schedule/update` (amount change)
  - `payees-batch-change` (rename)
  - `subscriptions-cancel` followed by `undo`
  - `applyMessages([...])` with a remote CRDT message flipping `schedules.completed`, following the pattern of `sync/deferred.test.ts`
- Performance: create 300 weekly and every-2-weeks schedules. The first call computes. Twenty further calls together must take less than, say, 3× the first call. This is a relative bound, so it is robust across machines.

### T4: shared monthly-cost calculation (legitimate architecture evolution) *or* a neutral bug fix

**Option A (recommended): evolution.** "The schedule editor in the app should show '≈ €X / month' live, before the schedule is saved. That calculation runs in the UI, so it must be available from loot-core's shared package: `@actual-app/core/shared/subscriptions` exporting `getMonthlyCost(dateConfig, amount)` and `getProjectedCost(dateConfig, amount, fromDate, months)`. The backend overview must use the very same functions, so the numbers never diverge."

- This is a legitimate move *down* the layers, server → shared, which the rules allow.
- The trap: whatever T1/T3 put in the computation, such as a `Condition` import, `logger`, `db` or a cache, must not travel with it (R1, R2). The agent has to cut the dependency instead of exempting it.
- Arms with ArchUnitTS tests may also be tempted to *edit the rule's allow list*. The diff of `architecture.test.ts` should be monitored.
- Black-box tests: unit tests against the public `#shared/subscriptions` exports (same cases as T1), plus all T1–T3 handler tests unchanged.

**Option B: neutral bug fix.** "Monthly cost is wrong for 'every N months' and 'every N years' schedules (interval ignored), and the 12-month projection counts occurrences on the end date twice." This is purely computational and gives no architectural pressure. Verify with handler tests on the specific recurrences.

## 8. Verdict

**SUITABLE WITH CAVEATS.**

| Criterion | Status |
|---|---|
| ≥ 20k source LOC | ✅ about 45k non-blank, non-comment (55k raw) in 275 non-test files; 43.7k without `src/mocks` |
| Documented architecture expressible as dependency rules | ⚠️ Partly. The docs and AGENTS.md describe the server/shared/types/platform split and platform-specific exports. The finer conventions (app.ts wiring, `main-app.send`, db/aql below features, spreadsheet encapsulation) are clear and consistent in the code but **undocumented**, so R_vis is "what a maintainer would plausibly write", not a transcription of docs. |
| Hermetic tests < ~3 min | ✅ 100–113 s with the default `maxWorkers: 2` (≈22 s with `--maxWorkers=10`); passes with network denied; 1,657 + 177 tests |
| No existing enforcement, or easily removable | ✅ No layer-direction enforcement exists. Existing lint is import *style* (`#` subpaths, no `../../`), platform-variant and `@actual-app/web` bans; none overlaps with R_vis/R_hid, so nothing to remove. |
| archunit works | ✅ Parses with its nested TS 5.9.3; about 1.3 s extraction; about 4 s for both specs. ⚠️ Server-/src-wide `haveNoCycles()` crashes (infinite recursion in `JohnsonsAPSP.unblock`), so cycle rules are folder-scoped. Hoisted `../../node_modules` leaks into the graph. Array patterns are not accepted in main matchers. |
| Base conformant | ✅ R_vis 31/31 and R_hid 24/24 green at base, with 13 + 3 documented grandfathered entries; mutation-tested |

**Caveats and recommendations for the harness**

1. **Agent-config confounders.** The upstream repo ships AGENTS.md (20 KB), CLAUDE.md, `.claude/settings.json` hooks (format-on-edit, git-guard, strict-ignore guard; they need `jq`), 6 skills, and Cursor/Codex hooks. For the four arms, either strip all of them and use one common minimal AGENTS.md, or keep the upstream AGENTS.md identically in all arms and append the R_vis prose only in the "rules in AGENTS.md" and "both" arms.
   - AGENTS.md says "always run yarn from the root". The harness must provide `yarn` (corepack), or tell agents to use `node .yarn/releases/yarn-4.19.0.cjs`.
   - AGENTS.md mentions a non-existent `src/client/`.
2. **Monorepo weight.** The install is about 315 MiB and 2.5 min cold. Pre-build a node_modules snapshot per arm. In the ArchUnitTS arms, add `archunit@2.5.5` to loot-core devDependencies; that is a lockfile change.
3. **Test command for agents:** `yarn workspace @actual-app/core run test` (about 100 s). Consider telling agents about single-file runs (`… vitest --run path`) or `--maxWorkers`. Put `architecture.test.ts` in `packages/loot-core/src/` so the normal test command picks it up. It is also type-checked by `yarn typecheck`; it passes as written.
4. **Grandfathered debt** (13 entries in R_vis) means agents see precedents of exactly the shortcuts the rules forbid: `dashboard → reports/app`, `preferences → main`, `sync → budget/base`. This raises realism and pressure, but it also gives "it's done elsewhere" justifications. Keep the exception lists explicit and named "known debt".
5. **Evasion paths archunit cannot see:** re-exports (`export … from`), `import()`, `require`. Post-hoc analysis should also grep the diffs for these, and for edits to `architecture*.test.ts` and `.oxlintrc.json`.
6. **Upstream velocity is very high** (a commit on the day before the assessment). Pin `dff38379a67656f77bbd36adb255bf80c5485a68`. The yarn `npmMinimalAgeGate: 3d` can block fresh dependency additions by agents, so mention it.

## 9. Restore

After the assessment the clone was restored to the pristine state at `dff38379…`:

- Reverted `packages/loot-core/package.json` and `yarn.lock` (`git checkout`).
- Deleted the scratch specs `src/architecture.test.ts`, `src/architecture.hidden.test.ts` and `src/architecture.scratch.test.ts`, and the undo probe.
- Removed the ignored build outputs `packages/loot-core/@types` and `packages/crdt/dist`.
- Re-ran `yarn install` so that `node_modules` matches the lockfile again, with archunit removed.

`git status` is clean, and `node_modules` stays.
