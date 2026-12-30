import fs from 'node:fs'
import path from 'node:path'

const rootDir = process.cwd()

const ALLOWED_SOURCES = new Set(['shadcn-cli', 'migrated-from-radix', 'custom'])

const normalizePosix = (filePath) => filePath.split(path.sep).join('/')

const formatDisplayPath = (absPath) => {
  const rel = path.relative(rootDir, absPath)
  if (!rel.startsWith('..') && !path.isAbsolute(rel)) {
    return normalizePosix(rel)
  }

  return normalizePosix(absPath)
}

const stripJsonComments = (raw) =>
  raw
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/^\s*\/\/.*$/gm, '')
    .replace(/,(\s*[}\]])/g, '$1')

const readTsconfigPaths = () => {
  const merged = {}

  for (const fileName of ['tsconfig.json', 'tsconfig.app.json']) {
    const tsconfigPath = path.resolve(rootDir, fileName)
    if (!fs.existsSync(tsconfigPath)) {
      continue
    }

    try {
      const parsed = JSON.parse(stripJsonComments(fs.readFileSync(tsconfigPath, 'utf8')))
      const paths = parsed?.compilerOptions?.paths
      if (paths && typeof paths === 'object') {
        Object.assign(merged, paths)
      }
    } catch {
      // ignore unparseable tsconfig variants
    }
  }

  return merged
}

const resolveAliasWithTsconfig = (aliasValue) => {
  const paths = readTsconfigPaths()

  for (const [pattern, targets] of Object.entries(paths)) {
    if (!Array.isArray(targets) || targets.length === 0) {
      continue
    }

    if (pattern.endsWith('/*') && typeof targets[0] === 'string') {
      const prefix = pattern.slice(0, -1)
      if (aliasValue.startsWith(prefix)) {
        const rest = aliasValue.slice(prefix.length)
        const targetPrefix = targets[0].replace(/\/\*$/, '').replace(/^\.\//, '')
        return normalizePosix(path.join(targetPrefix, rest))
      }
    } else if (aliasValue === pattern && typeof targets[0] === 'string') {
      return normalizePosix(targets[0].replace(/^\.\//, ''))
    }
  }

  return null
}

const resolveUiDirFromComponentsJson = () => {
  const componentsJsonPath = path.resolve(rootDir, 'components.json')
  if (!fs.existsSync(componentsJsonPath)) {
    return null
  }

  try {
    const config = JSON.parse(fs.readFileSync(componentsJsonPath, 'utf8'))
    const uiAlias = config?.aliases?.ui
    if (typeof uiAlias !== 'string' || uiAlias.trim() === '') {
      return null
    }

    const fromTsconfig = resolveAliasWithTsconfig(uiAlias.trim())
    if (fromTsconfig) {
      return fromTsconfig
    }

    if (uiAlias.startsWith('@/')) {
      return `src/${uiAlias.slice(2)}`
    }

    return uiAlias.replace(/^\.\//, '')
  } catch {
    return null
  }
}

const targetDirArg =
  process.argv[2] ?? resolveUiDirFromComponentsJson() ?? 'src/components/ui'
const targetDir = path.resolve(rootDir, targetDirArg)
const lockFilePath = path.join(targetDir, 'components.lock.json')

if (!fs.existsSync(targetDir)) {
  console.error(`[ui:check] Directory not found: ${targetDirArg}`)
  process.exit(1)
}

if (!fs.existsSync(lockFilePath)) {
  console.error(`[ui:check] Lock file not found: ${formatDisplayPath(lockFilePath)}`)
  process.exit(1)
}

let lockData
try {
  lockData = JSON.parse(fs.readFileSync(lockFilePath, 'utf8'))
} catch (error) {
  console.error(`[ui:check] Failed to parse components.lock.json: ${error.message}`)
  process.exit(1)
}

const components = Array.isArray(lockData?.components) ? lockData.components : null
if (!components) {
  console.error('[ui:check] Invalid components.lock.json: expected a "components" array.')
  process.exit(1)
}

const ignoredFileNames = new Set(['index.ts', 'index.tsx', 'components.lock.json'])
const shouldIgnoreFile = (fileName) => {
  if (ignoredFileNames.has(fileName)) return true
  if (fileName.endsWith('.json')) return true
  if (fileName.endsWith('.types.ts')) return true
  if (fileName.endsWith('.test.ts') || fileName.endsWith('.test.tsx')) return true
  if (fileName.endsWith('.spec.ts') || fileName.endsWith('.spec.tsx')) return true
  if (fileName.endsWith('.stories.ts') || fileName.endsWith('.stories.tsx')) return true
  return !(fileName.endsWith('.tsx') || fileName.endsWith('.ts'))
}

const walkFiles = (dirPath) => {
  const results = []
  const entries = fs.readdirSync(dirPath, { withFileTypes: true })

  for (const entry of entries) {
    const fullPath = path.resolve(dirPath, entry.name)
    if (entry.isDirectory()) {
      results.push(...walkFiles(fullPath))
      continue
    }

    if (entry.isFile() && !shouldIgnoreFile(entry.name)) {
      results.push(fullPath)
    }
  }

  return results
}

const diskFiles = walkFiles(targetDir).sort()
const diskFileSet = new Set(diskFiles)

const lockedPaths = []
const lockedPathSet = new Set()
const lockedNameSet = new Set()
const duplicateLockPaths = []
const duplicateLockNames = []
const invalidLockEntries = []

const validateLockEntry = (entry) => {
  const reasons = []

  if (typeof entry?.name !== 'string' || entry.name.trim() === '') {
    reasons.push('missing non-empty "name"')
  }

  if (typeof entry?.path !== 'string' || entry.path.trim() === '') {
    reasons.push('missing non-empty "path"')
  }

  if (typeof entry?.source !== 'string' || !ALLOWED_SOURCES.has(entry.source)) {
    reasons.push(
      `invalid "source" (expected one of: ${Array.from(ALLOWED_SOURCES).join(', ')})`,
    )
  }

  if (typeof entry?.primitive !== 'string' || entry.primitive.trim() === '') {
    reasons.push('missing non-empty "primitive"')
  }

  if (typeof entry?.notes !== 'string') {
    reasons.push('missing string "notes"')
  }

  if (entry?.customized !== undefined && typeof entry.customized !== 'boolean') {
    reasons.push('"customized" must be a boolean when provided')
  }

  return reasons
}

for (const entry of components) {
  const schemaErrors = validateLockEntry(entry)
  if (schemaErrors.length > 0) {
    invalidLockEntries.push(`${JSON.stringify(entry)} (${schemaErrors.join('; ')})`)
    continue
  }

  const normalizedName = entry.name.trim()
  if (lockedNameSet.has(normalizedName)) {
    duplicateLockNames.push(normalizedName)
  } else {
    lockedNameSet.add(normalizedName)
  }

  const resolvedPath = path.resolve(rootDir, entry.path)
  if (lockedPathSet.has(resolvedPath)) {
    duplicateLockPaths.push(formatDisplayPath(resolvedPath))
    continue
  }

  lockedPathSet.add(resolvedPath)
  lockedPaths.push(resolvedPath)
}

const unlockedFiles = diskFiles.filter((filePath) => !lockedPathSet.has(filePath))
const missingFiles = lockedPaths.filter((filePath) => !diskFileSet.has(filePath))

const hasErrors =
  invalidLockEntries.length > 0 ||
  duplicateLockNames.length > 0 ||
  duplicateLockPaths.length > 0 ||
  unlockedFiles.length > 0 ||
  missingFiles.length > 0

if (hasErrors) {
  console.error(`[ui:check] Lock integrity check failed for ${targetDirArg}:`)

  if (invalidLockEntries.length > 0) {
    console.error('  Invalid lock entries:')
    for (const entry of invalidLockEntries) {
      console.error(`    - ${entry}`)
    }
  }

  if (duplicateLockNames.length > 0) {
    console.error('  Duplicate lock entry names:')
    for (const name of duplicateLockNames) {
      console.error(`    - ${name}`)
    }
  }

  if (duplicateLockPaths.length > 0) {
    console.error('  Duplicate lock entry paths:')
    for (const filePath of duplicateLockPaths) {
      console.error(`    - ${filePath}`)
    }
  }

  if (unlockedFiles.length > 0) {
    console.error('  Files on disk missing from components.lock.json:')
    for (const filePath of unlockedFiles) {
      console.error(`    - ${formatDisplayPath(filePath)}`)
    }
  }

  if (missingFiles.length > 0) {
    console.error('  Lock entries pointing to missing or excluded files on disk:')
    for (const filePath of missingFiles) {
      console.error(`    - ${formatDisplayPath(filePath)}`)
    }
  }

  process.exit(1)
}

console.log(
  `[ui:check] OK — ${lockedPaths.length} components verified in ${targetDirArg}.`,
)
