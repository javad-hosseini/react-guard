## Code Quality & Reusability Gate

Automated gates are powered by `./agent-guard/` (`eslint.config.js`, `knip.json`, `.jscpd.json`, and `<PKG_RUN>` scripts):

- **`<PKG_RUN> typecheck`** — TypeScript project check.
- **`<PKG_RUN> lint`** — ESLint 9 flat config via `./agent-guard/eslint.quality.mjs`:
  - `reportUnusedDisableDirectives: 'error'`, `@typescript-eslint/no-explicit-any: 'error'`, and `@typescript-eslint/ban-ts-comment` (`ts-ignore` banned; `ts-expect-error` requires description).
  - Type-only exports are enforced by `tsc -b` (`verbatimModuleSyntax: true`) by default; ESLint's `@typescript-eslint/consistent-type-exports` runs only when `enableTypeAwareLint: true`.
  - `@typescript-eslint/consistent-type-imports` (`error` or `warn` while legacy sites remain) and `@typescript-eslint/no-non-null-assertion` (`warn`, production code outside tests/mocks).
  - UI purity boundaries blocking app/feature/state/API imports inside `<UI_DIR>`.
  - `guard/no-legacy-ui-import` (`warn`, outside tests/mocks) when legacy modules have replacements in `<UI_DIR>` (checks `import`, re-export, and dynamic `import(...)`).
  - `guard/no-hardcoded-color` (`warn`) flagging `#hex`, CSS color function calls (`rgb`/`rgba`/`hsl`/`hsla`/`oklch`/`oklab`/`lab`/`lch`/`hwb`/`color`), and Tailwind arbitrary color classes outside theme/palette directories (`color-mix(in oklch, var(--...))` and prose like `"Issue #123"` are allowed).
  - `guard/no-raw-html-control` (`error`) banning raw `<input>`, `<button>`, `<select>`, `<textarea>`, `<table>`, `<dialog>` outside UI, test, and mock folders (shrink-only legacy allowlist; isolated from `no-restricted-syntax`).
  - `guard/no-clickable-non-interactive` (`error`) banning `<div/span/p/section/article/li/tr/td/img/svg onClick>` outside UI, test, and mock folders (shrink-only legacy allowlist; allows accessible ARIA composite widgets with `role`, `tabIndex`, and `onKeyDown`/`onKeyUp`).
  - `eslint-plugin-jsx-a11y` (warn; targeted overrides via `jsxA11yIgnores`), `react-refresh/only-export-components` (warn), size/depth/complexity warnings (`complexity: 12` cyclomatic, `max-depth: 4`, `max-lines-per-function: 150`, `max-lines: 350`), and curated syntax-only `eslint-plugin-sonarjs` rules (`sonarjs/cognitive-complexity: 15`, duplicate/redundant/nested control-flow smells).
- **`<PKG_RUN> lint:ratchet`** — `eslint . --max-warnings=<LOCKED_COUNT>`. **Never raise `--max-warnings`**; lower it as warnings shrink.
- **New-file rule:** Run `npx eslint --max-warnings=0 <new-file>` for every newly created `.ts`/`.tsx` file.
- **`<PKG_RUN> ui:check`** — `node agent-guard/check-ui-lock.mjs <UI_DIR>`; enforces recursive 1:1 sync and schema validity between `<UI_DIR>/**/*.{ts,tsx}` and `<UI_DIR>/components.lock.json`.
- **`<PKG_RUN> deadcode`** / **`<PKG_RUN> deadcode:report`** — `knip` (`<KNIP_CPU_PIN_NOTE>`).
- **`<PKG_RUN> dup`** — `jscpd` (`.jscpd.json`, `typescript`/`tsx` only, ignoring `**/*.json`).
- **`<PKG_RUN> deps:circular`** / **`<PKG_RUN> deps:circular:report`** — `node agent-guard/check-circular.mjs --max-cycles=<LOCKED_COUNT>` (powered by `madge`); blocks regressions above the locked cycle count (`--no-exit-code` for reports).
- **`<PKG_RUN> check:quality`** — runs `typecheck`, `lint:ratchet`, `deadcode`, `dup`, `ui:check`, and `deps:circular`.
- **Pre-commit (`.husky/pre-commit`)** — runs `npx lint-staged` and `<PKG_RUN> ui:check`.
