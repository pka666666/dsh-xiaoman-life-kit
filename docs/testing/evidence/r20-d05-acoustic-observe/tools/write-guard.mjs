// Zero-write preload guard for the R20-D05 acoustic prototype test.
// Blocks and records filesystem write attempts while allowing read-only access
// and stdout/stderr (fd 1/2). Emits WRITE_GUARD_SUMMARY to stderr on exit.
import fs from 'node:fs';
import module from 'node:module';

const attempts = [];

function blocked(name) {
  return function blockedWrite() {
    attempts.push(name);
    const error = new Error('WRITE_GUARD_BLOCKED:' + name);
    error.code = 'EWRITEGUARD';
    throw error;
  };
}

function flagsAreWrite(flags) {
  if (typeof flags === 'string') return /[wa+x]/i.test(flags);
  if (typeof flags === 'number') {
    const c = fs.constants;
    const mask = (c.O_WRONLY || 0) | (c.O_RDWR || 0) | (c.O_CREAT || 0) | (c.O_TRUNC || 0) | (c.O_APPEND || 0) | (c.O_EXCL || 0);
    return (flags & mask) !== 0;
  }
  return true;
}

const alwaysBlocked = [
  'writeFile', 'writeFileSync', 'appendFile', 'appendFileSync', 'createWriteStream',
  'mkdir', 'mkdirSync', 'mkdtemp', 'mkdtempSync', 'rm', 'rmSync', 'rmdir', 'rmdirSync',
  'rename', 'renameSync', 'copyFile', 'copyFileSync', 'cp', 'cpSync',
  'link', 'linkSync', 'symlink', 'symlinkSync', 'truncate', 'truncateSync', 'ftruncate', 'ftruncateSync',
  'chmod', 'chmodSync', 'chown', 'chownSync', 'lchown', 'lchownSync', 'utimes', 'utimesSync', 'lutimes', 'lutimesSync',
  'unlink', 'unlinkSync', 'writev', 'writevSync',
];
for (const name of alwaysBlocked) {
  if (name in fs) fs[name] = blocked('fs.' + name);
}

for (const name of ['open', 'openSync']) {
  if (!(name in fs)) continue;
  const original = fs[name];
  fs[name] = function guardedOpen(path, flags, ...rest) {
    if (flagsAreWrite(flags)) {
      attempts.push('fs.' + name);
      const error = new Error('WRITE_GUARD_BLOCKED:fs.' + name);
      error.code = 'EWRITEGUARD';
      throw error;
    }
    return original.call(fs, path, flags, ...rest);
  };
}

for (const name of ['write', 'writeSync']) {
  if (!(name in fs)) continue;
  const original = fs[name];
  fs[name] = function guardedWrite(fd, ...rest) {
    if (fd === 1 || fd === 2) return original.call(fs, fd, ...rest);
    attempts.push('fs.' + name);
    const error = new Error('WRITE_GUARD_BLOCKED:fs.' + name);
    error.code = 'EWRITEGUARD';
    throw error;
  };
}

if (typeof module.syncBuiltinESMExports === 'function') module.syncBuiltinESMExports();

process.on('exit', () => {
  const summary = { writeCalls: attempts.length, writeCallNames: [...new Set(attempts)] };
  try {
    process.stderr.write('WRITE_GUARD_SUMMARY ' + JSON.stringify(summary) + '\n');
  } catch { /* ignore */ }
});
