export type DelayScheme = "DR15" | "DR30" | "DR60" | "TFL30";

export interface TocDefinition {
  code: string;
  name: string;
  scheme: DelayScheme;
  /** Public operator page describing the scheme. Not used for submission. */
  claimUrl: string;
  minDelayMinutes: number;
}

/**
 * Train operating companies and their Delay Repay scheme tiers.
 *
 * Scheme details change. Verify the current threshold and tier with the
 * operator before relying on a calculated amount.
 */
export const TOC_REGISTRY: Record<string, TocDefinition> = {
  AW: {
    code: "AW",
    name: "Avanti West Coast",
    scheme: "DR15",
    claimUrl: "https://delayrepay.avantiwestcoast.co.uk/en/make-claim",
    minDelayMinutes: 15,
  },
  CC: {
    code: "CC",
    name: "c2c",
    scheme: "DR15",
    claimUrl: "https://www.c2c-online.co.uk/delay-repay/",
    minDelayMinutes: 15,
  },
  CH: {
    code: "CH",
    name: "Chiltern Railways",
    scheme: "DR15",
    claimUrl: "https://www.chilternrailways.co.uk/delay-repay",
    minDelayMinutes: 15,
  },
  EM: {
    code: "EM",
    name: "East Midlands Railway",
    scheme: "DR15",
    claimUrl: "https://delayrepay.eastmidlandsrailway.co.uk/index.cfm?action=myclaims.add",
    minDelayMinutes: 15,
  },
  GX: {
    code: "GX",
    name: "Gatwick Express",
    scheme: "DR15",
    claimUrl: "https://delayrepay.gatwickexpress.com",
    minDelayMinutes: 15,
  },
  GC: {
    code: "GC",
    name: "Grand Central",
    scheme: "DR60",
    claimUrl: "https://www.grandcentralrail.com/delay-repay",
    minDelayMinutes: 60,
  },
  GN: {
    code: "GN",
    name: "Great Northern",
    scheme: "DR15",
    claimUrl: "https://delayrepay.greatnorthernrail.com",
    minDelayMinutes: 15,
  },
  GW: {
    code: "GW",
    name: "Great Western Railway",
    scheme: "DR15",
    claimUrl: "https://delayrepay.gwr.com/en/make-claim",
    minDelayMinutes: 15,
  },
  LE: {
    code: "LE",
    name: "Greater Anglia",
    scheme: "DR15",
    claimUrl: "https://www.greateranglia.co.uk/about-us/performance/delay-repay",
    minDelayMinutes: 15,
  },
  HT: {
    code: "HT",
    name: "Hull Trains",
    scheme: "DR30",
    claimUrl: "https://delayrepay.hulltrains.co.uk/en/make-claim",
    minDelayMinutes: 30,
  },
  VT: {
    code: "VT",
    name: "Avanti West Coast",
    scheme: "DR15",
    claimUrl: "https://www.avantiwestcoast.co.uk/help-and-support/delay-repay",
    minDelayMinutes: 15,
  },
  GR: {
    code: "GR",
    name: "LNER",
    scheme: "DR30",
    claimUrl: "https://delayrepay.lner.co.uk/delayrepayV2/",
    minDelayMinutes: 30,
  },
  LM: {
    code: "LM",
    name: "London Northwestern Railway",
    scheme: "DR15",
    claimUrl: "https://www.londonnorthwesternrailway.co.uk/about-us/delay-repay",
    minDelayMinutes: 15,
  },
  LO: {
    code: "LO",
    name: "London Overground",
    scheme: "TFL30",
    claimUrl: "https://tfl.gov.uk/fares/refunds-and-replacements",
    minDelayMinutes: 30,
  },
  LU: {
    code: "LU",
    name: "Lumo",
    scheme: "DR30",
    claimUrl: "https://delayrepay.lumo.co.uk/en/make-claim",
    minDelayMinutes: 30,
  },
  ME: {
    code: "ME",
    name: "Merseyrail",
    scheme: "DR30",
    claimUrl: "https://help.merseyrail.org/hc/en-gb/requests/new?ticket_form_id=14848172231964",
    minDelayMinutes: 30,
  },
  NT: {
    code: "NT",
    name: "Northern",
    scheme: "DR15",
    claimUrl: "https://delayrepay.northernrailway.co.uk/en/make-claim",
    minDelayMinutes: 15,
  },
  SR: {
    code: "SR",
    name: "ScotRail",
    scheme: "DR30",
    claimUrl: "https://delayrepay.scotrail.co.uk/srt_dr?id=dr_submit_claim",
    minDelayMinutes: 30,
  },
  SW: {
    code: "SW",
    name: "South Western Railway",
    scheme: "DR15",
    claimUrl: "https://delayrepay.southwesternrailway.com/en/make-claim",
    minDelayMinutes: 15,
  },
  SE: {
    code: "SE",
    name: "Southeastern",
    scheme: "DR15",
    claimUrl: "https://www.southeasternrailway.co.uk/help-and-contact/delay-repay",
    minDelayMinutes: 15,
  },
  SN: {
    code: "SN",
    name: "Southern",
    scheme: "DR15",
    claimUrl: "https://delayrepay.southernrailway.com",
    minDelayMinutes: 15,
  },
  TL: {
    code: "TL",
    name: "Thameslink",
    scheme: "DR15",
    claimUrl: "https://delayrepay.thameslinkrailway.com",
    minDelayMinutes: 15,
  },
  TP: {
    code: "TP",
    name: "TransPennine Express",
    scheme: "DR15",
    claimUrl: "https://delayrepay.tpexpress.co.uk/en/make-claim",
    minDelayMinutes: 15,
  },
  XC: {
    code: "XC",
    name: "CrossCountry",
    scheme: "DR30",
    claimUrl: "https://delayrepay.crosscountrytrains.co.uk/en/make-claim",
    minDelayMinutes: 30,
  },
  CS: {
    code: "CS",
    name: "Caledonian Sleeper",
    scheme: "DR30",
    claimUrl: "https://www.sleeper.scot/help/delay-repay",
    minDelayMinutes: 30,
  },
  HX: {
    code: "HX",
    name: "Heathrow Express",
    scheme: "DR30",
    claimUrl: "https://www.heathrowexpress.com/help/delay-repay",
    minDelayMinutes: 30,
  },
  TW: {
    code: "TW",
    name: "Transport for Wales",
    scheme: "DR15",
    claimUrl: "https://delayrepay.trc.cymru/en/make-claim",
    minDelayMinutes: 15,
  },
  WM: {
    code: "WM",
    name: "West Midlands Railway",
    scheme: "DR15",
    claimUrl: "https://westmidlandsrailway.delayrepaycompensation.com/index.cfm?action=myclaims.add",
    minDelayMinutes: 15,
  },
  EL: {
    code: "EL",
    name: "Elizabeth line",
    scheme: "TFL30",
    claimUrl: "https://tfl.gov.uk/fares/refunds-and-replacements",
    minDelayMinutes: 30,
  },
};

export function getToc(code: string): TocDefinition | undefined {
  return TOC_REGISTRY[code.toUpperCase()];
}

export function listTocs(): TocDefinition[] {
  const seen = new Set<string>();
  return Object.values(TOC_REGISTRY).filter((toc) => {
    if (seen.has(toc.code)) return false;
    seen.add(toc.code);
    return true;
  });
}

export const TOC_NAME_ALIASES: Record<string, string> = {
  "avanti west coast": "AW",
  gwr: "GW",
  "great western railway": "GW",
  lner: "GR",
  "london north eastern railway": "GR",
  thameslink: "TL",
  southern: "SN",
  "great northern": "GN",
  "gatwick express": "GX",
  "south western railway": "SW",
  southeastern: "SE",
  northern: "NT",
  "transpennine express": "TP",
  "east midlands railway": "EM",
  "greater anglia": "LE",
  crosscountry: "XC",
  lumo: "LU",
  "transport for wales": "TW",
  tfw: "TW",
  scotrail: "SR",
  chiltern: "CH",
  c2c: "CC",
  "hull trains": "HT",
  merseyrail: "ME",
  "west midlands railway": "WM",
  "london northwestern railway": "LM",
};

export function resolveTocCode(nameOrCode: string): string | undefined {
  const trimmed = nameOrCode.trim();
  const upper = trimmed.toUpperCase();
  if (TOC_REGISTRY[upper]) return upper;
  const lower = trimmed.toLowerCase();
  const alias = TOC_NAME_ALIASES[lower];
  if (alias) return alias;
  for (const [key, code] of Object.entries(TOC_NAME_ALIASES)) {
    if (lower.includes(key)) return code;
  }
  return undefined;
}
