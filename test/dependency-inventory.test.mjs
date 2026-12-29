import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { scanDependencies, findCycles } from '../scripts/dependency-inventory.mjs'

test('inventory resolves cross-root edges and records missing and external dependencies', t=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'dep-test-'))
 t.after(()=>fs.rmSync(root,{recursive:true,force:true}))
 for(const name of ['life','shared']) fs.mkdirSync(path.join(root,name))
 fs.writeFileSync(path.join(root,'life','a.mjs'),"import '../shared/b.mjs';\nimport 'node:fs';\nimport './missing.mjs';\n")
 fs.writeFileSync(path.join(root,'shared','b.mjs'),"export const b=1")
 const g=scanDependencies(['life','shared'].map(n=>[n,path.join(root,n)]))
 assert.deepEqual(g.nodes,['life/a.mjs','shared/b.mjs'])
 assert.deepEqual(g.edges,[{from:'life/a.mjs',to:'shared/b.mjs',spec:'../shared/b.mjs'}])
 assert.equal(g.unresolved.length,1)
 assert.equal(g.external.length,1)
 assert.deepEqual(findCycles(g),[])
})
test('cycle detection distinguishes self loops, connected cycles and acyclic edges',()=>{
 const nodes=['a','b','c','d','e']
 const edges=[['a','b'],['b','a'],['b','c'],['c','c'],['d','e']].map(([from,to])=>({from,to}))
 assert.deepEqual(findCycles({nodes,edges}),[['a','b'],['c']])
 assert.throws(()=>findCycles({nodes,edges:[{from:'a',to:'missing'}]}))
})

test('inventory records literal dynamic imports and computed import candidates', t=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'dep-dynamic-'))
 t.after(()=>fs.rmSync(root,{recursive:true,force:true}))
 fs.writeFileSync(path.join(root,'a.mjs'),"import('./b.mjs');\nimport(target);\n")
 fs.writeFileSync(path.join(root,'b.mjs'),'export const b=1')
 const g=scanDependencies([['fixture',root]])
 assert.deepEqual(g.edges,[{from:'fixture/a.mjs',to:'fixture/b.mjs',spec:'./b.mjs'}])
 assert.ok(g.dynamic.some(d=>d.from==='fixture/a.mjs'&&d.line===2))
 assert.equal(g.unresolved.length,0)
})
test('inventory detects literal CommonJS dependencies and index resolution', t=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'dep-cjs-'))
 t.after(()=>fs.rmSync(root,{recursive:true,force:true}))
 fs.mkdirSync(path.join(root,'sub'))
 fs.writeFileSync(path.join(root,'a.cjs'),"require('./sub');")
 fs.writeFileSync(path.join(root,'sub','index.cjs'),'module.exports=1')
 const g=scanDependencies([['fixture',root]])
 assert.deepEqual(g.edges,[{from:'fixture/a.cjs',to:'fixture/sub/index.cjs',spec:'./sub'}])
 assert.equal(g.unresolved.length,0)
})
