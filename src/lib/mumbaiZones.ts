export type MumbaiCoordinate = [number, number]; // [latitude, longitude]

export interface MumbaiCorridorZone {
  id: string;
  code: string; // Z01..Z09
  zone_name: string;
  center: MumbaiCoordinate;
  polygon: MumbaiCoordinate[];
  corridorTint: string;
  corridorBorder: string;
}

/** Strict Mumbai metro bounding box [southWest, northEast] to prevent panning outside Mumbai. */
export const MUMBAI_MAX_BOUNDS: [MumbaiCoordinate, MumbaiCoordinate] = [
  [18.88, 72.73],
  [19.32, 73.03],
];

/** Default Western Suburbs corridor viewport matching Bandra–Borivali + SGNP/Powai/Arabian Sea context. */
export const MUMBAI_CORRIDOR_BOUNDS: [MumbaiCoordinate, MumbaiCoordinate] = [
  [19.038, 72.795],
  [19.255, 72.892],
];

export function isWithinMumbaiBounds(lat: number, lng: number): boolean {
  return (
    Number.isFinite(lat) &&
    Number.isFinite(lng) &&
    lat >= MUMBAI_MAX_BOUNDS[0][0] &&
    lat <= MUMBAI_MAX_BOUNDS[1][0] &&
    lng >= MUMBAI_MAX_BOUNDS[0][1] &&
    lng <= MUMBAI_MAX_BOUNDS[1][1]
  );
}

/**
 * Contiguous interlocking 9-locality polygons (Z01 Borivali -> Z09 Bandra).
 * Adjacent borders share exact vertices so the corridor forms one seamless strip.
 */
const EDGE_BORIVALI_S: MumbaiCoordinate[] = [
  [19.2185, 72.8265],
  [19.2172, 72.8510],
  [19.2180, 72.8745],
];

const EDGE_KANDIVALI_S: MumbaiCoordinate[] = [
  [19.1965, 72.8250],
  [19.1950, 72.8505],
  [19.1972, 72.8725],
];

const EDGE_MALAD_S: MumbaiCoordinate[] = [
  [19.1735, 72.8215],
  [19.1755, 72.8485],
  [19.1728, 72.8715],
];

const EDGE_GOREGAON_S: MumbaiCoordinate[] = [
  [19.1510, 72.8240],
  [19.1492, 72.8490],
  [19.1525, 72.8720],
];

const EDGE_JOGESHWARI_S: MumbaiCoordinate[] = [
  [19.1280, 72.8225],
  [19.1310, 72.8495],
  [19.1275, 72.8705],
];

const EDGE_ANDHERI_S: MumbaiCoordinate[] = [
  [19.1060, 72.8185],
  [19.1078, 72.8465],
  [19.1055, 72.8735],
];

const EDGE_VILE_PARLE_S: MumbaiCoordinate[] = [
  [19.0890, 72.8195],
  [19.0875, 72.8445],
  [19.0902, 72.8695],
];

const EDGE_SANTACRUZ_S: MumbaiCoordinate[] = [
  [19.0695, 72.8170],
  [19.0678, 72.8425],
  [19.0710, 72.8720],
];

export const MUMBAI_CORRIDOR_ZONES: MumbaiCorridorZone[] = [
  {
    id: 'borivali',
    code: 'Z01',
    zone_name: 'Borivali',
    center: [19.2335, 72.8505],
    corridorTint: '#e57373',
    corridorBorder: '#c62828',
    polygon: [
      [19.2255, 72.8255],
      [19.2385, 72.8275],
      [19.2450, 72.8415],
      [19.2515, 72.8495],
      [19.2465, 72.8585],
      [19.2410, 72.8690],
      [19.2295, 72.8770],
      ...EDGE_BORIVALI_S.slice().reverse(),
    ],
  },
  {
    id: 'kandivali',
    code: 'Z02',
    zone_name: 'Kandivali',
    center: [19.2070, 72.8490],
    corridorTint: '#f6a65b',
    corridorBorder: '#d97706',
    polygon: [
      ...EDGE_BORIVALI_S,
      [19.2080, 72.8730],
      ...EDGE_KANDIVALI_S.slice().reverse(),
      [19.2075, 72.8245],
    ],
  },
  {
    id: 'malad',
    code: 'Z03',
    zone_name: 'Malad',
    center: [19.1850, 72.8465],
    corridorTint: '#f7dc6f',
    corridorBorder: '#ca8a04',
    polygon: [
      ...EDGE_KANDIVALI_S,
      [19.1855, 72.8735],
      ...EDGE_MALAD_S.slice().reverse(),
      [19.1860, 72.8195],
    ],
  },
  {
    id: 'goregaon',
    code: 'Z04',
    zone_name: 'Goregaon',
    center: [19.1620, 72.8480],
    corridorTint: '#68b883',
    corridorBorder: '#15803d',
    polygon: [
      ...EDGE_MALAD_S,
      [19.1630, 72.8725],
      ...EDGE_GOREGAON_S.slice().reverse(),
      [19.1625, 72.8230],
    ],
  },
  {
    id: 'jogeshwari',
    code: 'Z05',
    zone_name: 'Jogeshwari',
    center: [19.1395, 72.8470],
    corridorTint: '#e57373',
    corridorBorder: '#c62828',
    polygon: [
      ...EDGE_GOREGAON_S,
      [19.1400, 72.8715],
      ...EDGE_JOGESHWARI_S.slice().reverse(),
      [19.1390, 72.8220],
    ],
  },
  {
    id: 'andheri',
    code: 'Z06',
    zone_name: 'Andheri',
    center: [19.1180, 72.8450],
    corridorTint: '#f6a65b',
    corridorBorder: '#d97706',
    polygon: [
      ...EDGE_JOGESHWARI_S,
      [19.1180, 72.8765],
      ...EDGE_ANDHERI_S.slice().reverse(),
      [19.1155, 72.8150],
    ],
  },
  {
    id: 'vile_parle',
    code: 'Z07',
    zone_name: 'Vile Parle',
    center: [19.0980, 72.8440],
    corridorTint: '#f7dc6f',
    corridorBorder: '#ca8a04',
    polygon: [
      ...EDGE_ANDHERI_S,
      [19.0985, 72.8710],
      ...EDGE_VILE_PARLE_S.slice().reverse(),
      [19.0980, 72.8185],
    ],
  },
  {
    id: 'santacruz',
    code: 'Z08',
    zone_name: 'Santacruz',
    center: [19.0790, 72.8430],
    corridorTint: '#68b883',
    corridorBorder: '#15803d',
    polygon: [
      ...EDGE_VILE_PARLE_S,
      [19.0805, 72.8740],
      ...EDGE_SANTACRUZ_S.slice().reverse(),
      [19.0795, 72.8165],
    ],
  },
  {
    id: 'bandra',
    code: 'Z09',
    zone_name: 'Bandra',
    center: [19.0550, 72.8385],
    corridorTint: '#e57373',
    corridorBorder: '#c62828',
    polygon: [
      ...EDGE_SANTACRUZ_S,
      [19.0620, 72.8665],
      [19.0510, 72.8545],
      [19.0435, 72.8415],
      [19.0405, 72.8190],
      [19.0490, 72.8195],
      [19.0595, 72.8205],
    ],
  },
];
