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
