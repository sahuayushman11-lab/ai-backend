import { z } from 'zod';

export const weatherInputSchema = z.object({
  location: z.string().min(2).max(120).default('Bhopal'),
});

export const weatherOutputSchema = z.object({
  toolName: z.literal('open_meteo_weather'),
  status: z.enum(['success', 'failed']),
  locationName: z.string(),
  coordinates: z
    .object({
      latitude: z.number(),
      longitude: z.number(),
    })
    .nullable(),
  current: z
    .object({
      temperatureC: z.number(),
      apparentTemperatureC: z.number().nullable(),
      precipitationMm: z.number(),
      windSpeedKmh: z.number(),
      weatherCode: z.number(),
      condition: z.string(),
    })
    .nullable(),
  dailyForecast: z.array(
    z.object({
      date: z.string(),
      tempMaxC: z.number(),
      tempMinC: z.number(),
      precipitationSumMm: z.number(),
    })
  ),
  sourceMetadata: z.object({
    provider: z.literal('Open-Meteo API'),
    endpoint: z.string(),
    fetchedAt: z.string(),
  }),
  error: z.string().nullable(),
});

export type WeatherInput = z.infer<typeof weatherInputSchema>;
export type WeatherOutput = z.infer<typeof weatherOutputSchema>;

function describeWmoCode(code: number): string {
  const map: Record<number, string> = {
    0: 'Clear sky',
    1: 'Mainly clear',
    2: 'Partly cloudy',
    3: 'Overcast',
    45: 'Foggy',
    48: 'Depositing rime fog',
    51: 'Light drizzle',
    53: 'Moderate drizzle',
    55: 'Dense drizzle',
    61: 'Slight rain',
    63: 'Moderate rain',
    65: 'Heavy rain',
    71: 'Slight snow',
    80: 'Slight rain showers',
    81: 'Moderate rain showers',
    82: 'Violent rain showers',
    95: 'Thunderstorm',
    96: 'Thunderstorm with slight hail',
    99: 'Thunderstorm with heavy hail',
  };
  return map[code] ?? `Weather code ${code}`;
}

async function fetchJsonWithTimeout<T>(url: string, timeoutMs = 6000): Promise<T> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      signal: controller.signal,
      headers: { 'User-Agent': 'JanSahayakAI/1.0' },
    });
    if (!res.ok) {
      throw new Error(`Open-Meteo HTTP ${res.status}`);
    }
    return (await res.json()) as T;
  } finally {
    clearTimeout(timer);
  }
}

export async function runWeatherTool(rawInput: WeatherInput): Promise<WeatherOutput> {
  const input = weatherInputSchema.parse(rawInput);
  const fetchedAt = new Date().toISOString();

  try {
    const geoUrl = new URL('https://geocoding-api.open-meteo.com/v1/search');
    geoUrl.searchParams.set('name', input.location);
    geoUrl.searchParams.set('count', '3');
    geoUrl.searchParams.set('language', 'en');
    geoUrl.searchParams.set('format', 'json');

    const geoData = await fetchJsonWithTimeout<{
      results?: Array<{ name: string; admin1?: string; country?: string; country_code?: string; latitude: number; longitude: number }>;
    }>(geoUrl.toString());

    const candidates = geoData.results ?? [];
    const indianMatch = candidates.find((c) => c.country_code === 'IN') ?? candidates[0];
    if (!indianMatch) {
      throw new Error(`Could not geocode location "${input.location}"`);
    }

    const forecastUrl = new URL('https://api.open-meteo.com/v1/forecast');
    forecastUrl.searchParams.set('latitude', String(indianMatch.latitude));
    forecastUrl.searchParams.set('longitude', String(indianMatch.longitude));
    forecastUrl.searchParams.set('current', 'temperature_2m,apparent_temperature,precipitation,weather_code,wind_speed_10m');
    forecastUrl.searchParams.set('daily', 'temperature_2m_max,temperature_2m_min,precipitation_sum');
    forecastUrl.searchParams.set('forecast_days', '3');
    forecastUrl.searchParams.set('timezone', 'Asia/Kolkata');

    const forecast = await fetchJsonWithTimeout<{
      current: {
        temperature_2m: number;
        apparent_temperature?: number;
        precipitation: number;
        weather_code: number;
        wind_speed_10m: number;
      };
      daily: {
        time: string[];
        temperature_2m_max: number[];
        temperature_2m_min: number[];
        precipitation_sum: number[];
      };
    }>(forecastUrl.toString());

    const dailyForecast = (forecast.daily?.time ?? []).map((date, idx) => ({
      date,
      tempMaxC: forecast.daily.temperature_2m_max[idx] ?? 0,
      tempMinC: forecast.daily.temperature_2m_min[idx] ?? 0,
      precipitationSumMm: forecast.daily.precipitation_sum[idx] ?? 0,
    }));

    return weatherOutputSchema.parse({
      toolName: 'open_meteo_weather',
      status: 'success',
      locationName: [indianMatch.name, indianMatch.admin1, indianMatch.country].filter(Boolean).join(', '),
      coordinates: {
        latitude: indianMatch.latitude,
        longitude: indianMatch.longitude,
      },
      current: {
        temperatureC: forecast.current.temperature_2m,
        apparentTemperatureC: forecast.current.apparent_temperature ?? null,
        precipitationMm: forecast.current.precipitation,
        windSpeedKmh: forecast.current.wind_speed_10m,
        weatherCode: forecast.current.weather_code,
        condition: describeWmoCode(forecast.current.weather_code),
      },
      dailyForecast,
      sourceMetadata: {
        provider: 'Open-Meteo API',
        endpoint: forecastUrl.origin + forecastUrl.pathname,
        fetchedAt,
      },
      error: null,
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Weather lookup failed';
    console.warn('[Tool:open_meteo_weather]', message);
    return weatherOutputSchema.parse({
      toolName: 'open_meteo_weather',
      status: 'failed',
      locationName: input.location,
      coordinates: null,
      current: null,
      dailyForecast: [],
      sourceMetadata: {
        provider: 'Open-Meteo API',
        endpoint: 'https://api.open-meteo.com/v1/forecast',
        fetchedAt,
      },
      error: message,
    });
  }
}
