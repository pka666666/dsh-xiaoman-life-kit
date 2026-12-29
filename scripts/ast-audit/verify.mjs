import assert from 'node:assert/strict'
import { parse } from 'acorn'
import { extractAstDependencies } from '../ast-dependency-extractor.mjs'

const result = extractAstDependencies(`
  // import './fake.js'
  const text = "require('./fake2.js')"
  import {
    value
  } from './real.js'
  export * from './export.js'
  import('./dynamic.js')
  import(target)
  require('./common.cjs')
  require(variable)
`, parse)
assert.deepEqual(result.literals.map(x => [x.kind,x.spec]), [
  ['static','./real.js'], ['static','./export.js'],
  ['import','./dynamic.js'], ['require','./common.cjs']
])
assert.deepEqual(result.dynamic.map(x => x.kind), ['import','require'])
assert.equal(result.literals[0].line, 4)
assert.throws(() => extractAstDependencies('import {', parse), AggregateError)
assert.equal(extractAstDependencies("return require('./legacy.cjs')", (source, options) =>
  parse(source, {...options, allowReturnOutsideFunction: options.sourceType === 'script'})
).literals[0].spec, './legacy.cjs')
console.log('[ast-audit] Acorn extraction fixtures passed')

import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { scanDependencies, findCycles } from '../dependency-inventory.mjs'
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ast-graph-'))
try {
  fs.writeFileSync(path.join(root,'a.mjs'), "// import './ghost.mjs'\nimport {\n b\n} from './b.mjs';\nimport(target)")
  fs.writeFileSync(path.join(root,'b.mjs'), "import './a.mjs'; export const b=1")
  const graph = scanDependencies([['fixture',root]], source => extractAstDependencies(source,parse))
  assert.deepEqual(graph.edges.map(({from,to})=>[from,to]), [['fixture/a.mjs','fixture/b.mjs'],['fixture/b.mjs','fixture/a.mjs']])
  assert.deepEqual(graph.edges[0].bindings, ['b'])
  assert.equal(graph.edges[0].line,2)
  assert.equal(graph.dynamic[0].operand,'target')
  assert.deepEqual(graph.unresolved, [])
  assert.equal(graph.dynamic.length,1)
  assert.deepEqual(findCycles(graph), [['fixture/a.mjs','fixture/b.mjs']])
  fs.writeFileSync(path.join(root,'broken.mjs'), 'import {')
  assert.throws(()=>scanDependencies([['fixture',root]],source=>extractAstDependencies(source,parse)),AggregateError)
} finally { fs.rmSync(root,{recursive:true,force:true}) }
console.log('[ast-audit] graph integration fixtures passed')
