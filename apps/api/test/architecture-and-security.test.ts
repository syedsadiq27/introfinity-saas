import assert from 'node:assert/strict';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import test from 'node:test';

const REPO_ROOT = resolve(__dirname, '../../..');
const API_SRC = resolve(REPO_ROOT, 'apps/api/src');

const IGNORED_DIRS = new Set([
  '.git',
  'node_modules',
  'dist',
  '.local',
  'data',
]);

function walkFiles(dir: string): string[] {
  const results: string[] = [];
  for (const entry of readdirSync(dir)) {
    if (IGNORED_DIRS.has(entry)) {
      continue;
    }
    const full = join(dir, entry);
    const stats = statSync(full);
    if (stats.isDirectory()) {
      results.push(...walkFiles(full));
    } else {
      results.push(full);
    }
  }
  return results;
}

test('enforces backend module boundaries across apps/api/src', () => {
  const sourceFiles = walkFiles(API_SRC).filter((file) => file.endsWith('.ts'));
  assert.ok(sourceFiles.length > 0);

  for (const file of sourceFiles) {
    const rel = relative(API_SRC, file).replace(/\\/g, '/');
    const content = readFileSync(file, 'utf8');

    if (rel.startsWith('foundation/')) {
      assert.doesNotMatch(
        content,
        /from\s+['"][^'"]*products\//,
        `Foundation file ${rel} must not import from products/`
      );
    }

    if (!rel.startsWith('infrastructure/')) {
      assert.doesNotMatch(
        content,
        /from\s+['"]firebase-admin(?:\/[^'"]*)?['"]/,
        `Non-infrastructure file ${rel} must not import firebase-admin directly`
      );
    }

    if (/@Controller\(\s*['"]platform(?:\/[^'"]*)?['"]\s*\)/.test(content)) {
      assert.match(
        content,
        /@RequirePlatformPermission\(/,
        `Platform controller ${rel} must declare @RequirePlatformPermission`
      );
    }
  }
});

test('repository contains no tracked secrets, service-account keys, or real .env files', () => {
  const repoFiles = walkFiles(REPO_ROOT);

  for (const file of repoFiles) {
    const rel = relative(REPO_ROOT, file).replace(/\\/g, '/');
    const base = rel.split('/').pop() ?? '';

    if (base.startsWith('.env') && base !== '.env.example') {
      assert.fail(`Tracked env file forbidden: ${rel}`);
    }
    assert.doesNotMatch(
      base,
      /firebase-adminsdk|serviceAccount.*\.json$/i,
      `Tracked credential file forbidden: ${rel}`
    );

    if (rel === 'apps/api/test/architecture-and-security.test.ts') {
      continue;
    }

    const content = readFileSync(file, 'utf8');
    assert.doesNotMatch(
      content,
      /-----BEGIN (?:RSA |EC )?PRIVATE KEY-----/,
      `Private key detected in ${rel}`
    );
    assert.doesNotMatch(
      content,
      /"type"\s*:\s*"service_account"/,
      `Service account JSON detected in ${rel}`
    );
  }
});

test('.env.example contains placeholders only and deny-all emulator rules are configured', () => {
  const envExample = readFileSync(join(REPO_ROOT, '.env.example'), 'utf8');
  assert.match(envExample, /^FIREBASE_PROJECT_ID=demo-/m);
  assert.match(envExample, /^SOURCE_FIREBASE_PROJECT_ID=\s*$/m);
  assert.match(envExample, /^LOCAL_SANITIZE_SECRET=\s*$/m);
  assert.match(envExample, /^LOCAL_EMULATOR_PASSWORD=\s*$/m);

  const firestoreRules = readFileSync(
    join(REPO_ROOT, 'infrastructure/emulator/firestore.rules'),
    'utf8'
  );
  const storageRules = readFileSync(
    join(REPO_ROOT, 'infrastructure/emulator/storage.rules'),
    'utf8'
  );
  assert.match(firestoreRules, /allow read, write: if false;/);
  assert.match(storageRules, /allow read, write: if false;/);
});
