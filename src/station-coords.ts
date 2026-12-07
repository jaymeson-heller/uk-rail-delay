/** CRS → approximate lat/lng for weather lookups (major UK stations). */
export const STATION_COORDS: Record<string, { lat: number; lng: number; name: string }> = {
  MAN: { lat: 53.477, lng: -2.231, name: "Manchester Piccadilly" },
  EUS: { lat: 51.528, lng: -0.134, name: "London Euston" },
  KGX: { lat: 51.53, lng: -0.123, name: "London Kings Cross" },
  PAD: { lat: 51.516, lng: -0.176, name: "London Paddington" },
  WAT: { lat: 51.503, lng: -0.113, name: "London Waterloo" },
  VIC: { lat: 51.495, lng: -0.145, name: "London Victoria" },
  STP: { lat: 51.532, lng: -0.127, name: "London St Pancras" },
  BHM: { lat: 52.478, lng: -1.899, name: "Birmingham New Street" },
  EDB: { lat: 55.952, lng: -3.189, name: "Edinburgh Waverley" },
  GLC: { lat: 55.86, lng: -4.258, name: "Glasgow Central" },
  LDS: { lat: 53.795, lng: -1.549, name: "Leeds" },
  LIV: { lat: 53.408, lng: -2.979, name: "Liverpool Lime Street" },
  LVC: { lat: 53.404, lng: -2.979, name: "Liverpool Central" },
  LVJ: { lat: 53.404, lng: -2.992, name: "Liverpool James Street" },
  MRF: { lat: 53.408, lng: -2.992, name: "Moorfields" },
  MCO: { lat: 53.474, lng: -2.242, name: "Manchester Oxford Road" },
  NCL: { lat: 54.968, lng: -1.617, name: "Newcastle" },
  SHF: { lat: 53.378, lng: -1.462, name: "Sheffield" },
  BRI: { lat: 51.449, lng: -2.581, name: "Bristol Temple Meads" },
  CDF: { lat: 51.476, lng: -3.179, name: "Cardiff Central" },
  NOT: { lat: 52.947, lng: -1.146, name: "Nottingham" },
  RDG: { lat: 51.458, lng: -0.972, name: "Reading" },
  OXF: { lat: 51.753, lng: -1.27, name: "Oxford" },
  YRK: { lat: 53.958, lng: -1.093, name: "York" },
  CRE: { lat: 53.089, lng: -2.433, name: "Crewe" },
  SHR: { lat: 52.711, lng: -2.749, name: "Shrewsbury" },
  PRE: { lat: 53.756, lng: -2.707, name: "Preston" },
  SWI: { lat: 51.565, lng: -1.785, name: "Swindon" },
  CTR: { lat: 53.196, lng: -2.893, name: "Chester" },
  LBG: { lat: 51.505, lng: -0.086, name: "London Bridge" },
  HOO: { lat: 53.297, lng: -2.977, name: "Hooton" },
  LPY: { lat: 53.358, lng: -2.889, name: "Liverpool South Parkway" },
  MCV: { lat: 53.488, lng: -2.242, name: "Manchester Victoria" },
};

export function haversineKm(
  a: { lat: number; lng: number },
  b: { lat: number; lng: number },
): number {
  const earthRadiusKm = 6371;
  const dLat = ((b.lat - a.lat) * Math.PI) / 180;
  const dLng = ((b.lng - a.lng) * Math.PI) / 180;
  const lat1 = (a.lat * Math.PI) / 180;
  const lat2 = (b.lat * Math.PI) / 180;
  const x =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLng / 2) ** 2;
  return 2 * earthRadiusKm * Math.asin(Math.sqrt(x));
}

export function midpointCoords(
  a: { lat: number; lng: number },
  b: { lat: number; lng: number },
): { lat: number; lng: number } {
  return { lat: (a.lat + b.lat) / 2, lng: (a.lng + b.lng) / 2 };
}
