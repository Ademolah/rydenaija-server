const OLC_ALPHABET = '23456789CFGHJMPQRVWX';
const PAIR_PRECISION = 8000; // 1 / 0.000125° (~14 m cell at the equator)

export function encodePlusCode(lat: number, lng: number): string {
  const clampedLat = Math.min(Math.max(lat, -90), 90 - 1 / PAIR_PRECISION);
  const wrappedLng = ((((lng + 180) % 360) + 360) % 360) - 180;

  let latVal = Math.floor((clampedLat + 90) * PAIR_PRECISION);
  let lngVal = Math.floor((wrappedLng + 180) * PAIR_PRECISION);

  const chars: string[] = new Array(10);
  for (let i = 4; i >= 0; i--) {
    chars[i * 2 + 1] = OLC_ALPHABET[lngVal % 20];
    chars[i * 2] = OLC_ALPHABET[latVal % 20];
    lngVal = Math.floor(lngVal / 20);
    latVal = Math.floor(latVal / 20);
  }

  return `${chars.slice(0, 8).join('')}+${chars.slice(8).join('')}`;
}