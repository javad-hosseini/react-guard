# Setup Playbook: React Agent Guard & `shadcn` CLI Governance

You are setting up automated static code-quality gates, reusability guardrails, and `shadcn` CLI component governance in this React + TypeScript repository using the drop-in `./agent-guard/` folder located next to `src/`.

## Hard Safety Rules
- **Inspect before editing.** Adapt every template to the target repository's real structure, package manager, and existing rules.
- **Preserve existing rules and code:** Do NOT delete WIP/team files, uninstall dependencies, refactor feature/page logic, or modify any read-only legacy UI folder.
- **Agent rules file hygiene:** If the repo uses a local-only agent file (e.g., `*_agents.md` that is gitignored), edit that instead of shared `AGENTS.md` unless instructed otherwise.
- **Never run E2E tests** (Playwright/Cypress) without explicit user approval.
- **Never commit or push** without explicit user approval.

---

## Phase 1 — Read-Only Discovery
Inspect and note:
1. **Git safety:** `git branch --show-current` and `git status` (record pre-existing untracked/modified files so you never touch them).
2. **Package manager & stack:** Detect npm/pnpm/yarn/bun + lockfile, `react`, `typescript`, `eslint` (must be v9+ flat config; if legacy `.eslintrc`, ask before migrating), `typescript-eslint` (watch for redundant direct `@typescript-eslint/eslint-plugin` causing version mismatch), bundler (Vite/Next/etc.), test runner, `shadcn`, CI files, and git hooks.
3. **Host CPU check for `knip`:** Check CPU flags (e.g., `/proc/cpuinfo` on Linux for `avx2`). If `avx2` is absent, pin `knip` to `^5.88.1` (`knip@6` can hit `SIGILL` inside native `oxc-parser` on CPUs without `avx2`).
4. **Paths & architecture:**
   - Primary UI folder (`components.json` -> `aliases.ui`, or default `src/components/ui`) and optional read-only legacy UI folder.
   - Theme/token directories (`tokens.css`, `theme/`, `styles/`), feature directories, API/WS layers, entry points (e.g., `src/main.tsx`, TanStack/Next routes, scripts), generated files (`routeTree.gen.ts`), and build/copied vendor directories (`dist`, `build`, `public/vendor`, `public/map-vendor`, etc.).
5. **Pre-existing baseline:**
   - Existing `eslint.config.*`, `tsconfig*.json`, `.prettierrc*`, `.prettierignore`, `components.json`, `.gitlab-ci.yml` / `.github/workflows/*`.
   - Exact repo-relative paths outside UI/test/mock folders containing:
     - Raw HTML controls (`<input`, `<button`, `<select`, `<textarea`, `<table`, `<dialog`).
     - Clickable non-interactive elements (`<div onClick`, `<span onClick`).
   - Any existing `ui` primitive importing legacy UI or app layers.

---

## Phase 2 — `shadcn` CLI & `components.lock.json` Governance
1. **Inspect `components.json`:**
   - If present, read `style`, `rtl`, `tsx`, `tailwind.css`, `iconLibrary`, and `aliases` (`ui`, `utils`).
   - If absent, do NOT blindly run `shadcn init` over an existing styled project; instead propose the exact `components.json` fields matching the project's Tailwind setup, RTL needs, primitive library (Base UI vs Radix), and aliases, and confirm before initializing.
2. **Check `shadcn` CLI:** Ensure `shadcn` is installed as a devDependency (or runnable via the repo's package runner) and check `npx shadcn --help` / `npx shadcn add --help` to verify exact flags for the installed version.
3. **Create or verify `<UI_DIR>/components.lock.json`:**
   - Start from `agent-guard/templates/components.lock.json` if missing.
   - Register every existing `.ts`/`.tsx` primitive in `<UI_DIR>` (recursively, excluding `index.ts`, `index.tsx`, `*.types.ts`, tests, stories) with fields: `name`, `path`, `source` (`"shadcn-cli"` | `"migrated-from-radix"` | `"custom"`), `primitive` (`"base-ui"` | `"radix"` | `"none"`), `replacesLegacy` (path or `null`), optional `customized` (`boolean`), and `notes`.
4. **Verify lock script:** Run `node agent-guard/check-ui-lock.mjs <UI_DIR>` and confirm `OK`.

---

## Phase 3 — Install DevDependencies & Wire Configs
1. **Fix ESLint mismatches & install missing devDependencies only** (do NOT upgrade `eslint`, `react`, `vite`, or unrelated packages):
   - Align `typescript-eslint` (remove redundant direct `@typescript-eslint/eslint-plugin` if mismatched).
   - Install as devDependencies: `knip` (`^5.88.1` if CPU lacks `avx2`), `jscpd`, `eslint-plugin-jsx-a11y`, `eslint-plugin-react-refresh`, `eslint-plugin-sonarjs`, `madge`, `husky`, `lint-staged` (and `shadcn` if not installed).
   - If any registry/proxy error blocks optional plugins (`jsx-a11y`, `react-refresh`, `sonarjs`, `madge`, `husky`, `lint-staged`), do not half-install: pass `null` for unavailable optional plugins in `eslint.config.js` and report blocked items clearly.
2. **Create/update root `eslint.config.js`** based on `agent-guard/templates/eslint.config.js`:
   - Import `createReactQualityConfig` from `./agent-guard/eslint.quality.mjs`.
   - Preserve ALL existing repo-specific rules (API/toaster import restrictions, auth token storage bans, narrow test exceptions, etc.) via options or `extraConfigs`.
   - Set `ignores` to all discovered build, generated, and copied vendor directories (also update `.prettierignore` with those dirs and `agent-guard/SETUP_PROMPT.md`).
   - Set `uiDir`, optional `legacyUiDir`/`legacyUiImportGroups`/`legacyReplacedUiRegex`/`uiBoundaryExceptions`, `themeAllowedGlobs`, and `reactRefreshIgnores`.
   - Populate `legacyRawElementFiles` and `legacyClickableNonInteractiveFiles` ONLY with pre-existing offending files discovered in Phase 1 (shrink-only).
   - Keep `consistentTypeImportsSeverity: 'warn'` if pre-existing hits exist, or `'error'` if 0 hits exist.
   - Keep `enableTypeAwareLint: false` (default) when `verbatimModuleSyntax: true` is enabled in `tsconfig`, avoiding TypeScript language-service startup in single-file ESLint loops.
3. **Create `knip.json`** from `agent-guard/templates/knip.json`:
   - Set real `entry` points, real `ignore` paths (including `agent-guard/**`, `<UI_DIR>/**`, legacy UI, generated/vendor dirs, tests, mocks), and CLI-only `ignoreDependencies` (e.g., `shadcn`). Remove any stale globs causing config hints.
4. **Create `.jscpd.json`** from `agent-guard/templates/.jscpd.json`:
   - Keep `format: ["typescript", "tsx"]`, `minLines: 8`, `minTokens: 70`, and ignore `agent-guard/**`, `**/*.json`, UI dirs, generated/vendor dirs, tests, mocks.
   - Measure baseline duplication % and set `threshold` cleanly above baseline (e.g., `2` if baseline < `1%`).
5. **Check circular dependencies (`agent-guard/check-circular.mjs` + `madge`):**
   - Run `node agent-guard/check-circular.mjs --no-exit-code` to measure the baseline cycle count.
   - Add `"deps:circular": "node agent-guard/check-circular.mjs --max-cycles=<N>"` (use `0` for greenfield repos or the exact baseline count for legacy repos) and `"deps:circular:report": "node agent-guard/check-circular.mjs --no-exit-code"`. Wire `deps:circular` into `check:quality` as a cycle ratchet.
6. **Green ESLint (0 errors) & Lock Warning Ratchet:**
   - Apply minimal surgical fixes ONLY for real pre-existing lint errors (do NOT mass-format unrelated lines or refactor feature components).
   - Measure exact total warning count from `npm run lint`, and lock `"lint:ratchet": "eslint . --max-warnings=<EXACT_COUNT>"`.
7. **Wire `package.json` scripts** (keep all existing scripts intact, adapted to the repo's package manager):
   - `"typecheck"`: project typecheck (`tsc -b --pretty false` or `tsc --noEmit`)
   - `"lint"`: `"eslint ."`
   - `"lint:ratchet"`: `"eslint . --cache --cache-location node_modules/.cache/eslint --max-warnings=<EXACT_COUNT>"`
   - `"deadcode"`: `"knip --include unlisted,binaries,unresolved"`
   - `"deadcode:report"`: `"knip --no-exit-code"`
   - `"dup"`: `"jscpd"`
   - `"ui:check"`: `"node agent-guard/check-ui-lock.mjs <UI_DIR>"`
   - `"deps:circular"` & `"deps:circular:report"`
   - `"check:quality"`: `"npm run typecheck && npm run lint:ratchet && npm run deadcode && npm run dup && npm run ui:check && npm run deps:circular"`
   - `"check"`: `"npm run check:quality && npm run test"` (omit E2E)
8. **Pre-commit (`husky` + `lint-staged`) & CI:**
   - Add `"prepare": "husky"`, configure `lint-staged` for `*.{ts,tsx}` to run `eslint` (0 errors, no auto-rewrite; add `prettier --check` only if the repo is already Prettier-clean so surgical legacy edits aren't blocked), and create `.husky/pre-commit` running `npx lint-staged` and `npm run ui:check`.
   - If a CI file exists (`.gitlab-ci.yml` or `.github/workflows/*`), add a minimal `quality` job running `check:quality` before `build` without changing deploy rules or branch triggers.

---

## Phase 4 — Persist Agent Rules
Copy and fill placeholders (`<UI_DIR>`, `<KNIP_CPU_PIN_NOTE>`, package manager commands) from `agent-guard/templates/AGENT_RULES_SNIPPET.md` into the repo's local agent instructions file (or `AGENTS.md` if no local override file is used).

---

## Phase 5 — Final Verification & Report
Run:
- `npm run check:quality`
- `npm run deadcode:report`
- `npm run build`
- `node agent-guard/verify-guard.mjs` (pass `--legacy-import` / `--forbidden-import` matching the target repo when applicable to prove every guardrail end-to-end)
- `prettier --check` on newly created/modified config files only.

Return a concise report with:
1. `git status` and files created/modified.
2. Pass/fail and exact counts for every gate (`typecheck`, `lint` errors + locked `--max-warnings=N`, `deadcode`, `dup` %, `ui:check`, `deps:circular`, `build`).
3. Top ESLint warning categories, `jscpd` top 3 clones, `knip` WIP summary (untouched), and any circular dependency cycles.
4. `components.json` summary and verified `components.lock.json` count.
5. Exact CI / `.husky/pre-commit` diff for review before committing.
