import jsxA11y from 'eslint-plugin-jsx-a11y'
import reactRefresh from 'eslint-plugin-react-refresh'
import sonarjs from 'eslint-plugin-sonarjs'
import { createReactQualityConfig } from './agent-guard/eslint.quality.mjs'

export default createReactQualityConfig({
  ignores: ['dist', 'node_modules'],
  uiDir: 'src/components/ui',
  legacyUiDir: null,
  legacyUiImportGroups: [],
  legacyReplacedUiRegex: null,
  uiBoundaryExceptions: [],
  legacyRawElementFiles: [],
  legacyClickableNonInteractiveFiles: [],
  appRestrictedPaths: [
    {
      name: 'axios',
      message: 'Use the typed API layer from @/lib/api.',
    },
  ],
  appRestrictedPatterns: [
    {
      group: ['@/features/*/*'],
      message: 'Import through the feature public API.',
    },
  ],
  appRestrictedImportIgnores: ['src/lib/api/**', 'src/test/**'],
  uiForbiddenPaths: [
    {
      name: 'zustand',
      message: 'UI primitives must stay pure and independent of Zustand stores.',
    },
    {
      name: '@tanstack/react-query',
      message: 'UI primitives must stay pure and independent of TanStack Query.',
    },
  ],
  uiForbiddenPatterns: [
    {
      group: [
        '@/features',
        '@/features/**',
        '@/app',
        '@/app/**',
        '@/routes',
        '@/routes/**',
        '@/layouts',
        '@/layouts/**',
        '@/lib/api',
        '@/lib/api/**',
        '@/lib/ws',
        '@/lib/ws/**',
      ],
      message: 'UI primitives must stay pure and independent of app layers.',
    },
  ],
  tokenProtectedGlobs: ['src/features/auth/**/*.{ts,tsx}', 'src/lib/api/**/*.ts'],
  enforceArrowFunctionsInTokenFiles: false,
  themeAllowedGlobs: ['src/styles/**', 'src/theme/**'],
  colorPaletteAllowedGlobs: [],
  jsxA11yIgnores: [],
  reactRefreshIgnores: ['src/routes/**'],
  consistentTypeImportsSeverity: 'error',
  // Keep false when tsc -b + verbatimModuleSyntax: true already enforces type-only exports
  // to avoid booting the TypeScript language service on single-file ESLint runs.
  enableTypeAwareLint: false,
  complexityMax: 12,
  maxDepth: 4,
  cognitiveComplexityMax: 15,
  sonarjsPlugin: sonarjs,
  jsxA11yPlugin: jsxA11y,
  reactRefreshPlugin: reactRefresh,
  extraConfigs: [],
})
