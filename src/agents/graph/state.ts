import { Annotation } from '@langchain/langgraph';
import { AgentCategory, RiskLevel, SupportedLanguage } from '../../types/domain.js';
import { OfficialSearchOutput } from '../tools/officialSearchTool.js';
import { WeatherOutput } from '../tools/weatherTool.js';
import { SupabaseResourcesOutput } from '../tools/supabaseResourcesTool.js';
import { LocationMapOutput } from '../tools/locationMapTool.js';

export interface ExecutionPlanStep {
  step: number;
  title: string;
  description: string;
  status: 'pending' | 'completed';
}

export interface GoalUnderstandingResult {
  extractedGoal: string;
  category: AgentCategory;
  detectedLanguage: SupportedLanguage;
  state: string;
  district: string;
  requirements: string[];
  missingInformation: string[];
  constraints: string[];
  riskLevel: RiskLevel;
  riskReason: string | null;
}

export interface ValidationReport {
  officialSourceCount: number;
  verifiedCatalogCount: number;
  hasConflictingOrPartialData: boolean;
  missingInformation: string[];
  uncertaintyWarnings: string[];
  reliabilitySummary: string;
}

export interface FinalAgentResponse {
  summary: string;
  findings: string[];
  explanation: string;
  actionPlan: ExecutionPlanStep[];
  clarificationQuestions: string[];
  officialLinks: Array<{
    title: string;
    url: string;
    isOfficialDomain: boolean;
    verificationStatus: string;
    requiredDocuments?: string[];
  }>;
  weatherSummary?: WeatherOutput | null;
  nearbyServices?: LocationMapOutput | null;
  uncertaintyWarnings: string[];
  disclaimer: string;
  language: SupportedLanguage;
  usedGemini: boolean;
  requiresApproval: boolean;
  approvalRequestId?: string | null;
}

export const AgentGraphState = Annotation.Root({
  sessionId: Annotation<string>,
  userId: Annotation<string>,
  rawGoal: Annotation<string>,
  requestedCategory: Annotation<AgentCategory | undefined>,
  requestedLanguage: Annotation<SupportedLanguage>,
  simplifiedMode: Annotation<boolean>,
  userContext: Annotation<Record<string, unknown>>,
  approvalDecision: Annotation<'none' | 'pending' | 'approved' | 'rejected'>,
  approvalRequestId: Annotation<string | null>,

  stepCounter: Annotation<number>,
  understanding: Annotation<GoalUnderstandingResult | null>,
  clarificationQuestions: Annotation<string[]>,
  needsContextPause: Annotation<boolean>,
  plan: Annotation<ExecutionPlanStep[]>,
  selectedTools: Annotation<string[]>,

  officialSearchResult: Annotation<OfficialSearchOutput | null>,
  supabaseResourcesResult: Annotation<SupabaseResourcesOutput | null>,
  weatherResult: Annotation<WeatherOutput | null>,
  locationMapResult: Annotation<LocationMapOutput | null>,

  observations: Annotation<string[]>,
  validation: Annotation<ValidationReport | null>,
  decisionOutcome: Annotation<'proceed_to_final' | 'retry_broader_db' | 'await_context' | 'await_approval' | 'safe_abort'>,
  retryAttempted: Annotation<boolean>,
  finalResponse: Annotation<FinalAgentResponse | null>,
});

export type AgentGraphStateType = typeof AgentGraphState.State;
