import { NextFunction, Response } from 'express';
import { AuthenticatedRequest } from '../middleware/auth.js';
import { AppError } from '../middleware/errorHandler.js';
import { dataStore } from '../services/dataStore.js';
import { sanitizeText } from '../utils/sanitize.js';
import { feedbackSchema } from '../validators/schemas.js';

export async function getDashboardSummary(
  req: AuthenticatedRequest,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const userId = req.user?.userId;
    if (!userId) throw new AppError('Unauthorized', 401, 'UNAUTHORIZED');

    const [profile, sessions, savedResources, approvals, impact] = await Promise.all([
      dataStore.findProfileById(userId),
      dataStore.listSessionsByUser(userId, 10),
      dataStore.listSavedResources(userId),
      dataStore.listApprovalsByUser(userId),
      dataStore.getImpactMetrics(userId),
    ]);

    res.json({
      profile: profile
        ? {
            id: profile.id,
            email: profile.email,
            fullName: profile.full_name,
            preferredLanguage: profile.preferred_language,
            accessibilityPreferences: profile.accessibility_preferences,
          }
        : null,
      recentSessions: sessions,
      savedResources,
      pendingApprovalsCount: approvals.filter((a) => a.approval_status === 'pending').length,
      impact,
    });
  } catch (err) {
    next(err);
  }
}

export async function getDashboardHistory(
  req: AuthenticatedRequest,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const userId = req.user?.userId;
    if (!userId) throw new AppError('Unauthorized', 401, 'UNAUTHORIZED');

    const [sessions, savedResources, approvals] = await Promise.all([
      dataStore.listSessionsByUser(userId, 50),
      dataStore.listSavedResources(userId),
      dataStore.listApprovalsByUser(userId),
    ]);

    res.json({
      sessions,
      savedResources,
      approvals,
    });
  } catch (err) {
    next(err);
  }
}

export async function submitFeedback(
  req: AuthenticatedRequest,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const userId = req.user?.userId;
    if (!userId) throw new AppError('Unauthorized', 401, 'UNAUTHORIZED');

    const parsed = feedbackSchema.parse(req.body);
    const entry = await dataStore.addFeedback({
      userId,
      sessionId: parsed.sessionId ?? null,
      rating: parsed.rating,
      helpful: parsed.helpful,
      comment: parsed.comment ? sanitizeText(parsed.comment, 500) : undefined,
    });

    res.status(201).json({ feedback: entry });
  } catch (err) {
    next(err);
  }
}
