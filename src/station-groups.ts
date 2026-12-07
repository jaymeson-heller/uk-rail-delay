/**
 * Ticket CRS codes that are a zone or a station group, not a single timing point.
 * Historical Service Performance only records calls at physical stations, so a
 * delay check for one of these codes has to try the stations inside the group.
 *
 * Members are current National Rail stations, busiest timing points first.
 * Source: railwaycodes.org.uk grouped stations, plus Manchester Central Zone (MCZ).
 */
export const STATION_GROUP_TIMING_POINTS: Record<string, readonly string[]> = {
  BCR: ["BCS", "BIT"],
  BED: ["BDM", "BSJ"],
  BFS: ["BDQ", "BDI"],
  BIR: ["BHM", "BMO", "BSW", "AST", "DUD"],
  BOO: ["BOT", "BNS"],
  CAF: ["CTF", "CFB"],
  CCL: ["COL", "CET"],
  CYD: ["ECR", "WCY", "SCY"],
  DRC: ["DMS", "DCW"],
  DRK: ["DKG", "DPD", "DKW"],
  EDE: ["EBR", "EBD"],
  EFI: ["ENC", "ENF"],
  FBO: ["FNB", "FNN"],
  FLK: ["FKK", "FKG"],
  FOL: ["FKC", "FKW", "FKH"],
  GAI: ["GBL", "GNB"],
  GLW: ["GLC", "GLQ"],
  HLH: ["HLC", "HLU"],
  HRA: ["HXX", "HAF", "HWV"],
  HRT: ["HFE", "HFN"],
  LON: ["EUS", "PAD", "KGX", "STP", "WAT", "VIC", "LST", "MYB", "BFR", "LBG", "CHX", "CST", "FST", "CTK", "WAE"],
  LTA: ["STP", "CTK", "ZFD", "BFR", "EPH", "KTN", "LBG", "EUS"],
  LVP: ["LIV", "LVC", "LVJ", "MRF", "BKQ"],
  MAD: ["MDE", "MDW", "MSD"],
  MCR: ["MAN", "MCO", "MCV", "DGT", "SFD"],
  MCZ: ["MAN", "MCO", "MCV", "DGT", "SFD"],
  NVP: ["NVN", "NVH"],
  NWK: ["NNG", "NCT"],
  PNG: ["PNE", "PNW"],
  POF: ["PFM", "POT", "PBO"],
  POS: ["PMS", "PMH"],
  REA: ["RDG", "RDW"],
  SSN: ["SOV", "SOC", "SOE"],
  THK: ["STP", "CTK", "ZFD", "BFR", "EPH", "KTN", "LBG", "EUS"],
  THR: ["TNN", "TNS"],
  TYM: ["TYL", "UTY"],
  WAK: ["WKF", "WKK"],
  WRG: ["WBQ", "WAC"],
  WRC: ["WOF", "WOS"],
  WSD: ["WHD", "WHP"],
  WIG: ["WGN", "WGW"],
};

export function stationGroupTimingPoints(crs: string): readonly string[] {
  return STATION_GROUP_TIMING_POINTS[crs.trim().toUpperCase()] ?? [];
}
