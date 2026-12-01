import bcrypt from 'bcryptjs';
import { NextFunction, Response } from 'express';
import { AuthenticatedRequest, signAuthToken } from '../middleware/auth.js';
import { AppError } from '../middleware/errorHandler.js';
import { dataStore } from '../services/dataStore.js';
import { sanitizeText } from '../utils/sanitize.js';
import { loginSchema, registerSchema, updatePreferencesSchema } from '../validators/schemas.js';

export async function register(req: AuthenticatedRequest, res: Response, next: NextFunction): Promise<void> {
  try {
    const parsed = registerSchema.parse(req.body);
    const email = sanitizeText(parsed.email.toLowerCase(), 160);
    const fullName = sanitizeText(parsed.fullName, 120);

    const existing = await dataStore.findProfileByEmail(email);
    if (existing) {
      throw new AppError('An account with this email already exists', 409, 'EMAIL_EXISTS');
    }

    const passwordHash = await bcrypt.hash(parsed.password, 10);
    const profile = await dataStore.createProfile({
      email,
      password_hash: passwordHash,
      full_name: fullName,
      preferred_language: parsed.preferredLanguage,
    });

    await dataStore.addAuditLog({
      userId: profile.id,
      action: 'USER_REGISTERED',
      resourceType: 'profile',
      resourceId: profile.id,
    });

    const token = signAuthToken({ userId: profile.id, email: profile.email });

    res.status(201).json({
      token,
      user: {
        id: profile.id,
        email: profile.email,
        fullName: profile.full_name,
        preferredLanguage: profile.preferred_language,
        accessibilityPreferences: profile.accessibility_preferences,
        createdAt: profile.created_at,
      },
    });
  } catch (err) {
    next(err);
  }
}

export async function login(req: AuthenticatedRequest, res: Response, next: NextFunction): Promise<void> {
  try {
    const parsed = loginSchema.parse(req.body);
    const email = sanitizeText(parsed.email.toLowerCase(), 160);
    const profile = await dataStore.findProfileByEmail(email);

    if (!profile || !profile.password_hash) {
      throw new AppError('Invalid email or password', 401, 'INVALID_CREDENTIALS');
    }

    const matches = await bcrypt.compare(parsed.password, profile.password_hash);
    if (!matches) {
      throw new AppError('Invalid email or password', 401, 'INVALID_CREDENTIALS');
    }

    await dataStore.addAuditLog({
      userId: profile.id,
      action: 'USER_LOGGED_IN',
      resourceType: 'profile',
      resourceId: profile.id,
    });

    const token = signAuthToken({ userId: profile.id, email: profile.email });

    res.json({
      token,
      user: {
        id: profile.id,
        email: profile.email,
        fullName: profile.full_name,
        preferredLanguage: profile.preferred_language,
        accessibilityPreferences: profile.accessibility_preferences,
        createdAt: profile.created_at,
      },
    });
  } catch (err) {
    next(err);
  }
}

export async function getMe(req: AuthenticatedRequest, res: Response, next: NextFunction): Promise<void> {
  try {
    const userId = req.user?.userId;
    if (!userId) throw new AppError('Unauthorized', 401, 'UNAUTHORIZED');

    const profile = await dataStore.findProfileById(userId);
    if (!profile) throw new AppError('Profile not found', 404, 'NOT_FOUND');

    res.json({
      user: {
        id: profile.id,
        email: profile.email,
        fullName: profile.full_name,
        preferredLanguage: profile.preferred_language,
        accessibilityPreferences: profile.accessibility_preferences,
        createdAt: profile.created_at,
      },
    });
  } catch (err) {
    next(err);
  }
}

export async function updatePreferences(
  req: AuthenticatedRequest,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const userId = req.user?.userId;
    if (!userId) throw new AppError('Unauthorized', 401, 'UNAUTHORIZED');

    const parsed = updatePreferencesSchema.parse(req.body);
    const existing = await dataStore.findProfileById(userId);
    if (!existing) throw new AppError('Profile not found', 404, 'NOT_FOUND');

    const updated = await dataStore.updateProfilePreferences(userId, {
      ...(parsed.fullName ? { full_name: sanitizeText(parsed.fullName, 120) } : {}),
      ...(parsed.preferredLanguage ? { preferred_language: parsed.preferredLanguage } : {}),
      ...(parsed.accessibilityPreferences
        ? {
            accessibility_preferences: {
              ...existing.accessibility_preferences,
              ...parsed.accessibilityPreferences,
            },
          }
        : {}),
    });

    res.json({
      user: updated
        ? {
            id: updated.id,
            email: updated.email,
            fullName: updated.full_name,
            preferredLanguage: updated.preferred_language,
            accessibilityPreferences: updated.accessibility_preferences,
            createdAt: updated.created_at,
          }
        : null,
    });
  } catch (err) {
    next(err);
  }
}
