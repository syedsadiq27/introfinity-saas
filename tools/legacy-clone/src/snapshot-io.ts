import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { CloneSnapshot } from './types.js';

export async function writeSnapshot(
  snapshotDir: string,
  snapshot: CloneSnapshot
): Promise<void> {
  await mkdir(snapshotDir, { recursive: true });
  await writeFile(
    join(snapshotDir, 'snapshot.json'),
    `${JSON.stringify(snapshot, null, 2)}\n`,
    'utf8'
  );
}

export async function readSnapshot(snapshotDir: string): Promise<CloneSnapshot> {
  const raw = await readFile(join(snapshotDir, 'snapshot.json'), 'utf8');
  return JSON.parse(raw) as CloneSnapshot;
}
