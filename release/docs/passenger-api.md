# Travv mobile integration · v1

These endpoints belong to the `release/` service. The mobile apps can call all passenger endpoints without login, tokens or cookies. No passenger accounts, payments or tickets are involved. Use HTTPS and WSS in service. Never put staff credentials, an IMEI or an operator token in an app.

## Try the API locally

Run `npm install --ignore-scripts` and `npm run demo` in the release directory. Import [the Postman collection](Travv.postman_collection.json). The release artifact includes captured synthetic REST and WebSocket data in docs/examples.json. In a checkout, run `node examples.cjs` to generate a new examples.json from an isolated demo. The local base URL is `http://127.0.0.1:4000`. A phone's loopback refers to the phone. For real handsets use the HTTPS staging domain. Test IDs include `demo-0` and `line-0-0`. Discover actual IDs dynamically. The demo has synthetic routes and GPS traces.

```sh
curl 'http://127.0.0.1:4000/v1/search?q=Sambalpur%20to%20Hirakud'
curl 'http://127.0.0.1:4000/v1/buses/demo-0/snapshot?lat=21.4669&lng=83.9712'
```

## Read endpoints

All calls use GET. Replace braces with IDs from the API. Time fields on the passenger API are ISO UTC strings unless identified as service dates. Display timetables in Asia/Kolkata. Date filters accept YYYY-MM-DD up to seven days either side of today. Use null as unknown. Always display the fix time.

| Path | Input and response |
| --- | --- |
| /health | Expect ready true and demo false on a real deployment. |
| /v1/search?q=Hirakud | Search by name, registration, station, route, or ordered A to B. Use 2–100 characters. Returns routes and buses with at most 80 of each. |
| /v1/routes | Published routes with routeId, routeName, origin, destination, distanceKm and stopCount. |
| /v1/routes/{routeId} | Ordered path and stations. Path points use lat, lng, distanceKm and name. Empty names indicate road bends. |
| /v1/routes/{routeId}/buses | Optional date, lat and lng. Each bus includes departures for that direction and service date. |
| /v1/buses/nearby | Require lat and lng. Optional radiusKm defaults to 10, maximum 100. Up to 100 recently seen buses ordered by distance. |
| /v1/buses/{busId} | Public service profile, registration, air conditioning, seating and directions. |
| /v1/buses/{busId}/live | Optional lat and lng. Returns location, status, ignition, speedKmh, lastUpdated and distanceToUserKm. |
| /v1/buses/{busId}/journey | Current or next daily run. For a specific departure pass both journeyId and the departure's date, including after midnight. |
| /v1/buses/{busId}/safety-events | Optional date. Up to 100 events including outstanding older incidents. |
| /v1/buses/{busId}/snapshot | Initial bus, live, journey, route and safety objects in one response. Optional lat and lng. |

Request precise location only after the passenger opts in. Send latitude and longitude together in decimal degrees. distanceToUserKm is the straight-line distance between the supplied user position and the last bus fix. It is neither road distance nor time to arrival. Avoid storing location queries in proxy, analytics or crash logs.

**Live status** changes to offline when a fix is at least 60 seconds old. A bus moving at 4 km/h or above is active. At lower speed, ignition on indicates idle, otherwise parked. An offline vehicle can retain its last fix. Do not display it as a live position. For an offline fix, suppress any claim that the bus is arriving now.

**Timings** include scheduledArrival, estimatedArrival, actualArrival and actualDeparture for each stop. An observation requires a stop near a station. Passed stops can lack actual times. The forecast uses timetable offsets or route distance, shifted by observed progress. It does not predict traffic. The service day follows the scheduled departure. A schedule change can change journey IDs. Treat IDs as opaque. An unscheduled bus can have an empty stationTimings list.

**Safety** exposes route_deviation, geofence_violation and potential_crash. Handle active, under_review and resolved. Label a possible impact as unconfirmed. Do not trigger emergency calls based on this signal.

## Live updates

Connect to `wss://your-passenger-domain/v1/ws`, or `ws://127.0.0.1:4000/v1/ws` in the demo. One socket follows one bus. The server sends three messages on subscription and pushes subsequent observations. Each message has type, busId and data. Replace the matching live, journey or safety object. Subscribe again to change buses or update location.

```json
{"type":"subscribe","busId":"demo-0","lat":21.4669,"lng":83.9712}
```

Omit both coordinates for location-free use. Send `{"type":"unsubscribe"}` when leaving the detail screen and close idle connections. After disconnection, refetch the snapshot and retry with exponential backoff and jitter. Refresh the route after a direction change. A 1008 close can indicate an unpublished bus. Confirm availability before retrying. If WebSocket is unavailable, poll one foreground snapshot every 15–30 seconds.

Invalid input returns 400, unavailable services 404 and rate limits 429 with a message field. Treat HTTP 5xx as temporary. Keep saved services and recent searches on the passenger's device. The server does not require a user identifier.
