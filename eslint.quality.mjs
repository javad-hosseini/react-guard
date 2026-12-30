import js from '@eslint/js'
import reactHooks from 'eslint-plugin-react-hooks'
import tseslint from 'typescript-eslint'
import eslintConfigPrettier from 'eslint-config-prettier'

const ARBITRARY_TW_COLOR_PATTERN =
  /\b(?:bg|text|border|ring|outline|fill|stroke|from|via|to|shadow|decoration|caret|accent|divide|placeholder)-\[\s*(?:#|rgba?\(|hsla?\(|oklch\(|oklab\(|lab\(|lch\(|hwb\(|color\()/i

const EXACT_HEX_COLOR_PATTERN =
  /^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{4}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})$/

// Matches hex colors embedded in CSS/style declarations or SVG attributes while
// avoiding prose/ID false positives such as "Issue #123", "Step #000", or "/docs#cafe".
const CONTEXT_HEX_COLOR_PATTERN =
  /(?:[:(=,]\s*|\b(?:solid|dashed|dotted)\s+|\bgradient\([^)]*|\b(?:stop-color|fill|stroke|color|background|border|outline|shadow)\s*[:=]\s*["']?)(#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{4}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8}))(?![0-9a-fA-F\w])/i

// Matches rgb/rgba/hsl/hsla/oklch/oklab/lab/lch/hwb/color(...) calls without matching
// `color-mix(in oklch, var(--...))` where `color` is followed by `-mix` and `oklch` is
// not followed by `(`.
const COLOR_FUNCTION_PATTERN =
  /(?<![-\w])(?:rgba?|hsla?|oklch|oklab|lab|lch|hwb|color)\s*\(/i

const RAW_HTML_CONTROLS = new Set([
  'input',
  'button',
  'select',
  'textarea',
  'table',
  'dialog',
])

const NON_INTERACTIVE_CLICKABLE_TAGS = new Set([
  'div',
  'span',
  'p',
  'section',
  'article',
  'li',
  'tr',
  'td',
  'img',
  'svg',
])

const ALLOWED_COMPOSITE_ROLES = new Set([
  'option',
  'menuitem',
  'menuitemcheckbox',
  'menuitemradio',
  'tab',
  'treeitem',
  'gridcell',
  'row',
])

const findHardcodedColor = (value) => {
  const twMatch = value.match(ARBITRARY_TW_COLOR_PATTERN)
  if (twMatch) {
    return twMatch[0]
  }

  const fnMatch = value.match(COLOR_FUNCTION_PATTERN)
  if (fnMatch) {
    return fnMatch[0]
  }

  const trimmed = value.trim()
  if (EXACT_HEX_COLOR_PATTERN.test(trimmed)) {
    return trimmed
  }

  const contextHexMatch = value.match(CONTEXT_HEX_COLOR_PATTERN)
  if (contextHexMatch) {
    return contextHexMatch[1] ?? contextHexMatch[0]
  }

  return null
}

const getStaticAttributeValue = (attribute) => {
  if (!attribute?.value) {
    return null
  }

  if (attribute.value.type === 'Literal' && typeof attribute.value.value === 'string') {
    return attribute.value.value
  }

  if (
    attribute.value.type === 'JSXExpressionContainer' &&
    attribute.value.expression?.type === 'Literal' &&
    typeof attribute.value.expression.value === 'string'
  ) {
    return attribute.value.expression.value
  }

  return null
}

const hasAttribute = (node, attrName) =>
  node.attributes.some(
    (attr) => attr.type === 'JSXAttribute' && attr.name?.name === attrName,
  )

const isAccessibleCompositeWidget = (node) => {
  const roleAttr = node.attributes.find(
    (attr) => attr.type === 'JSXAttribute' && attr.name?.name === 'role',
  )
  const roleValue = getStaticAttributeValue(roleAttr)

  if (!roleValue || !ALLOWED_COMPOSITE_ROLES.has(roleValue)) {
    return false
  }

  const hasTabIndex = hasAttribute(node, 'tabIndex')
  const hasKeyHandler = hasAttribute(node, 'onKeyDown') || hasAttribute(node, 'onKeyUp')

  return hasTabIndex && hasKeyHandler
}

const getStaticStringSource = (node) => {
  if (!node) {
    return null
  }

  if (node.type === 'Literal' && typeof node.value === 'string') {
    return node.value
  }

  return null
}

const createGuardPlugin = ({ legacyReplacedUiRegex, uiDir }) => ({
  meta: {
    name: 'guard',
  },
  rules: {
    'no-raw-html-control': {
      meta: {
        type: 'suggestion',
        docs: {
          description:
            'Disallow raw HTML control elements outside primary UI, legacy UI, test, and mock directories.',
        },
        schema: [],
      },
      create(context) {
        return {
          JSXOpeningElement(node) {
            if (
              node.name?.type !== 'JSXIdentifier' ||
              !RAW_HTML_CONTROLS.has(node.name.name)
            ) {
              return
            }

            context.report({
              node,
              message: `Use a primitive from '${uiDir}' instead of a raw HTML <${node.name.name}> control element.`,
            })
          },
        }
      },
    },
    'no-legacy-ui-import': {
      meta: {
        type: 'suggestion',
        docs: {
          description:
            'Warn when importing, re-exporting, or dynamically importing legacy UI modules that have replacements in the primary UI directory.',
        },
        schema: [],
      },
      create(context) {
        if (!legacyReplacedUiRegex) {
          return {}
        }

        const checkSourceNode = (sourceNode) => {
          const source = getStaticStringSource(sourceNode)
          if (!source) {
            return
          }

          const match = source.match(legacyReplacedUiRegex)
          if (!match) {
            return
          }

          const legacyName = match[1] ?? source

          context.report({
            node: sourceNode,
            message: `Legacy UI import '${source}' (${legacyName}) has a replacement in '${uiDir}'.`,
          })
        }

        return {
          ImportDeclaration(node) {
            checkSourceNode(node.source)
          },
          ExportNamedDeclaration(node) {
            if (node.source) {
              checkSourceNode(node.source)
            }
          },
          ExportAllDeclaration(node) {
            checkSourceNode(node.source)
          },
          ImportExpression(node) {
            checkSourceNode(node.source)
          },
        }
      },
    },
    'no-clickable-non-interactive': {
      meta: {
        type: 'suggestion',
        docs: {
          description:
            'Disallow onClick handlers on non-interactive HTML elements unless implementing an accessible ARIA composite widget.',
        },
        schema: [],
      },
      create(context) {
        return {
          JSXOpeningElement(node) {
            if (
              node.name?.type !== 'JSXIdentifier' ||
              !NON_INTERACTIVE_CLICKABLE_TAGS.has(node.name.name)
            ) {
              return
            }

            if (!hasAttribute(node, 'onClick')) {
              return
            }

            if (isAccessibleCompositeWidget(node)) {
              return
            }

            context.report({
              node,
              message: `Use an interactive Button or primitive from '${uiDir}' instead of a clickable <${node.name.name}>.`,
            })
          },
        }
      },
    },
    'no-hardcoded-color': {
      meta: {
        type: 'suggestion',
        docs: {
          description:
            'Warn when hardcoding hex, CSS color function calls, or Tailwind arbitrary color classes.',
        },
        schema: [],
      },
      create(context) {
        const checkString = (node, value) => {
          if (typeof value !== 'string' || value.length < 4) {
            return
          }

          const found = findHardcodedColor(value)
          if (!found) {
            return
          }

          context.report({
            node,
            message: `Avoid hardcoded color literal '${found}'. Use centralized CSS/theme tokens instead.`,
          })
        }

        return {
          Literal(node) {
            checkString(node, node.value)
          },
          TemplateElement(node) {
            checkString(node, node.value?.raw)
          },
        }
      },
    },
  },
})

const downgradeRulesToWarn = (rules = {}) =>
  Object.fromEntries(
    Object.entries(rules).map(([rule, value]) => {
      if (Array.isArray(value)) {
        return [rule, ['warn', ...value.slice(1)]]
      }

      return [rule, value === 'off' || value === 0 ? 'off' : 'warn']
    }),
  )

const toDirGlob = (dir) => {
  const normalized = dir.replace(/\/+$/, '')
  return `${normalized}/**`
}

export const createReactQualityConfig = (options = {}) => {
  const {
    ignores = ['dist', 'node_modules'],
    uiDir = 'src/components/ui',
    legacyUiDir = null,
    legacyUiImportGroups = [],
    legacyReplacedUiRegex = null,
    uiBoundaryExceptions = [],
    legacyRawElementFiles = [],
    legacyClickableNonInteractiveFiles = [],
    appRestrictedPaths = [],
    appRestrictedPatterns = [],
    appRestrictedImportIgnores = [],
    uiForbiddenPaths = [],
    uiForbiddenPatterns = [],
    tokenProtectedGlobs = [],
    enforceArrowFunctionsInTokenFiles = false,
    themeAllowedGlobs = ['src/styles/**', 'src/theme/**'],
    colorPaletteAllowedGlobs = [],
    jsxA11yIgnores = [],
    testAndMockGlobs = [
      'src/test/**',
      '**/tests/**',
      '**/mocks/**',
      '**/*.test.{ts,tsx}',
      '**/*.spec.{ts,tsx}',
    ],
    reactRefreshIgnores = [],
    consistentTypeImportsSeverity = 'error',
    enableTypeAwareLint = false,
    forbidHardcodedColors = true,
    complexityMax = 12,
    maxDepth = 4,
    maxLinesPerFunction = 150,
    maxLines = 350,
    sonarjsPlugin = null,
    cognitiveComplexityMax = 15,
    sonarjsExtraRules = {},
    jsxA11yPlugin = null,
    reactRefreshPlugin = null,
    extraConfigs = [],
  } = options

  const uiGlob = toDirGlob(uiDir)
  const legacyUiGlob = legacyUiDir ? toDirGlob(legacyUiDir) : null
  const uiIgnoreGlobs = legacyUiGlob ? [legacyUiGlob, uiGlob] : [uiGlob]
  const legacyOnlyIgnores = legacyUiGlob ? [legacyUiGlob] : []
  const nonUiIgnores = [...uiIgnoreGlobs, ...testAndMockGlobs]
  const guardPlugin = createGuardPlugin({
    legacyReplacedUiRegex,
    uiDir,
  })

  const uiPurityPaths = [...appRestrictedPaths, ...uiForbiddenPaths]
  const uiExceptionFiles = uiBoundaryExceptions.flatMap((entry) => entry.files)

  const configs = [
    {
      ignores: [...ignores, 'agent-guard/templates/**'],
    },
    {
      linterOptions: {
        reportUnusedDisableDirectives: 'error',
      },
    },
    js.configs.recommended,
    ...tseslint.configs.recommended,
    reactHooks.configs['recommended-latest'],
    {
      files: ['src/**/*.{ts,tsx}'],
      rules: {
        '@typescript-eslint/no-explicit-any': 'error',
        '@typescript-eslint/ban-ts-comment': [
          'error',
          {
            'ts-ignore': true,
            'ts-expect-error': 'allow-with-description',
          },
        ],
        '@typescript-eslint/consistent-type-imports': [
          consistentTypeImportsSeverity,
          {
            prefer: 'type-imports',
            fixStyle: 'inline-type-imports',
          },
        ],
      },
    },
    {
      files: ['src/**/*.{ts,tsx}'],
      ignores: testAndMockGlobs,
      rules: {
        '@typescript-eslint/no-non-null-assertion': 'warn',
      },
    },
  ]

  if (appRestrictedPaths.length > 0 || appRestrictedPatterns.length > 0) {
    configs.push({
      files: ['src/**/*.{ts,tsx}'],
      ignores: appRestrictedImportIgnores,
      rules: {
        'no-restricted-imports': [
          'error',
          {
            paths: appRestrictedPaths,
            patterns: appRestrictedPatterns,
          },
        ],
      },
    })
  }

  const uiBasePatterns = [...uiForbiddenPatterns]
  if (legacyUiImportGroups.length > 0) {
    uiBasePatterns.push({
      group: legacyUiImportGroups,
      message: `Primitives in '${uiDir}' must not import legacy UI modules.`,
    })
  }

  if (uiPurityPaths.length > 0 || uiBasePatterns.length > 0) {
    configs.push({
      files: [`${uiDir.replace(/\/+$/, '')}/**/*.{ts,tsx}`],
      ignores: uiExceptionFiles,
      rules: {
        'no-restricted-imports': [
          'error',
          {
            paths: uiPurityPaths,
            patterns: uiBasePatterns,
          },
        ],
      },
    })
  }

  for (const exception of uiBoundaryExceptions) {
    const exceptionPatterns = [...uiForbiddenPatterns, ...(exception.patterns ?? [])]

    configs.push({
      files: exception.files,
      rules: {
        'no-restricted-imports': [
          'error',
          {
            paths: [...uiPurityPaths, ...(exception.paths ?? [])],
            patterns: exceptionPatterns,
          },
        ],
      },
    })
  }

  if (legacyReplacedUiRegex) {
    configs.push({
      files: ['src/**/*.{ts,tsx}'],
      ignores: [...legacyOnlyIgnores, ...testAndMockGlobs],
      plugins: {
        guard: guardPlugin,
      },
      rules: {
        'guard/no-legacy-ui-import': 'warn',
      },
    })
  }

  if (forbidHardcodedColors) {
    configs.push({
      files: ['src/**/*.{ts,tsx}'],
      ignores: [
        ...themeAllowedGlobs,
        ...colorPaletteAllowedGlobs,
        ...legacyOnlyIgnores,
        ...testAndMockGlobs,
      ],
      plugins: {
        guard: guardPlugin,
      },
      rules: {
        'guard/no-hardcoded-color': 'warn',
      },
    })
  }

  configs.push({
    files: ['src/**/*.{ts,tsx}'],
    ignores: nonUiIgnores,
    plugins: {
      guard: guardPlugin,
    },
    rules: {
      'guard/no-raw-html-control': 'error',
      'guard/no-clickable-non-interactive': 'error',
      complexity: ['warn', complexityMax],
      'max-depth': ['warn', maxDepth],
      'max-lines-per-function': [
        'warn',
        {
          max: maxLinesPerFunction,
          skipBlankLines: true,
          skipComments: true,
        },
      ],
      'max-lines': [
        'warn',
        {
          max: maxLines,
          skipBlankLines: true,
          skipComments: true,
        },
      ],
    },
  })

  if (sonarjsPlugin?.rules) {
    // Curated syntax-only, zero-overlap SonarJS rules (no type info required).
    const curatedSonarjsRules = {
      'cognitive-complexity': ['warn', cognitiveComplexityMax],
      'no-identical-functions': 'warn',
      'no-duplicated-branches': 'warn',
      'no-all-duplicated-branches': 'warn',
      'no-identical-conditions': 'warn',
      'no-collapsible-if': 'warn',
      'no-redundant-boolean': 'warn',
      'no-redundant-jump': 'warn',
      'no-nested-conditional': 'warn',
      'no-nested-template-literals': 'warn',
      'no-nested-switch': 'warn',
      'no-inverted-boolean-check': 'warn',
    }

    const sonarjsRules = {}
    for (const [ruleName, ruleConfig] of Object.entries(curatedSonarjsRules)) {
      if (sonarjsPlugin.rules[ruleName]) {
        sonarjsRules[`sonarjs/${ruleName}`] = ruleConfig
      }
    }

    Object.assign(sonarjsRules, sonarjsExtraRules)

    if (Object.keys(sonarjsRules).length > 0) {
      configs.push({
        files: ['src/**/*.{ts,tsx}'],
        ignores: nonUiIgnores,
        plugins: {
          sonarjs: sonarjsPlugin,
        },
        rules: sonarjsRules,
      })
    }
  }

  if (legacyRawElementFiles.length > 0) {
    configs.push({
      files: legacyRawElementFiles,
      plugins: {
        guard: guardPlugin,
      },
      rules: {
        'guard/no-raw-html-control': 'warn',
      },
    })
  }

  if (legacyClickableNonInteractiveFiles.length > 0) {
    configs.push({
      files: legacyClickableNonInteractiveFiles,
      plugins: {
        guard: guardPlugin,
      },
      rules: {
        'guard/no-clickable-non-interactive': 'warn',
      },
    })
  }

  if (legacyUiGlob) {
    configs.push({
      files: [`${legacyUiDir.replace(/\/+$/, '')}/**/*.{ts,tsx}`],
      rules: {
        '@typescript-eslint/no-empty-object-type': 'off',
      },
    })
  }

  if (tokenProtectedGlobs.length > 0) {
    const tokenRules = {
      'no-restricted-globals': [
        'error',
        {
          name: 'localStorage',
          message: 'Never persist tokens.',
        },
        {
          name: 'sessionStorage',
          message: 'Never persist tokens.',
        },
      ],
      'no-restricted-properties': [
        'error',
        {
          object: 'window',
          property: 'localStorage',
          message: 'Never persist tokens.',
        },
        {
          object: 'window',
          property: 'sessionStorage',
          message: 'Never persist tokens.',
        },
        {
          object: 'globalThis',
          property: 'localStorage',
          message: 'Never persist tokens.',
        },
        {
          object: 'globalThis',
          property: 'sessionStorage',
          message: 'Never persist tokens.',
        },
        {
          object: 'self',
          property: 'localStorage',
          message: 'Never persist tokens.',
        },
        {
          object: 'self',
          property: 'sessionStorage',
          message: 'Never persist tokens.',
        },
      ],
    }

    if (enforceArrowFunctionsInTokenFiles) {
      tokenRules['func-style'] = ['error', 'expression']
      tokenRules['prefer-arrow-callback'] = 'error'
    }

    configs.push({
      files: tokenProtectedGlobs,
      rules: tokenRules,
    })
  }

  if (enableTypeAwareLint) {
    configs.push({
      files: ['src/**/*.{ts,tsx}'],
      languageOptions: {
        parserOptions: {
          projectService: true,
        },
      },
      rules: {
        '@typescript-eslint/consistent-type-exports': [
          'error',
          {
            fixMixedExportsWithInlineTypeSpecifier: true,
          },
        ],
      },
    })
  }

  if (jsxA11yPlugin?.flatConfigs?.recommended) {
    configs.push({
      files: ['src/**/*.{ts,tsx}'],
      ignores: [...legacyOnlyIgnores, ...testAndMockGlobs, ...jsxA11yIgnores],
      plugins: {
        'jsx-a11y': jsxA11yPlugin,
      },
      languageOptions: jsxA11yPlugin.flatConfigs.recommended.languageOptions,
      rules: downgradeRulesToWarn(jsxA11yPlugin.flatConfigs.recommended.rules),
    })
  }

  if (reactRefreshPlugin) {
    configs.push({
      files: ['src/**/*.tsx'],
      ignores: [...uiIgnoreGlobs, ...reactRefreshIgnores, ...testAndMockGlobs],
      plugins: {
        'react-refresh': reactRefreshPlugin,
      },
      rules: {
        'react-refresh/only-export-components': [
          'warn',
          {
            allowConstantExport: true,
          },
        ],
      },
    })
  }

  configs.push({
    files: ['scripts/**/*.{js,mjs}', 'agent-guard/**/*.{js,mjs}'],
    languageOptions: {
      globals: {
        console: 'readonly',
        process: 'readonly',
      },
    },
  })

  if (extraConfigs.length > 0) {
    configs.push(...extraConfigs)
  }

  configs.push(eslintConfigPrettier)

  return tseslint.config(...configs)
}
