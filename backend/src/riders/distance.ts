import { haversineDistanceKm, isUsablePin } from '../common/geo';

interface MaybePin {
  lat: unknown;
  lng: unknown;
}

export function toPin(p: MaybePin): { lat: number; lng: number } | null {
  if (p.lat === null || p.lng === null) return null;
  const pin = { lat: Number(p.lat), lng: Number(p.lng) };
  return isUsablePin(pin.lat, pin.lng) ? pin : null;
}

// Straight line, to 0.1 km. null when either end has no pin: never a guess.
export function distanceKm(from: MaybePin, to: MaybePin): number | null {
  const a = toPin(from);
  const b = toPin(to);
  if (!a || !b) return null;
  return Math.round(haversineDistanceKm(a.lat, a.lng, b.lat, b.lng) * 10) / 10;
}
