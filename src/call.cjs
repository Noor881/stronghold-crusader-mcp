'use strict';
// Drives player-server.cjs over real MCP stdio: node call.cjs tool '{"json":"args"}' [tool args ...]
const { spawn } = require('node:child_process'), readline = require('node:readline'), path = require('node:path');
const p = spawn(process.execPath, [path.join(__dirname, 'player-server.cjs')], { stdio: ['pipe', 'pipe', 'inherit'] }), wait = new Map(); let id = 0;
readline.createInterface({ input: p.stdout }).on('line', l => { const r = JSON.parse(l); wait.get(r.id)?.(r); });
const req = (method, params) => new Promise(ok => { wait.set(++id, ok); p.stdin.write(JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n'); });
(async () => {
  await req('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'call', version: '1' } });
  const a = process.argv.slice(2);
  for (let i = 0; i < a.length; i += 2) {
    const args = JSON.parse(a[i + 1] || '{}');
    if (args.session === 'live') args.session = JSON.parse((await req('tools/call', { name: 'player_state', arguments: {} })).result.content[0].text).session;
    const r = await req('tools/call', { name: a[i], arguments: args });
    console.log(r.result ? r.result.content[0].text : JSON.stringify(r.error));
  }
  p.stdin.end();
})();
