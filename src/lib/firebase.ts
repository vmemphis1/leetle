import { initializeApp, getApps, type FirebaseApp, type FirebaseOptions } from 'firebase/app';
import { getAuth, type Auth } from 'firebase/auth';
import { getFirestore, type Firestore } from 'firebase/firestore';

export interface FirebaseServices {
  app: FirebaseApp;
  auth: Auth;
  db: Firestore;
}

let servicesPromise: Promise<FirebaseServices | null> | null = null;

function readEnvConfig(): FirebaseOptions | null {
  const apiKey = import.meta.env.VITE_FIREBASE_API_KEY;
  const authDomain = import.meta.env.VITE_FIREBASE_AUTH_DOMAIN;
  const projectId = import.meta.env.VITE_FIREBASE_PROJECT_ID;
  const appId = import.meta.env.VITE_FIREBASE_APP_ID;
  if (!apiKey || !authDomain || !projectId || !appId) return null;
  return {
    apiKey,
    authDomain,
    projectId,
    appId,
    storageBucket: import.meta.env.VITE_FIREBASE_STORAGE_BUCKET || undefined,
    messagingSenderId: import.meta.env.VITE_FIREBASE_MESSAGING_SENDER_ID || undefined,
  };
}

async function fetchHostingConfig(): Promise<FirebaseOptions | null> {
  if (typeof window === 'undefined') return null;
  try {
    const res = await fetch('/__/firebase/init.json', {
      cache: 'no-cache',
      signal: AbortSignal.timeout(3500),
    });
    if (!res.ok) return null;
    const contentType = res.headers.get('content-type') ?? '';
    if (!contentType.includes('application/json')) return null;
    const data = (await res.json()) as Partial<FirebaseOptions>;
    if (!data?.apiKey || !data?.projectId || !data?.authDomain) return null;
    return data as FirebaseOptions;
  } catch {
    return null;
  }
}

export function getFirebaseServices(): Promise<FirebaseServices | null> {
  if (!servicesPromise) {
    servicesPromise = (async () => {
      const config = readEnvConfig() ?? (await fetchHostingConfig());
      if (!config) return null;
      const app = getApps().length > 0 ? getApps()[0] : initializeApp(config);
      const auth = getAuth(app);
      const db = getFirestore(app);
      return { app, auth, db };
    })();
  }
  return servicesPromise;
}
