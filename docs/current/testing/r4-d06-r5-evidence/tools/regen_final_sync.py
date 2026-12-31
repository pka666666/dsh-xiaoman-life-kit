"""Regenerate selected file sections of patches/dsh-dafeiyu-life-final-sync.patch.

The final-sync layer is the diff from (pinned upstream + earlier patch layers)
to the overlay for the listed files. Usage:
  python regen_final_sync.py <kit-root> <life-upstream-package-dir> <file>...
Only the named files' sections are replaced; every other section is kept byte
for byte. The patch is written with LF line endings like the rest of the kit.
"""
import re
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path

kit = Path(sys.argv[1]).resolve()
upstream = Path(sys.argv[2]).resolve()
files = sys.argv[3:]
pkg = 'dsh-dafeiyu-life'
layers = ['.patch', '-overlay-sync.patch']
base = Path(tempfile.mkdtemp(prefix='final-sync-base-')) / pkg
shutil.copytree(upstream, base, copy_function=shutil.copyfile)
# The release verification replays patches over LF-normalized upstream text.
for f in base.rglob('*'):
    if f.is_file():
        data = f.read_bytes()
        if b'\r\n' in data:
            f.write_bytes(data.replace(b'\r\n', b'\n'))
for suffix in layers:
    patch = kit / 'patches' / (pkg + suffix)
    if patch.exists():
        subprocess.run(['git', '-c', 'core.autocrlf=false', 'apply', str(patch)], cwd=base, check=True)
target = kit / 'patches' / (pkg + '-final-sync.patch')
text = target.read_text(encoding='utf8')
sections = re.split(r'(?m)^(?=diff --git )', text)
kept, replaced = [], set()
for section in sections:
    if not section.startswith('diff --git '):
        kept.append(section)
        continue
    name = re.match(r'diff --git a/(\S+) b/', section).group(1)
    if name not in files:
        kept.append(section)
        continue
    overlay_file = kit / 'overlay' / pkg / name
    result = subprocess.run(
        ['git', '-c', 'core.autocrlf=false', 'diff', '--no-index', '--no-color', '--',
         str(base / name), str(overlay_file)],
        capture_output=True, text=True, encoding='utf8')
    if result.returncode not in (0, 1):
        raise SystemExit(result.stderr)
    new = result.stdout.replace('\r\n', '\n')
    if not new:
        raise SystemExit('no diff for ' + name + '; remove its section manually if intended')
    new = re.sub(r'(?m)^diff --git .*$', 'diff --git a/%s b/%s' % (name, name), new, count=1)
    new = re.sub(r'(?m)^--- .*$', '--- a/' + name, new, count=1)
    new = re.sub(r'(?m)^\+\+\+ .*$', '+++ b/' + name, new, count=1)
    kept.append(new)
    replaced.add(name)
missing = [f for f in files if f not in replaced]
if missing:
    raise SystemExit('sections not found: ' + ', '.join(missing))
target.write_bytes(''.join(kept).encode('utf8'))
print('regenerated', len(replaced), 'section(s):', ', '.join(sorted(replaced)))
