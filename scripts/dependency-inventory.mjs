import fs from 'node:fs'
import path from 'node:path'

const slash = s => s.split(path.sep).join('/')
export function scanDependencies(roots, extract = null) {
  const files = new Map()
  const walk = (root, dir, label) => {
    for (const e of fs.readdirSync(dir, {withFileTypes:true})) {
      const p = path.join(dir,e.name)
      if (e.isDirectory() && e.name !== 'node_modules' && e.name !== '.git') walk(root,p,label)
      else if (e.isFile() && /\.(?:mjs|cjs|js)$/.test(e.name)) files.set(path.resolve(p), label+'/'+slash(path.relative(root,p)))
    }
  }
  for (const [label,root] of roots) walk(root,root,label)
  const edges=[], unresolved=[], external=[], dynamic=[]
  for (const [file,from] of files) {
    const source=fs.readFileSync(file,'utf8')
    // Conservative lexical inventory, not a JS parser: comments/templates can
    // yield false positives. Computed imports and injected ports need review.
    const pattern=/(?:\b(?:import|export)\s+(?:[^;\n]*?\s+from\s*)?|\b(?:import|require)\s*\(\s*)['"]([^'"\r\n]+)['"]/g
    const parsed = extract ? extract(source) : null
    const literals = parsed ? parsed.literals : [...source.matchAll(pattern)].map(m => ({spec:m[1]}))
    for (const {spec,...site} of literals) {
      if (!spec.startsWith('.')) {external.push({from,spec,...site});continue}
      const target=path.resolve(path.dirname(file),spec)
      const candidates=[target,...['.js','.mjs','.cjs'].map(s=>target+s),...['index.js','index.mjs','index.cjs'].map(s=>path.join(target,s))]
      const hit=candidates.find(p=>files.has(p))
      if(hit) edges.push({from,to:files.get(hit),spec,...site})
      else unresolved.push({from,spec,...site})
    }
    if (parsed) dynamic.push(...parsed.dynamic.map(entry => ({from,...entry})))
    else for(const m of source.matchAll(/\b(?:import|require)\s*\(\s*(?!\s*['"])/g)) dynamic.push({from,line:source.slice(0,m.index).split('\n').length})
  }
  return {scope:extract ? 'patched package and shared JavaScript AST inventory; not complete runtime graph' : 'patched package and shared JavaScript lexical inventory; not complete runtime graph',nodes:[...files.values()].sort(),edges,unresolved,external,dynamic}
}

 // Strongly connected components; report existing cycles without assuming
 // they are approved or that every lexical edge is a real runtime dependency.
export function findCycles({nodes,edges}) {
  const adjacency=new Map(nodes.map(n=>[n,new Set()]))
  for(const {from,to} of edges) {
    if(!adjacency.has(from)||!adjacency.has(to)) throw new Error('Unknown graph endpoint')
    adjacency.get(from).add(to)
  }
  const index=new Map(), low=new Map(), stack=[], active=new Set(), cycles=[]
  let next=0
  function visit(v) {
    index.set(v,next);low.set(v,next++);stack.push(v);active.add(v)
    for(const w of adjacency.get(v)) {
      if(!index.has(w)) {visit(w);low.set(v,Math.min(low.get(v),low.get(w)))}
      else if(active.has(w)) low.set(v,Math.min(low.get(v),index.get(w)))
    }
    if(low.get(v)===index.get(v)) {
      const component=[];let w
      do {w=stack.pop();active.delete(w);component.push(w)} while(w!==v)
      if(component.length>1||adjacency.get(v).has(v)) cycles.push(component.sort())
    }
  }
  for(const v of [...nodes].sort()) if(!index.has(v)) visit(v)
  return cycles.sort((a,b)=>a[0].localeCompare(b[0]))
}
