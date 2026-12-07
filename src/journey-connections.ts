import { interchangeDepartureStations } from "./interchange";

export type JourneySegmentType = "direct" | "change" | "same_train";

export interface JourneyLegConnectionInput {
  legIndex: number;
  travelDate: string;
  originCrs: string;
  destinationCrs: string;
  scheduledDeparture: string;
}

export interface JourneyLegConnectionMetadata {
  segmentType: JourneySegmentType;
  changeStationCrs?: string;
  inboundLegIndex?: number;
}

function routeSegmentKey(leg: JourneyLegConnectionInput): string {
  return `${leg.travelDate}|${leg.originCrs}|${leg.destinationCrs}|${leg.scheduledDeparture}`;
}

export function stationsConnect(arrivalCrs: string, departureCrs: string): boolean {
  const arrival = arrivalCrs.toUpperCase();
  const departure = departureCrs.toUpperCase();
  if (arrival === departure) return true;
  const cluster = new Set(interchangeDepartureStations(arrival));
  return cluster.has(departure);
}

export function normalizeChangeStationCrs(
  inboundDestinationCrs: string,
  outboundOriginCrs: string,
): string {
  const inbound = inboundDestinationCrs.toUpperCase();
  const outbound = outboundOriginCrs.toUpperCase();
  if (inbound === outbound) return inbound;
  if (stationsConnect(inbound, outbound)) return inbound;
  return outbound;
}

export function deriveJourneyLegConnections(
  legs: JourneyLegConnectionInput[],
): JourneyLegConnectionMetadata[] {
  const ordered = [...legs].sort((a, b) => a.legIndex - b.legIndex);

  return ordered.map((leg, index) => {
    if (index === 0) {
      return { segmentType: "direct" };
    }

    const prev = ordered[index - 1]!;
    if (prev.travelDate !== leg.travelDate) {
      return { segmentType: "direct" };
    }

    const reversesEarlierLeg = ordered.slice(0, index).some(
      (earlier) => earlier.originCrs === leg.destinationCrs && earlier.destinationCrs === leg.originCrs,
    );
    if (reversesEarlierLeg) {
      return { segmentType: "direct" };
    }

    if (routeSegmentKey(prev) === routeSegmentKey(leg)) {
      return {
        segmentType: "same_train",
        inboundLegIndex: prev.legIndex,
      };
    }

    if (stationsConnect(prev.destinationCrs, leg.originCrs)) {
      return {
        segmentType: "change",
        changeStationCrs: normalizeChangeStationCrs(prev.destinationCrs, leg.originCrs),
        inboundLegIndex: prev.legIndex,
      };
    }

    return { segmentType: "direct" };
  });
}
