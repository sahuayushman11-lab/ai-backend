import cors from 'cors';
import express from 'express';
import rateLimit from 'express-rate-limit';
import helmet from 'helmet';
import { env } from './config/env.js';
import { errorHandler } from './middleware/errorHandler.js';
import agentRoutes from './routes/agentRoutes.js';
import approvalsRoutes from './routes/approvalsRoutes.js';
import authRoutes from './routes/authRoutes.js';
import dashboardRoutes from './routes/dashboardRoutes.js';
import resourcesRoutes from './routes/resourcesRoutes.js';
import toolsRoutes from './routes/toolsRoutes.js';
import { dataStore } from './services/dataStore.js';

export function createApp() {
  const app = express();

  app.use(
    helmet({
      crossOriginResourcePolicy: { policy: 'cross-origin' },
    })
  );

  app.use(
    cors({
      origin: (origin, callback) => {
        if (!origin || env.corsAllowlist.includes(origin) || env.NODE_ENV === 'test') {
          callback(null, true);
        } else {
          callback(new Error(`Origin ${origin} blocked by CORS policy`));
        }
      },
      credentials: true,
    })
  );

  const limiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    max: env.NODE_ENV === 'test' ? 1000 : 200,
    standardHeaders: true,
    legacyHeaders: false,
    message: { error: 'Too many requests, please try again shortly.', code: 'RATE_LIMITED' },
  });
  app.use('/api', limiter);

  app.use(express.json({ limit: '100kb' }));

  app.get('/api/health', async (_req, res) => {
    const database = await dataStore.checkDatabaseConnection();
    res.json({
      status: 'ok',
      service: 'jansahayak-ai-backend',
      geminiConfigured: env.isGeminiConfigured,
      supabaseConfigured: env.isSupabaseConfigured,
      supabaseReachable: database.reachable,
      ...(database.error ? { supabaseErrorCode: database.error } : {}),
      storageMode: dataStore.storageMode,
      timestamp: new Date().toISOString(),
    });
  });

  app.use('/api/auth', authRoutes);
  app.use('/api/agent', agentRoutes);
  app.use('/api/tools', toolsRoutes);
  app.use('/api/resources', resourcesRoutes);
  app.use('/api/approvals', approvalsRoutes);
  app.use('/api/dashboard', dashboardRoutes);

  app.use((_req, res) => {
    res.status(404).json({ error: 'Endpoint not found', code: 'NOT_FOUND' });
  });

  app.use(errorHandler);
  return app;
}
