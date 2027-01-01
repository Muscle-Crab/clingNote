import { initializeApp } from 'firebase/app';
import { initializeFirestore, connectFirestoreEmulator } from 'firebase/firestore';
import { getAnalytics } from "firebase/analytics";
import { getAuth, connectAuthEmulator, initializeAuth, browserLocalPersistence } from 'firebase/auth';
import { isNative } from '@/utils/platform';
import { SAME_ORIGIN_AUTH_HOSTS } from '@/config/webAuth';

const firebaseConfig = {
    apiKey: "AIzaSyD0aH-KpmPalq4U-WCpt6OXeVuEkgdRo0Y",
    authDomain: "clingnote-463b4.firebaseapp.com",
    projectId: "clingnote-463b4",
    storageBucket: "clingnote-463b4.appspot.com",
    messagingSenderId: "168239327702",
    appId: "1:168239327702:web:ac517dc83e800e19e91c77",
    measurementId: "G-D7G4FQXXT7"
};

// Local end-to-end tests only (scripts/e2e): VUE_APP_FIREBASE_EMULATORS=1 at dev-server time points the app at the
// auth + firestore emulators under a demo-* project id, which can never reach production. Never set for real builds.
const EMU = process.env.VUE_APP_FIREBASE_EMULATORS === '1';
if (EMU) firebaseConfig.projectId = 'demo-clingnote';
// Production website: Netlify proxies Firebase's auth helper so redirect sign-in stays on the same origin.
// Requires https://<each host>/__/auth/handler as an authorized redirect URI on the Google OAuth web client.
const useSameOriginAuth = !isNative() && !EMU && typeof window !== 'undefined' && SAME_ORIGIN_AUTH_HOSTS.includes(window.location.hostname);
if (useSameOriginAuth) firebaseConfig.authDomain = window.location.host;
const app = initializeApp(firebaseConfig);
if (!isNative() && !EMU) { try { getAnalytics(app); } catch (e) { /* analytics is optional */ } } // not in the iOS shell: keeps the App Privacy label minimal
// ignoreUndefinedProperties: a stray `undefined` field (e.g. legacy tasks without `status`) is dropped instead of failing the whole write.
const db = initializeFirestore(app, { ignoreUndefinedProperties: true });
// Native shell (clingnot://localhost): getAuth() pulls in the web popup resolver and stalls on gapi.
// IndexedDB then in-memory persistence drops the session on this scheme (sign-in succeeds, next launch is signed out).
// localStorage persistence keeps Apple/Google/email sessions across launches.
const auth = isNative() ? initializeAuth(app, { persistence: browserLocalPersistence }) : getAuth(app);
if (EMU) { connectAuthEmulator(auth, `http://127.0.0.1:${process.env.VUE_APP_EMU_AUTH_PORT || 9099}`, { disableWarnings: true }); connectFirestoreEmulator(db, '127.0.0.1', Number(process.env.VUE_APP_EMU_FS_PORT || 8085)); }
export { app, auth, db };
