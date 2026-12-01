import { NextFunction, Request, Response } from 'express';
import { AuthenticatedRequest } from '../middleware/auth.js';
import { AppError } from '../middleware/errorHandler.js';
import { dataStore } from '../services/dataStore.js';
import { saveResourceSchema } from '../validators/schemas.js';

export async function listResources(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const { items, sourceStore } = await dataStore.queryResources({
      category: typeof req.query.category === 'string' ? req.query.category : undefined,
      state: typeof req.query.state === 'string' ? req.query.state : undefined,
      district: typeof req.query.district === 'string' ? req.query.district : undefined,
      language: typeof req.query.language === 'string' ? req.query.language : undefined,
      keywords: typeof req.query.q === 'string' ? req.query.q : undefined,
    });

    res.json({
      resources: items,
      total: items.length,
      sourceStore,
    });
  } catch (err) {
    next(err);
  }
}

export async function getResourceById(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const resource = await dataStore.getResourceById(String(req.params.id));
    if (!resource) {
      throw new AppError('Resource not found', 404, 'RESOURCE_NOT_FOUND');
    }
    res.json({ resource });
  } catch (err) {
    next(err);
  }
}

export async function saveResource(
  req: AuthenticatedRequest,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const userId = req.user?.userId;
    if (!userId) throw new AppError('Unauthorized', 401, 'UNAUTHORIZED');

    const { resourceId } = saveResourceSchema.parse(req.body);
    const existing = await dataStore.getResourceById(resourceId);
    if (!existing) {
      throw new AppError('Resource does not exist', 404, 'RESOURCE_NOT_FOUND');
    }

    const saved = await dataStore.saveResourceForUser(userId, resourceId);
    await dataStore.addAuditLog({
      userId,
      action: 'RESOURCE_SAVED',
      resourceType: 'community_resource',
      resourceId,
    });

    res.status(201).json({ saved, resource: existing });
  } catch (err) {
    next(err);
  }
}
