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
  const refs = await collection.listDocuments();
  for (const ref of refs) {
    await walkDocument(ref, documents, collections, sanitizeSecret);
  }
}

async function walkDocument(
  ref: DocumentReference,
  documents: SnapshotDocument[],
  collections: Set<string>,
  sanitizeSecret: string | null
): Promise<void> {
  const snapshot = await ref.get();
  let data: EncodedValue | null = null;
  if (snapshot.exists) {
    const encoded = encodeValue(snapshot.data() ?? {});
    data = sanitizeSecret ? sanitizeEncoded(sanitizeSecret, encoded) : encoded;
  }
  documents.push({
    path: ref.path,
    id: ref.id,
    exists: snapshot.exists,
    data,
  });
  const subcollections = await ref.listCollections();
  for (const subcollection of subcollections) {
    await walkCollection(subcollection, documents, collections, sanitizeSecret);
  }
}
