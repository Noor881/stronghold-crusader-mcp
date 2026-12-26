'use strict';
// Raid guard and sortie guard for this match, each its own process. node guards.cjs <seconds>
const { spawn } = require('node:child_process'), fs = require('node:fs'), path = require('node:path'), t = process.argv[2] || '3600', out = n => fs.openSync(path.join(process.env.TEMP, n + '.log'), 'w');
for (const n of ['ranger', 'sortie']) spawn(process.execPath, [path.join(__dirname, n + '.cjs'), t], { stdio: ['ignore', out(n), 'ignore'] }).on('exit', c => console.log(n, 'ended', c));
