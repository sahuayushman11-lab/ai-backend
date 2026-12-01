import { createApp } from './app.js';
import { env } from './config/env.js';

const app = createApp();

app.listen(env.PORT, () => {
  console.log(`JANSAHAYAK AI Backend listening on http://localhost:${env.PORT}`);
  console.log(
    `[Config] Gemini: ${env.isGeminiConfigured ? 'configured' : 'deterministic-fallback'} | Supabase: ${
      env.isSupabaseConfigured ? 'connected' : 'local-seed-fallback'
    }`
  );
});
