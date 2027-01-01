// Google sign-in. Production web: same-origin Firebase redirect; other web hosts: Firebase popup. iOS shell: Google blocks OAuth inside WKWebView,
// so use the native Google Sign-In SDK (@capacitor-firebase/authentication, skipNativeAuth) to get an
// ID token, then sign into the Firebase JS SDK with GoogleAuthProvider.credential(idToken) so the rest
// of the app (Firestore user doc, onboarding, RevenueCat logIn) sees a normal Firebase JS user.
import { GoogleAuthProvider, signInWithPopup, signInWithRedirect, getRedirectResult, signInWithCredential, reauthenticateWithPopup, reauthenticateWithCredential } from 'firebase/auth';
import { auth } from '@/firebaseConfig';
import { isNativeIOS } from '@/utils/platform';
import { SAME_ORIGIN_AUTH_HOSTS } from '@/config/webAuth';

async function nativeGoogleCredential() {
  const { FirebaseAuthentication } = await import('@capacitor-firebase/authentication');
  const res = await FirebaseAuthentication.signInWithGoogle({ skipNativeAuth: true });
  const idToken = res?.credential?.idToken;
  if (!idToken) throw Object.assign(new Error('Google sign-in returned no ID token'), { code: 'google/no-token' });
  return GoogleAuthProvider.credential(idToken, res.credential.accessToken || undefined);
}

const sameOriginAuth = !isNativeIOS() && typeof window !== 'undefined' && SAME_ORIGIN_AUTH_HOSTS.includes(window.location.hostname) && auth.app?.options?.authDomain === window.location.hostname;
const PENDING_KEY = 'clingnote.googleRedirectPending';

export function hasPendingGoogleRedirect() {
  if (!sameOriginAuth || isNativeIOS()) return false;
  try { return window.sessionStorage.getItem(PENDING_KEY) === '1'; } catch (e) { return false; }
}

export async function signInWithGoogle() {
  if (isNativeIOS()) return signInWithCredential(auth, await nativeGoogleCredential());
  if (sameOriginAuth) {
    let tracked = false;
    try { window.sessionStorage.setItem(PENDING_KEY, '1'); tracked = true; } catch (e) { /* use popup if session storage is unavailable */ }
    if (tracked) {
      try {
        await signInWithRedirect(auth, new GoogleAuthProvider());
        return null;
      } catch (e) {
        try { window.sessionStorage.removeItem(PENDING_KEY); } catch (_) { /* ignore */ }
        throw e;
      }
    }
  }
  return signInWithPopup(auth, new GoogleAuthProvider());
}

export async function getGoogleRedirectResult() {
  if (!hasPendingGoogleRedirect()) return null;
  try {
    return await getRedirectResult(auth);
  } finally {
    try { window.sessionStorage.removeItem(PENDING_KEY); } catch (e) { /* ignore */ }
  }
}

export async function reauthWithGoogle(user = auth.currentUser) {
  if (isNativeIOS()) return reauthenticateWithCredential(user, await nativeGoogleCredential());
  return reauthenticateWithPopup(user, new GoogleAuthProvider());
}
