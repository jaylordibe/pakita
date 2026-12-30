// Launches the unpacked package `pnpm package:dir` built for this OS against a
// throwaway profile that remembers an account (on a server that is never
// contacted), and passes once the app has opened that account's local
// database in WAL mode and its window shows the sign-in page. That proves what
// no unpackaged test can: the binary starts (signature, fuses), the code and the
// pages load from the asar archive, and the database worker loads better-sqlite3
// from outside it.
//
// Usage: node scripts/smoke-packaged-app.mjs
import { spawn } from 'node:child_process';
import {
  existsSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const TIMEOUT_MILLISECONDS = 30_000;
const releaseDirectory = fileURLToPath(new URL('../release/', import.meta.url));

function findExecutable() {
  const folders = readdirSync(releaseDirectory);
  if (process.platform === 'darwin') {
    const folder = folders.find((name) => name.startsWith('mac'));
    return (
      folder &&
      join(releaseDirectory, folder, 'Pakita.app/Contents/MacOS/Pakita')
    );
  }
  if (process.platform === 'win32') {
    return join(releaseDirectory, 'win-unpacked', 'Pakita.exe');
  }
  return join(releaseDirectory, 'linux-unpacked', 'pakita');
}

const executable = findExecutable();
if (!executable || !existsSync(executable)) {
  console.error(
    `smoke: no packaged app in ${releaseDirectory}; run pnpm package:dir first`,
  );
  process.exit(1);
}

const userDataDirectory = mkdtempSync(join(tmpdir(), 'pakita-smoke-'));
// A laptop that already holds an account opens its database at start-up,
// offline: exactly the path a service is presented from.
const serverOrigin = 'https://pakita.invalid';
writeFileSync(
  join(userDataDirectory, 'settings.json'),
  JSON.stringify({ serverOrigin, workspaceId: null, projectorDisplayId: null }),
);
writeFileSync(
  join(userDataDirectory, 'account.json'),
  JSON.stringify({
    origin: serverOrigin,
    userId: 'smoke-test',
    email: 'smoke@pakita.invalid',
    displayName: 'Smoke Test',
  }),
);
const accountsDirectory = join(userDataDirectory, 'accounts');
const hasOpenedDatabase = () =>
  existsSync(accountsDirectory) &&
  readdirSync(accountsDirectory).some((account) =>
    existsSync(join(accountsDirectory, account, 'pakita.sqlite-wal')),
  );
const child = spawn(
  executable,
  // Port 0: Chromium picks a free one and writes it to DevToolsActivePort.
  [`--user-data-dir=${userDataDirectory}`, '--remote-debugging-port=0'],
  { stdio: ['ignore', 'inherit', 'inherit'] },
);

/** What `expression` gives in the app's window, over Chromium's debugger. */
async function evaluateInWindow(expression) {
  const [port] = readFileSync(
    join(userDataDirectory, 'DevToolsActivePort'),
    'utf8',
  ).split('\n');
  const signal = AbortSignal.timeout(2000);
  const targets = await (
    await fetch(`http://127.0.0.1:${port}/json/list`, { signal })
  ).json();
  const page = targets.find(({ type }) => type === 'page');
  if (!page) return undefined;
  const socket = new WebSocket(page.webSocketDebuggerUrl);
  try {
    return await new Promise((resolve, reject) => {
      signal.addEventListener('abort', () => reject(signal.reason));
      socket.onerror = () => reject(new Error('debugger connection failed'));
      socket.onopen = () =>
        socket.send(
          JSON.stringify({
            id: 1,
            method: 'Runtime.evaluate',
            params: { expression, returnByValue: true },
          }),
        );
      socket.onmessage = ({ data }) => {
        const message = JSON.parse(data);
        if (message.id === 1) resolve(message.result?.result?.value);
      };
    });
  } finally {
    socket.close();
  }
}

// The page the remembered, signed-out account opens on, drawn and usable.
const hasRenderedPage = () =>
  evaluateInWindow(
    `document.querySelector('[data-testid="sign-in-identifier"]')?.checkVisibility() === true`,
  ).catch(() => false);

let exitCode = null;
child.on('exit', (code, signal) => {
  exitCode = code ?? signal;
});

const startedAt = Date.now();
let isDatabaseOpen = false;
let isPageRendered = false;
while (
  !(isDatabaseOpen && isPageRendered) &&
  exitCode === null &&
  Date.now() - startedAt < TIMEOUT_MILLISECONDS
) {
  await new Promise((resolve) => setTimeout(resolve, 250));
  isDatabaseOpen ||= hasOpenedDatabase();
  isPageRendered ||= await hasRenderedPage();
}

const earlyExit = exitCode;
if (earlyExit === null) {
  const hasExited = new Promise((resolve) => child.once('exit', resolve));
  child.kill();
  await hasExited;
}
rmSync(userDataDirectory, { recursive: true, force: true, maxRetries: 5 });
if (isDatabaseOpen && isPageRendered) {
  console.log(
    'smoke: the packaged app opened its database (WAL) and drew its sign-in page.',
  );
  process.exit(0);
}
const missing = [
  isDatabaseOpen ? null : 'open its database',
  isPageRendered ? null : 'draw its sign-in page',
]
  .filter(Boolean)
  .join(' or ');
console.error(
  earlyExit === null
    ? `smoke: the packaged app did not ${missing} in time.`
    : `smoke: the packaged app exited (${earlyExit}) and did not ${missing}.`,
);
process.exit(1);
