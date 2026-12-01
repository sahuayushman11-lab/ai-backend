import { z } from 'zod';

export const registerSchema = z.object({
  email: z.string().email('Please provide a valid email address'),
  password: z
    .string()
    .min(8, 'Password must be at least 8 characters')
    .max(128, 'Password must be at most 128 characters'),
  fullName: z.string().min(2, 'Full name is required').max(120),
  preferredLanguage: z.enum(['en', 'hi', 'hinglish']).default('en'),
});

export const loginSchema = z.object({
  email: z.string().email(),
  password: z.string().min(1),
});

export const updatePreferencesSchema = z.object({
  fullName: z.string().min(2).max(120).optional(),
  preferredLanguage: z.enum(['en', 'hi', 'hinglish']).optional(),
  accessibilityPreferences: z
    .object({
      largeFont: z.boolean().optional(),
      highContrast: z.boolean().optional(),
      simplifiedMode: z.boolean().optional(),
      voiceEnabled: z.boolean().optional(),
      screenReaderHints: z.boolean().optional(),
    })
    .optional(),
});

export const agentStartSchema = z.object({
  goal: z.string().min(3, 'Please describe your goal or question').max(2000),
  category: z
    .enum([
      'education',
      'civic_services',
      'farming',
      'healthcare',
      'accessibility',
      'disaster_response',
      'general',
    ])
    .optional(),
  language: z.enum(['en', 'hi', 'hinglish']).optional(),
  context: z.record(z.unknown()).optional(),
});

export const agentContinueSchema = z.object({
  answer: z.string().min(1).max(2000).optional(),
  contextUpdates: z.record(z.unknown()).optional(),
  approvalId: z.string().uuid().optional(),
});

export const saveResourceSchema = z.object({
  resourceId: z.string().uuid('Valid resource ID is required'),
});

export const feedbackSchema = z.object({
  sessionId: z.string().uuid().optional(),
  rating: z.number().int().min(1).max(5),
  helpful: z.boolean().default(true),
  comment: z.string().max(500).optional(),
});
