# Security Specification — L'Archet Firestore Rules

## 1. Data Invariants
1. Every document under `/users/{userId}` and its subcollections (`scores`, `lessons`, `sessions`) is owned exclusively by `request.auth.uid == userId` with a verified email (`request.auth.token.email_verified == true`).
2. No subcollection record (`scores`, `lessons`, `sessions`) can be created or updated unless the parent `/users/{userId}` document exists and its `ownerId == request.auth.uid` (Master Gate).
3. `ownerId` and `createdAt` are immutable after creation; `createdAt` and `updatedAt` must strictly equal `request.time`.
4. All strings and arrays have explicit upper bounds matching `firebase-blueprint.json` to prevent resource exhaustion and 1MB document attacks.
5. `sessions` are append-only evaluation logs (`allow update: if false`).
6. No PII (email, phone, address) is stored in Firestore documents; default-deny catch-all blocks all other paths.

## 2. The "Dirty Dozen" Attack Payloads (All MUST return PERMISSION_DENIED)
1. **Unauthenticated read**: `GET /users/uidA` with `auth == null`.
2. **Unverified email write**: `CREATE /users/uidA` with `auth.uid == "uidA"`, `email_verified == false`.
3. **Cross-user read**: `GET /users/uidA/scores/s1` as `auth.uid == "uidB"`.
4. **Identity spoofing**: `CREATE /users/uidA/scores/s1` as `uidA` with `{ ownerId: "uidB", ... }`.
5. **Shadow field injection**: `CREATE /users/uidA` with extra ghost key `{ isAdmin: true }`.
6. **ID poisoning**: `CREATE /users/uidA/scores/../../evil$id` with invalid characters or length > 128.
7. **Orphaned subcollection write**: `CREATE /users/uidA/scores/s1` when parent `/users/uidA` does not exist.
8. **Client timestamp forgery**: `CREATE /users/uidA` with `createdAt: Timestamp(2020-01-01)` instead of `serverTimestamp()`.
9. **Immutable field mutation**: `UPDATE /users/uidA/lessons/l1` attempting to alter `createdAt` or `ownerId`.
10. **Value poisoning on allowlisted update key**: `UPDATE /users/uidA` setting `referenceA4Hz: 99999` or `profile: "hacker"`.
11. **Array overflow / Denial of Wallet**: `CREATE /users/uidA/scores/s1` with 260 notes or `title` > 160 chars.
12. **Session tampering**: `UPDATE /users/uidA/sessions/sess1` attempting to change `passed: false` to `true`.
