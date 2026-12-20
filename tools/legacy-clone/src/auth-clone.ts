import type { Auth, UserRecord } from 'firebase-admin/auth';
import { sanitizeEmail, sanitizeName, sanitizePhone } from './sanitize.js';
import type { SnapshotAuthUser } from './types.js';

export async function listAllUsers(auth: Auth): Promise<UserRecord[]> {
  const users: UserRecord[] = [];
  let pageToken: string | undefined;
  do {
    const page = await auth.listUsers(1000, pageToken);
    users.push(...page.users);
    pageToken = page.pageToken;
  } while (pageToken);
  return users;
}

function sanitizeProviderSubjectUid(
  providerId: string,
  uid: string,
  secret: string
): string {
  if (providerId === 'password' || uid.includes('@')) {
    return sanitizeEmail(secret, uid);
  }
  if (providerId === 'phone') {
    return sanitizePhone(secret, uid);
  }
  return uid;
}

export function sanitizeUser(
  user: UserRecord,
  secret: string
): SnapshotAuthUser {
  return {
    uid: user.uid,
    email: user.email ? sanitizeEmail(secret, user.email) : null,
    emailVerified: user.emailVerified,
    phoneNumber: user.phoneNumber ? sanitizePhone(secret, user.phoneNumber) : null,
    displayName: user.displayName ? sanitizeName(secret, user.displayName) : null,
    photoURL: user.photoURL ? `https://example.invalid/${user.uid}` : null,
    disabled: user.disabled,
    providerIds: user.providerData.map((provider) => provider.providerId),
    providerSubjects: user.providerData.map((provider) => ({
      providerId: provider.providerId,
      uid: sanitizeProviderSubjectUid(provider.providerId, provider.uid, secret),
    })),
  };
}

export async function writeEmulatorUsers(
  auth: Auth,
  users: SnapshotAuthUser[],
  password: string
): Promise<void> {
  for (const user of users) {
    await auth.createUser({
      uid: user.uid,
      email: user.email ?? undefined,
      emailVerified: user.emailVerified,
      phoneNumber: user.phoneNumber ?? undefined,
      displayName: user.displayName ?? undefined,
      photoURL: user.photoURL ?? undefined,
      disabled: user.disabled,
      password,
    });
  }
}
