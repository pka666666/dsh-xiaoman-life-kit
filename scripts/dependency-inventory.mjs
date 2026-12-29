import fs from 'node:fs'
import path from 'node:path'

const slash = s => s.split(path.sep).join('/')
export function scanDependencies(roots) {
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
    for (const m of source.matchAll(pattern)) {
      const spec=m[1]
      if (!spec.startsWith('.')) {external.push({from,spec});continue}
      const target=path.resolve(path.dirname(file),spec)
      const candidates=[target,...['.js','.mjs','.cjs','/index.js','/index.mjs','/index.cjs'].map(s=>target+s)]
      const hit=candidates.find(p=>files.has(p))
      if(hit) edges.push({from,to:files.get(hit),spec})
      else unresolved.push({from,spec})
    }
    for(const m of source.matchAll(/\b(?:import|require)\s*\(\s*(?!\s*['"])/g)) dynamic.push({from,line:source.slice(0,m.index).split('\n').length})
  }
  return {scope:'patched package and shared JavaScript lexical inventory; not complete runtime graph',nodes:[...files.values()].sort(),edges,unresolved,external,dynamic}
}
