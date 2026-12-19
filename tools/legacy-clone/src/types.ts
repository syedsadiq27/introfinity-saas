import type { EncodedValue } from './codec.js';

export type SnapshotDocument = {
  path: string;
  id: string;
  exists: boolean;
  data: EncodedValue | null;
};

export type SnapshotAuthUser = {
  uid: string;
  email: string | null;
  emailVerified: boolean;
  phoneNumber: string | null;
  displayName: string | null;
  photoURL: string | null;
  disabled: boolean;
  providerIds: string[];
  providerSubjects: Array<{ providerId: string; uid: string }>;
};

export type CloneSnapshot = {
  sourceProjectId: string;
  extractedAt: string;
  documents: SnapshotDocument[];
  users: SnapshotAuthUser[];
  collections: string[];
};
