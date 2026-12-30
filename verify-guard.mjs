import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { spawnSync } from 'node:child_process'

const rootDir = process.cwd()

const parseArg = (flag) => {
  const index = process.argv.indexOf(flag)
  if (index === -1 || index + 1 >= process.argv.length) {
    return null
  }

  return process.argv[index + 1]
}

const resolveUiDir = () => {
  const fromArg = parseArg('--ui-dir')
  if (fromArg) {
    return fromArg.replace(/\/+$/, '')
  }

  const componentsJsonPath = path.resolve(rootDir, 'components.json')
  if (fs.existsSync(componentsJsonPath)) {
    try {
      const cfg = JSON.parse(fs.readFileSync(componentsJsonPath, 'utf8'))
      const uiAlias = cfg?.aliases?.ui
      if (typeof uiAlias === 'string' && uiAlias.trim() !== '') {
        return uiAlias.startsWith('@/')
          ? `src/${uiAlias.slice(2)}`
          : uiAlias.replace(/^\.\//, '')
      }
    } catch {
      // fall through to default
    }
  }

  return 'src/components/ui'
}

const uiDir = resolveUiDir()
const legacyUiImport = parseArg('--legacy-import')
const cleanUiImport =
  parseArg('--clean-import') ?? `@/${uiDir.replace(/^src\//, '')}/button`
const forbiddenAppImport = parseArg('--forbidden-import') ?? '@/features'
const tokenProtectedDir =
  parseArg('--token-dir')?.replace(/\/+$/, '') ?? 'src/features/auth'
const checkUiLockPath = path.resolve(rootDir, 'agent-guard/check-ui-lock.mjs')
const checkCircularPath = path.resolve(rootDir, 'agent-guard/check-circular.mjs')
const agentGuardDir = path.resolve(rootDir, 'agent-guard')
const eslintBin = path.resolve(
  rootDir,
  process.platform === 'win32'
    ? 'node_modules/.bin/eslint.cmd'
    : 'node_modules/.bin/eslint',
)

const runCmd = (cmd, args, options = {}) => {
  const result = spawnSync(cmd, args, {
    cwd: rootDir,
    encoding: 'utf8',
    ...options,
  })

  return {
    status: result.status ?? 1,
    stdout: result.stdout ?? '',
    stderr: result.stderr ?? '',
  }
}

const runEslintJson = (files, extraArgs = []) => {
  const result = runCmd(eslintBin, [...extraArgs, '-f', 'json', ...files])
  try {
    return {
      status: result.status,
      results: JSON.parse(result.stdout || '[]'),
      stderr: result.stderr,
    }
  } catch {
    return {
      status: result.status,
      results: [],
      stderr: `${result.stdout}\n${result.stderr}`,
    }
  }
}

const hasRule = (results, ruleId, severity) =>
  results.some((file) =>
    file.messages.some(
      (msg) =>
        msg.ruleId === ruleId && (severity === undefined || msg.severity === severity),
    ),
  )

const hasUnusedDisableError = (results) =>
  results.some((file) =>
    file.messages.some(
      (msg) =>
        msg.severity === 2 &&
        typeof msg.message === 'string' &&
        msg.message.toLowerCase().includes('unused eslint-disable'),
    ),
  )

const walkTextFiles = (dirPath) => {
  const results = []
  const entries = fs.readdirSync(dirPath, { withFileTypes: true })

  for (const entry of entries) {
    const fullPath = path.join(dirPath, entry.name)
    if (entry.isDirectory()) {
      results.push(...walkTextFiles(fullPath))
      continue
    }

    if (entry.isFile()) {
      results.push(fullPath)
    }
  }

  return results
}

const resultsLog = []
const record = (name, passed, detail) => {
  resultsLog.push({ name, passed, detail })
  const badge = passed ? 'PASS' : 'FAIL'
  console.log(`[${badge}] ${name} — ${detail}`)
}

const selfTestDir = path.resolve(rootDir, 'src/__guard_selftest__')
const uiSelfTestDir = path.resolve(rootDir, uiDir, '__guard_selftest_ui__')
const tokenSelfTestDir = path.resolve(
  rootDir,
  tokenProtectedDir,
  '__guard_selftest_token__',
)

const writeFixture = (dir, name, content) => {
  const fullPath = path.join(dir, name)
  fs.mkdirSync(path.dirname(fullPath), { recursive: true })
  fs.writeFileSync(fullPath, content, 'utf8')
  return fullPath
}

try {
  fs.rmSync(selfTestDir, { recursive: true, force: true })
  fs.rmSync(uiSelfTestDir, { recursive: true, force: true })
  fs.rmSync(tokenSelfTestDir, { recursive: true, force: true })

  // 1. Raw HTML controls blocked via dedicated guard/no-raw-html-control (error)
  const rawHtmlFile = writeFixture(
    selfTestDir,
    'RawHtml.tsx',
    [
      'export const RawHtml = () => (',
      '  <section>',
      '    <input />',
      '    <button type="button">x</button>',
      '    <select />',
      '    <textarea />',
      '    <table />',
      '    <dialog />',
      '  </section>',
      ')',
      '',
    ].join('\n'),
  )
  const rawRun = runEslintJson([rawHtmlFile])
  const rawErrorCount = (rawRun.results[0]?.messages ?? []).filter(
    (msg) => msg.ruleId === 'guard/no-raw-html-control' && msg.severity === 2,
  ).length
  record(
    '1. Raw HTML controls blocked (guard/no-raw-html-control)',
    rawRun.status !== 0 && rawErrorCount === 6,
    `exit=${rawRun.status}, guard/no-raw-html-control errors=${rawErrorCount}/6`,
  )

  // 2. Clickable non-interactive elements blocked; accessible ARIA composite allowed
  const clickableFile = writeFixture(
    selfTestDir,
    'Clickable.tsx',
    [
      'export const Clickable = () => (',
      '  <>',
      '    <div onClick={() => {}} />',
      '    <li onClick={() => {}} />',
      '    <div role="button" tabIndex={0} onClick={() => {}} onKeyDown={() => {}} />',
      '    <div role="option" aria-selected={false} tabIndex={0} onClick={() => {}} onKeyDown={() => {}} />',
      '  </>',
      ')',
      '',
    ].join('\n'),
  )
  const clickableRun = runEslintJson([clickableFile])
  const clickableErrors = (clickableRun.results[0]?.messages ?? []).filter(
    (msg) => msg.ruleId === 'guard/no-clickable-non-interactive' && msg.severity === 2,
  )
  const flaggedLines = clickableErrors.map((msg) => msg.line).sort((a, b) => a - b)
  record(
    '2. Clickable div/li/role=button blocked; accessible role=option allowed',
    clickableRun.status !== 0 &&
      clickableErrors.length === 3 &&
      flaggedLines.join(',') === '3,4,5',
    `exit=${clickableRun.status}, flagged lines=${flaggedLines.join(',')} (expected 3,4,5)`,
  )

  // 3. Type & comment escape hatches blocked (error)
  const escapeFile = writeFixture(
    selfTestDir,
    'Escape.ts',
    [
      '// eslint-disable-next-line no-console',
      'export const a = 1',
      'export const b: any = 1',
      '// @ts-ignore',
      'export const c = 2',
      '',
    ].join('\n'),
  )
  const escapeRun = runEslintJson([escapeFile])
  const hasAny = hasRule(escapeRun.results, '@typescript-eslint/no-explicit-any', 2)
  const hasTsIgnore = hasRule(escapeRun.results, '@typescript-eslint/ban-ts-comment', 2)
  const hasUnusedDisable = hasUnusedDisableError(escapeRun.results)
  record(
    '3. Escape hatches blocked (any/@ts-ignore/unused-disable)',
    escapeRun.status !== 0 && hasAny && hasTsIgnore && hasUnusedDisable,
    `exit=${escapeRun.status}, any=${hasAny}, ts-ignore=${hasTsIgnore}, unused-disable=${hasUnusedDisable}`,
  )

  // 4. UI purity boundary blocked (error)
  const purityLines = [
    "import { create } from 'zustand'",
    "import { useQuery } from '@tanstack/react-query'",
    "import { apiClient } from '@/lib/api'",
    `import * as appFeature from '${forbiddenAppImport}'`,
  ]
  if (legacyUiImport) {
    purityLines.push(`import { Button as LegacyButton } from '${legacyUiImport}'`)
  }
  purityLines.push(
    'export const checkPurity = () => ({ create, useQuery, apiClient, appFeature' +
      (legacyUiImport ? ', LegacyButton' : '') +
      ' })',
    '',
  )
  const purityFile = writeFixture(uiSelfTestDir, 'Purity.tsx', purityLines.join('\n'))
  const purityRun = runEslintJson([purityFile])
  const expectedRestricted = legacyUiImport ? 5 : 4
  const restrictedErrors = (purityRun.results[0]?.messages ?? []).filter(
    (msg) => msg.ruleId === 'no-restricted-imports' && msg.severity === 2,
  ).length
  record(
    '4. UI purity boundary blocked',
    purityRun.status !== 0 && restrictedErrors >= expectedRestricted,
    `exit=${purityRun.status}, no-restricted-imports errors=${restrictedErrors}/${expectedRestricted}`,
  )

  // 5. Hardcoded color detection + color-mix and prose false-positive checks
  const colorFile = writeFixture(
    selfTestDir,
    'Colors.tsx',
    [
      'export const Colors = () => (',
      '  <div',
      '    className="bg-[#ff0000]"',
      '    data-label="Issue #123"',
      '    data-oklab="oklab(0.5 0.1 -0.1)"',
      "    style={{ color: '#123456', backgroundColor: 'color-mix(in oklch, var(--primary) 15%, transparent)' }}",
      '  />',
      ')',
      '',
    ].join('\n'),
  )
  const colorRun = runEslintJson([colorFile])
  const colorMsgs = (colorRun.results[0]?.messages ?? []).filter(
    (msg) => msg.ruleId === 'guard/no-hardcoded-color' && msg.severity === 1,
  )
  const colorMixFlagged = colorMsgs.some((msg) =>
    msg.message.toLowerCase().includes('oklch'),
  )
  const proseFlagged = colorMsgs.some((msg) => msg.message.includes("'#123'"))
  const oklabFlagged = colorMsgs.some((msg) =>
    msg.message.toLowerCase().includes('oklab'),
  )
  record(
    '5. Hardcoded colors (hex/tw/oklab) flagged; color-mix & prose allowed',
    colorMsgs.length === 3 && !colorMixFlagged && !proseFlagged && oklabFlagged,
    `warnings=${colorMsgs.length}/3, oklab=${oklabFlagged}, color-mix false positive=${colorMixFlagged}, prose #123 false positive=${proseFlagged}`,
  )

  // 6. Legacy UI import warning on import, re-export, and dynamic import (warn)
  if (legacyUiImport) {
    const legacyFile = writeFixture(
      selfTestDir,
      'LegacyImport.tsx',
      [
        `import { Button } from '${legacyUiImport}'`,
        `export { Button as ReexportedButton } from '${legacyUiImport}'`,
        `export const loadLegacy = () => import('${legacyUiImport}')`,
        'export const LegacyImport = () => <Button />',
        '',
      ].join('\n'),
    )
    const legacyRun = runEslintJson([legacyFile])
    const legacyWarns = (legacyRun.results[0]?.messages ?? []).filter(
      (msg) => msg.ruleId === 'guard/no-legacy-ui-import' && msg.severity === 1,
    ).length
    record(
      '6. Legacy UI import/re-export/dynamic import warning',
      legacyWarns === 3 && legacyRun.status === 0,
      `exit=${legacyRun.status}, guard/no-legacy-ui-import warns=${legacyWarns}/3`,
    )
  } else {
    record(
      '6. Legacy UI import/re-export/dynamic import warning',
      true,
      'skipped (--legacy-import not supplied)',
    )
  }

  // 7. Token storage protection (bare global + globalThis)
  if (fs.existsSync(path.resolve(rootDir, tokenProtectedDir))) {
    const tokenFile = writeFixture(
      tokenSelfTestDir,
      'TokenLeak.ts',
      [
        "export const readBare = () => localStorage.getItem('t')",
        "export const readGlobal = () => globalThis.localStorage.getItem('t')",
        '',
      ].join('\n'),
    )
    const tokenRun = runEslintJson([tokenFile])
    const bareBlocked = hasRule(tokenRun.results, 'no-restricted-globals', 2)
    const globalBlocked = hasRule(tokenRun.results, 'no-restricted-properties', 2)
    record(
      '7. Token storage blocked (localStorage + globalThis.localStorage)',
      tokenRun.status !== 0 && bareBlocked && globalBlocked,
      `exit=${tokenRun.status}, bare=${bareBlocked}, globalThis=${globalBlocked}`,
    )
  } else {
    record(
      '7. Token storage blocked (localStorage + globalThis.localStorage)',
      true,
      `skipped (${tokenProtectedDir} not found)`,
    )
  }

  // 8. Hygiene warnings caught by --max-warnings=0
  const hygieneFile = writeFixture(
    selfTestDir,
    'Hygiene.tsx',
    [
      'export const helperValue = () => 42',
      'export const complexFn = (n: number) => {',
      '  const value = (n as number | undefined)!',
      '  if (value === 1) return 1',
      '  if (value === 2) return 2',
      '  if (value === 3) return 3',
      '  if (value === 4) return 4',
      '  if (value === 5) return 5',
      '  if (value === 6) return 6',
      '  if (value === 7) return 7',
      '  if (value === 8) return 8',
      '  if (value === 9) return 9',
      '  if (value === 10) return 10',
      '  if (value === 11) return 11',
      '  if (value === 12) return 12',
      '  if (value === 13) return 13',
      '  return 0',
      '}',
      'export const Hygiene = () => <img src="x" />',
      '',
    ].join('\n'),
  )
  const hygieneRun = runEslintJson([hygieneFile], ['--max-warnings=0'])
  const hasNn = hasRule(hygieneRun.results, '@typescript-eslint/no-non-null-assertion', 1)
  const hasComplexity = hasRule(hygieneRun.results, 'complexity', 1)
  const hasA11y = hasRule(hygieneRun.results, 'jsx-a11y/alt-text', 1)
  const hasRefresh = hasRule(
    hygieneRun.results,
    'react-refresh/only-export-components',
    1,
  )
  record(
    '8. Hygiene warnings fail --max-warnings=0',
    hygieneRun.status !== 0 && hasNn && hasComplexity && hasA11y && hasRefresh,
    `exit=${hygieneRun.status}, non-null=${hasNn}, complexity=${hasComplexity}, jsx-a11y=${hasA11y}, react-refresh=${hasRefresh}`,
  )

  // 8b. Depth & curated SonarJS warnings (max-depth + cognitive-complexity + smells)
  const sonarFile = writeFixture(
    selfTestDir,
    'DepthAndSonar.ts',
    [
      'export const deepAndComplex = (a: boolean, b: boolean, c: boolean, d: boolean, e: boolean) => {',
      '  let total = 0',
      '  if (a) {',
      '    if (b) {',
      '      if (c) {',
      '        if (d) {',
      '          if (e) {',
      '            total += 1',
      '          }',
      '        }',
      '      }',
      '    }',
      '  }',
      '  if (a) {',
      '    if (b) {',
      '      total += 2',
      '    }',
      '  }',
      '  if (c) {',
      '    total += 3',
      '  } else if (c) {',
      '    total += 4',
      '  }',
      '  if (d) {',
      '    total += 5',
      '    total = total * 2',
      '  } else if (e) {',
      '    total += 6',
      '  } else {',
      '    total += 5',
      '    total = total * 2',
      '  }',
      '  return total',
      '}',
      '',
    ].join('\n'),
  )
  const sonarRun = runEslintJson([sonarFile], ['--max-warnings=0'])
  const hasMaxDepth = hasRule(sonarRun.results, 'max-depth', 1)
  const hasCognitive = hasRule(sonarRun.results, 'sonarjs/cognitive-complexity', 1)
  const hasDupBranches = hasRule(sonarRun.results, 'sonarjs/no-duplicated-branches', 1)
  const hasIdenticalCond = hasRule(sonarRun.results, 'sonarjs/no-identical-conditions', 1)
  const hasCollapsibleIf = hasRule(sonarRun.results, 'sonarjs/no-collapsible-if', 1)
  record(
    '8b. max-depth & curated SonarJS warnings fail --max-warnings=0',
    sonarRun.status !== 0 &&
      hasMaxDepth &&
      hasCognitive &&
      hasDupBranches &&
      hasIdenticalCond &&
      hasCollapsibleIf,
    `exit=${sonarRun.status}, max-depth=${hasMaxDepth}, cognitive=${hasCognitive}, dup-branches=${hasDupBranches}, identical-cond=${hasIdenticalCond}, collapsible-if=${hasCollapsibleIf}`,
  )

  // 9. Clean component positive test (PASS with --max-warnings=0)
  const cleanFile = writeFixture(
    selfTestDir,
    'CleanComponent.tsx',
    [
      "import type { ReactNode } from 'react'",
      `import { Button } from '${cleanUiImport}'`,
      '',
      'interface CleanComponentProps {',
      '  children: ReactNode',
      '}',
      '',
      'export const CleanComponent = ({ children }: CleanComponentProps) => (',
      '  <section className="rounded-lg border border-border bg-surface p-4 text-foreground">',
      '    <Button type="button">{children}</Button>',
      '  </section>',
      ')',
      '',
    ].join('\n'),
  )
  const cleanRun = runEslintJson([cleanFile], ['--max-warnings=0'])
  const cleanErrs = cleanRun.results[0]?.errorCount ?? 0
  const cleanWarns = cleanRun.results[0]?.warningCount ?? 0
  record(
    '9. Clean component passes --max-warnings=0',
    cleanRun.status === 0 && cleanErrs === 0 && cleanWarns === 0,
    `exit=${cleanRun.status}, errors=${cleanErrs}, warnings=${cleanWarns}`,
  )
} finally {
  fs.rmSync(selfTestDir, { recursive: true, force: true })
  fs.rmSync(uiSelfTestDir, { recursive: true, force: true })
  fs.rmSync(tokenSelfTestDir, { recursive: true, force: true })
}

// 10. check-ui-lock.mjs unit tests in OS temp dir (recursive + .ts helper + schema)
const lockTmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'guard-ui-lock-'))
try {
  const runLockCase = (name, files, lockEntries) => {
    const dir = path.join(lockTmpRoot, name)
    fs.mkdirSync(dir, { recursive: true })
    for (const fileName of files) {
      const fullPath = path.join(dir, fileName)
      fs.mkdirSync(path.dirname(fullPath), { recursive: true })
      fs.writeFileSync(fullPath, 'export const C = () => null\n', 'utf8')
    }
    const lockContent = {
      $schemaVersion: 1,
      components: lockEntries.map((entry) => ({
        ...entry,
        path: entry.path.replace('<DIR>', dir),
      })),
    }
    fs.writeFileSync(
      path.join(dir, 'components.lock.json'),
      JSON.stringify(lockContent, null, 2),
      'utf8',
    )
    return runCmd(process.execPath, [checkUiLockPath, dir])
  }

  const baseEntry = {
    name: 'button',
    path: '<DIR>/button.tsx',
    source: 'shadcn-cli',
    primitive: 'base-ui',
    notes: 'ok',
  }

  const okCase = runLockCase('ok', ['button.tsx', 'button.types.ts'], [baseEntry])
  const extraCase = runLockCase('extra', ['button.tsx', 'extra.tsx'], [baseEntry])
  const missingCase = runLockCase('missing', [], [baseEntry])
  const dupCase = runLockCase('dup', ['button.tsx'], [baseEntry, baseEntry])
  const nestedCase = runLockCase('nested', ['button.tsx', 'nested/sub.tsx'], [baseEntry])
  const helperTsCase = runLockCase('helper-ts', ['button.tsx', 'helper.ts'], [baseEntry])
  const badSourceCase = runLockCase(
    'bad-source',
    ['button.tsx'],
    [{ ...baseEntry, source: 'copied-from-blog' }],
  )

  const lockAllPass =
    okCase.status === 0 &&
    extraCase.status === 1 &&
    missingCase.status === 1 &&
    dupCase.status === 1 &&
    nestedCase.status === 1 &&
    helperTsCase.status === 1 &&
    badSourceCase.status === 1
  record(
    '10. check-ui-lock unit tests (ok/extra/missing/dup/nested/helper-ts/bad-source)',
    lockAllPass,
    `ok=${okCase.status}, extra=${extraCase.status}, missing=${missingCase.status}, dup=${dupCase.status}, nested=${nestedCase.status}, helper-ts=${helperTsCase.status}, bad-source=${badSourceCase.status}`,
  )
} finally {
  fs.rmSync(lockTmpRoot, { recursive: true, force: true })
}

// 10b. check-circular.mjs unit tests in OS temp dir
const circularTmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'guard-circular-'))
try {
  const cleanDir = path.join(circularTmpRoot, 'clean')
  fs.mkdirSync(cleanDir, { recursive: true })
  fs.writeFileSync(
    path.join(cleanDir, 'a.ts'),
    "import { b } from './b'\nexport const a = b + 1\n",
    'utf8',
  )
  fs.writeFileSync(path.join(cleanDir, 'b.ts'), 'export const b = 1\n', 'utf8')

  const cycleDir = path.join(circularTmpRoot, 'cycle')
  fs.mkdirSync(cycleDir, { recursive: true })
  fs.writeFileSync(
    path.join(cycleDir, 'a.ts'),
    "import { b } from './b'\nexport const a = () => b\n",
    'utf8',
  )
  fs.writeFileSync(
    path.join(cycleDir, 'b.ts'),
    "import { a } from './a'\nexport const b = () => a\n",
    'utf8',
  )

  const cleanRun = runCmd(process.execPath, [
    checkCircularPath,
    '--dir',
    cleanDir,
    '--max-cycles',
    '0',
  ])
  const cycleFailRun = runCmd(process.execPath, [
    checkCircularPath,
    '--dir',
    cycleDir,
    '--max-cycles',
    '0',
  ])
  const cyclePassRun = runCmd(process.execPath, [
    checkCircularPath,
    '--dir',
    cycleDir,
    '--max-cycles',
    '1',
  ])
  const cycleReportRun = runCmd(process.execPath, [
    checkCircularPath,
    '--dir',
    cycleDir,
    '--max-cycles',
    '0',
    '--no-exit-code',
  ])

  const circularAllPass =
    cleanRun.status === 0 &&
    cycleFailRun.status === 1 &&
    cyclePassRun.status === 0 &&
    cycleReportRun.status === 0
  record(
    '10b. check-circular unit tests (clean/cycle-fail/cycle-pass/report)',
    circularAllPass,
    `clean=${cleanRun.status}, cycleFail=${cycleFailRun.status}, cyclePass=${cyclePassRun.status}, report=${cycleReportRun.status}`,
  )
} finally {
  fs.rmSync(circularTmpRoot, { recursive: true, force: true })
}

// 11. Portability leak audit inside agent-guard/
// Split tokens avoid self-matching inside verify-guard.mjs itself.
const leakTerms = [
  ['pol', 'aris'].join(''),
  ['hoss', 'eini'].join(''),
  ['hoss', 'eni'].join(''),
  ['ui-', 'v2'].join(''),
  ['kpi-', 'card'].join(''),
  ['dist', '_new'].join(''),
  ['public/', 'lib'].join(''),
  ['tag-', 'check'].join(''),
  ['ws-', 'manager'].join(''),
]
const leakHits = []
for (const filePath of walkTextFiles(agentGuardDir)) {
  const rel = path.relative(rootDir, filePath).split(path.sep).join('/')
  const content = fs.readFileSync(filePath, 'utf8').toLowerCase()
  for (const term of leakTerms) {
    if (content.includes(term)) {
      leakHits.push(`${rel}: ${term}`)
    }
  }
}
record(
  '11. Portability leak audit (0 repo-specific strings in agent-guard/)',
  leakHits.length === 0,
  leakHits.length === 0 ? '0 hits' : leakHits.join('; '),
)

const failed = resultsLog.filter((item) => !item.passed)
console.log(
  `\nSummary: ${resultsLog.length - failed.length}/${resultsLog.length} checks passed.`,
)
if (failed.length > 0) {
  process.exit(1)
}
