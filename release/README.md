# Travv · single-server release candidate

Anonymous passenger tracking, WebSocket updates, two staff roles with delegated staff permissions, and a private Teltonika TCP receiver. The release runs alongside the original project. It has its own database. Deployment does not modify the original app, cloud data or MongoDB.

**Use this directory for all commands.** If you downloaded the release artifact, it is already the project root. If you downloaded the entire branch, first change to `release/`. Use Node.js 24 with npm. Docker Compose v2 is needed for the container installation. The server uses Node's built-in SQLite with WAL and a persistent Docker volume. Node may report that the SQLite API is experimental.

## See the simulator

```sh
npm install --ignore-scripts
npm test
npm run demo
```

| Site | Demo access |
| --- | --- |
| http://127.0.0.1:4000/ | Passengers can search without signing in |
| http://127.0.0.1:4000/staff | Admin username owner |
| http://127.0.0.1:4000/staff | Operator username operator@example.test |

Both synthetic accounts use the demo password `Travv-local-only`. These credentials are only created by demo mode. Do not expose demo mode publicly. The database is in memory. Four synthetic buses send TCP reports every five seconds on loopback. Search for Hirakud, Sambalpur or Burla. Demo routes are illustrative, with simplified geometry. They do not represent an actual timetable. Stop the demo with Ctrl+C before starting the local container rehearsal.

## Rehearse deployment

```sh
node configure.cjs
docker compose up --build -d --wait
npm run verify
npm run rehearse
```

The generator writes a private `.env` and refuses to overwrite it. The rehearsal opens the passenger site on http://127.0.0.1:18083, the admin site on http://127.0.0.1:18081 and the operator site on http://127.0.0.1:18082. Both staff sites provide the same role-based console. Use ADMIN_ID and ADMIN_PASSWORD from the private file on first sign-in. Only an owner exists initially. `npm run rehearse` registers one synthetic tracker in the local database and checks that its IMEI, timestamps, voltage and axes reached the staff view. It refuses a public configuration.

## Before real service

1. Use the [deployment and recovery runbook](docs/deployment.md). Move from the rehearsal to a fresh production configuration. No public host is provisioned by the repository.
2. Test your own hardware using the [FMB920 field procedure](docs/field-test.md). Run `npm run bench` for the software checks. Set up the private receiver and use `npm run field` for a device.
3. Give the mobile team the [passenger contract](docs/passenger-api.md) and [Postman collection](docs/Travv.postman_collection.json). No Android or iOS code is needed here.
4. Sign in as owner. Create the operator organization, an operator account, tracker and route. Add road bends and named stops, including both terminals. Create an unpublished vehicle with its operator, tracker and route. Set departures, confirm position and safety thresholds, then edit the vehicle to publish.
5. Check both staff roles and passenger search on the actual network. Validate load, data retention, restore, time synchronization and real-world position accuracy before wider rollout.

## Scope

- The server calculates proximity, route progress, schedule deviation and suspected safety events. Its arrival estimates use the timetable and observed progress. No commercial traffic prediction is included.
- The owner controls users, trackers, assignments and vehicles. Managers can adjust dispatch, schedules, routes and incidents. Analysts get reporting and playback. Support staff handle the help desk. Operators see their own fleet, crew, records, documents, feedback and departures. Both staff URLs use these same API permissions.
- Staff notices update over a live event stream. No external SMS, push delivery or emergency calling is configured. Passengers can save buses locally. Registration, payments and ticketing are outside this release.
- Production is designed for one server process on local persistent storage. It has no automatic failover. Test performance on your expected fleet size before rollout.

The GitHub workflow on the candidate branch tests a synthetic fleet, the HTTP and WebSocket APIs, branch-specific Chrome flows, the Docker stack, backup recovery and API restart. It exports only tracked release files and their SHA-256 checksums. It never deploys a public service.
