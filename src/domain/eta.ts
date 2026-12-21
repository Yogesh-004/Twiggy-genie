export interface GeoPoint {
  lat: number;
  lng: number;
}

const EARTH_RADIUS_KM = 6371;
// Urban delivery assumptions (documented in DECISIONS.md ADR-004):
// 15 km/h average speed => 4 minutes per km, plus 5 minutes pickup/dropoff handoff buffer.
const MINUTES_PER_KM = 4;
const HANDOFF_BUFFER_MINUTES = 5;

export function haversineKm(a: GeoPoint, b: GeoPoint): number {
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const dLat = toRad(b.lat - a.lat);
  const dLng = toRad(b.lng - a.lng);
  const lat1 = toRad(a.lat);
  const lat2 = toRad(b.lat);

  const sinDLat = Math.sin(dLat / 2);
  const sinDLng = Math.sin(dLng / 2);
  const h = sinDLat * sinDLat + Math.cos(lat1) * Math.cos(lat2) * sinDLng * sinDLng;
  return 2 * EARTH_RADIUS_KM * Math.asin(Math.min(1, Math.sqrt(h)));
}

export function computeTravelMinutes(restaurant: GeoPoint, destination: GeoPoint): number {
  const distKm = haversineKm(restaurant, destination);
  return Math.max(5, Math.ceil(distKm * MINUTES_PER_KM + HANDOFF_BUFFER_MINUTES));
}

export function computeEtaMinutes(params: {
  prepMinutes: number;
  restaurant: GeoPoint;
  destination: GeoPoint;
}): { prepMinutes: number; travelMinutes: number; distanceKm: number; etaMinutes: number } {
  const distanceKm = Number(haversineKm(params.restaurant, params.destination).toFixed(2));
  const travelMinutes = Math.max(5, Math.ceil(distanceKm * MINUTES_PER_KM + HANDOFF_BUFFER_MINUTES));
  return {
    prepMinutes: params.prepMinutes,
    travelMinutes,
    distanceKm,
    etaMinutes: params.prepMinutes + travelMinutes
  };
}

/**
 * Computes centroid from real dataset restaurant coordinates for a city
 * when a user has not supplied explicit lat/lng coordinates.
 */
export function computeCityCentroid(points: readonly GeoPoint[]): GeoPoint | null {
  if (points.length === 0) return null;
  let latSum = 0;
  let lngSum = 0;
  for (const p of points) {
    latSum += p.lat;
    lngSum += p.lng;
  }
  return {
    lat: latSum / points.length,
    lng: lngSum / points.length
  };
}
