import json, os, shutil, subprocess, sys, tarfile, tempfile
from pathlib import Path

def build(kit, archives, out):
    kit = Path(kit).resolve(); archives = Path(archives).resolve(); out = Path(out).resolve()
    if out.exists(): shutil.rmtree(out)
    out.mkdir(parents=True)
    up = out.parent / (out.name + '-upstream')
    if up.exists(): shutil.rmtree(up)
    up.mkdir()
    for pkg, ver in (('dsh-dafeiyu-life','life-2.8.7'),('dsh-onebot-qq','onebot-0.12.1')):
        with tarfile.open(archives / f'{pkg}-{ver.split("-")[1]}.tgz','r:gz') as tf:
            tf.extractall(up / ver)
    modules = out / 'profiles/acceptance/node_modules'
    modules.mkdir(parents=True)
    order = json.loads((kit/'scripts/patch-order.json').read_text(encoding='utf8'))
    for pkg in order['packages']:
        name = pkg; version = {'dsh-dafeiyu-life':'life-2.8.7','dsh-onebot-qq':'onebot-0.12.1'}[pkg]
        src = up / version / 'package'
        dst = modules / pkg
        shutil.copytree(src, dst)
        # normalize CRLF in overlay-targeted files (as prepare_stage)
        overlay = kit / 'overlay' / pkg
        for s in overlay.rglob('*'):
            if s.is_file():
                t = dst / s.relative_to(overlay)
                if t.is_file():
                    data = t.read_bytes()
                    if b'\r\n' in data: t.write_bytes(data.replace(b'\r\n', b'\n'))
        for suffix in order['suffixes']:
            patch = kit / 'patches' / (pkg + suffix)
            if not patch.exists():
                if suffix in order['required']: raise FileNotFoundError(patch)
                continue
            r = subprocess.run(['git','-c','core.autocrlf=false','apply','--check',str(patch)], cwd=dst, capture_output=True, text=True)
            if r.returncode: raise RuntimeError(f'check {patch}: {r.stderr}')
            r = subprocess.run(['git','-c','core.autocrlf=false','apply',str(patch)], cwd=dst, capture_output=True, text=True)
            if r.returncode: raise RuntimeError(f'apply {patch}: {r.stderr}')
    shutil.copytree(kit/'shared', out/'shared')
    return out, up

if __name__ == '__main__':
    out, up = build(sys.argv[1], sys.argv[2], sys.argv[3])
    print('STAGE', out, 'UPSTREAM', up)
