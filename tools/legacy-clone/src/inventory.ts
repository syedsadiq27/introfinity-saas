import type { loadSourceConfig } from './config.js';
import { listAllUsers } from './auth-clone.js';
import { getSourceServices } from './source.js';
import { walkFirestore } from './walk.js';

export async function inventorySource(
  config: ReturnType<typeof loadSourceConfig>
): Promise<void> {
  const { db, auth } = getSourceServices(config);
  const { documents, collections } = await walkFirestore(db, null);
  const users = await listAllUsers(auth);
  const existing = documents.filter((document) => document.exists).length;
  console.log(
    JSON.stringify(
      {
        sourceProjectId: config.sourceProjectId,
        collectionCount: collections.length,
        collections,
        documentCount: documents.length,
        existingDocumentCount: existing,
        missingParentCount: documents.length - existing,
        authUserCount: users.length,
      },
      null,
      2
    )
  );
}
