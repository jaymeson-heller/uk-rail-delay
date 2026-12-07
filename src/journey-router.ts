import type { DisruptionsClient } from "./disruptions";
import type { HspClient } from "./hsp";
import type { LdbwsClient } from "./ldbws";
import { searchLdbwsJourneys } from "./ldbws-connection-router";
import type { PlannerJourneyResult, SearchJourneysInput } from "./planner-types";

export interface JourneyRouter {
  search(input: SearchJourneysInput): Promise<PlannerJourneyResult[]>;
}

export interface JourneyRouterDeps {
  ldbws: LdbwsClient;
  hsp: HspClient;
  disruptions: DisruptionsClient | null;
}

/**
 * One-change journey search built on the LDBWS departure board.
 *
 * The original project also had an optional Real Time Journey Planner router.
 * That integration relied on a separate licensed feed and is not part of this
 * package.
 */
export class LdbwsConnectionRouter implements JourneyRouter {
  constructor(private readonly deps: JourneyRouterDeps) {}

  search(input: SearchJourneysInput): Promise<PlannerJourneyResult[]> {
    return searchLdbwsJourneys(this.deps, input);
  }
}

export function createJourneyRouter(deps: JourneyRouterDeps): JourneyRouter {
  return new LdbwsConnectionRouter(deps);
}

export async function searchJourneys(
  deps: JourneyRouterDeps,
  input: SearchJourneysInput,
): Promise<PlannerJourneyResult[]> {
  const router = createJourneyRouter(deps);
  return router.search(input);
}
