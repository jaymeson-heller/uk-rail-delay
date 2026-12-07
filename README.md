# uk-rail-delay

TypeScript clients and models for UK rail performance: HSP, LDBWS, journey matching and Delay Repay eligibility.

`uk-rail-delay` is a standalone, MIT licensed extraction of the rail-data and eligibility code from a private journey tracking project. It gives you typed clients for National Rail data, a model for matching a booked journey to the train that actually ran, delay scoring, and a Delay Repay eligibility calculator. It does not submit claims.

## What it is

- **HSP client.** Historical Service Performance `serviceMetrics` and `serviceDetails`, with NRDP basic auth or Rail Data Marketplace API key auth, retries and RDM response normalisation.
- **LDBWS client.** Live departure boards and service details, plus an optional caching wrapper.
- **Journey matching.** Turn ticket legs into direct, change and same-train segments; match a booked journey to an HSP RID; handle station groups and station clusters.
- **Delay scoring and historical profiles.** Score a departure slot from historical samples and build a probability profile for claim likelihood.
- **Eligibility.** Delay Repay thresholds and compensation percentages for UK train operating companies.
- **Live status.** Calling point timelines, origin delay, next stop ETA and a live headline from LDBWS.
- **Station data.** CRS aliases, station coordinates, station groups, planner hubs and Knowledgebase station XML parsing.
- **ML features.** A stable feature vector for delay prediction models. No model or ONNX runtime is included.

The package is Node first. It uses `fetch`, and the station index uses `node:fs` for an optional cache file. See [Limitations](#limitations) for browser use.

## The problem: why journey-leg matching is the hard part

A ticket is not a train. A booking might be one through service, two legs on the same train, a split ticket with a change, or an itinerary that reverses direction later in the day. The delay that matters for Delay Repay is the delay at the final destination of the journey, not the delay on the first leg.

Matching is difficult for several reasons:

1. **HSP identifies trains by RID, not by ticket.** A ticket has stations, a date and clock times. HSP has a service ID and a list of calling points. You have to find the RID whose departure and arrival both agree with the booking.
2. **A through train can look like two journeys.** Split-save itineraries sell the same physical train as two legs. Treating those legs as a connection invents a change and can invent a missed connection.
3. **A genuine connection can look like a through train.** Two legs at the same station, or at stations in the same walkable cluster such as Manchester Piccadilly and Manchester Victoria, need a minimum connection time rather than a naive time comparison.
4. **Some ticket codes are zones, not stations.** Manchester Central Zone (`MCZ`) is not a timing point in HSP. The lookup has to try the physical stations in the group, busiest first.
5. **HSP is sparse at some destinations.** A train may have no recorded arrival at a small station. The model can infer the arrival from the stops either side, but it must mark that the value was inferred.
6. **Clock times cross midnight.** A 23:50 departure can arrive at 00:35 the next day. Comparing two `HH:MM` strings directly is wrong.
7. **Different operators, one journey.** A journey can involve more than one train operating company, and each company may have a different Delay Repay scheme and threshold.

`uk-rail-delay` keeps those rules in small, testable functions: `deriveJourneyLegConnections`, `stationsConnect`, `checkJourneyDelay`, `groupJourneyLegsForDisplay`, `computeJourneyDelayFromChecks` and `evaluateJourneyClaimsForGroup`.

## Install

```sh
pnpm add uk-rail-delay
```

Node 22 or later. The package is ESM only.

```ts
import { HspClient, checkJourneyDelay } from "uk-rail-delay";
```

## Quickstart with a fixture

Live HSP and LDBWS calls need credentials. The repository includes a synthetic fixture so the models and CLI can be exercised without a key.

```ts
import { readFileSync } from "node:fs";
import { buildCheckFromFixture, type RecordedServiceFixture } from "uk-rail-delay";

const fixture = JSON.parse(
  readFileSync("./examples/man-eus.fixture.json", "utf8"),
) as RecordedServiceFixture;

const report = buildCheckFromFixture(fixture, { farePaidPence: 4250 });

console.log(report.delayMinutes); // 35
console.log(report.eligibility?.eligible); // true
console.log(report.eligibility?.compensationPence); // 4250
```

The fixture is an HSP `serviceDetails` response plus the journey it belongs to. Query values such as origin, destination and date must agree with the fixture, so a recording for one journey cannot be presented as a check for another.

A live check looks like this:

```ts
import {
  HspClient,
  checkJourneyDelay,
  evaluateEligibility,
} from "uk-rail-delay";

const hsp = new HspClient({
  provider: "rdm",
  apiKey: process.env.RDM_HSP_API_KEY!,
});

const result = await checkJourneyDelay(hsp, {
  originCrs: "MAN",
  destinationCrs: "EUS",
  travelDate: "2026-11-14",
  scheduledDeparture: "10:15",
  scheduledArrival: "12:45",
});

const claim = evaluateEligibility(
  {
    travelDate: "2026-11-14",
    scheduledDeparture: "10:15",
    scheduledArrival: "12:45",
    originCrs: "MAN",
    destinationCrs: "EUS",
    tocCode: "VT",
    farePaidPence: 4250,
  },
  result.delayMinutes,
  result.cancelled,
);
```

## CLI

The package installs a `rail-delay` binary.

```sh
rail-delay check \
  --from MAN \
  --to EUS \
  --date 2026-11-14 \
  --ticket 42.50 \
  --fixture examples/man-eus.fixture.json
```

The result is JSON on stdout:

```json
{
  "source": "fixture",
  "from": "MAN",
  "to": "EUS",
  "travelDate": "2026-11-14",
  "scheduledDeparture": "10:15",
  "scheduledArrival": "12:45",
  "actualArrival": "13:20",
  "delayMinutes": 35,
  "cancelled": false,
  "operatorCode": "VT",
  "eligibility": {
    "eligible": true,
    "compensationPence": 4250,
    "reason": "Recorded 35m delay; claiming as 60m"
  }
}
```

Omit `--fixture` for a live check. A live check needs a scheduled departure and arrival. If you do not pass `--departure` and `--arrival`, the CLI will try to find a direct service on today's LDBWS board, which requires `LDBWS_API_KEY` and only works for today.

```sh
rail-delay check \
  --from MAN \
  --to EUS \
  --date 2026-11-14 \
  --departure 10:15 \
  --arrival 12:45 \
  --ticket 42.50
```

Exit codes: `0` for a completed check, `2` for a usage or configuration error, `1` for an unexpected failure. The CLI reports delay and estimated eligibility only. It never submits a claim.

## Authentication and data licences

Live calls need credentials from the relevant National Rail data service.

| Variable | Required for | Notes |
| --- | --- | --- |
| `RDM_HSP_API_KEY` | HSP via Rail Data Marketplace | Sent as `x-apikey`. |
| `NRDP_USERNAME` and `NRDP_PASSWORD` | HSP via the legacy National Rail Data Portal | Sent as HTTP basic auth. `HSP_USERNAME` and `HSP_PASSWORD` are also accepted. |
| `LDBWS_API_KEY` | LDBWS | Sent as `x-apikey`. `RDM_LDBWS_API_KEY` is also accepted. |
| `RDM_DISRUPTIONS_API_KEY` | Disruptions API | Optional. |
| `RDM_KB_STATIONS_API_KEY` | Knowledgebase station XML | Optional. |

Optional base URL overrides: `RDM_HSP_BASE_URL`, `HSP_BASE_URL`, `LDBWS_BASE_URL`, `RDM_LDBWS_BASE_URL`, `RDM_DISRUPTIONS_BASE_URL`, `RDM_KB_STATIONS_BASE_URL`. Set `HSP_PROVIDER=rdm` when using RDM basic auth rather than the legacy NRDP endpoint.

The station index stores its optional JSON cache in the OS temporary directory (`os.tmpdir()/uk-rail-delay/kb-stations.json`). Override it with `UK_RAIL_DELAY_STATION_CACHE`. The built-in coordinate table is used when no cache file exists.

Rail data is published by National Rail Enquiries and its data partners. Access through these clients remains subject to the publisher's terms and to the Open Government Licence. Attribution is in [NOTICE](./NOTICE). You are responsible for holding a valid key and for complying with the licence that applies to the feed you use.

`uk-rail-delay` is not affiliated with, endorsed by or sponsored by National Rail, National Rail Enquiries, Rail Delivery Group or any train operating company. "Delay Repay" is the name of a scheme operated by train companies, not an endorsement of this package.

## API overview

The root export includes every public model and client.

### Clients

- `HspClient`, `createHspClientFromEnv`, `isHspConfiguredInEnv`
- `LdbwsClient`, `createLdbwsClientFromEnv`, `createCachingLdbwsClient`
- `DisruptionsClient`, `createDisruptionsClientFromEnv`
- `KbStationsClient`, `parseStationListXml`

### HSP and delay

- `checkJourneyDelay`, `extractArrivalFromServiceDetails`
- `resolveArrivalAtDestination`, `inferArrivalFromCallingPoints`
- `deriveHspDaysFromDate`, `clockDeltaMinutes`
- `scoreServiceDelay`, `liveModifierForService`
- `buildHistoricalDelayProfile`, `fetchHspDelaySamplesForDates`

### Journey matching and routing

- `deriveJourneyLegConnections`, `stationsConnect`, `normalizeChangeStationCrs`
- `interchangeDepartureStations`, `minConnectionMinutes`, `minutesBetween`
- `searchJourneys`, `searchLdbwsJourneys`, `searchDirectPlannerLegs`
- `enrichCandidateArrival`, `enrichCandidateArrivalFromLdbws`, `enrichCandidateArrivalFromHsp`
- `pickPlannerHubs`, `resolvePlannerStationCrs`

### Live status

- `fetchLiveJourneyStatus`, `fetchLiveJourneyForBooking`
- `mergeWithCachedCallingPoints`, `propagateRunningDelay`, `resolveNextStopDetails`
- `fetchPlannerLiveSummary`

### Claims and eligibility

- `evaluateEligibility`, `compensationPercentForDelay`, `statsFromDelaySamples`
- `getToc`, `listTocs`, `resolveTocCode`
- `groupJourneyLegsForDisplay`, `computeJourneyDelayFromChecks`
- `buildJourneyClaimContext`, `evaluateJourneyClaimsForGroup`
- `buildClaimOutlook`, `composeClaimOutlook`, `combineClaimOutlooks`

### Stations and ML features

- `resolveStationCrs`, `reconcileEmbeddedStationCrs`, `stationNameForCrs`
- `getStationRecord`, `searchStations`, `getStationCoords`, `isKnownStationCrs`
- `STATION_GROUP_TIMING_POINTS`, `stationGroupTimingPoints`
- `FEATURE_NAMES`, `buildFeatureVector`, `hashCode`, `routePairHash`

### Fixtures and CLI

- `buildCheckFromFixture`, `runCli`
- `RecordedServiceFixture`, `CheckReport`

## What is deliberately out of scope

This package is a data and modelling library. It does not include:

- Claim submission or form filling for any operator.
- Portal automation, browser control, CAPTCHA handling, cookies or session management.
- Stored operator credentials, bank details or personal profiles.
- Email ingestion or ticket email parsing.
- ONNX model files or model inference. Only the feature extraction code is included.
- Persistent HSP delay caches, corridor backfill queues or relay hub discovery.
- The Real Time Journey Planner feed integration.

The original private project used some of those pieces. They are intentionally not part of this extraction, and no interface in this package needs them.

## Limitations

- **HSP has no CORS support.** A browser cannot call the HSP endpoint directly. Run the client on a server, in a worker or behind a proxy. `uk-rail-delay` is designed for Node.
- **Keys are required for live data.** Fixtures and the pure matching, scoring and eligibility functions work without a key. There is no bundled live dataset.
- **HSP is historical.** It reports what happened after the event, not a live prediction. Recent dates may not have settled.
- **LDBWS is live, not historical.** The live board covers today. A past date needs HSP.
- **Times are UK wall clock values.** The package treats `HH:MM` and `YYYY-MM-DD` as supplied and does not convert time zones. Callers should pass the date and time printed on the ticket.
- **Station inference is an estimate.** When HSP has no recorded arrival, `inferArrivalFromCallingPoints` interpolates from neighbouring stops. Check `arrivalInferred` and `inferenceBasedOn` before treating it as fact.
- **Eligibility is an estimate.** Scheme rules, thresholds and tier amounts change. The registry is a convenience, not legal or financial advice. Confirm with the operator before relying on an amount.
- **The eligibility helper uses a conservative claim tier.** A recorded delay over ten minutes is mapped to the 60+ minute tier for the requested amount, matching the source project's policy. The API-reported delay is still returned unchanged. Use `compensationPercentForDelay` directly if you need a specific tier.
- **Live journey tracking is LDBWS-only.** The original project could build a route skeleton from HSP timetable history. That enrichment is not included; live journeys are built from LDBWS calling points, with best-effort borrowing from a fuller board service when the matched service is sparse.
- **No model inference.** `ml/features.ts` is stable feature extraction for your own model. The ONNX runtime and model files are not shipped.

## Licence

MIT. See [LICENSE](./LICENSE) and [NOTICE](./NOTICE).
