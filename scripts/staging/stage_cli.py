"""Run a disposable offline Cordis plugin against the installed DSH CLI."""
import json
import os
from pathlib import Path
import subprocess
from prepare_stage import prepare_stage, NODE, KIT, directory

DSH = directory('DSH_RUNTIME_DIR')
runtime = json.loads((DSH / 'package.json').read_text(encoding='utf8'))
if runtime.get('name') != '@deepseek-ai/dsh-desktop-runtime':
    raise ValueError('DSH_RUNTIME_DIR must point to the installed desktop runtime, not a profile')
CLI = DSH / "node_modules/@deepseek-ai/dsh/lib/bin.js"
PROBE = Path(__file__).with_name("stage-probe.mjs")

# Node 24 permissions restrict files, workers and subprocesses.
# Disable JS network APIs before importing the installed CLI or local plugin.
LOCK = """
const deny = () => { throw Error('Network disabled in staging') }
for (const key of ['fetch','WebSocket','EventSource']) globalThis[key]=deny
for (const [id, names] of Object.entries({
  net:'connect createConnection createServer', tls:'connect createServer',
  http:'request get createServer', https:'request get createServer',
  http2:'connect createServer createSecureServer', dgram:'createSocket',
  dns:'lookup lookupService resolve reverse', 'dns/promises':'lookup lookupService resolve reverse'
})) {
  const api=require('node:'+id)
  for(const k of [...names.split(' '),...Object.keys(api).filter(k=>k.startsWith('resolve'))]) api[k]=deny
  if(api.Resolver) api.Resolver=deny
}
require('node:net').Socket.prototype.connect=deny
require('node:net').Server.prototype.listen=deny
require('node:dgram').Socket.prototype.send=deny
require('node:dgram').Socket.prototype.bind=deny
const fs=require('node:fs')
const dlopen=process.dlopen
process.dlopen=function(mod,file,...rest){
  if(fs.realpathSync.native(file)!==fs.realpathSync.native(process.env.DSH_STAGE_BINDING)) throw Error('Unexpected addon '+file)
  return dlopen.call(process,mod,file,...rest)
}
const exists=fs.existsSync
fs.existsSync=p=>{try{return exists(p)}catch(e){if(e.code==='ERR_ACCESS_DENIED')return false;throw e}}
require('node:module').syncBuiltinESMExports()
if(!process.permission || process.permission.has('child') || process.permission.has('worker')) throw Error('Permissions required')
process.env.STAGE_ISOLATED='1'
"""

def launch(root, *, restart=False):
    root = root.resolve()
    if root.name != 'staging' or not root.parent.name.startswith('xiaoman-acceptance-'):
        raise ValueError('Expected disposable staging root')
    profile = root / "profiles/acceptance"
    if (root / 'bili-duty').exists() != restart:
        raise ValueError('Unexpected staging lifecycle state')
    (profile/"package.json").write_text(json.dumps({
        "name": "acceptance", "private": True, "type":"module",
        "dsh": {"profile": {"bundles":[]}}
    }), encoding="utf8")
    (profile/"cordis.yml").write_text("[]\n")
    (profile/"cordis.patch.yml").write_text(
        "- insert:\n    - id: stage-probe\n      name: ./stage-probe.mjs\n")
    probe = profile / "stage-probe.mjs"
    probe.write_bytes(PROBE.read_bytes())
    guard = root / "lock.cjs"
    guard.write_text(LOCK)
    env = {key:str(root) for key in ('HOME','USERPROFILE','DSH_HOME','APPDATA','LOCALAPPDATA','TEMP','TMP')}
    env['STAGE_RESTART'] = '1' if restart else '0'
    env.update(SystemRoot=os.environ['SystemRoot'], DSH_TELEMETRY_DISABLED='1', DO_NOT_TRACK='1', NARB_DISABLE_NATIVE_CACHE='1')
    env['DSH_STAGE_BINDING'] = str(DSH/'node_modules/node-addon-require-builtin-win32-x64-msvc/prebuilt/win32-x64-msvc-napi-v9.node')
    cmd = [NODE, '--permission', '--allow-addons', f'--allow-fs-read={DSH}', f'--allow-fs-read={root.parent}',
           f'--allow-fs-write={root}', '--require', guard, CLI, '--profile', 'acceptance']
    result = subprocess.run(cmd, cwd=root, env=env, stdin=subprocess.DEVNULL,
                            stdout=subprocess.PIPE, stderr=subprocess.STDOUT, timeout=18,
                            encoding='utf8',errors='replace')
    print(result.stdout[:1800], flush=True)
    result.check_returncode()
    reports = [json.loads(line.removeprefix('STAGE_READY '))
               for line in result.stdout.splitlines() if line.startswith('STAGE_READY ')]
    if len(reports) != 1 or 'STAGE_ERROR' in result.stdout:
        raise RuntimeError('Missing or ambiguous staging result')
    report = reports[0]
    required = {'dafeiyu_remember', 'dafeiyu_memory_recall', 'dafeiyu_life_recall'}
    if (report['errors'] or not required.issubset(report['sessionTools'])
            or report['released'] != report['effects'] or not report['effects']):
        raise RuntimeError('Incomplete tool registration or cleanup')
    if report['duplicateOnEntry'] != restart or not report['duplicate']:
        raise RuntimeError('Identity memory failed the process restart check')
    return report

if __name__ == '__main__':
    with prepare_stage() as root:
        for check in ('verify-task-guard-host.mjs', 'verify-task-agent-host.mjs'):
            env = {key: str(root) for key in ('HOME', 'USERPROFILE', 'DSH_HOME', 'APPDATA', 'LOCALAPPDATA', 'TEMP', 'TMP')}
            env.update(SystemRoot=os.environ['SystemRoot'], DSH_TELEMETRY_DISABLED='1', DO_NOT_TRACK='1')
            subprocess.run([NODE, KIT / 'scripts' / check,
                            root / 'profiles/acceptance/node_modules/dsh-onebot-qq',
                            DSH / 'node_modules'], cwd=root, env=env, check=True, timeout=30)
        launch(root)
        launch(root, restart=True)
