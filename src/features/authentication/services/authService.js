import { onAuthStateChanged, signInWithEmailAndPassword, signOut, EmailAuthProvider, reauthenticateWithCredential, updatePassword } from 'firebase/auth';
import { doc, getDoc, setDoc, getDocs, collection, query, where, limit, updateDoc } from 'firebase/firestore';
import { auth, db, functions, firebaseConfig } from '@/services/firebase/config';
import { httpsCallable } from 'firebase/functions';
import { initializeApp, getApp, getApps, deleteApp } from 'firebase/app';
import { getAuth, createUserWithEmailAndPassword, signOut as signOutSecondary } from 'firebase/auth';
import { resetInAppHistory } from '@/lib/navigationHistory';

// Re-exporting for convenience, in case other services need them
export { auth, db };

/**
 * Signs in a user with email and password.
 * @param {string} email
 * @param {string} password
 * @returns {Promise<UserCredential>}
 */
export const login = (email, password) => {
  return signInWithEmailAndPassword(auth, email, password);
};

/**
 * Signs out the current user and clears cached session keys to prevent identity bleed on shared devices.
 * @returns {Promise<void>}
 */
export const logout = async () => {
  if (typeof window !== 'undefined') {
    try {
      const keysToRemove = Object.keys(localStorage).filter(
        (key) =>
          key === 'ntboa_admin_profile' ||
          key.startsWith('ntboa_admin_profile_') ||
          key === 'evaluatorProfile'
      );
      keysToRemove.forEach((key) => localStorage.removeItem(key));
      sessionStorage.removeItem('ntboa_pending_eval');
      sessionStorage.clear();
      resetInAppHistory();
    } catch (storageErr) {
      console.warn("Storage cleanup error on logout:", storageErr);
    }
  }
  return signOut(auth);
};

/**
 * Creates a new user using a secondary Firebase App instance.
 * This ensures the main authenticated user (Admin) stays logged in.
 * 
 * @param {string} email
 * @param {string} password
 * @returns {Promise<UserCredential>}
 */
export const createUser = async (email, password) => {
  let secondaryApp;
  try {
    // Create a unique name for the secondary app to avoid conflicts
    const appName = `secondaryApp-${Date.now()}`;
    secondaryApp = initializeApp(firebaseConfig, appName);
    const secondaryAuth = getAuth(secondaryApp);

    const userCredential = await createUserWithEmailAndPassword(secondaryAuth, email, password);
    
    // Sign out from the secondary app immediately to be clean
    await signOutSecondary(secondaryAuth);
    
    return userCredential;
  } catch (error) {
    throw error;
  } finally {
    // Clean up the secondary app instance
    if (secondaryApp) {
      await deleteApp(secondaryApp);
    }
  }
};

/**
 * Checks if a user with the 'admin' role exists.
 * @returns {Promise<boolean>}
 */
export const checkIfAdminExists = async () => {
  const q = query(collection(db, "users"), where("role", "==", "admin"), limit(1));
  const querySnapshot = await getDocs(q);
  return !querySnapshot.empty;
};

/**
 * Fetches the user's data document from Firestore.
 * @param {string} uid - The user's unique ID.
 * @returns {Promise<object|null>} The user data object or null if not found.
 */
export const getUserDocument = async (uid) => {
    const docRef = doc(db, 'users', uid);
    const docSnap = await getDoc(docRef);
    return docSnap.exists() ? docSnap.data() : null;
}

/**
 * Updates the user's profile data in Firestore.
 * @param {string} uid - The user's unique ID.
 * @param {object} data - The data to update.
 * @returns {Promise<void>}
 */
export const updateUserProfile = async (uid, data) => {
  const docRef = doc(db, 'users', uid);
  const payload = { ...data };

  // Keep photo and photoURL synchronized across all user types and components
  if ('photo' in payload && !('photoURL' in payload)) {
    payload.photoURL = payload.photo || '';
  } else if ('photoURL' in payload && !('photo' in payload)) {
    payload.photo = payload.photoURL || '';
  }

  // Reject inline base64 data URIs and oversized URLs before writing to Firestore
  for (const field of ['photo', 'photoURL', 'profilePhotoUrl']) {
    const value = payload[field];
    if (typeof value === 'string') {
      if (value.trim().toLowerCase().startsWith('data:')) {
        throw new Error('Inline base64 images cannot be saved directly to Firestore. Upload to Firebase Storage first.');
      }
      if (value.length > 2048) {
        throw new Error('Profile photo URL is invalid or exceeds maximum length.');
      }
    }
  }

  return updateDoc(docRef, payload);
};

/**
 * Changes the current user's password.
 * Re-authenticates the user before updating the password.
 * @param {string} currentPassword - The user's current password.
 * @param {string} newPassword - The new password.
 * @returns {Promise<void>}
 */
export const changeUserPassword = async (currentPassword, newPassword) => {
  const user = auth.currentUser;
  if (!user) throw new Error("No user logged in");

  const credential = EmailAuthProvider.credential(user.email, currentPassword);
  await reauthenticateWithCredential(user, credential);
  return updatePassword(user, newPassword);
};

/**
 * Changes the current user's login email (Referee or Evaluator) while preserving their UID.
 * Re-authenticates first, invokes `updateUserEmail`, then refreshes the client session.
 * @param {string} newEmail - The new email address.
 * @param {string} currentPassword - The user's current password for re-authentication.
 * @returns {Promise<{status: string, email: string, message: string}>}
 */
export const changeUserEmail = async (newEmail, currentPassword) => {
  const user = auth.currentUser;
  if (!user) throw new Error("No user logged in");

  const normalizedEmail = (newEmail || '').trim().toLowerCase();
  if (!normalizedEmail) {
    throw new Error("Please enter a valid email address.");
  }

  const credential = EmailAuthProvider.credential(user.email, currentPassword);
  await reauthenticateWithCredential(user, credential);

  const updateUserEmailFn = httpsCallable(functions, 'updateUserEmail');
  const result = await updateUserEmailFn({
    uid: user.uid,
    newEmail: normalizedEmail,
  });

  let reauthenticated = true;
  if (result.data?.status === 'success') {
    try {
      // Re-sign in so the client holds a fresh token for the updated email
      await signInWithEmailAndPassword(auth, result.data.email || normalizedEmail, currentPassword);
    } catch (reauthError) {
      console.warn('Email updated on server, but automatic re-sign-in failed:', reauthError);
      reauthenticated = false;
    }
  }

  return { ...result.data, reauthenticated };
};

/**
 * Subscribes to the authentication state changes.
 * @param {function} callback - A function to be called with the user object.
 * @returns {import('firebase/auth').Unsubscribe} A function to unsubscribe from the listener.
 */
export const onAuthObserver = (callback) => {
    return onAuthStateChanged(auth, callback);
}