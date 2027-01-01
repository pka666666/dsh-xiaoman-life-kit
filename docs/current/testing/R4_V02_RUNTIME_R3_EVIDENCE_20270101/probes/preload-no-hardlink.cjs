// Probe-only preload: simulate a filesystem without hardlink support.
const fs = require('fs')
const { syncBuiltinESMExports } = require('module')
fs.linkSync = function () { const e = new Error('simulated no hardlink support'); e.code = 'EPERM'; throw e }
syncBuiltinESMExports()
