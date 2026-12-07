import type { ClaimOutlook } from "./claim-outlook";
import type { PlannerLiveSummary } from "./planner-live";

export interface SearchJourneysInput {
  originCrs: string;
  destinationCrs: string;
  numRows?: number;
  timeOffset?: number;
  timeWindow?: number;
  travelDate: string;
  farePaidPence?: number;
  /** During search, avoid blocking on cold HSP slot fetches (use cache + background backfill). */
  maxLiveFetchDates?: number;
  /** Skip slow HSP timetable lookups when LDBWS has no arrival time. */
  skipHspArrivalLookup?: boolean;
}

export interface PlannerConnectionChange {
  stationCrs: string;
  stationName?: string;
  waitMinutes: number;
}

export interface PlannerLegResult {
  index: number;
  serviceId: string;
  originCrs: string;
  originName?: string;
  destinationCrs: string;
  destinationName?: string;
  scheduledDeparture: string;
  estimatedDeparture?: string;
  scheduledArrival?: string;
  estimatedArrival?: string;
  platform?: string;
  operator?: string;
  operatorCode?: string;
  cancelled: boolean;
  claimOutlook: ClaimOutlook;
  liveStatus?: PlannerLiveSummary | null;
}

export interface PlannerJourneyResult {
  journeyKey: string;
  legs: PlannerLegResult[];
  changes: PlannerConnectionChange[];
  totalDurationMinutes: number;
  combinedClaimOutlook: ClaimOutlook;
  isDirect: boolean;
  /** First leg departure (for sorting and display). */
  scheduledDeparture: string;
  /** Last leg arrival. */
  scheduledArrival?: string;
  estimatedDeparture?: string;
  estimatedArrival?: string;
  cancelled: boolean;
  operator?: string;
  operatorCode?: string;
  platform?: string;
  liveStatus?: PlannerLiveSummary | null;
}
