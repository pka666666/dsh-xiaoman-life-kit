"""Build and verify a disposable DSH profile from local release inputs only."""
import json
import os
from contextlib import contextmanager
from pathlib import Path
from shutil import copyfile, copytree, which
from subprocess import run
from tempfile import TemporaryDirectory



def directory(key):
    value = Path(os.environ.get(key, ''))
    if not value.is_absolute() or not value.is_dir():
        raise ValueError(f'{key} must point to an existing absolute directory')
    return value.resolve(strict=True)


def executable(name):
    path = which(name)
    if not path:
        raise FileNotFoundError(f'{name} missing from PATH')
    return Path(path).resolve(strict=True)


KIT = Path(__file__).resolve().parents[2]
UPSTREAM = directory('XIAOMAN_UPSTREAM')
GIT = executable('git')
NODE = executable('node')
PACKAGES = {"dsh-dafeiyu-life": "life-2.8.7", "dsh-onebot-qq": "onebot-0.12.1"}
PATCH_ORDER = json.loads((KIT / "scripts/patch-order.json").read_text(encoding='utf8'))
PATCH_SUFFIXES = tuple(PATCH_ORDER["suffixes"])
REQUIRED_PATCH_SUFFIXES = set(PATCH_ORDER["required"])
KNOWN_PATCH_NAMES = {name + suffix for name in PACKAGES for suffix in PATCH_SUFFIXES}


@contextmanager
def prepare_stage():
    """Yield the verified staging root until the caller exits the context."""
    git, node = GIT, NODE
    unknown = sorted(
        entry.name for entry in (KIT / "patches").iterdir()
        if entry.is_file() and entry.name.endswith(".patch") and entry.name not in KNOWN_PATCH_NAMES
    )
    if unknown:
        raise ValueError('Unrecognized release patch layers (canonical order in scripts/patch-order.json): ' + ', '.join(unknown))
    for name, version in PACKAGES.items():
        source = UPSTREAM / version / 'package'
        if source.resolve(strict=True) != source or any(
            part.lower() in {'node_modules', '.dsh'} for part in source.parts
        ):
            raise ValueError('Use unpacked upstream archives, not installed packages or links')
        for entry in source.rglob('*'):
            if entry.is_symlink() or entry.is_junction() or entry.name.lower() == 'node_modules':
                raise ValueError(f'Expected pristine unpacked package, found {entry.name}')
        manifest = json.loads((source / 'package.json').read_text(encoding='utf8'))
        if manifest.get('name') != name or manifest.get('version') != version.split('-')[1]:
            raise ValueError(f'Expected {name} from {version}')
    # Life validates each ancestor. Keep all non-drive ancestors disposable
    # so the host never needs read access to a real user profile.
    with TemporaryDirectory(prefix="xiaoman-acceptance-", dir=NODE.anchor) as temp:
        root = Path(temp).resolve() / "staging"
        modules = root / "profiles/acceptance/node_modules"
        for name, version in PACKAGES.items():
            package = modules / name
            copytree(UPSTREAM / version / "package", package, copy_function=copyfile)
            overlay = KIT / "overlay" / name
            for source in overlay.rglob("*"):
                target = package / source.relative_to(overlay)
                if source.is_file() and target.is_file():
                    data = target.read_bytes()
                    if b"\r\n" in data:
                        target.write_bytes(data.replace(b"\r\n", b"\n"))
            for suffix in PATCH_SUFFIXES:
                patch = KIT / "patches" / (name + suffix)
                if not patch.exists():
                    if suffix in REQUIRED_PATCH_SUFFIXES:
                        raise FileNotFoundError(f'Missing required release patch: {patch}')
                    continue
                args = [git, "-c", "core.autocrlf=false", "apply"]
                run([*args, "--check", patch], cwd=package, check=True)
                run([*args, patch], cwd=package, check=True)
        copytree(KIT / "shared", root / "shared")
        scripts = KIT / "scripts"
        run([node, scripts / "verify-runtime-overlay.mjs", modules], cwd=root, check=True)
        run([node, scripts / "verify-identity-memory-runtime.mjs", modules / "dsh-dafeiyu-life"],
            cwd=root, check=True)
        run([node, scripts / "verify-session-rebind.mjs", modules / "dsh-dafeiyu-life",
             modules / "dsh-onebot-qq"], cwd=root, check=True, timeout=30)
        yield root


if __name__ == "__main__":
    with prepare_stage() as stage:
        print("Verified temporary profile:", stage)
