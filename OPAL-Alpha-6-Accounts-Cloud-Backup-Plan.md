# OPAL Alpha 6: accounts and cloud backup

Planning baseline: December 11, 2026. Status: proposed implementation, no authentication or cloud service implemented by this plan.

## Release boundary

Alpha 5.8 remains a polish release. Its account panel is a disabled preview with a WIP disclaimer. Alpha 6 introduces optional accounts and recoverable cloud backups. Sharing, live collaboration, and automatic bidirectional sync are later work.

This is the current product scope for Alpha 6. The earlier `OPAL-Alpha-6-Accounts-Sharing-Sync-Plan.md` remains background research; its wider sync and sharing scope and proposed providers are not approved implementation requirements for this release.

## What an account unlocks

A person can sign in, choose projects to back up, upload a complete snapshot, and restore a verified backup onto a device. OPAL remains usable locally without an account or internet connection. Existing libraries are never uploaded just because someone signs in.

Backup is a saved snapshot, not a live mirrored library. Editing or deleting a local project does not silently change or delete its completed backups. Restoring creates a separate local project by default; replacing or merging an existing project is outside v1.

The first release targets the desktop app. Keep the snapshot contract portable for the existing React Native/Expo iPhone app, but do not promise mobile restore until that path is implemented and tested separately. Verify Mac and Windows independently.

## Product surfaces

- Account panel: real sign-in entry, signed-in name/avatar, account settings, backup status, and sign out. Remove WIP only after the release gates pass.
- Account settings: display name, sign-in identities, recovery guidance, active devices, session revocation, account deletion, and export access. Defer usernames until a public identity feature needs them.
- Backup manager: choose projects, see estimated upload size and included content, start backup, review completed snapshots, and restore. Show last successful backup separately from the current transfer.
- Transfer states: preparing, uploading, verifying, complete, interrupted, failed, and quota reached. Provide cancel and retry without losing completed snapshots.
- Restore flow: choose snapshot, inspect contents and required space, download into staging, verify, then import as a separate project. Report unsupported/missing content before committing the restore.

Use the header panels' restrained surfaces and flat rows. Detailed backup history and transfer information belong in a dedicated dialog, not an oversized profile popover. Never show “backed up” until the snapshot and all required assets are verified and committed.

## What gets backed up

Define and version a manifest covering project metadata, artwork, local audio originals and versions, selected versions, ordering, notes, moments, and supported sequence data. Reuse the existing portable-project contracts and validation where they fit; audit actual coverage before promising preservation.

Provider-linked tracks retain supported identifiers and metadata only. Explain that Apple Music/Spotify media is not copied into a backup and may require access to the original service after restore. Decide and document how unsupported provider records are represented before implementation.

Do not copy a live SQLite database. Produce a consistent application-level snapshot and immutable assets, with checksums, byte sizes, schema version, and a manifest describing exactly what was included. Capture a stable revision so edits during upload cannot produce a mixed snapshot.

## Decisions to settle before coding the service

1. Identity provider and supported sign-in methods: prove the system-browser handoff in Tauri, secure token storage, sign-out, recovery, and account deletion. Revalidate current provider terms and costs before choosing.
2. Storage model: compare OPAL-managed private storage with user-connected storage. Keep signing in and granting storage access distinct. Choose after measuring real project sizes and completing an upload/restore spike.
3. Budget and limits: define per-account capacity, maximum backup size, retained snapshots, bandwidth policy, and what happens at quota. No unlimited-storage promise or paid tier until costs and product terms are decided.
4. Retention and deletion: show which snapshots remain, make remote deletion explicit, and define the recovery period and account-deletion lifecycle.
5. Privacy: establish access boundaries, encryption in transit/at rest, retention, diagnostics redaction, and whether any stronger encryption promise is in scope. Do not claim end-to-end encryption without implementing and verifying it.

## Implementation passes

### Pass 0 — contract and feasibility

Inventory current snapshot/export coverage and supported track types. Write the backup manifest and fixtures. Measure representative projects, including versions and artwork. Prove sign-in plus one private upload/download/restore using candidate infrastructure; validate authorization and costs before committing to a provider.

Gate: a restored fixture preserves every supported field and asset checksum; unsupported data is explicitly reported. Document provider decision, budget, restore behavior, and platform scope.

### Pass 1 — account foundation

Use stable internal account IDs and verified identity claims. Check authentication and ownership on every service operation. Store credentials in OS secure storage, keep secrets out of logs and exports, support session revocation, and separate local data from account-owned remote records. Never infer ownership from email or a client-supplied account ID.

Gate: sign-in/out, restart recovery, expired/revoked sessions, account switching, and cross-account access rejection work. Signing out leaves local projects intact and stops account transfers.

### Pass 2 — reliable backups

Add selected-project snapshots, immutable uploads, persisted transfer state, retry/resume, quota handling, and atomic manifest publication. Failed or canceled uploads remain incomplete and cannot replace a successful backup. Limit concurrency and clean up abandoned staged assets safely.

Gate: interrupt network/app during upload, retry, and verify that no incomplete snapshot appears restorable. Duplicate retries must not create duplicate committed backups or corrupt existing ones.

### Pass 3 — safe restore

Restore to staging with bounded sizes, free-space checks, manifest/schema validation, safe path handling, checksum verification, and an atomic local import. Preserve existing local projects. Recovery after interrupted restore must either finish safely or remove staging without altering the library.

Gate: restore on a clean installation; compare project structure, versions, notes, moments, order, artwork, and audio hashes. Exercise missing assets, corruption, newer schema, insufficient disk, interruption, and duplicate restore.

### Pass 4 — account lifecycle and polish

Finish profile/security settings, account switching, device revocation, backup history, explicit remote deletion, data export, and account deletion. Make errors actionable and statuses honest. Remove preview disclaimers only from completed features.

Gate: another account cannot list, fetch, overwrite, or delete private snapshots. Deleting a remote backup does not delete the local project. Account deletion fulfills the documented retention policy and revokes access.

### Pass 5 — release evidence

Run contract/service tests and packaged-app flows. Verify actual remote backup and restore under the release configuration, not only mocks or a local development service. Keep Mac, Windows, iPhone, production service, and updater evidence separately labeled.

Gate: a user can start locally, sign in, explicitly back up a project, reinstall/open a clean client, and restore a verified copy. Playback and editing of restored local audio work offline. Publish clear limits, recovery instructions, and known exclusions.

## Explicitly later

Automatic scheduling, continuous sync, cross-device conflict resolution, shared projects, invitations, reviewer roles, public listening links, collaborative editing, and subscription billing. Manual cloud backup and restore must be trustworthy before expanding to those features.
