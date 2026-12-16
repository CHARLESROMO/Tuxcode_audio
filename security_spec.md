# Security Specification — VoxCraft Studio Firestore Rules

## 1. Data Invariants

1. **Private PII Isolation**: `/users/{userId}` holds user email and profile data; only the authenticated verified owner (`request.auth.uid == userId`) can `get`, `create`, or `update` their own document. Blanket `list` on `/users` is forbidden.
2. **Master Gate on Subcollections**: `/users/{userId}/voiceProfiles/{profileId}` and `/users/{userId}/generations/{generationId}` strictly require ownership (`request.auth.uid == userId`), verified email (`request.auth.token.email_verified == true`), and parent `/users/{userId}` existence on writes.
3. **Referential Integrity**: Creating a `VoiceGeneration` requires `exists(/databases/$(database)/documents/users/$(userId)/voiceProfiles/$(incoming().profileId))`.
4. **Immutability & Temporal Integrity**: `userId` and `createdAt` are immutable across updates. `createdAt == request.time` on create; `updatedAt == request.time` on create and update. `VoiceGeneration` documents are strictly immutable (no updates allowed).
5. **Bounded Payloads & Strict Allowlists**: Every string has explicit `.size()` bounds matching `firebase-blueprint.json`, every document ID satisfies `isValidId()`, `tagsUsed` is bounded to `<= 15` items, and shadow fields are blocked via `keys().hasAll(...) && keys().hasOnly(...)` and `affectedKeys().hasOnly(...)`.

## 2. The "Dirty Dozen" Attack Payloads (All Must Return PERMISSION_DENIED)

1. **Cross-User PII Read**: Authenticated user B calls `get /users/userA`.
2. **Blanket User List Scraping**: Authenticated user A calls `list /users`.
3. **Unverified Email Write**: User with `email_verified: false` tries to create `/users/userA/voiceProfiles/prof1`.
4. **Shadow Field Injection on Create**: Owner creates `voiceProfile` with extra ghost key `{ "isAdmin": true }`.
5. **Identity Spoofing**: User A creates `/users/userA/voiceProfiles/prof1` with `userId: "userB"`.
6. **ID Poisoning**: Owner tries to create `/users/userA/voiceProfiles/../../malicious$id` or 200-char ID.
7. **Timestamp Forgery**: Owner creates `voiceProfile` with client-provided `createdAt` != `request.time`.
8. **Immutable Field Tampering**: Owner updates `voiceProfile` attempting to alter `createdAt`, `userId`, or `sampleCount`.
9. **Value Poisoning on Allowed Update Field**: Owner updates `voiceProfile.name` to a 500-char string or boolean.
10. **Orphaned Generation Write**: Owner creates `generation` referencing a non-existent `profileId: "missing-profile"`.
11. **Array Overflow Attack**: Owner creates `generation` with `tagsUsed` containing 30 strings.
12. **Immutable History Mutation**: Owner attempts to `update` an existing `generation` document.
