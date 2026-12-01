export type SupportedLanguage = 'en' | 'hi' | 'hinglish';
export type AgentCategory =
  | 'education'
  | 'civic_services'
  | 'farming'
  | 'healthcare'
  | 'accessibility'
  | 'disaster_response'
  | 'general';
export type SessionStatus =
  | 'pending'
  | 'running'
  | 'waiting_for_context'
  | 'waiting_for_approval'
  | 'completed'
  | 'failed'
  | 'rejected';
export type EventStatus = 'pending' | 'running' | 'completed' | 'failed' | 'waiting_for_approval';
export type RiskLevel = 'low' | 'medium' | 'high';
export type ApprovalStatus = 'pending' | 'approved' | 'rejected';

export interface AccessibilityPreferences {
  largeFont: boolean;
  highContrast: boolean;
  simplifiedMode: boolean;
  voiceEnabled: boolean;
  screenReaderHints: boolean;
}

export interface UserProfile {
  id: string;
  email: string;
  password_hash?: string;
  full_name: string;
  preferred_language: SupportedLanguage;
  accessibility_preferences: AccessibilityPreferences;
  created_at: string;
}

export interface AgentSession {
  id: string;
  user_id: string;
  goal: string;
  category: AgentCategory;
  status: SessionStatus;
  language: SupportedLanguage;
  context_json: Record<string, unknown>;
  final_response_json: Record<string, unknown> | null;
  duration_ms?: number | null;
  created_at: string;
}

export interface AgentEvent {
  id: string;
  session_id: string;
  step_number: number;
  task_name: string;
  tool_name: string | null;
  status: EventStatus;
  observation: string;
  error_details?: string | null;
  created_at: string;
}

export interface CommunityResource {
  id: string;
  title: string;
  category: Exclude<AgentCategory, 'general'>;
  description: string;
  state: string;
  district: string;
  language: string;
  official_url: string;
  eligibility_summary: string;
  required_documents: string[];
  verification_status: 'verified' | 'needs_review' | 'sample_record';
  last_verified_at: string;
}

export interface ActionPlanRecord {
  id: string;
  user_id: string;
  session_id: string;
  plan_json: Record<string, unknown>;
  completion_status: 'active' | 'in_progress' | 'completed' | 'archived';
  created_at: string;
}

export interface ApprovalRequestRecord {
  id: string;
  user_id: string;
  session_id: string;
  action_description: string;
  risk_level: RiskLevel;
  approval_status: ApprovalStatus;
  approved_at: string | null;
  created_at: string;
}

export interface SavedResourceRecord {
  id: string;
  user_id: string;
  resource_id: string;
  created_at: string;
}

export interface AuditLogRecord {
  id: string;
  user_id: string | null;
  action: string;
  resource_type: string;
  resource_id: string | null;
  metadata: Record<string, unknown>;
  created_at: string;
}

export interface ImpactFeedbackRecord {
  id: string;
  user_id: string;
  session_id: string | null;
  rating: number;
  helpful: boolean;
  comment?: string;
  created_at: string;
}
