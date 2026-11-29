# Rakyat Review V2 production source baseline

This source snapshot reproduces the release payload approved and deployed on 29 November 2026. It includes Google Soft 3D, the independent Google Maps resolver with Productmate fallback, Admin batch quantities 1–1000 with idempotency/pending recovery, the exact-host legacy 302 redirect, and the Singapore performance optimizations.

## Build

Use Node 24.x and install the dependencies pinned in `package-lock.json` with `npm ci`. Run `npm run build`, or pass `--output <new-directory>` to `scripts/assemble-v2-scan-analytics-release.mjs`. The builder refuses to overwrite an existing output and never deploys or accesses a live database. Both standard and simulation profiles are explicit.

The approved source digest is `45f4d995b998161c04e64da5a5e67e0b6c8a3007d7a6ef854a71d455a628a445`, with build ID `v2-45f4d995b998161c04e6`: 100 source inputs, 151 output files, four function groups and 20 handlers. Production uses `sin1`. Source bytes and dependency versions are part of the digest; `.gitattributes` preserves the verified mixed LF/CRLF bytes. A new Git commit changes provenance metadata; regenerated manifest/seal metadata need not equal a historical deployment seal even when source and payload bytes match.

Local build/security/routing verification already passed on Node 24.22.3, including 74 route checks. The selective Git checkpoint reuses those results and checks the committed input hashes instead of repeating online tests. Browser tests use mock data and require a separately installed Playwright browser. Operational tests that depend on private historical receipts are deliberately retained outside this checkpoint.

## Runtime configuration

Secrets are supplied through the approved runtime environment, never through Git. Keep actual `.env` files, `.vercel`, `.backups`, `.local-tools`, dependency installations, DPAPI receipts and deployment tokens local. The committed `.env.*.example` files contain blank credential fields and local/disabled defaults; they are templates, not a production configuration export.

Production canonical buyer/card/Admin origins are `https://rakyat.reviews`. The old host `rakyat-riview.vercel.app` redirects before scan handling and preserves paths and query parameters. Preview isolation must be reviewed separately; do not copy production credentials into staging. Authentication, private API responses and scan endpoints must remain uncached. No Cloudflare/DNS change is needed to build the source.

Production configuration uses the existing buyer/Admin integration and read-contract flags, `SUPABASE_URL`, the server-only Supabase credential, the existing public client key, Admin credentials/session signing secrets, buyer session settings, and the existing Productmate configuration. Configure the names read by the source through the deployment environment; do not infer their private values from this document or replace them with test credentials.

## Database reference and rollback

`design/admin-batch-production-range-candidate.sql` and `design/admin-batch-production-range-rollback.sql` retain the approved generator change and its guarded previous definition. `design/admin-batch-production-checkpoint-repair-candidate.sql` retains the separately approved fingerprint repair guard. These are historical reviewed SQL sources, not an instruction to execute them again. Their original review-only headers are preserved. They do not constitute a fresh-database bootstrap; existing migrations and installed contracts remain prerequisites. Every future database operation requires explicit project/schema verification and separate authorization.

The active production artifact, previous deployment rollback, function/checkpoint backups and evidence remain in their existing ignored local backup folders. Historical test output is mapped by the local archive manifest outside this repository. Neither those private artifacts nor their data are required by the source-only build. Git commits here do not publish, deploy or migrate anything.
