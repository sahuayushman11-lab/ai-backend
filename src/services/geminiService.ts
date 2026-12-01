import { GoogleGenerativeAI } from '@google/generative-ai';
import { env } from '../config/env.js';
import { AgentCategory, SupportedLanguage } from '../types/domain.js';

let genAI: GoogleGenerativeAI | null = null;

function getClient(): GoogleGenerativeAI | null {
  if (!env.isGeminiConfigured) {
    return null;
  }
  if (!genAI) {
    genAI = new GoogleGenerativeAI(env.GEMINI_API_KEY);
  }
  return genAI;
}

export async function generateStructuredJson<T>(prompt: string, fallback: () => T): Promise<{
  data: T;
  usedGemini: boolean;
  warning: string | null;
}> {
  const client = getClient();
  if (!client) {
    return {
      data: fallback(),
      usedGemini: false,
      warning: 'GEMINI_API_KEY is not configured; using deterministic backend reasoning fallback.',
    };
  }

  try {
    const model = client.getGenerativeModel({
      model: env.GEMINI_MODEL,
      generationConfig: {
        responseMimeType: 'application/json',
        temperature: 0.2,
      },
    });

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 15000);
    try {
      const result = await model.generateContent(prompt, { signal: controller.signal } as never);
      const rawText = result.response.text().trim();
      const parsed = JSON.parse(rawText) as T;
      return { data: parsed, usedGemini: true, warning: null };
    } finally {
      clearTimeout(timer);
    }
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Gemini request failed';
    console.warn('[GeminiService] Falling back to deterministic logic:', message);
    return {
      data: fallback(),
      usedGemini: false,
      warning: `Gemini API call fell back (${message}); verify guidance on official portals.`,
    };
  }
}

export function detectLanguageHeuristic(text: string, fallback: SupportedLanguage = 'en'): SupportedLanguage {
  if (/[\u0900-\u097F]/.test(text)) {
    return 'hi';
  }
  const lower = text.toLowerCase();
  const hinglishTokens = [
    'chahiye',
    'kaise',
    'kaha',
    'kahan',
    'karna',
    'milega',
    'batao',
    'madad',
    'yojana',
    'chhatravritti',
    'meri',
    'mera',
    'mujhe',
    'kaunsi',
    'kya',
  ];
  const matches = hinglishTokens.filter((token) => new RegExp(`\\b${token}\\b`, 'i').test(lower));
  if (matches.length >= 2) {
    return 'hinglish';
  }
  return fallback;
}

export function classifyCategoryHeuristic(goal: string, explicitCategory?: AgentCategory): AgentCategory {
  if (explicitCategory && explicitCategory !== 'general') {
    return explicitCategory;
  }
  const g = goal.toLowerCase();
  if (/(scholarship|student|college|school|exam|admission|study|course|medhavi|tuition|chhatravritti)/.test(g)) {
    return 'education';
  }
  if (/(flood|cyclone|earthquake|disaster|evacuation|emergency|alert|relief)/.test(g)) {
    return 'disaster_response';
  }
  if (/(crop|farm|farmer|kisan|agriculture|soil|monsoon|rain|weather|kheti|mandi)/.test(g)) {
    return 'farming';
  }
  if (/(hospital|clinic|doctor|health|ayushman|medicine|medical|treatment)/.test(g)) {
    return 'healthcare';
  }
  if (/(voice|screen reader|contrast|font|accessible|accessibility|blind|visually)/.test(g)) {
    return 'accessibility';
  }
  if (
    /(scheme|yojana|certificate|domicile|income|caste|samagra|ration|pension|grievance|helpline|lok sewa|civic|myscheme|umang|digilocker)/.test(
      g
    )
  ) {
    return 'civic_services';
  }
  return 'civic_services';
}
