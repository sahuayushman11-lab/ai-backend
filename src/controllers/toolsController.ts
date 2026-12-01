import { NextFunction, Request, Response } from 'express';
import { runLocationMapTool } from '../agents/tools/locationMapTool.js';
import { runOfficialSearchTool } from '../agents/tools/officialSearchTool.js';
import { runSupabaseResourcesTool } from '../agents/tools/supabaseResourcesTool.js';
import { runWeatherTool } from '../agents/tools/weatherTool.js';

export async function searchOfficialInfo(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const q = typeof req.query.q === 'string' && req.query.q.trim() ? req.query.q : 'Madhya Pradesh scholarships';
    const state = typeof req.query.state === 'string' ? req.query.state : 'Madhya Pradesh';
    const category = typeof req.query.category === 'string' ? req.query.category : undefined;
    const output = await runOfficialSearchTool({ query: q, state, category });
    res.json(output);
  } catch (err) {
    next(err);
  }
}

export async function getWeather(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const location = typeof req.query.location === 'string' && req.query.location.trim() ? req.query.location : 'Bhopal';
    const output = await runWeatherTool({ location });
    res.json(output);
  } catch (err) {
    next(err);
  }
}

export async function queryToolResources(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const output = await runSupabaseResourcesTool({
      category: typeof req.query.category === 'string' ? req.query.category : undefined,
      state: typeof req.query.state === 'string' ? req.query.state : undefined,
      district: typeof req.query.district === 'string' ? req.query.district : undefined,
      language: typeof req.query.language === 'string' ? req.query.language : undefined,
      keywords: typeof req.query.keywords === 'string' ? req.query.keywords : undefined,
    });
    res.json(output);
  } catch (err) {
    next(err);
  }
}

export async function getNearbyServices(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const location =
      typeof req.query.location === 'string' && req.query.location.trim()
        ? req.query.location
        : 'Bhopal, Madhya Pradesh';
    const rawType = typeof req.query.type === 'string' ? req.query.type : 'all';
    const allowed = ['education', 'civic_services', 'healthcare', 'disaster_response', 'all'] as const;
    const facilityType = allowed.includes(rawType as (typeof allowed)[number])
      ? (rawType as (typeof allowed)[number])
      : 'all';

    const output = await runLocationMapTool({ location, facilityType });
    res.json(output);
  } catch (err) {
    next(err);
  }
}
