# Offline sync for the Notes app

Status: draft · Author: generated with an LLM · Last updated: 2026-11-20

## Summary

Notes must work without a network connection. We will store every note locally
in SQLite and sync changes to the server in the background. Conflicts are
resolved automatically, so users never see a conflict dialog.

## Goals

- Users can create, edit and delete notes offline.
- Changes reach the server within 30 seconds after the device is back online.
- Sync must not drain the battery.

## Non-goals

- Real-time collaboration on the same note.
- Syncing attachments larger than 10 MB.

## Design

### Local storage

Each note is a row in a local SQLite table `notes` with columns `id`, `body`,
`updated_at` and `version`. Every edit increments `version`.

### Sync protocol

1. The client sends all rows where `version` is greater than the last synced version.
2. The server applies the changes and returns rows changed by other devices.
3. If the server rejects a request, the client retries up to 5 times with
   exponential backoff.

Conflicts use last-write-wins based on `updated_at`. When two devices edit the
same note, the user sees both versions and picks one.

## Rollout

We ship behind the `offline_sync` flag: 5% of users in week 1, 50% in week 2,
100% in week 3. Sync should be fast enough that users do not notice it.

## Risks

- Clock skew between devices can make last-write-wins pick the wrong version.
- Large accounts (10,000+ notes) may make the first sync slow.

## Open questions

- Do we need a migration for notes created before this change?
- Who owns the sync service on call?
