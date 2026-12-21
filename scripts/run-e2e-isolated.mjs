import { spawn, spawnSync } from 'node:child_process';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const FIRESTORE_HOST = process.env.FIRESTORE_EMULATOR_HOST || '127.0.0.1:18080';
const AUTH_HOST = process.env.FIREBASE_AUTH_EMULATOR_HOST || '127.0.0.1:19099';
const STORAGE_HOST =
  process.env.FIREBASE_STORAGE_EMULATOR_HOST || '127.0.0.1:19199';

const WEBSITE_PORT = process.env.TEST_WEBSITE_PORT || '3200';
const API_PORT = process.env.TEST_API_PORT || '3201';
const PORTAL_PORT = process.env.TEST_PORTAL_PORT || '3202';
const ADMIN_PORT = process.env.TEST_ADMIN_PORT || '3203';

const children = [];

function killAll() {
  for (const child of children) {
    try {
      child.kill('SIGTERM');
    } catch {
      continue;
    }
  }
}

process.on('SIGINT', () => {
  killAll();
  process.exit(130);
});
process.on('SIGTERM', () => {
  killAll();
  process.exit(143);
});

async function waitForUrl(url, label) {
  for (let i = 0; i < 45; i += 1) {
    try {
      const res = await fetch(url);
      if (res.ok) return;
    } catch {
      await new Promise((r) => setTimeout(r, 1000));
      continue;
    }
    await new Promise((r) => setTimeout(r, 1000));
  }
  throw new Error(`Timed out waiting for disposable ${label} at ${url}`);
}

async function main() {
  const apiUrl = `http://localhost:${API_PORT}`;
  const websiteUrl = `http://localhost:${WEBSITE_PORT}`;
  const portalUrl = `http://localhost:${PORTAL_PORT}`;
  const adminUrl = `http://localhost:${ADMIN_PORT}`;

  const apiProc = spawn('node', ['dist/main.js'], {
    cwd: resolve(ROOT, 'apps/api'),
    stdio: 'ignore',
    env: {
      ...process.env,
      APP_ENV: 'local',
      PORT: API_PORT,
      CORS_ORIGINS: `${websiteUrl},${portalUrl},${adminUrl},http://127.0.0.1:${WEBSITE_PORT},http://127.0.0.1:${PORTAL_PORT},http://127.0.0.1:${ADMIN_PORT}`,
      FIREBASE_PROJECT_ID: 'demo-fast-and-fit',
      FIRESTORE_EMULATOR_HOST: FIRESTORE_HOST,
      FIREBASE_AUTH_EMULATOR_HOST: AUTH_HOST,
      FIREBASE_STORAGE_EMULATOR_HOST: STORAGE_HOST,
    },
  });
  children.push(apiProc);

  const websiteProc = spawn(
    'pnpm',
    ['exec', 'next', 'start', '-H', '127.0.0.1', '-p', WEBSITE_PORT],
    {
      cwd: resolve(ROOT, 'apps/website'),
      stdio: 'ignore',
      env: {
        ...process.env,
        NODE_ENV: 'production',
        NEXT_PUBLIC_PORTAL_URL: portalUrl,
        NEXT_PUBLIC_API_BASE_URL: apiUrl,
        INTERNAL_API_BASE_URL: `http://127.0.0.1:${API_PORT}`,
        PLATFORM_PORTAL_ORIGIN: portalUrl,
        PLATFORM_API_ORIGIN: apiUrl,
      },
    }
  );
  children.push(websiteProc);

  const portalProc = spawn(
    'pnpm',
    ['exec', 'next', 'start', '-H', '127.0.0.1', '-p', PORTAL_PORT],
    {
      cwd: resolve(ROOT, 'apps/portal'),
      stdio: 'ignore',
      env: {
        ...process.env,
        NODE_ENV: 'production',
        NEXT_PUBLIC_API_BASE_URL: apiUrl,
        NEXT_PUBLIC_WEBSITE_URL: websiteUrl,
        NEXT_PUBLIC_FIREBASE_PROJECT_ID: 'demo-fast-and-fit',
        NEXT_PUBLIC_FIREBASE_AUTH_EMULATOR_HOST: AUTH_HOST,
        PLATFORM_API_ORIGIN: apiUrl,
        PLATFORM_MARKETING_ORIGIN: websiteUrl,
        FIREBASE_PROJECT_ID: 'demo-fast-and-fit',
        FIREBASE_AUTH_EMULATOR_HOST: AUTH_HOST,
      },
    }
  );
  children.push(portalProc);

  const adminProc = spawn(
    'pnpm',
    ['exec', 'next', 'start', '-H', '127.0.0.1', '-p', ADMIN_PORT],
    {
      cwd: resolve(ROOT, 'apps/admin'),
      stdio: 'ignore',
      env: {
        ...process.env,
        NODE_ENV: 'production',
        NEXT_PUBLIC_API_BASE_URL: apiUrl,
        NEXT_PUBLIC_PORTAL_URL: portalUrl,
        NEXT_PUBLIC_WEBSITE_URL: websiteUrl,
        NEXT_PUBLIC_FIREBASE_PROJECT_ID: 'demo-fast-and-fit',
        NEXT_PUBLIC_FIREBASE_AUTH_EMULATOR_HOST: AUTH_HOST,
        PLATFORM_API_ORIGIN: apiUrl,
        PLATFORM_PORTAL_ORIGIN: portalUrl,
        PLATFORM_MARKETING_ORIGIN: websiteUrl,
        FIREBASE_PROJECT_ID: 'demo-fast-and-fit',
        FIREBASE_AUTH_EMULATOR_HOST: AUTH_HOST,
      },
    }
  );
  children.push(adminProc);

  try {
    await Promise.all([
      waitForUrl(`http://127.0.0.1:${API_PORT}/v1/health`, 'API'),
      waitForUrl(`http://127.0.0.1:${WEBSITE_PORT}/`, 'Website'),
      waitForUrl(`http://127.0.0.1:${PORTAL_PORT}/`, 'Portal'),
      waitForUrl(`http://127.0.0.1:${ADMIN_PORT}/`, 'Admin'),
    ]);

    const seedRes = spawnSync(
      'pnpm',
      ['--filter', '@saas/api', 'exec', 'tsx', 'test/seed-demo.ts'],
      {
        cwd: ROOT,
        stdio: 'inherit',
        env: {
          ...process.env,
          API_BASE_URL: `http://127.0.0.1:${API_PORT}`,
          FIRESTORE_EMULATOR_HOST: FIRESTORE_HOST,
          FIREBASE_AUTH_EMULATOR_HOST: AUTH_HOST,
          FIREBASE_STORAGE_EMULATOR_HOST: STORAGE_HOST,
        },
      }
    );
    if (seedRes.status !== 0) {
      throw new Error('Failed to seed disposable E2E emulator');
    }

    const extraArgs = process.argv.slice(2);
    const pwRes = spawnSync(
      'pnpm',
      [
        '--filter',
        '@saas/portal',
        'exec',
        'playwright',
        'test',
        '--reporter=list',
        ...extraArgs,
      ],
      {
        cwd: ROOT,
        stdio: 'inherit',
        env: {
          ...process.env,
          PORTAL_BASE_URL: portalUrl,
          API_BASE_URL: apiUrl,
          ADMIN_BASE_URL: adminUrl,
          WEBSITE_BASE_URL: websiteUrl,
          AUTH_EMULATOR_URL: `http://${AUTH_HOST}`,
          FIRESTORE_EMULATOR_URL: `http://${FIRESTORE_HOST}`,
          FIREBASE_PROJECT_ID: 'demo-fast-and-fit',
        },
      }
    );

    process.exitCode = pwRes.status ?? 1;
  } finally {
    killAll();
  }
}

main().catch((err) => {
  killAll();
  process.stderr.write(`${err instanceof Error ? err.message : String(err)}\n`);
  process.exit(1);
});
