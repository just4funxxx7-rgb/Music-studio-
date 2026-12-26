# Security Specification — New Dawn Studio Firestore Rules

## 1. Data Invariants
1. **Default Deny**: Any unmatched path is denied read and write access.
2. **Verified Identity**: All reads and writes require an authenticated user (`request.auth != null`) with `request.auth.token.email_verified == true`.
3. **Master Gate Membership**: Access to `/workspaces/{workspaceId}/tracks/**` and `/voiceProfiles/**` requires either the bootstrapped label admin (`new.dawn.industries2026@gmail.com` with verified email) or an active document under `/workspaces/{workspaceId}/members/{request.auth.uid}`.
4. **Role Partitioning**:
   - `admin`: full workspace, member roster, track, split, and audit management.
   - `producer`: create/update tracks, splits, edits, and voice profiles they own or within the workspace; cannot alter member roles or workspace hardening settings.
   - `viewer`: read-only access to tracks, edits, splits, and voice profiles; cannot create or modify tracks or roles.
5. **PII Isolation**: Member records contain email addresses; `get` is restricted to the member themselves (`request.auth.uid == memberUid`) or a workspace `admin`. `list` is restricted strictly to workspace `admin`.
6. **Immutability & Append-Only Audit**: `createdAt`, `ownerUid`, and `authorUid` cannot change on update. Authorship audit entries (`edits`) are append-only by producers/admins and cannot be altered by non-admins.
7. **Strict Validation**: Every `create` verifies required and allowed keys (`hasAll` + `hasOnly`), type/size limits matching `firebase-blueprint.json`, valid document IDs (`^[a-zA-Z0-9_\-]+$`), bounded arrays, and `request.time` timestamps.

## 2. The "Dirty Dozen" Adversarial Payloads
1. **Unauthenticated Track Read**: `GET /workspaces/new-dawn-industries/tracks/ndi-1` with no auth token → `PERMISSION_DENIED`.
2. **Unverified Admin Email Spoof**: `GET /workspaces/new-dawn-industries/members/other` with `email: "new.dawn.industries2026@gmail.com"`, `email_verified: false` → `PERMISSION_DENIED`.
3. **Self-Assigned Admin Role on Signup**: `CREATE /workspaces/new-dawn-industries/members/attacker` with `role: "admin"` → `PERMISSION_DENIED`.
4. **Shadow Field Injection on Track Create**: `CREATE /workspaces/new-dawn-industries/tracks/t1` with extra key `isVerified: true` → `PERMISSION_DENIED`.
5. **Owner Spoofing on Track Create**: `CREATE /workspaces/new-dawn-industries/tracks/t2` with `ownerUid: "someone-else"` → `PERMISSION_DENIED`.
6. **Value Poisoning on Track Update**: `UPDATE /workspaces/new-dawn-industries/tracks/t1` setting `bpm: "fast"` or `title` > 140 chars → `PERMISSION_DENIED`.
7. **Client-Forged Timestamp**: `CREATE /workspaces/new-dawn-industries/tracks/t3` with `createdAt: "2020-01-01T00:00:00Z"` instead of `serverTimestamp()` → `PERMISSION_DENIED`.
8. **Immutable Field Overwrite**: `UPDATE /workspaces/new-dawn-industries/tracks/t1` changing `ownerUid` or `createdAt` → `PERMISSION_DENIED`.
9. **Viewer Escalation Write**: `CREATE /workspaces/new-dawn-industries/tracks/t4` by member with `role: "viewer"` → `PERMISSION_DENIED`.
10. **Non-Owner Member PII Scrape**: `GET /workspaces/new-dawn-industries/members/victim` by non-admin producer → `PERMISSION_DENIED`.
11. **Malformed Document ID Injection**: `CREATE /workspaces/new-dawn-industries/tracks/bad$id%20with%20spaces` → `PERMISSION_DENIED`.
12. **Audit Log Tampering**: `UPDATE /workspaces/new-dawn-industries/tracks/t1/edits/e1` by producer attempting to rewrite USCO authorship history → `PERMISSION_DENIED`.
