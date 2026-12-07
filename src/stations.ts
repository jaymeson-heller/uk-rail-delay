/** Common UK station CRS codes and name aliases */
export const STATION_ALIASES: Record<string, string> = {
  "london paddington": "PAD",
  paddington: "PAD",
  "london euston": "EUS",
  euston: "EUS",
  "london kings cross": "KGX",
  "kings cross": "KGX",
  "king's cross": "KGX",
  "london st pancras": "STP",
  "st pancras": "STP",
  "london victoria": "VIC",
  victoria: "VIC",
  "london waterloo": "WAT",
  waterloo: "WAT",
  "london bridge": "LBG",
  "london liverpool street": "LST",
  "liverpool street": "LST",
  "london charing cross": "CHX",
  "london marylebone": "MYB",
  bristol: "BRI",
  "bristol temple meads": "BRI",
  bath: "BTH",
  "bath spa": "BTH",
  reading: "RDG",
  oxford: "OXF",
  cambridge: "CBG",
  brighton: "BTN",
  manchester: "MAN",
  "manchester piccadilly": "MAN",
  "salford crescent": "SLD",
  stockport: "SPT",
  "manchester victoria": "MCV",
  "manchester oxford road": "MCO",
  hooton: "HOO",
  hightown: "HTO",
  "liverpool south parkway": "LPY",
  chester: "CTR",
  crewe: "CRE",
  "newton le willows": "NLW",
  "newton-le-willows": "NLW",
  birmingham: "BHM",
  "birmingham new street": "BHM",
  edinburgh: "EDB",
  glasgow: "GLC",
  "glasgow central": "GLC",
  york: "YRK",
  leeds: "LDS",
  cardiff: "CDF",
  "cardiff central": "CDF",
  swindon: "SWI",
  didcot: "DID",
  taunton: "TAU",
  exeter: "EXD",
  "exeter st davids": "EXD",
  plymouth: "PLY",
  penzance: "PNZ",
  newcastle: "NCL",
  nottingham: "NOT",
  sheffield: "SHF",
  liverpool: "LIV",
  "liverpool lime street": "LIV",
  "liverpool lime st": "LIV",
  blackpool: "BPN",
  "blackpool north": "BPN",
  "blackpool south": "BPS",
  preston: "PRE",
  winchester: "WIN",
  salisbury: "SAL",
  woking: "WOK",
  guildford: "GLD",
  haywards: "HYW",
  "haywards heath": "HYW",
  llanbedr: "LLB",
  "llanbedr station": "LLB",
  lbr: "LLB",
  pwllheli: "PWL",
  harlech: "HRL",
  machynlleth: "MCN",
  shrewsbury: "SHR",
  barmouth: "BRM",
  dolgellau: "DLG",
  aberystwyth: "AYW",
};

/**
 * Prefer alias CRS from the station name when ticket emails embed a wrong code
 * (e.g. Hooton shown as HTO, which is actually Hightown).
 */
export function reconcileEmbeddedStationCrs(
  embeddedCrs: string | undefined,
  stationName?: string,
): string | undefined {
  const crs = embeddedCrs?.trim().toUpperCase();
  const plainName = stationName?.replace(/\s*\([A-Z]{3}\)\s*$/i, "").trim() ?? "";
  const aliasCrs = plainName ? STATION_ALIASES[plainName.toLowerCase()] : undefined;

  if (aliasCrs && crs && aliasCrs !== crs) return aliasCrs;
  if (aliasCrs) return aliasCrs;
  if (crs) return crs;
  return plainName ? resolveStationCrs(plainName) : undefined;
}

/** Longest known name for a CRS code, for display when a ticket glues two stations together. */
export function stationNameForCrs(crs: string): string | undefined {
  const code = crs.trim().toUpperCase();
  const names = Object.entries(STATION_ALIASES)
    .filter(([, value]) => value === code)
    .map(([name]) => name)
    .sort((a, b) => b.length - a.length);
  const name = names[0];
  if (!name) return undefined;
  return name.replace(/\b[a-z]/g, (letter) => letter.toUpperCase());
}

export function resolveStationCrs(name: string): string | undefined {
  const trimmed = name.trim();
  if (/^[A-Z]{3}$/.test(trimmed)) {
    return STATION_ALIASES[trimmed.toLowerCase()] ?? trimmed;
  }
  const withCrs = trimmed.match(/^(.+?)\s*\(([A-Z]{3})\)$/);
  if (withCrs?.[2]) {
    return reconcileEmbeddedStationCrs(withCrs[2], withCrs[1]);
  }
  return STATION_ALIASES[trimmed.toLowerCase()];
}
