import { z } from 'zod';
import { env } from '../../config/env.js';

export const officialSearchInputSchema = z.object({
  query: z.string().min(2).max(300),
  category: z.string().optional(),
  state: z.string().optional().default('Madhya Pradesh'),
});

export const officialSearchResultItemSchema = z.object({
  title: z.string(),
  url: z.string().url(),
  snippet: z.string(),
  domain: z.string(),
  isOfficialDomain: z.boolean(),
  publishedOrModifiedDate: z.string().nullable(),
  httpStatus: z.number().nullable(),
});

export const officialSearchOutputSchema = z.object({
  toolName: z.literal('official_information_search'),
  status: z.enum(['success', 'partial', 'failed']),
  query: z.string(),
  results: z.array(officialSearchResultItemSchema),
  sourceMetadata: z.object({
    provider: z.string(),
    fetchedAt: z.string(),
    officialDomainCount: z.number(),
    warning: z.string().nullable(),
  }),
  error: z.string().nullable(),
});

export type OfficialSearchInput = z.infer<typeof officialSearchInputSchema>;
export type OfficialSearchOutput = z.infer<typeof officialSearchOutputSchema>;

const OFFICIAL_DOMAIN_SUFFIXES = ['.gov.in', '.nic.in', '.ac.in', '.edu.in', 'india.gov.in'];

const CURATED_OFFICIAL_PORTALS: Array<{
  keywords: string[];
  title: string;
  url: string;
  snippet: string;
}> = [
  {
    keywords: ['scholarship', 'student', 'education', 'post-matric', 'gaon', 'medhavi', 'mp', 'madhya pradesh'],
    title: 'MP Scholarship Portal 2.0 — Government of Madhya Pradesh',
    url: 'https://scholarshipportal.mp.nic.in/',
    snippet: 'Official Madhya Pradesh portal for Post-Matric, Gaon Ki Beti, Pratibha Kiran, and state student scholarships.',
  },
  {
    keywords: ['scholarship', 'nsp', 'central', 'student', 'merit', 'education'],
    title: 'National Scholarship Portal (NSP) — Government of India',
    url: 'https://scholarships.gov.in/',
    snippet: 'Central Government portal for Pre-Matric, Post-Matric, and Central Sector Scholarships.',
  },
  {
    keywords: ['scheme', 'civic', 'yojana', 'welfare', 'ration', 'pension', 'benefit', 'government'],
    title: 'myScheme — National Portal for Government Schemes',
    url: 'https://www.myscheme.gov.in/',
    snippet: 'Official Government of India discovery platform for central and state citizen welfare schemes.',
  },
  {
    keywords: ['certificate', 'income', 'domicile', 'caste', 'lok sewa', 'edistrict', 'civic', 'mp'],
    title: 'MP e-District Portal — Lok Sewa Guarantee',
    url: 'https://mpedistrict.gov.in/',
    snippet: 'Official Madhya Pradesh portal for Income, Domicile, Caste certificates and citizen services.',
  },
  {
    keywords: ['samagra', 'family', 'id', 'ekyc', 'mp', 'ration'],
    title: 'Samagra Portal — Madhya Pradesh Social Security Mission',
    url: 'https://samagra.gov.in/',
    snippet: 'Madhya Pradesh citizen family & member ID portal required for scholarships and state benefits.',
  },
  {
    keywords: ['umang', 'digilocker', 'document', 'service', 'portal'],
    title: 'UMANG — Unified Mobile Application for New-age Governance',
    url: 'https://web.umang.gov.in/',
    snippet: 'Official Government of India unified portal for central and state public services.',
  },
  {
    keywords: ['grievance', 'complaint', 'helpline', '181', 'cpgrams'],
    title: 'CM Helpline 181 — Madhya Pradesh Public Grievance Portal',
    url: 'https://cmhelpline.mp.gov.in/',
    snippet: 'Official Madhya Pradesh citizen grievance registration and status tracking portal.',
  },
  {
    keywords: ['study', 'course', 'exam', 'swayam', 'ncert', 'free', 'learning'],
    title: 'SWAYAM — Free Online Courses by Government of India',
    url: 'https://swayam.gov.in/',
    snippet: 'Official MOOC learning portal offering free courses from NCERT, NPTEL, IGNOU, and AICTE.',
  },
  {
    keywords: ['farm', 'crop', 'kisan', 'agriculture', 'pm-kisan', 'krishi'],
    title: 'PM-KISAN — Ministry of Agriculture & Farmers Welfare',
    url: 'https://pmkisan.gov.in/',
    snippet: 'Official farmer income support and registration verification portal.',
  },
  {
    keywords: ['health', 'hospital', 'ayushman', 'pmjay', 'medical', 'clinic'],
    title: 'Ayushman Bharat PM-JAY Beneficiary Portal',
    url: 'https://beneficiary.nha.gov.in/',
    snippet: 'Official National Health Authority portal for Ayushman Bharat eligibility and card services.',
  },
  {
    keywords: ['disaster', 'flood', 'cyclone', 'alert', 'emergency', 'ndma', 'weather'],
    title: 'NDMA Sachet — National Disaster Alert Portal',
    url: 'https://sachet.ndma.gov.in/',
    snippet: 'Official National Disaster Management Authority early warning and emergency alerts.',
  },
];

function isOfficialDomain(urlString: string): { domain: string; official: boolean } {
  try {
    const parsed = new URL(urlString);
    const host = parsed.hostname.toLowerCase();
    const official = OFFICIAL_DOMAIN_SUFFIXES.some((suffix) => host.endsWith(suffix));
    return { domain: host, official };
  } catch {
    return { domain: 'unknown', official: false };
  }
}

async function fetchWithTimeout(url: string, options: RequestInit = {}, timeoutMs = 5500): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, {
      ...options,
      signal: controller.signal,
      headers: {
        'User-Agent': 'JanSahayakAI/1.0 (+https://jansahayak.local)',
        ...(options.headers ?? {}),
      },
    });
  } finally {
    clearTimeout(timer);
  }
}

async function probeOfficialPortal(url: string): Promise<{ httpStatus: number | null; lastModified: string | null }> {
  try {
    const res = await fetchWithTimeout(url, { method: 'HEAD', redirect: 'follow' }, 4000);
    return {
      httpStatus: res.status,
      lastModified: res.headers.get('last-modified') ?? res.headers.get('date') ?? null,
    };
  } catch {
    return { httpStatus: null, lastModified: null };
  }
}

export async function runOfficialSearchTool(rawInput: OfficialSearchInput): Promise<OfficialSearchOutput> {
  const input = officialSearchInputSchema.parse(rawInput);
  const fetchedAt = new Date().toISOString();
  const results: z.infer<typeof officialSearchResultItemSchema>[] = [];
  const warnings: string[] = [];
  let provider = 'public_official_probe+wikipedia';

  try {
    // 1. Optional Google Custom Search API restricted to official gov.in / nic.in domains
    if (env.GOOGLE_CSE_API_KEY && env.GOOGLE_CSE_CX) {
      provider = 'google_custom_search_gov';
      const cseUrl = new URL('https://www.googleapis.com/customsearch/v1');
      cseUrl.searchParams.set('key', env.GOOGLE_CSE_API_KEY);
      cseUrl.searchParams.set('cx', env.GOOGLE_CSE_CX);
      cseUrl.searchParams.set('q', `${input.query} ${input.state} site:gov.in OR site:nic.in`);
      cseUrl.searchParams.set('num', '5');

      const res = await fetchWithTimeout(cseUrl.toString(), {}, 6000);
      if (res.ok) {
        const data = (await res.json()) as {
          items?: Array<{ title?: string; link?: string; snippet?: string }>;
        };
        for (const item of data.items ?? []) {
          if (!item.link) continue;
          const { domain, official } = isOfficialDomain(item.link);
          results.push({
            title: item.title ?? domain,
            url: item.link,
            snippet: item.snippet ?? '',
            domain,
            isOfficialDomain: official,
            publishedOrModifiedDate: null,
            httpStatus: 200,
          });
        }
      } else {
        warnings.push(`Google Custom Search returned HTTP ${res.status}; falling back to public search.`);
      }
    }

    // 2. Match relevant official government portals and perform live HTTP reachability probes
    const qLower = `${input.query} ${input.category ?? ''} ${input.state}`.toLowerCase();
    const matchedPortals = CURATED_OFFICIAL_PORTALS.map((portal) => {
      const score = portal.keywords.reduce((acc, kw) => (qLower.includes(kw) ? acc + 1 : acc), 0);
      return { portal, score };
    })
      .filter((entry) => entry.score > 0)
      .sort((a, b) => b.score - a.score)
      .slice(0, 4);

    if (matchedPortals.length > 0 && results.length < 4) {
      const probes = await Promise.all(
        matchedPortals.map(async ({ portal }) => {
          const probe = await probeOfficialPortal(portal.url);
          const { domain, official } = isOfficialDomain(portal.url);
          return {
            title: portal.title,
            url: portal.url,
            snippet: portal.snippet,
            domain,
            isOfficialDomain: official,
            publishedOrModifiedDate: probe.lastModified,
            httpStatus: probe.httpStatus,
          };
        })
      );
      for (const item of probes) {
        if (!results.some((r) => r.url === item.url)) {
          results.push(item);
        }
      }
    }

    // 3. Query public Wikipedia API for broader verified scheme context when helpful
    if (results.length < 5) {
      try {
        const wikiUrl = new URL('https://en.wikipedia.org/w/api.php');
        wikiUrl.searchParams.set('action', 'query');
        wikiUrl.searchParams.set('list', 'search');
        wikiUrl.searchParams.set('srsearch', `${input.query} India government`);
        wikiUrl.searchParams.set('srlimit', '2');
        wikiUrl.searchParams.set('format', 'json');
        const wikiRes = await fetchWithTimeout(wikiUrl.toString(), {}, 4500);
        if (wikiRes.ok) {
          const wikiJson = (await wikiRes.json()) as {
            query?: { search?: Array<{ title: string; snippet: string; timestamp?: string }> };
          };
          for (const item of wikiJson.query?.search ?? []) {
            const url = `https://en.wikipedia.org/wiki/${encodeURIComponent(item.title.replace(/ /g, '_'))}`;
            const cleanSnippet = item.snippet.replace(/<[^>]+>/g, '');
            results.push({
              title: `${item.title} (Reference Overview)`,
              url,
              snippet: cleanSnippet,
              domain: 'en.wikipedia.org',
              isOfficialDomain: false,
              publishedOrModifiedDate: item.timestamp ?? null,
              httpStatus: 200,
            });
          }
        }
      } catch {
        warnings.push('Public reference search unavailable or timed out.');
      }
    }

    // Sort official gov.in / nic.in domains first
    results.sort((a, b) => Number(b.isOfficialDomain) - Number(a.isOfficialDomain));

    const reachableCount = results.filter((r) => r.httpStatus !== null).length;
    if (results.length > 0 && reachableCount === 0) {
      warnings.push(
        'Live HTTP verification of external official portals could not be completed in this network environment; verify URLs directly in your browser.'
      );
    }

    const officialDomainCount = results.filter((r) => r.isOfficialDomain).length;

    return officialSearchOutputSchema.parse({
      toolName: 'official_information_search',
      status: results.length > 0 ? (warnings.length > 0 ? 'partial' : 'success') : 'failed',
      query: input.query,
      results,
      sourceMetadata: {
        provider,
        fetchedAt,
        officialDomainCount,
        warning: warnings.length > 0 ? warnings.join(' ') : null,
      },
      error: results.length === 0 ? 'No matching official sources found.' : null,
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Official search failed';
    console.warn('[Tool:official_information_search]', message);
    return officialSearchOutputSchema.parse({
      toolName: 'official_information_search',
      status: 'failed',
      query: input.query,
      results: [],
      sourceMetadata: {
        provider,
        fetchedAt,
        officialDomainCount: 0,
        warning: 'Official search tool encountered an error.',
      },
      error: message,
    });
  }
}
