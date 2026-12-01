import { z } from 'zod';

export const locationMapInputSchema = z.object({
  location: z.string().min(2).max(120).default('Bhopal, Madhya Pradesh'),
  facilityType: z
    .enum(['education', 'civic_services', 'healthcare', 'disaster_response', 'all'])
    .default('all'),
});

export const facilityItemSchema = z.object({
  name: z.string(),
  amenity: z.string(),
  latitude: z.number(),
  longitude: z.number(),
  address: z.string().nullable(),
  osmUrl: z.string().url(),
});

export const locationMapOutputSchema = z.object({
  toolName: z.literal('openstreetmap_location_services'),
  status: z.enum(['success', 'partial', 'failed']),
  center: z
    .object({
      displayName: z.string(),
      latitude: z.number(),
      longitude: z.number(),
      osmMapUrl: z.string().url(),
    })
    .nullable(),
  facilities: z.array(facilityItemSchema),
  sourceMetadata: z.object({
    provider: z.literal('OpenStreetMap Nominatim & Overpass API'),
    fetchedAt: z.string(),
    warning: z.string().nullable(),
  }),
  error: z.string().nullable(),
});

export type LocationMapInput = z.infer<typeof locationMapInputSchema>;
export type LocationMapOutput = z.infer<typeof locationMapOutputSchema>;

function getOverpassAmenities(facilityType: LocationMapInput['facilityType']): string[] {
  switch (facilityType) {
    case 'education':
      return ['school', 'college', 'university', 'library'];
    case 'civic_services':
      return ['townhall', 'public_building', 'post_office', 'community_centre'];
    case 'healthcare':
      return ['hospital', 'clinic', 'doctors', 'pharmacy'];
    case 'disaster_response':
      return ['police', 'fire_station', 'hospital', 'shelter'];
    default:
      return ['school', 'college', 'hospital', 'clinic', 'townhall', 'community_centre'];
  }
}

async function fetchWithTimeout(url: string, options: RequestInit = {}, timeoutMs = 7000): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, {
      ...options,
      signal: controller.signal,
      headers: {
        'User-Agent': 'JanSahayakAI/1.0 (https://github.com/jansahayak-ai)',
        ...(options.headers ?? {}),
      },
    });
  } finally {
    clearTimeout(timer);
  }
}

export async function runLocationMapTool(rawInput: LocationMapInput): Promise<LocationMapOutput> {
  const input = locationMapInputSchema.parse(rawInput);
  const fetchedAt = new Date().toISOString();

  try {
    const nominatimUrl = new URL('https://nominatim.openstreetmap.org/search');
    nominatimUrl.searchParams.set('q', input.location);
    nominatimUrl.searchParams.set('format', 'json');
    nominatimUrl.searchParams.set('limit', '1');
    nominatimUrl.searchParams.set('countrycodes', 'in');

    const geoRes = await fetchWithTimeout(nominatimUrl.toString(), {}, 6000);
    if (!geoRes.ok) {
      throw new Error(`Nominatim HTTP ${geoRes.status}`);
    }
    const geoItems = (await geoRes.json()) as Array<{
      display_name: string;
      lat: string;
      lon: string;
    }>;

    const first = geoItems[0];
    if (!first) {
      throw new Error(`Location "${input.location}" not found on OpenStreetMap`);
    }

    const lat = Number(first.lat);
    const lon = Number(first.lon);
    const osmMapUrl = `https://www.openstreetmap.org/?mlat=${lat}&mlon=${lon}#map=13/${lat}/${lon}`;

    const amenities = getOverpassAmenities(input.facilityType).join('|');
    const overpassQuery = `[out:json][timeout:6];(node["amenity"~"^(${amenities})$"](around:5000,${lat},${lon}););out body 10;`;

    let facilities: z.infer<typeof facilityItemSchema>[] = [];
    let warning: string | null = null;

    try {
      const ovRes = await fetchWithTimeout(
        'https://overpass-api.de/api/interpreter',
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
          body: `data=${encodeURIComponent(overpassQuery)}`,
        },
        7000
      );
      if (ovRes.ok) {
        const ovJson = (await ovRes.json()) as {
          elements?: Array<{
            id: number;
            lat: number;
            lon: number;
            tags?: Record<string, string>;
          }>;
        };
        facilities = (ovJson.elements ?? [])
          .filter((el) => el.tags?.name)
          .slice(0, 8)
          .map((el) => ({
            name: el.tags?.name ?? 'Public Facility',
            amenity: el.tags?.amenity ?? 'public_facility',
            latitude: el.lat,
            longitude: el.lon,
            address: el.tags?.['addr:full'] ?? el.tags?.['addr:street'] ?? null,
            osmUrl: `https://www.openstreetmap.org/?mlat=${el.lat}&mlon=${el.lon}#map=17/${el.lat}/${el.lon}`,
          }));
      } else {
        warning = `Overpass facility lookup returned HTTP ${ovRes.status}; showing geocoded area center only.`;
      }
    } catch {
      warning = 'Overpass nearby facilities query timed out; showing geocoded area center only.';
    }

    return locationMapOutputSchema.parse({
      toolName: 'openstreetmap_location_services',
      status: warning ? 'partial' : 'success',
      center: {
        displayName: first.display_name,
        latitude: lat,
        longitude: lon,
        osmMapUrl,
      },
      facilities,
      sourceMetadata: {
        provider: 'OpenStreetMap Nominatim & Overpass API',
        fetchedAt,
        warning,
      },
      error: null,
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : 'OpenStreetMap lookup failed';
    console.warn('[Tool:openstreetmap_location_services]', message);
    return locationMapOutputSchema.parse({
      toolName: 'openstreetmap_location_services',
      status: 'failed',
      center: null,
      facilities: [],
      sourceMetadata: {
        provider: 'OpenStreetMap Nominatim & Overpass API',
        fetchedAt,
        warning: 'Location service unavailable or timed out.',
      },
      error: message,
    });
  }
}
