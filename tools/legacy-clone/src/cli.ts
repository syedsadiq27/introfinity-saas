import { resolve } from 'node:path';
import { runTenantBackup, runTenantRestore } from './backup-restore.js';
import { loadSourceConfig, loadTargetConfig } from './config.js';
import {
  assertDemoProject,
  assertLocalEmulatorTarget,
  assertNoEmulatorEnvForSource,
} from './guards.js';
import { extractSnapshot } from './extract.js';
import { inventorySource } from './inventory.js';
import { loadSnapshot } from './load.js';
import { runRehearsal } from './rehearse.js';
import { verifyClone } from './verify.js';

async function main(): Promise<void> {
  const command = process.argv[2];
  if (command === 'inventory') {
    assertNoEmulatorEnvForSource();
    await inventorySource(loadSourceConfig());
    return;
  }
  if (command === 'extract') {
    assertNoEmulatorEnvForSource();
    await extractSnapshot(loadSourceConfig());
    return;
  }
  if (command === 'load') {
    const config = loadTargetConfig();
    assertLocalEmulatorTarget();
    assertDemoProject(config.targetProjectId);
    await loadSnapshot(config);
    return;
  }
  if (command === 'verify') {
    const config = loadTargetConfig();
    assertLocalEmulatorTarget();
    assertDemoProject(config.targetProjectId);
    await verifyClone(config);
    return;
  }
  if (command === 'rehearse') {
    const config = loadTargetConfig();
    assertLocalEmulatorTarget();
    assertDemoProject(config.targetProjectId);
    await runRehearsal(config.snapshotDir);
    return;
  }
  if (command === 'backup') {
    const config = loadTargetConfig();
    assertLocalEmulatorTarget();
    assertDemoProject(config.targetProjectId);
    const tenantId = process.env.BACKUP_TENANT_ID?.trim() || 'ten-mig-fnf';
    const passphrase =
      process.env.BACKUP_PASSPHRASE?.trim() ||
      'local-rehearsal-backup-passphrase-2026';
    const backupDir = resolve(config.snapshotDir, '..', 'backups');
    await runTenantBackup({
      targetProjectId: config.targetProjectId,
      tenantId,
      backupDir,
      passphrase,
    });
    return;
  }
  if (command === 'restore') {
    const config = loadTargetConfig();
    assertLocalEmulatorTarget();
    assertDemoProject(config.targetProjectId);
    const tenantId = process.env.BACKUP_TENANT_ID?.trim() || 'ten-mig-fnf';
    const passphrase =
      process.env.BACKUP_PASSPHRASE?.trim() ||
      'local-rehearsal-backup-passphrase-2026';
    const backupDir = resolve(config.snapshotDir, '..', 'backups');
    const wipeBeforeRestore = process.argv.includes('--wipe');
    await runTenantRestore({
      targetProjectId: config.targetProjectId,
      tenantId,
      backupDir,
      passphrase,
      wipeBeforeRestore,
    });
    return;
  }
  throw new Error(
    'Usage: tsx src/cli.ts <inventory|extract|load|verify|rehearse|backup|restore [--wipe]>'
  );
}

main().catch((error: unknown) => {
  const message = error instanceof Error ? error.message : String(error);
  console.error(message);
  process.exitCode = 1;
});
