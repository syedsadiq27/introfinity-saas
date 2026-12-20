import type {
  CollectionReference,
  DocumentReference,
  Firestore,
} from 'firebase-admin/firestore';
import { encodeValue, type EncodedValue } from './codec.js';
import { sanitizeEncoded } from './sanitize.js';
import type { SnapshotDocument } from './types.js';

export async function walkFirestore(
  db: Firestore,
  sanitizeSecret: string | null
): Promise<{ documents: SnapshotDocument[]; collections: string[] }> {
  const documents: SnapshotDocument[] = [];
  const collections = new Set<string>();
  const roots = await db.listCollections();
  for (const collection of roots) {
    await walkCollection(collection, documents, collections, sanitizeSecret);
  }
  return { documents, collections: [...collections].sort() };
}

async function walkCollection(
  collection: CollectionReference,
  documents: SnapshotDocument[],
  collections: Set<string>,
  sanitizeSecret: string | null
): Promise<void> {
  collections.add(collection.path);
  const snap = await collection.get();
  for (const docSnap of snap.docs) {
    const encoded = encodeValue(docSnap.data() ?? {});
    const data = sanitizeSecret
      ? sanitizeEncoded(sanitizeSecret, encoded, '', collection.path)
      : encoded;
    documents.push({
      path: docSnap.ref.path,
      id: docSnap.id,
      exists: true,
      data,
    });
  }
}
