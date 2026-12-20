export const portalConfig = {
  apiBaseUrl:
    process.env.NEXT_PUBLIC_API_BASE_URL?.replace(/\/+$/, '') ||
    'http://localhost:3001',
  websiteBaseUrl:
    process.env.NEXT_PUBLIC_WEBSITE_URL?.replace(/\/+$/, '') ||
    'http://localhost:3000',
  firebase: {
    apiKey: process.env.NEXT_PUBLIC_FIREBASE_API_KEY || 'demo-local-api-key',
    authDomain:
      process.env.NEXT_PUBLIC_FIREBASE_AUTH_DOMAIN ||
      'demo-fast-and-fit.firebaseapp.com',
    projectId:
      process.env.NEXT_PUBLIC_FIREBASE_PROJECT_ID || 'demo-fast-and-fit',
  },
  firebaseAuthEmulatorHost:
    process.env.NEXT_PUBLIC_FIREBASE_AUTH_EMULATOR_HOST || '127.0.0.1:9099',
  isLocalEmulator:
    Boolean(process.env.NEXT_PUBLIC_FIREBASE_AUTH_EMULATOR_HOST) ||
    !process.env.NEXT_PUBLIC_FIREBASE_API_KEY,
};
