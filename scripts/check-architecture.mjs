import { readFileSync } from 'node:fs'
import path from 'node:path'
import ts from 'typescript'

// Read the same aliases and resolution mode as each product compiler. Include
// type-only imports: importing an orchestrator just for a DTO still couples edits.
const projects = [
  ['src', 'tsconfig.json'],
  ['frontend/src', 'frontend/tsconfig.json'],
  ['video/src', 'video/tsconfig.json'],
  ['shared', 'tsconfig.json'],
]
const graph = new Map()
const violations = []
const excluded = ['**/__tests__/**', '**/*.test.*', '**/*.d.ts', '**/test-utils/**', '**/test-utils.tsx', '**/test-setup.tsx']
const relativePath = file => path.relative('.', file).split(path.sep).join('/')
const productRoot = file => projects.find(([root]) => file.startsWith(root + '/'))?.[0]
// Worker composition roots may import anything below them. Everything else
// under src/ must stay unaware of HTTP routing, the cron entrypoint, Hono
// middleware, and the Worker entry module.
const workerUpperLayers = ['src/routes/', 'src/cron/', 'src/middleware/']
const isWorkerUpperLayer = file => file === 'src/index.ts' || workerUpperLayers.some(layer => file.startsWith(layer))

function isTypeOnlyReference(node) {
  if (ts.isImportTypeNode(node) || node.isTypeOnly || node.importClause?.isTypeOnly) return true
  const bindings = node.importClause?.namedBindings ?? node.exportClause
  return !node.importClause?.name && bindings?.elements?.length > 0 &&
    bindings.elements.every(element => element.isTypeOnly)
}

function moduleSpecifier(node) {
  if (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) return node.moduleSpecifier
  if (ts.isImportTypeNode(node) && ts.isLiteralTypeNode(node.argument)) return node.argument.literal
  if (ts.isImportEqualsDeclaration(node) && ts.isExternalModuleReference(node.moduleReference)) {
    return node.moduleReference.expression
  }
  if (ts.isCallExpression(node)) {
    const callee = node.expression
    if (callee.kind === ts.SyntaxKind.ImportKeyword || (ts.isIdentifier(callee) && callee.text === 'require')) {
      return node.arguments[0]
    }
  }
}

for (const [root, configFile] of projects) {
  const config = ts.readConfigFile(configFile, ts.sys.readFile)
  if (config.error) throw new Error(ts.flattenDiagnosticMessageText(config.error.messageText, '\n'))
  const { options } = ts.parseJsonConfigFileContent(config.config, ts.sys, path.resolve(path.dirname(configFile)))
  for (const file of ts.sys.readDirectory(root, ['.ts', '.tsx'], excluded, ['**/*'])) {
    const source = ts.createSourceFile(file, readFileSync(file, 'utf8'), ts.ScriptTarget.Latest, true)
    const deps = new Set()
    function visit(node) {
      const specifier = moduleSpecifier(node)
      if (specifier && ts.isStringLiteralLike(specifier)) {
        const target = ts.resolveModuleName(specifier.text, path.resolve(file), options, ts.sys).resolvedModule
        const dependency = target && relativePath(target.resolvedFileName)
        const localSource = dependency && !dependency.split('/').includes('node_modules') && !dependency.endsWith('.d.ts')
        if (root === 'shared' && !localSource && !isTypeOnlyReference(node)) {
          violations.push(`${file} -> ${specifier.text}: shared runtime dependency must resolve within shared/`)
        }
        if (localSource) {
          deps.add(dependency)
          if (file.startsWith('src/') && !isWorkerUpperLayer(file) && isWorkerUpperLayer(dependency)) {
            violations.push(`${file} -> ${dependency}: lower Worker modules must not import routes, cron, middleware or the entry module`)
          }
          const targetRoot = productRoot(dependency)
          if (targetRoot !== root && targetRoot !== 'shared') {
            violations.push(`${file} -> ${dependency}: product code can share contracts through shared/`)
          }
        }
      } else if (specifier && root === 'shared' && !isTypeOnlyReference(node)) {
        violations.push(`${file}: shared runtime dependency must use a literal module specifier`)
      }
      ts.forEachChild(node, visit)
    }
    visit(source)
    graph.set(relativePath(file), deps)
  }
}

const visited = new Set()
const stack = []
function traverse(file) {
  if (stack.includes(file)) {
    violations.push(stack.slice(stack.indexOf(file)).concat(file).join(' -> '))
    return
  }
  if (visited.has(file)) return
  visited.add(file)
  stack.push(file)
  for (const dependency of graph.get(file)) {
    if (graph.has(dependency)) traverse(dependency)
    else if (productRoot(dependency) && /\.[cm]?[jt]sx?$/.test(dependency)) {
      violations.push(`${file} -> ${dependency}: dependency is outside checked product sources`)
    }
  }
  stack.pop()
}
for (const file of graph.keys()) traverse(file)
if (process.argv.includes('--edges')) {
  for (const [file, dependencies] of graph) {
    for (const dependency of dependencies) if (graph.has(dependency)) console.log(file, '->', dependency)
  }
}
for (const violation of violations) console.error(violation)
console.log(`${graph.size} product modules, ${violations.length} architecture violations`)
process.exitCode = violations.length ? 1 : 0
