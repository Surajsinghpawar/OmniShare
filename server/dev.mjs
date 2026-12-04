import { spawn } from 'node:child_process';
import { resolve } from 'node:path';

const relayPath = resolve(process.cwd(), 'server/relay-server.mjs');
const ngCliPath = resolve(process.cwd(), 'node_modules/@angular/cli/bin/ng.js');
const extraArgs = process.argv.slice(2);

const relay = spawn(process.execPath, [relayPath], { stdio: 'inherit' });
const ngServe = spawn(process.execPath, [ngCliPath, 'serve', ...extraArgs], { stdio: 'inherit' });

let shuttingDown = false;
function shutdown(code = 0) {
  if (shuttingDown) return;
  shuttingDown = true;
  try { relay.kill(); } catch {}
  try { ngServe.kill(); } catch {}
  process.exit(code);
}

process.on('SIGINT', () => shutdown(0));
process.on('SIGTERM', () => shutdown(0));

ngServe.on('exit', code => shutdown(code ?? 0));
relay.on('exit', code => {
  if (!shuttingDown && code && code !== 0) {
    console.warn(`Relay exited with code ${code}; ng serve remains active.`);
  }
});
