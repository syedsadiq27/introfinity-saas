import { spawn, spawnSync } from 'node:child_process';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const EMULATOR_DIR = resolve(ROOT, 'infrastructure/emulator');
const IMAGE = 'gym-app-firebase-emulator:16.0.1';

const args = process.argv.slice(2);
if (args.length === 0) {
  process.stderr.write(
    'Usage: node scripts/run-with-isolated-emulator.mjs <command> [args...]\n'
  );
  process.exit(1);
}

const [cmd, ...cmdArgs] = args;

if (
  process.env.CI === 'true' ||
  process.env.USE_EXISTING_TEST_EMULATOR === 'true'
) {
  const res = spawnSync(cmd, cmdArgs, {
    cwd: ROOT,
    stdio: 'inherit',
    env: process.env,
  });
  process.exit(res.status ?? 1);
}

const containerName = `gym-app-test-emulator-${process.pid}-${Date.now()}`;
const FIRESTORE_PORT = process.env.TEST_FIRESTORE_PORT || '18080';
const AUTH_PORT = process.env.TEST_AUTH_PORT || '19099';
const STORAGE_PORT = process.env.TEST_STORAGE_PORT || '19199';
const HUB_PORT = process.env.TEST_HUB_PORT || '14400';

function ensureImageExists() {
  const inspect = spawnSync('docker', ['image', 'inspect', IMAGE], {
    stdio: 'ignore',
  });
  if (inspect.status !== 0) {
    const build = spawnSync(
      'docker',
      ['build', '-t', IMAGE, EMULATOR_DIR],
      { stdio: 'inherit' }
    );
    if (build.status !== 0) {
      throw new Error(`Failed to build ${IMAGE}`);
    }
  }
}

function stopContainer() {
  spawnSync('docker', ['rm', '-f', containerName], { stdio: 'ignore' });
}

async function waitForEmulatorReady() {
  for (let i = 0; i < 60; i += 1) {
    try {
      const res = await fetch(`http://127.0.0.1:${HUB_PORT}/emulators`);
      if (res.ok) {
        const body = await res.json();
        if (body.auth && body.firestore && body.storage) {
          return;
        }
      }
    } catch {
      await new Promise((r) => setTimeout(r, 1000));
      continue;
    }
    await new Promise((r) => setTimeout(r, 1000));
  }
  throw new Error(
    `Timed out waiting for disposable test emulator on hub port ${HUB_PORT}`
  );
}

process.on('SIGINT', () => {
  stopContainer();
  process.exit(130);
});
process.on('SIGTERM', () => {
  stopContainer();
  process.exit(143);
});

async function main() {
  ensureImageExists();
  const dockerRun = spawnSync(
    'docker',
    [
      'run',
      '-d',
      '--rm',
      '--name',
      containerName,
      '-e',
      'FIREBASE_PROJECT=demo-fast-and-fit',
      '-e',
      'GCLOUD_PROJECT=demo-fast-and-fit',
      '-e',
      'EMULATOR_PERSIST_DATA=false',
      '-p',
      `127.0.0.1:${HUB_PORT}:4400`,
      '-p',
      `127.0.0.1:${FIRESTORE_PORT}:8080`,
      '-p',
      `127.0.0.1:${AUTH_PORT}:9099`,
      '-p',
      `127.0.0.1:${STORAGE_PORT}:9199`,
      '-v',
      `${resolve(EMULATOR_DIR, 'firebase.json')}:/firebase/firebase.json:ro`,
      '-v',
      `${resolve(EMULATOR_DIR, 'firestore.rules')}:/firebase/firestore.rules:ro`,
      '-v',
      `${resolve(EMULATOR_DIR, 'firestore.indexes.json')}:/firebase/firestore.indexes.json:ro`,
      '-v',
      `${resolve(EMULATOR_DIR, 'storage.rules')}:/firebase/storage.rules:ro`,
      IMAGE,
    ],
    { encoding: 'utf8' }
  );

  if (dockerRun.status !== 0) {
    throw new Error(
      `Failed to start disposable test emulator: ${dockerRun.stderr || dockerRun.stdout}`
    );
  }

  try {
    await waitForEmulatorReady();
    const childEnv = {
      ...process.env,
      FIREBASE_PROJECT_ID: 'demo-fast-and-fit',
      FIRESTORE_EMULATOR_HOST: `127.0.0.1:${FIRESTORE_PORT}`,
      FIREBASE_AUTH_EMULATOR_HOST: `127.0.0.1:${AUTH_PORT}`,
      FIREBASE_STORAGE_EMULATOR_HOST: `127.0.0.1:${STORAGE_PORT}`,
      AUTH_EMULATOR_URL: `http://127.0.0.1:${AUTH_PORT}`,
      FIRESTORE_EMULATOR_URL: `http://127.0.0.1:${FIRESTORE_PORT}`,
    };
    delete childEnv.STORAGE_EMULATOR_HOST;

    const exitCode = await new Promise((resolveCode) => {
      const child = spawn(cmd, cmdArgs, {
        cwd: ROOT,
        stdio: 'inherit',
        env: childEnv,
      });
      child.on('exit', (code) => resolveCode(code ?? 1));
    });

    process.exitCode = exitCode;
  } finally {
    stopContainer();
  }
}

main().catch((err) => {
  stopContainer();
  process.stderr.write(`${err instanceof Error ? err.message : String(err)}\n`);
  process.exit(1);
});
