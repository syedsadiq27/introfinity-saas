import type { loadSourceConfig } from './config.js';
import { listAllUsers, sanitizeUser } from './auth-clone.js';
import { getSourceServices } from './source.js';
import { writeSnapshot } from './snapshot-io.js';
import { walkFirestore } from './walk.js';

export async function extractSnapshot(
  config: ReturnType<typeof loadSourceConfig>
): Promise<void> {
  const { db, auth } = getSourceServices(config);
  const { documents, collections } = await walkFirestore(db, config.sanitizeSecret);
  const users = (await listAllUsers(auth)).map((user) =>
    sanitizeUser(user, config.sanitizeSecret)
  );
  await writeSnapshot(config.snapshotDir, {
    sourceProjectId: config.sourceProjectId,
    extractedAt: new Date().toISOString(),
    documents,
    users,
    collections,
  });
  console.log(
    JSON.stringify(
      {
        snapshotDir: config.snapshotDir,
        documentCount: documents.length,
        authUserCount: users.length,
        collectionCount: collections.length,
      },
      null,
      2
    )
  );
}
