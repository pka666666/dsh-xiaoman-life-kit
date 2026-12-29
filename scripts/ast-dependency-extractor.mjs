// Audit-only adapter for an Acorn-compatible parser. No runtime package dependency.
export function extractAstDependencies(source, parse) {
  const options = { ecmaVersion: 'latest', locations: true }
  let tree
  try { tree = parse(source, { ...options, sourceType: 'module' }) }
  catch (moduleError) {
    try { tree = parse(source, { ...options, sourceType: 'script' }) }
    catch (scriptError) { throw new AggregateError([moduleError, scriptError], 'JavaScript dependency parse failed') }
  }
  const literals = [], dynamic = []
  function record(node, argument, kind) {
    const line = node.loc.start.line
    if (argument?.type === 'Literal' && typeof argument.value === 'string') {
      const bindings = node.specifiers?.map(s => s.imported?.name ?? s.local?.name ?? '*')
      literals.push({ spec: argument.value, kind, line, ...(bindings ? {bindings} : {}) })
    } else dynamic.push({ kind, line, operand: argument?.type === 'Identifier' ? argument.name : argument?.type ?? 'missing' })
  }
  function visit(node) {
    if (!node || typeof node.type !== 'string') return
    if (['ImportDeclaration','ExportNamedDeclaration','ExportAllDeclaration'].includes(node.type) && node.source)
      record(node, node.source, 'static')
    if (node.type === 'ImportExpression') record(node, node.source, 'import')
    if (node.type === 'CallExpression' && node.callee?.type === 'Identifier' && node.callee.name === 'require')
      record(node, node.arguments[0], 'require')
    for (const value of Object.values(node)) {
      if (Array.isArray(value)) value.forEach(visit)
      else if (value && typeof value === 'object') visit(value)
    }
  }
  visit(tree)
  return { literals, dynamic }
}
