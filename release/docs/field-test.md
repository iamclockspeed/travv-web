# Teltonika FMB920 commissioning

This procedure uses the same TCP decoder as the release server. The receiver runs on Node 24 with no npm dependency, application account or database. It accepts one configured IMEI, prints counts and timing, and can save a report containing only the last four IMEI digits and diagnostic measurements. No hardware was available during development. Physical interoperability remains a launch gate.

## Hardware and network

Use a spare device or an approved maintenance window. Have an installer follow the official wiring, fuse and supply instructions. Record the model, firmware version, configurator version and existing configuration. Save a rollback copy privately. Start stationary with a clear sky view and a synchronized receiver clock. Use the SIM provider's APN and confirm that the SIM can reach the receiver's private IPv4 interface. Loopback works only for software on the same machine.

IMEI identification does not provide transport encryption or strong device authentication. Keep the receiver on a private APN or authenticated VPN route. Restrict incoming connections to expected sources. Do not forward raw TCP publicly. No credentials or IMEI need to be shared with a developer.

## Prepare an isolated receiver

Run from this release directory on the host reachable from the tracker.

```sh
node field.cjs --self-test
cp -n field.env.example .env.field
chmod 600 .env.field
```

The self-test exercises 15 byte-stream checks with synthetic data, including both acknowledgment modes. The actual connection test uses `npm run field`. Edit the private file before starting it.

| Setting | Value |
| --- | --- |
| TEST_IMEI | Exactly 15 digits, preserving leading zeros |
| TEST_HOST | Private IPv4 address of this host, reachable from the SIM |
| TEST_PORT | 15028 by default, separate from the production listener |
| TEST_SECONDS | 180 by default, permitted range 10 to 3600 |
| MAX_INTERVAL_SECONDS | 15 by default, permitted range 1 to 60 |
| JSON_COUNT_ACK | Start with false for the original Travv JSON transport. Confirm before changing it. |
| TEST_REPORT | A fresh filename such as commissioning-vehicle01-01.json. Existing files are preserved. |

Configure the tracker for TCP, the test IP and test port. Use the IMEI handshake and JSON output confirmed for this project. Try one fix per transmission every five seconds, including while stationary. Disable sleep temporarily if required. Enable GNSS, time synchronization, speed and satellites. Include ignition, supply voltage and signed acceleration axes when supported. Menu names, firmware options, event sampling and IO scaling vary.

```sh
npm run field
```

Start sending when the terminal says **Receiver ready**. Confirm IMEI acceptance, then observe the fixes. Exit code 0 requires both passed and liveCadence to be true. The receiver stops shortly after five fresh samples or at timeout.

- **passed** requires an accepted IMEI, five fresh fixes with increasing timestamps, speed on every accepted fix, no repeated timestamps or authenticated packet errors, and device timestamp intervals within the configured maximum.
- **liveCadence** also requires a wall-clock arrival span of at least 10 seconds, every arrival interval within the configured limit, and a clock difference no greater than that limit. Buffered packets can pass the timestamp test while failing live cadence. Use five-second reporting for this check.
- Stale records, wrong identities, ignition, power and axes availability are counted separately. Check any stale records or unexplained connections. Missing optional channels must be recorded before approving dependent features.

## Expected transport

Send two bytes 00 0F, then the 15 ASCII IMEI digits. A registered device gets 01. An unknown IMEI gets 00 and the connection closes. After acceptance, send complete UTF-8 JSON objects or arrays, up to 256 records and 131072 bytes per top-level value. Whitespace separators are optional. The handshake timeout is 15 seconds. The accepted socket times out after 180 idle seconds.

```json
{"state":{"reported":{"ts":1798032000000,"latlng":"21.4669,83.9712","sp":18,"sat":9,"239":1,"66":13120,"113":82,"17":10,"18":-12,"19":990}}}
```

The timestamp above is illustrative. Use UTC Unix milliseconds. latlng contains decimal latitude followed by longitude. Speed is km/h from sp, speed or 24. Ignition uses 239. Supply voltage uses 66 in mV. Battery percentage uses 113 if supported. Axes 17, 18 and 19 must represent signed milli-g values for the impact heuristic. Check orientation and scaling on the actual firmware. A valid numeric field alone does not establish the correct unit.

The default sends no extra reply after JSON. Only if required by the sender, enable the four-byte big-endian record count for each JSON value. It counts parsed records including duplicates. It does not guarantee that every record advanced the vehicle. Binary Codec 8/8E, MQTT and UDP use different formats. See the [FMB920 product information](https://www.teltonika-gps.com/products/trackers/basic/fmb920) and [Teltonika protocol manual](https://www.traccar.org/protocol/5027-teltonika/FMXXXX%20Protocols%20v2_7.pdf). The binary AVL protocol description supports the IMEI handshake, but firmware-specific JSON output and acknowledgments still require a real capture.

## Pilot before passenger launch

1. Register the test unit on the private production or staging listener, normally port 5027. Match JSON_COUNT_ACK to the validated device setup. Keep the assigned bus unpublished until staff confirm tracker health. Check the IMEI suffix, supply, speed, ignition and timestamp.
2. Observe at least 15 minutes of stationary and moving service. Confirm offline status after 60 seconds without fresh fixes. Verify recovery from a normal network interruption. Buffered records must not replace newer fixes.
3. On a controlled staging service, verify stop order, return route, actual arrival and departure times, overnight service and passenger distance against an independent log. Allow a second observer to operate the test interface.
4. Test an approved temporary boundary and a low staging speed threshold while driving legally. Confirm staff notices and incident resolution. Restore all production thresholds and tracker settings. Never stage a crash, harsh braking or illegal speed.
5. Record the source revision, date, tester, vehicle alias, device model, firmware, ACK setting, report name, maximum arrival delay, missing channels, route discrepancies and approval. Roll back the tracker settings and keep the service private if a critical check fails.

**Safety limitation.** A possible impact needs a speed loss of at least 3.5 m/s² within five seconds, speed dropping from at least 30 to at most 5 km/h, and simultaneous acceleration magnitude of at least 3000 mg. Ordinary five-second GPS reports can miss very brief events. Mounting, IO scale and field validation matter. Treat the result as an unconfirmed signal for human review. Do not rely on it for emergency dispatch.
