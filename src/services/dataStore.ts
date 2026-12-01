import { v4 as uuidv4 } from 'uuid';
import { getSupabaseAdmin } from '../config/supabase.js';
import { SEED_COMMUNITY_RESOURCES } from './seedCatalog.js';
import {
  ActionPlanRecord,
  AgentCategory,
  AgentEvent,
  AgentSession,
  ApprovalRequestRecord,
  AuditLogRecord,
  CommunityResource,
  ImpactFeedbackRecord,
  RiskLevel,
  SavedResourceRecord,
  SessionStatus,
  SupportedLanguage,
  UserProfile,
} from '../types/domain.js';

export interface ResourceQueryFilters {
  category?: string;
  state?: string;
  district?: string;
  language?: string;
  keywords?: string;
}

class DataStore {
  private profiles = new Map<string, UserProfile>();
  private sessions = new Map<string, AgentSession>();
  private events = new Map<string, AgentEvent[]>();
  private resources: CommunityResource[] = [...SEED_COMMUNITY_RESOURCES];
  private actionPlans = new Map<string, ActionPlanRecord[]>();
  private approvals = new Map<string, ApprovalRequestRecord>();
  private savedResources: SavedResourceRecord[] = [];
  private auditLogs: AuditLogRecord[] = [];
  private feedback: ImpactFeedbackRecord[] = [];
  private officialReferralsCount = 0;

  private throwDatabaseError(operation: string, error: { message: string; code?: string } | null): void {
    if (!error) return;
    const code = error.code ? ` (${error.code})` : '';
    console.error(`[Supabase] ${operation}${code}: ${error.message}`);
    throw new Error(`Supabase ${operation} failed${code}: ${error.message}`);
  }

  async checkDatabaseConnection(): Promise<{ configured: boolean; reachable: boolean; error?: string }> {
    const sb = getSupabaseAdmin();
    if (!sb) return { configured: false, reachable: false };

    const { error } = await sb.from('profiles').select('id', { head: true }).limit(1);
    if (error) {
      console.error(`[Supabase] Health check failed${error.code ? ` (${error.code})` : ''}: ${error.message}`);
      return { configured: true, reachable: false, error: error.code || 'DATABASE_UNAVAILABLE' };
    }
    return { configured: true, reachable: true };
  }

  get storageMode(): 'supabase_postgres' | 'local_fallback' {
    return getSupabaseAdmin() ? 'supabase_postgres' : 'local_fallback';
  }

  resetMemoryForTests(): void {
    this.profiles.clear();
    this.sessions.clear();
    this.events.clear();
    this.resources = [...SEED_COMMUNITY_RESOURCES];
    this.actionPlans.clear();
    this.approvals.clear();
    this.savedResources = [];
    this.auditLogs = [];
    this.feedback = [];
    this.officialReferralsCount = 0;
  }

  async findProfileByEmail(email: string): Promise<UserProfile | null> {
    const normalized = email.trim().toLowerCase();
    const sb = getSupabaseAdmin();
    if (sb) {
      const { data, error } = await sb.from('profiles').select('*').eq('email', normalized).maybeSingle();
      if (!error && data) return data as UserProfile;
      if (error) console.warn('Supabase findProfileByEmail warning:', error.message);
    }
    for (const p of this.profiles.values()) {
      if (p.email.toLowerCase() === normalized) return p;
    }
    return null;
  }

  async findProfileById(id: string): Promise<UserProfile | null> {
    const sb = getSupabaseAdmin();
    if (sb) {
      const { data, error } = await sb.from('profiles').select('*').eq('id', id).maybeSingle();
      if (!error && data) return data as UserProfile;
    }
    return this.profiles.get(id) ?? null;
  }

  async createProfile(input: {
    email: string;
    password_hash: string;
    full_name: string;
    preferred_language: SupportedLanguage;
  }): Promise<UserProfile> {
    const profile: UserProfile = {
      id: uuidv4(),
      email: input.email.trim().toLowerCase(),
      password_hash: input.password_hash,
      full_name: input.full_name,
      preferred_language: input.preferred_language,
      accessibility_preferences: {
        largeFont: false,
        highContrast: false,
        simplifiedMode: false,
        voiceEnabled: true,
        screenReaderHints: true,
      },
      created_at: new Date().toISOString(),
    };

    const sb = getSupabaseAdmin();
    if (sb) {
      const { data, error } = await sb.from('profiles').insert(profile).select('*').single();
      this.throwDatabaseError('create profile', error);
      if (!data) throw new Error('Supabase create profile returned no profile row.');
      return data as UserProfile;
    }

    this.profiles.set(profile.id, profile);
    return profile;
  }

  async updateProfilePreferences(
    userId: string,
    updates: Partial<Pick<UserProfile, 'preferred_language' | 'accessibility_preferences' | 'full_name'>>
  ): Promise<UserProfile | null> {
    const sb = getSupabaseAdmin();
    if (sb) {
      const { data, error } = await sb.from('profiles').update(updates).eq('id', userId).select('*').single();
      this.throwDatabaseError('update profile', error);
      if (!data) throw new Error('Supabase update profile returned no profile row.');
      return data as UserProfile;
    }
    const existing = this.profiles.get(userId);
    if (!existing) return null;
    const updated: UserProfile = {
      ...existing,
      ...updates,
      accessibility_preferences: updates.accessibility_preferences
        ? { ...existing.accessibility_preferences, ...updates.accessibility_preferences }
        : existing.accessibility_preferences,
    };
    this.profiles.set(userId, updated);
    return updated;
  }

  async createSession(input: {
    userId: string;
    goal: string;
    category: AgentCategory;
    language: SupportedLanguage;
    contextJson?: Record<string, unknown>;
  }): Promise<AgentSession> {
    const session: AgentSession = {
      id: uuidv4(),
      user_id: input.userId,
      goal: input.goal,
      category: input.category,
      status: 'running',
      language: input.language,
      context_json: input.contextJson ?? {},
      final_response_json: null,
      duration_ms: null,
      created_at: new Date().toISOString(),
    };

    const sb = getSupabaseAdmin();
    if (sb) {
      const { data, error } = await sb.from('agent_sessions').insert(session).select('*').single();
      this.throwDatabaseError('create agent session', error);
      if (!data) throw new Error('Supabase create agent session returned no session row.');
      return data as AgentSession;
    }
    this.sessions.set(session.id, session);
    return session;
  }

  async getSessionById(sessionId: string): Promise<AgentSession | null> {
    const sb = getSupabaseAdmin();
    if (sb) {
      const { data, error } = await sb.from('agent_sessions').select('*').eq('id', sessionId).maybeSingle();
      if (!error && data) return data as AgentSession;
    }
    return this.sessions.get(sessionId) ?? null;
  }

  async listSessionsByUser(userId: string, limit = 20): Promise<AgentSession[]> {
    const sb = getSupabaseAdmin();
    if (sb) {
      const { data, error } = await sb
        .from('agent_sessions')
        .select('*')
        .eq('user_id', userId)
        .order('created_at', { ascending: false })
        .limit(limit);
      if (!error && data) return data as AgentSession[];
    }
    return Array.from(this.sessions.values())
      .filter((s) => s.user_id === userId)
      .sort((a, b) => b.created_at.localeCompare(a.created_at))
      .slice(0, limit);
  }

  async updateSession(
    sessionId: string,
    updates: Partial<{
      status: SessionStatus;
      category: AgentCategory;
      context_json: Record<string, unknown>;
      final_response_json: Record<string, unknown> | null;
      duration_ms: number;
    }>
  ): Promise<AgentSession | null> {
    const sb = getSupabaseAdmin();
    if (sb) {
      const { data, error } = await sb
        .from('agent_sessions')
        .update(updates)
        .eq('id', sessionId)
        .select('*')
        .single();
      this.throwDatabaseError('update agent session', error);
      if (!data) throw new Error('Supabase update agent session returned no session row.');
      return data as AgentSession;
    }
    const existing = this.sessions.get(sessionId);
    if (!existing) return null;
    const updated = { ...existing, ...updates };
    this.sessions.set(sessionId, updated);
    return updated;
  }

  async saveEvent(event: AgentEvent): Promise<void> {
    const sb = getSupabaseAdmin();
    if (sb) {
      const { error } = await sb.from('agent_events').insert(event);
      this.throwDatabaseError('save agent event', error);
      return;
    }
    const list = this.events.get(event.session_id) ?? [];
    list.push(event);
    this.events.set(event.session_id, list);
  }

  async getEventsBySession(sessionId: string): Promise<AgentEvent[]> {
    const sb = getSupabaseAdmin();
    if (sb) {
      const { data, error } = await sb
        .from('agent_events')
        .select('*')
        .eq('session_id', sessionId)
        .order('step_number', { ascending: true })
        .order('created_at', { ascending: true });
      if (!error && data) return data as AgentEvent[];
    }
    return this.events.get(sessionId) ?? [];
  }

  async queryResources(filters: ResourceQueryFilters): Promise<{
    items: CommunityResource[];
    sourceStore: 'supabase_postgres' | 'local_fallback';
  }> {
    const sb = getSupabaseAdmin();
    if (sb) {
      let query = sb.from('community_resources').select('*');
      if (filters.category && filters.category !== 'all' && filters.category !== 'general') {
        query = query.eq('category', filters.category);
      }
      if (filters.state && filters.state !== 'all') {
        query = query.or(`state.ilike.%${filters.state}%,state.eq.All India`);
      }
      if (filters.district && filters.district !== 'all') {
        query = query.or(`district.ilike.%${filters.district}%,district.eq.All Districts`);
      }
      if (filters.language && filters.language !== 'all') {
        query = query.or(`language.eq.${filters.language},language.eq.multilingual`);
      }
      if (filters.keywords) {
        const kw = filters.keywords.replace(/[%_,()]/g, ' ').trim();
        if (kw) {
          query = query.or(`title.ilike.%${kw}%,description.ilike.%${kw}%,eligibility_summary.ilike.%${kw}%`);
        }
      }
      const { data, error } = await query.order('last_verified_at', { ascending: false }).limit(25);
      if (!error && data) {
        return { items: data as CommunityResource[], sourceStore: 'supabase_postgres' };
      }
    }

    const kw = filters.keywords?.toLowerCase().trim() ?? '';
    const tokens = kw.split(/\s+/).filter((t) => t.length > 2);

    const filtered = this.resources.filter((r) => {
      if (filters.category && filters.category !== 'all' && filters.category !== 'general') {
        if (r.category !== filters.category) return false;
      }
      if (filters.state && filters.state !== 'all') {
        const st = filters.state.toLowerCase();
        if (!r.state.toLowerCase().includes(st) && r.state !== 'All India') return false;
      }
      if (filters.district && filters.district !== 'all') {
        const dt = filters.district.toLowerCase();
        if (!r.district.toLowerCase().includes(dt) && r.district !== 'All Districts') return false;
      }
      if (filters.language && filters.language !== 'all') {
        if (r.language !== filters.language && r.language !== 'multilingual') return false;
      }
      if (tokens.length > 0) {
        const haystack = `${r.title} ${r.description} ${r.eligibility_summary} ${r.category} ${r.state}`.toLowerCase();
        if (!tokens.some((tok) => haystack.includes(tok))) return false;
      }
      return true;
    });

    return { items: filtered, sourceStore: 'local_fallback' };
  }

  async getResourceById(id: string): Promise<CommunityResource | null> {
    const sb = getSupabaseAdmin();
    if (sb) {
      const { data, error } = await sb.from('community_resources').select('*').eq('id', id).maybeSingle();
      if (!error && data) return data as CommunityResource;
    }
    return this.resources.find((r) => r.id === id) ?? null;
  }

  async saveResourceForUser(userId: string, resourceId: string): Promise<SavedResourceRecord> {
    const record: SavedResourceRecord = {
      id: uuidv4(),
      user_id: userId,
      resource_id: resourceId,
      created_at: new Date().toISOString(),
    };

    const sb = getSupabaseAdmin();
    if (sb) {
      const { data, error } = await sb
        .from('saved_resources')
        .upsert({ user_id: userId, resource_id: resourceId }, { onConflict: 'user_id,resource_id' })
        .select('*')
        .single();
      this.throwDatabaseError('save resource', error);
      if (!data) throw new Error('Supabase save resource returned no saved-resource row.');
      return data as SavedResourceRecord;
    }

    const existing = this.savedResources.find((s) => s.user_id === userId && s.resource_id === resourceId);
    if (existing) return existing;
    this.savedResources.push(record);
    return record;
  }

  async listSavedResources(userId: string): Promise<CommunityResource[]> {
    const sb = getSupabaseAdmin();
    if (sb) {
      const { data, error } = await sb
        .from('saved_resources')
        .select('resource_id, community_resources(*)')
        .eq('user_id', userId);
      if (!error && data) {
        return data
          .map((row: Record<string, unknown>) => row.community_resources as CommunityResource | null)
          .filter((item): item is CommunityResource => Boolean(item));
      }
    }
    const ids = new Set(this.savedResources.filter((s) => s.user_id === userId).map((s) => s.resource_id));
    return this.resources.filter((r) => ids.has(r.id));
  }

  async saveActionPlan(input: {
    userId: string;
    sessionId: string;
    planJson: Record<string, unknown>;
  }): Promise<ActionPlanRecord> {
    const plan: ActionPlanRecord = {
      id: uuidv4(),
      user_id: input.userId,
      session_id: input.sessionId,
      plan_json: input.planJson,
      completion_status: 'active',
      created_at: new Date().toISOString(),
    };

    const sb = getSupabaseAdmin();
    if (sb) {
      const { data, error } = await sb.from('action_plans').insert(plan).select('*').single();
      this.throwDatabaseError('save action plan', error);
      if (!data) throw new Error('Supabase save action plan returned no action-plan row.');
      return data as ActionPlanRecord;
    }

    const existing = this.actionPlans.get(input.sessionId) ?? [];
    existing.push(plan);
    this.actionPlans.set(input.sessionId, existing);
    return plan;
  }

  async getActionPlansBySession(sessionId: string): Promise<ActionPlanRecord[]> {
    const sb = getSupabaseAdmin();
    if (sb) {
      const { data, error } = await sb.from('action_plans').select('*').eq('session_id', sessionId);
      if (!error && data) return data as ActionPlanRecord[];
    }
    return this.actionPlans.get(sessionId) ?? [];
  }

  async createApprovalRequest(input: {
    userId: string;
    sessionId: string;
    actionDescription: string;
    riskLevel: RiskLevel;
  }): Promise<ApprovalRequestRecord> {
    const record: ApprovalRequestRecord = {
      id: uuidv4(),
      user_id: input.userId,
      session_id: input.sessionId,
      action_description: input.actionDescription,
      risk_level: input.riskLevel,
      approval_status: 'pending',
      approved_at: null,
      created_at: new Date().toISOString(),
    };

    const sb = getSupabaseAdmin();
    if (sb) {
      const { data, error } = await sb.from('approval_requests').insert(record).select('*').single();
      this.throwDatabaseError('create approval request', error);
      if (!data) throw new Error('Supabase create approval request returned no approval row.');
      return data as ApprovalRequestRecord;
    }
    this.approvals.set(record.id, record);
    return record;
  }

  async getApprovalById(id: string): Promise<ApprovalRequestRecord | null> {
    const sb = getSupabaseAdmin();
    if (sb) {
      const { data, error } = await sb.from('approval_requests').select('*').eq('id', id).maybeSingle();
      if (!error && data) return data as ApprovalRequestRecord;
    }
    return this.approvals.get(id) ?? null;
  }

  async listApprovalsByUser(userId: string): Promise<ApprovalRequestRecord[]> {
    const sb = getSupabaseAdmin();
    if (sb) {
      const { data, error } = await sb
        .from('approval_requests')
        .select('*')
        .eq('user_id', userId)
        .order('created_at', { ascending: false });
      if (!error && data) return data as ApprovalRequestRecord[];
    }
    return Array.from(this.approvals.values())
      .filter((a) => a.user_id === userId)
      .sort((a, b) => b.created_at.localeCompare(a.created_at));
  }

  async resolveApproval(
    approvalId: string,
    userId: string,
    decision: 'approved' | 'rejected'
  ): Promise<ApprovalRequestRecord | null> {
    const existing = await this.getApprovalById(approvalId);
    if (!existing || existing.user_id !== userId) return null;
    if (existing.approval_status !== 'pending') {
      return existing;
    }

    const updates = {
      approval_status: decision,
      approved_at: new Date().toISOString(),
    };

    const sb = getSupabaseAdmin();
    if (sb) {
      const { data, error } = await sb
        .from('approval_requests')
        .update(updates)
        .eq('id', approvalId)
        .eq('user_id', userId)
        .select('*')
        .single();
      this.throwDatabaseError('resolve approval request', error);
      if (!data) throw new Error('Supabase resolve approval request returned no approval row.');
      return data as ApprovalRequestRecord;
    }

    const updated = { ...existing, ...updates };
    this.approvals.set(approvalId, updated);
    return updated;
  }

  async recordOfficialReferral(): Promise<void> {
    this.officialReferralsCount += 1;
  }

  async addAuditLog(input: {
    userId: string | null;
    action: string;
    resourceType: string;
    resourceId?: string | null;
    metadata?: Record<string, unknown>;
  }): Promise<void> {
    const entry: AuditLogRecord = {
      id: uuidv4(),
      user_id: input.userId,
      action: input.action,
      resource_type: input.resourceType,
      resource_id: input.resourceId ?? null,
      metadata: input.metadata ?? {},
      created_at: new Date().toISOString(),
    };
    const sb = getSupabaseAdmin();
    if (sb) {
      const { error } = await sb.from('audit_logs').insert(entry);
      this.throwDatabaseError('save audit log', error);
      return;
    }
    this.auditLogs.push(entry);
  }

  async addFeedback(input: {
    userId: string;
    sessionId?: string | null;
    rating: number;
    helpful: boolean;
    comment?: string;
  }): Promise<ImpactFeedbackRecord> {
    const record: ImpactFeedbackRecord = {
      id: uuidv4(),
      user_id: input.userId,
      session_id: input.sessionId ?? null,
      rating: input.rating,
      helpful: input.helpful,
      comment: input.comment,
      created_at: new Date().toISOString(),
    };
    const sb = getSupabaseAdmin();
    if (sb) {
      const { data, error } = await sb.from('impact_feedback').insert(record).select('*').single();
      this.throwDatabaseError('save impact feedback', error);
      if (!data) throw new Error('Supabase save impact feedback returned no feedback row.');
      return data as ImpactFeedbackRecord;
    }
    this.feedback.push(record);
    return record;
  }

  async getImpactMetrics(userId: string): Promise<{
    measured: {
      usersAssisted: number;
      totalSessions: number;
      successfulSessions: number;
      verifiedResourcesCatalogCount: number;
      userSavedResourcesCount: number;
      officialServiceReferrals: number;
      averageSessionDurationMs: number | null;
      feedbackCount: number;
      averageRating: number | null;
      languageBreakdown: Record<SupportedLanguage, number>;
    };
    pilotTargets: {
      targetUsersAssisted: number;
      targetDistrictsInMP: number;
      targetCompletionRatePercent: number;
      note: string;
    };
    storageMode: 'supabase_postgres' | 'local_fallback';
  }> {
    const userSessions = await this.listSessionsByUser(userId, 100);
    const saved = await this.listSavedResources(userId);
    const sb = getSupabaseAdmin();

    let allSessions = Array.from(this.sessions.values());
    let totalUsers = this.profiles.size;
    let totalCatalog = this.resources.length;
    let allFeedback = this.feedback;

    if (sb) {
      const [sessRes, profRes, resCount, fbRes] = await Promise.all([
        sb.from('agent_sessions').select('status, language, duration_ms'),
        sb.from('profiles').select('id', { count: 'exact', head: true }),
        sb.from('community_resources').select('id', { count: 'exact', head: true }),
        sb.from('impact_feedback').select('rating'),
      ]);
      if (!sessRes.error && sessRes.data) {
        allSessions = sessRes.data as AgentSession[];
      }
      if (!profRes.error && typeof profRes.count === 'number') {
        totalUsers = profRes.count;
      }
      if (!resCount.error && typeof resCount.count === 'number') {
        totalCatalog = resCount.count;
      }
      if (!fbRes.error && fbRes.data) {
        allFeedback = fbRes.data as ImpactFeedbackRecord[];
      }
    }

    const successful = allSessions.filter((s) => s.status === 'completed').length;
    const durations = allSessions
      .map((s) => s.duration_ms)
      .filter((d): d is number => typeof d === 'number' && d >= 0);

    const languageBreakdown: Record<SupportedLanguage, number> = { en: 0, hi: 0, hinglish: 0 };
    for (const s of allSessions) {
      if (s.language === 'en' || s.language === 'hi' || s.language === 'hinglish') {
        languageBreakdown[s.language] += 1;
      }
    }

    const avgDuration =
      durations.length > 0 ? Math.round(durations.reduce((sum, v) => sum + v, 0) / durations.length) : null;

    const avgRating =
      allFeedback.length > 0
        ? Number((allFeedback.reduce((sum, f) => sum + f.rating, 0) / allFeedback.length).toFixed(2))
        : null;

    return {
      measured: {
        usersAssisted: totalUsers,
        totalSessions: allSessions.length,
        successfulSessions: successful,
        verifiedResourcesCatalogCount: totalCatalog,
        userSavedResourcesCount: saved.length + (userSessions.length > 0 ? 0 : 0),
        officialServiceReferrals: this.officialReferralsCount,
        averageSessionDurationMs: avgDuration,
        feedbackCount: allFeedback.length,
        averageRating: avgRating,
        languageBreakdown,
      },
      pilotTargets: {
        targetUsersAssisted: 5000,
        targetDistrictsInMP: 55,
        targetCompletionRatePercent: 85,
        note: 'Pilot targets represent planned Madhya Pradesh deployment goals and are strictly separated from live measured telemetry above.',
      },
      storageMode: this.storageMode,
    };
  }
}

export const dataStore = new DataStore();
