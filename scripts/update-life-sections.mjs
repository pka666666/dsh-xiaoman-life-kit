#!/usr/bin/env node
// Rebuild selected Life or OneBot overlay sections without regenerating other hunks.
import fs from 'node:fs'
import { execFileSync } from 'node:child_process'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { parseArgs } from 'node:util'
import { fileURLToPath } from 'node:url'

const packages = [
  { key: 'life-upstream', pkg: 'dsh-dafeiyu-life', version: '2.8.7' },
  { key: 'onebot-upstream', pkg: 'dsh-onebot-qq', version: '0.12.1' }
]
const { values, positionals } = parseArgs({
  options: {
    'life-upstream': { type: 'string' },
    'onebot-upstream': { type: 'string' },
    write: { type: 'boolean' }
  },
  allowPositionals: true
})
const selected = packages.filter(({ key }) => Object.hasOwn(values, key))
if (selected.length !== 1 || !values[selected[0].key] || !positionals.length) {
  console.error('Usage: node scripts/update-life-sections.mjs (--life-upstream <dir> | --onebot-upstream <dir>) <file> [files ...] [--write]')
  process.exit(2)
}
const { key, pkg, version } = selected[0]
const upstream = resolve(values[key])
const manifest = JSON.parse(fs.readFileSync(join(upstream, 'package.json'), 'utf8'))
if (manifest.name !== pkg || manifest.version !== version) throw Error('Expected ' + pkg + ' ' + version)
const repo = fileURLToPath(new URL('../', import.meta.url))
const patch = join('patches', pkg + '.patch')
const dest = join(repo, patch)
const initial = fs.readFileSync(dest)
const names = new Set(positionals)
for (const name of names) {
  if (!name.split('/').every(part => /^[a-zA-Z0-9_-][a-zA-Z0-9_.-]*$/.test(part))) {
    throw Error('Expected relative slash-separated overlay path: ' + name)
  }
}

function sections(text) {
  const map = new Map()
  for (const block of text.split(/(?=^={67}\r?\n--- )/m)) {
    if (!block) continue
    const name = /^={67}\r?\n--- [^\n]+\n\+\+\+ b\/([^\r\n]+)\r?\n/.exec(block)?.[1]
    if (!name || map.has(name) || !block.endsWith('\n')) throw Error('Unexpected or duplicate patch header: ' + name)
    map.set(name, block)
  }
  return map
}

function generate() {
  const temp = fs.mkdtempSync(join(tmpdir(), 'xiaoman-life-patch-'))
  try {
    const script = join(temp, 'scripts', 'make-patches.mjs')
    fs.mkdirSync(dirname(script))
    fs.copyFileSync(join(repo, 'scripts', 'make-patches.mjs'), script)
    // The generator requires both packages. Keep the unselected overlay empty.
    const other = packages.find(entry => entry.key !== key)
    const empty = join(temp, 'overlay', other.pkg)
    fs.mkdirSync(empty, { recursive: true })
    for (const name of names) {
      const rel = join('overlay', pkg, name)
      fs.mkdirSync(dirname(join(temp, rel)), { recursive: true })
      fs.copyFileSync(join(repo, rel), join(temp, rel))
    }
    execFileSync(process.execPath, [script, '--' + key, upstream, '--' + other.key, empty, '--write'], { cwd: temp })
    return sections(fs.readFileSync(join(temp, patch), 'utf8'))
  } finally {
    fs.rmSync(temp, { recursive: true, force: true })
  }
}

const current = sections(initial.toString('utf8'))
const fresh = generate()
if (!current.size || !Buffer.from([...current.values()].join('')).equals(initial)) throw Error('Invalid existing patch')
if ([...fresh.keys()].some(name => !names.has(name))) throw Error('Unexpected generated path')
let output = ''
const additions = [...fresh.keys()].filter(name => !current.has(name)).sort()
for (const [name, block] of current) {
  while (additions.length && additions[0] < name) output += fresh.get(additions.shift())
  output += names.has(name) ? (fresh.get(name) ?? '') : block
}
for (const name of additions) output += fresh.get(name)
const result = sections(output)
for (const [name, block] of current) {
  if (!names.has(name) && result.get(name) !== block) throw Error('Unrelated change: ' + name)
}
for (const name of names) {
  if (result.get(name) !== fresh.get(name)) throw Error('Section mismatch: ' + name)
  console.log(name, current.get(name) === result.get(name) ? 'unchanged' : result.has(name) ? 'update' : 'remove')
}
if (!values.write) console.log('Dry run. Pass --write to save.')
else if (!initial.equals(Buffer.from(output))) {
  if (!initial.equals(fs.readFileSync(dest))) throw Error('Patch changed during generation')
  fs.writeFileSync(dest, output)
  console.log('Updated', patch)
}
