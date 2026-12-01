import dotenv from 'dotenv';
import { z } from 'zod';

dotenv.config();

const envSchema = z.object({
  PORT: z.coerce.number().int().positive().default(5000),
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  JWT_SECRET: z.string().min(16).default('dev-only-jansahayak-jwt-secret-change-in-prod'),
  JWT_EXPIRES_IN: z.string().default('7d'),
  CORS_ORIGIN: z.string().default('http://localhost:5173'),
  GEMINI_API_KEY: z.string().optional().default(''),
  GEMINI_MODEL: z.string().default('gemini-2.0-flash'),
  SUPABASE_URL: z.string().optional().default(''),
  SUPABASE_ANON_KEY: z.string().optional().default(''),
  SUPABASE_SERVICE_ROLE_KEY: z.string().optional().default(''),
  GOOGLE_CSE_API_KEY: z.string().optional().default(''),
  GOOGLE_CSE_CX: z.string().optional().default(''),
});

const parsed = envSchema.safeParse(process.env);
if (!parsed.success) {
  console.error('Invalid environment configuration:', parsed.error.flatten().fieldErrors);
  throw new Error('Environment validation failed');
}

export const env = {
  ...parsed.data,
  corsAllowlist: parsed.data.CORS_ORIGIN.split(',')
    .map((origin) => origin.trim())
    .filter(Boolean),
  isGeminiConfigured: Boolean(parsed.data.GEMINI_API_KEY && !parsed.data.GEMINI_API_KEY.startsWith('your-')),
  isSupabaseConfigured: Boolean(
    parsed.data.SUPABASE_URL &&
      parsed.data.SUPABASE_SERVICE_ROLE_KEY &&
      !parsed.data.SUPABASE_URL.includes('your-project-ref') &&
      !parsed.data.SUPABASE_SERVICE_ROLE_KEY.startsWith('your-')
  ),
};
