const LOOPBACK = new Set(['127.0.0.1', 'localhost', '::1']);

function hostOf(value: string): string {
  return value.replace(/^\[|\]$/g, '').split(':')[0] ?? '';
}

export function assertNoEmulatorEnvForSource(): void {
  if (process.env.FIRESTORE_EMULATOR_HOST || process.env.FIREBASE_AUTH_EMULATOR_HOST) {
    throw new Error(
      'Source reads refuse emulator host variables. Unset FIRESTORE_EMULATOR_HOST and FIREBASE_AUTH_EMULATOR_HOST before inventory or extract.'
    );
  }
}

export function assertLocalEmulatorTarget(): void {
  const firestore = process.env.FIRESTORE_EMULATOR_HOST?.trim();
  const auth = process.env.FIREBASE_AUTH_EMULATOR_HOST?.trim();
  if (!firestore || !auth) {
    throw new Error(
      'Load and verify require FIRESTORE_EMULATOR_HOST and FIREBASE_AUTH_EMULATOR_HOST.'
    );
  }
  if (!LOOPBACK.has(hostOf(firestore)) || !LOOPBACK.has(hostOf(auth))) {
    throw new Error('Emulator hosts must be loopback addresses.');
  }
}

export function assertDemoProject(projectId: string): void {
  if (!projectId.startsWith('demo-')) {
    throw new Error('Local emulator project IDs must start with demo-.');
  }
}
