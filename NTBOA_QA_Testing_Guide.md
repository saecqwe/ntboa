# NTBOA App — Complete QA & Testing Guide

Import `NTBOA_QA_Test_Suite.csv` into Notion (`Settings & Import -> CSV`) to get a filterable QA tracker database, and use this page as your testing runbook.

## Pre-Flight Checklist
- [ ] Run `npm run build` locally to confirm zero Next.js build errors.
- [ ] Deploy latest Firestore rules and Cloud Functions: `firebase deploy --only firestore:rules,functions`.
- [ ] Prepare test accounts:
  - 1 Admin account
  - 2 Evaluator accounts: **Evaluator A** (will have `canBeEvaluated: true`) and **Evaluator B**
  - 2 Referee accounts: **Referee 1** and **Referee 2**

## 1. Authentication & Security Rules
- [ ] Log in via `/admin/login`, `/evaluator/login`, and `/referee/login` and verify each redirects to its own home page.
- [ ] Confirm `RoleGuard` blocks a Referee from opening `/admin/dashboard` or `/evaluator/home`.
- [ ] Suspend a test account and confirm an active session is signed out and redirected with `?disabled=1`.
- [ ] Log out as User A and log in as User B in the same browser tab; verify no cached profile or evaluation details bleed over.

## 2. Self-Service Email Change (Referee & Evaluator)
- [ ] On `/referee/profile` and `/evaluator/profile`, verify wrong current password is rejected.
- [ ] Verify entering an email already owned by another account is rejected.
- [ ] Change email with a valid unused email + correct current password; verify success message.
- [ ] Log out, confirm the old email no longer logs in, and log in with the new email + same password.
- [ ] Confirm `uid` in Firestore did not change and all past evaluations are still visible.

## 3. Evaluator Working as Referee (`canBeEvaluated`)
- [ ] In `/admin/evaluators`, edit **Evaluator A**, enable **Also works as a Referee (can be evaluated)**, and save.
- [ ] In `/admin/assignments`, select **Evaluator B** and confirm **Evaluator A** appears in the officials list.
- [ ] Switch the evaluator to **Evaluator A** and confirm **Evaluator A** disappears from the officials list (self-assignment blocked).
- [ ] Log in as **Evaluator A**, open `/evaluator/new-evaluation`, and confirm **Evaluator A** cannot select themselves.
- [ ] Log in as **Evaluator B**, create a **group evaluation** with **Referee 1** (Official #1) and **Evaluator A** (Official #2) using distinct scores and comments, then publish it.
- [ ] Log in as **Evaluator A**, open `/evaluator/evaluations`, and switch to **My Evaluations**:
  - [ ] Card shows only Evaluator A's individual score and tier (not the combined crew total) and no redundant `Published` pill.
  - [ ] Opening the evaluation shows `Evaluated by Evaluator B`, hides crew switcher tabs and publish controls, and shows only Evaluator A's ratings and comments.
- [ ] In Firestore `users/{evaluatorA_uid}`, confirm `avgScore`, `evaluationsCount`, and `suggestedTier` updated while `role` stayed `'evaluator'` and `evaluationsMade` stayed intact.

## 4. Core Admin, Evaluator & Referee Flows
- [ ] **Admin:** Create/edit/suspend Referees and Evaluators, manage Locations, edit an evaluation score and verify `suggestedTier` updates, test CSV/Excel import (`/admin/import-data`).
- [ ] **Evaluator:** Test assignment filters (`/evaluator/home`), single & group (max 3) evaluations, publish/unpublish toggle, and adding/suspending a referee (`/evaluator/referees`).
- [ ] **Referee:** Confirm `/referee/home` only shows published evaluations, `/referee/schedule` shows assigned games, and `/referee/profile` updates name, phone, and photo cleanly.
