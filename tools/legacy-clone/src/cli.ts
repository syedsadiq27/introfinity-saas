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
  throw new Error('Usage: tsx src/cli.ts <inventory|extract|load|verify|rehearse>');
}

main().catch((error: unknown) => {
  const message = error instanceof Error ? error.message : String(error);
  console.error(message);
  process.exitCode = 1;
});
