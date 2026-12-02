# Missing Gaps & Deferred Improvements

## 1. Unverified Self-Service Email Changes

- **Status:** Deferred (skipped for now).
- **What is missing:** The `updateUserEmail` Cloud Function immediately updates Firebase Auth and Firestore to the new email address after current-password re-authentication, without sending a verification link to the new inbox first.
- **Why it matters:** If a referee or evaluator mistypes their new email address, they will not be able to recover their account via password reset. If they enter someone else's email, that address is claimed in Firebase Auth.
- **Where:** `functions/index.js` (`updateUserEmail`) and `src/features/authentication/services/authService.js` (`changeUserEmail`).
- **Recommended future fix:** Switch self-service email updates to Firebase's `verifyBeforeUpdateEmail` flow and sync `users/{uid}.email` on the next authenticated sign-in once verified.
