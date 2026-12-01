import { z } from 'zod';
import { dataStore } from '../../services/dataStore.js';

export const supabaseResourcesInputSchema = z.object({
  category: z.string().optional(),
  state: z.string().optional(),
  district: z.string().optional(),
  language: z.string().optional(),
  keywords: z.string().optional(),
});

export const supabaseResourcesOutputSchema = z.object({
  toolName: z.literal('supabase_resource_database'),
  status: z.enum(['success', 'failed']),
  totalFound: z.number(),
  resources: z.array(
    z.object({
      id: z.string(),
      title: z.string(),
      category: z.string(),
      description: z.string(),
      state: z.string(),
      district: z.string(),
      language: z.string(),
      official_url: z.string(),
      eligibility_summary: z.string(),
      required_documents: z.array(z.string()),
      verification_status: z.string(),
      last_verified_at: z.string(),
    })
  ),
  sourceMetadata: z.object({
    store: z.enum(['supabase_postgres', 'local_fallback']),
    fetchedAt: z.string(),
    note: z.string().nullable(),
  }),
  error: z.string().nullable(),
});

export type SupabaseResourcesInput = z.infer<typeof supabaseResourcesInputSchema>;
export type SupabaseResourcesOutput = z.infer<typeof supabaseResourcesOutputSchema>;

export async function runSupabaseResourcesTool(
  rawInput: SupabaseResourcesInput
): Promise<SupabaseResourcesOutput> {
  const input = supabaseResourcesInputSchema.parse(rawInput);
  const fetchedAt = new Date().toISOString();

  try {
    const { items, sourceStore } = await dataStore.queryResources(input);
    return supabaseResourcesOutputSchema.parse({
      toolName: 'supabase_resource_database',
      status: 'success',
      totalFound: items.length,
      resources: items,
      sourceMetadata: {
        store: sourceStore,
        fetchedAt,
        note:
          sourceStore === 'local_fallback'
            ? 'Using local seed catalog because SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY are not configured.'
            : null,
      },
      error: null,
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Database query failed';
    console.warn('[Tool:supabase_resource_database]', message);
    return supabaseResourcesOutputSchema.parse({
      toolName: 'supabase_resource_database',
      status: 'failed',
      totalFound: 0,
      resources: [],
      sourceMetadata: {
        store: dataStore.storageMode,
        fetchedAt,
        note: 'Database query failed',
      },
      error: message,
    });
  }
}
