import fs from 'node:fs'
import path from 'node:path'
import madge from 'madge'

const DEFAULT_EXCLUDE =
  'routeTree\\.gen\\.ts|/tests/|/mocks/|^test/|\\.test\\.(ts|tsx)$|\\.spec\\.(ts|tsx)$|\\.stories\\.(ts|tsx)$'

const rootDir = process.cwd()

const parseValueFlag = (flag) => {
  const prefix = `${flag}=`
  for (let index = 2; index < process.argv.length; index += 1) {
    const arg = process.argv[index]
    if (arg === flag) {
      return index + 1 < process.argv.length ? process.argv[index + 1] : null
    }

    if (arg.startsWith(prefix)) {
      return arg.slice(prefix.length)
    }
  }

  return null
}

const hasFlag = (flag) => process.argv.includes(flag)

const isInsideDir = (candidatePath, parentDir) => {
  const rel = path.relative(parentDir, candidatePath)
  return !rel.startsWith('..') && !path.isAbsolute(rel)
}

const resolveDefaultTsConfig = () => {
  for (const candidate of ['tsconfig.app.json', 'tsconfig.json']) {
    const absPath = path.resolve(rootDir, candidate)
    if (fs.existsSync(absPath)) {
      return candidate
    }
  }

  return null
}

const dirArg = parseValueFlag('--dir') ?? 'src'
const targetDir = path.resolve(rootDir, dirArg)
const explicitTsConfig = parseValueFlag('--tsconfig')
const maxCyclesArg = parseValueFlag('--max-cycles')
const excludePattern = parseValueFlag('--exclude') ?? DEFAULT_EXCLUDE
const noExitCode = hasFlag('--no-exit-code')

const maxCycles = maxCyclesArg === null ? 0 : Number(maxCyclesArg)
if (!Number.isInteger(maxCycles) || maxCycles < 0) {
  console.error(
    `[deps:circular] Invalid --max-cycles value '${maxCyclesArg}'. Expected a non-negative integer.`,
  )
  process.exit(1)
}

if (!fs.existsSync(targetDir)) {
  console.error(`[deps:circular] Directory not found: ${dirArg}`)
  process.exit(1)
}

let excludeRegExp = []
if (excludePattern !== '') {
  try {
    excludeRegExp = [new RegExp(excludePattern)]
  } catch (error) {
    console.error(
      `[deps:circular] Invalid --exclude regex '${excludePattern}': ${error.message}`,
    )
    process.exit(1)
  }
}

const tsConfig =
  explicitTsConfig ?? (isInsideDir(targetDir, rootDir) ? resolveDefaultTsConfig() : null)

if (explicitTsConfig && !fs.existsSync(path.resolve(rootDir, explicitTsConfig))) {
  console.error(`[deps:circular] tsconfig not found: ${explicitTsConfig}`)
  process.exit(1)
}

const madgeOptions = {
  fileExtensions: ['ts', 'tsx'],
  excludeRegExp,
}

if (tsConfig) {
  madgeOptions.tsConfig = path.resolve(rootDir, tsConfig)
}

try {
  const result = await madge(targetDir, madgeOptions)
  const cycles = result.circular()

  if (cycles.length > 0) {
    console.log(`[deps:circular] Cycles in ${dirArg}:`)
    cycles.forEach((cycle, index) => {
      console.log(`  ${index + 1}) ${cycle.join(' > ')}`)
    })
  }

  if (cycles.length > maxCycles) {
    if (noExitCode) {
      console.log(
        `[deps:circular] REPORT — Found ${cycles.length} circular dependencies (max allowed: ${maxCycles}; --no-exit-code enabled).`,
      )
      process.exit(0)
    }

    console.error(
      `[deps:circular] FAIL — Found ${cycles.length} circular dependencies, exceeding --max-cycles=${maxCycles}.`,
    )
    process.exit(1)
  }

  console.log(
    `[deps:circular] OK — ${cycles.length} circular dependencies (max allowed: ${maxCycles}).`,
  )

  if (cycles.length < maxCycles) {
    console.log(
      `[deps:circular] Hint: lower --max-cycles to ${cycles.length} to tighten the ratchet.`,
    )
  }

  process.exit(0)
} catch (error) {
  console.error(`[deps:circular] Failed to analyze dependencies: ${error.message}`)
  process.exit(1)
}
