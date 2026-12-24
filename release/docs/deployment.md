# Deployment and recovery

This guide applies to the GitHub candidate's `release/` directory or its standalone artifact. Earlier MongoDB rehearsal instructions use a different layout. Choose a clean Linux host, Node.js 24, Docker and Compose v2. Budget storage for image builds, database growth and backups. If the artifact includes SHA256SUMS, run `sha256sum -c SHA256SUMS` in its root.

## Network and setup

1. Set the passenger DNS name and its admin and operator subdomains to the target host. Check both IPv4 and IPv6 records. Ensure Caddy can obtain and renew TLS certificates over ports 80 and 443. There is no need to expose HTTP port 4000.
2. Restrict access to staff domains using a VPN or an identity-aware proxy where available. Both addresses use the same login and role checks. Staff cookies are host-only, HttpOnly, SameSite Strict and secure on the generated TLS configuration. Sessions expire after one hour. Keep the proxy on the same origin as each web client. Caddy replaces X-Real-IP. Only enable TRUST_CADDY on the isolated container network.
3. Use a private APN or managed tunnel from the SIM network to the tracker listener. Restrict the firewall to authorized tracker sources. A private bind alone cannot authenticate a device. IMEI plus JSON is unencrypted. Keep raw TCP away from the public internet. Make sure Docker's published ports follow your firewall policy.
4. Run from a new copy distinct from the local rehearsal. The first argument below is a DNS name and the second is an actual private IPv4 interface assigned to the server. Replace both examples. The IP defaults to loopback if omitted.

```sh
node configure.cjs transit.example.com 10.20.30.40
```

Save the generated credentials in a private password manager. The file must remain local. Never share it with a mobile developer or commit it. The generator will not replace existing credentials. Check the following before startup.

| Variable | Behavior |
| --- | --- |
| ADMIN_ID and ADMIN_PASSWORD | Bootstrap the first owner on a fresh database. Subsequent password changes are stored in the database. |
| TRACKER_IP and TRACKER_PORT | Private production host address and port, normally 5027. Inside Docker the receiver uses 5027. |
| JSON_COUNT_ACK | false by default. Change only after confirming the JSON reply format with the tracker. |
| TILE_URL and TILE_ATTRIBUTION | Configure a licensed HTTPS XYZ tile source appropriate for your expected usage. Browser configuration is public. The default public map tiles are intended for light evaluation. Review the [tile usage policy](https://operations.osmfoundation.org/policies/tiles/) and required attribution. |
| COOKIE_SECURE | Keep 1 for production. Local HTTP rehearsal uses 0. |

## Launch and check

```sh
docker compose config -q
docker compose up --build -d --wait
docker compose ps
npm run verify
```

The verification command uses Node 24 and needs no host npm install. It reads `.env`, refuses HTTP redirects, checks the non-demo server and proxy boundaries, signs in as owner and signs that account out. Signing out revokes that account's other sessions too. Use the current owner credentials when verifying after a password change. Do not run simulated GPS against production.

Use https://transit.example.com for passengers, https://admin.transit.example.com for administration and https://operator.transit.example.com for operating staff, with your actual domain. Test HTTPS, WSS and geolocation with a second device. Confirm that the passenger domain cannot read /ops/view or /staff. Run the [field test](field-test.md) before approving any vehicle.

## Fleet operations

- Select **Operators** to create an organization. Under **Staff access** create named accounts. Only operator accounts take an organization assignment. Share each initial password privately. Change the owner password in **My password** and update the local secret store. Changing the environment file alone does not rotate an existing database password.
- Register the device and ensure its 15-digit IMEI is correct. To replace a device, register a new one. Build a route per direction. The first and last points must be named. Drag points, supply coordinates or reverse a route as a new record. Confirm road geometry manually. Unpublish all affected vehicles before changing a route.
- Save an unpublished vehicle, choose the applicable routes, then set daily departures in IST. Stop offsets in minutes must begin at zero and end at the trip duration. Runs may cross midnight but cannot overlap. Publish only when the bus, operator, device and timetable have been checked. Reassignment clears departures. Reassignment and route geometry changes start a new playback segment to avoid exposing historical traces under another assignment.
- Review alerts and resolve suspected incidents explicitly. The speed threshold must be exceeded for 5 seconds, route tolerance for 15 seconds and the optional circular fence for 10 seconds. Gaps over 20 seconds reset sustained-event timers. GPS reports more than 30 seconds in the future, zero positions and impossible short-interval jumps are rejected or ignored. Do not treat possible-crash detection as a certified safety system.
- Staff can store document metadata and download private PDF, JPEG or PNG attachments up to 1.25 MiB. The application checks file signatures and forces download. It does not scan for malware. Use trusted uploads and scan files before opening. Limit employee information to authorized operators. Reminders cover licence and document expiry and planned maintenance within 30 days.
- Reports use operating dates in India and up to 92 days per request. Route kilometres are scheduled-route progress, not an odometer. An observation more than five minutes late counts as late. CSV totals include completed fuel and service entries. Playback uses up to 86400 recorded positions per selected day.

## Optional import from the original MongoDB project

Use read-only exports from a backup. Create a private directory outside the repository containing four JSON arrays. Use mongoexport with --jsonArray and --fields to restrict what is collected. Keep connection credentials in approved private configuration. Do not export operator password fields.

| File | Expected fields |
| --- | --- |
| operators.json | _id, profileName, fullLegalName |
| devices.json | _id, deviceId, model, imei |
| vehicleroutes.json | _id, routeName, pathData with path entries from the route maker |
| vehicles.json | _id, type, registrationNumber, operator, device, routes, documents |

Use ObjectId strings or extended JSON $oid objects. The importer validates required references and expects a unique assigned tracker for each bus. Correct invalid rows in a separate export. Non-bus vehicles are counted and skipped. The tool creates a fresh owner and imports organizations and devices disabled. Buses are unpublished. It imports document numbers and dates where available. It excludes login hashes, historical fixes, service runs, files, cases and credentials. Create operator accounts and review every assignment before enabling it.

```sh
node --env-file=.env import-legacy.cjs /private/travv-export /private/imported.sqlite
node backup.cjs verify /private/imported.sqlite
```

Follow the fresh-volume restore instructions below to install this file. Do this before the first API startup.

## Backup, restore and rollback

SQLite stores fleet records, incident data, credentials, document attachments and staff records in the named fleet volume. Use the online backup command rather than copying an active SQLite file without its WAL. The backup process excludes signed-in sessions and verifies integrity. A dated backup already on disk will not be replaced.

```sh
umask 077
mkdir -p backups
stamp=$(date -u +%Y%m%dT%H%M%SZ)
docker compose exec -T api node backup.cjs save "/data/$stamp.sqlite"
docker compose cp "api:/data/$stamp.sqlite" "backups/$stamp.sqlite"
node backup.cjs verify "backups/$stamp.sqlite"
```

Encrypt the off-host copy and protect it like production data. Schedule and monitor backups externally. The intermediate snapshot also occupies volume space. Retire verified snapshots under your retention policy. Back up your private configuration separately. Caddy keeps certificates in its own volume.

Restore only to a **fresh, isolated host or Compose project** with no existing fleet database. Keep the edge and tracker ports disconnected from real users. The restoring container needs read access to the source. The commands below stream a trusted snapshot through stdin to avoid host/container file ownership mismatches. Replace the example input filename.

```sh
docker compose -p travvrestore build api
docker compose -p travvrestore run --rm -T --no-deps api sh -ec 'umask 077; cat > /data/restore-input.sqlite; node backup.cjs restore /data/restore-input.sqlite' < /private/imported.sqlite
docker compose -p travvrestore up -d --wait
npm run verify
```

Use the owner credentials from the snapshot and configure distinct private test ports or a different host for restore rehearsals. A restore refuses an existing database or sidecar. Compare counts, routes, staff access, attachments and tracker configuration before switching traffic. Preserve the old volume and previous source revision for rollback. Stop the trial project and route traffic back to the verified version if needed. Do not delete volumes to solve a startup failure.

## Go-live checks

Keep one API replica on a local filesystem. Monitor disk, WAL growth, backups, offline devices, error rates, connection counts, certificate renewal and notification latency. Raw playback points expire after seven days with hourly cleanup. Last position, journey summaries, incidents, logs, documents and audit entries persist separately. Define retention and access rules for those records. Do not store location query strings in upstream access logs.

Before public use, load-test the intended fleet size and rider traffic, review staff account security and backup retention, and validate actual tracker behavior. The release does not include automatic failover, commercial map licensing, third-party notifications, an emergency service integration or a payment provider.
