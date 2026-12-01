import { sseBus } from '../../events/sseBus.js';
import { dataStore } from '../../services/dataStore.js';
import {
  classifyCategoryHeuristic,
  detectLanguageHeuristic,
  generateStructuredJson,
} from '../../services/geminiService.js';
import { AgentCategory, EventStatus, RiskLevel, SupportedLanguage } from '../../types/domain.js';
import {
  buildLanguageInstruction,
  getModuleDisclaimer,
  SAFETY_GUARDRAILS,
} from '../prompts/systemPrompts.js';
import { runLocationMapTool } from '../tools/locationMapTool.js';
import { runOfficialSearchTool } from '../tools/officialSearchTool.js';
import { runSupabaseResourcesTool } from '../tools/supabaseResourcesTool.js';
import { runWeatherTool } from '../tools/weatherTool.js';
import {
  AgentGraphStateType,
  ExecutionPlanStep,
  FinalAgentResponse,
  GoalUnderstandingResult,
  ValidationReport,
} from '../graph/state.js';

const MP_DISTRICTS = [
  'bhopal',
  'indore',
  'jabalpur',
  'gwalior',
  'ujjain',
  'sagar',
  'rewa',
  'satna',
  'sehore',
  'vidisha',
  'dewas',
  'ratlam',
  'chhindwara',
  'katni',
  'betul',
  'morena',
  'shivpuri',
  'damoh',
  'khargone',
  'neemuch',
];

async function emitStepEvent(params: {
  sessionId: string;
  stepNumber: number;
  taskName: string;
  toolName?: string | null;
  status: EventStatus;
  observation: string;
  errorDetails?: string | null;
}) {
  const event = sseBus.publish(params);
  await dataStore.saveEvent(event);
}

function extractLocationFromText(text: string, context: Record<string, unknown>): { state: string; district: string } {
  const ctxDistrict = typeof context.district === 'string' && context.district.trim() ? context.district.trim() : null;
  const ctxState = typeof context.state === 'string' && context.state.trim() ? context.state.trim() : null;

  const lower = text.toLowerCase();
  const matchedDistrict = MP_DISTRICTS.find((d) => lower.includes(d));
  const district = ctxDistrict ?? (matchedDistrict ? matchedDistrict[0].toUpperCase() + matchedDistrict.slice(1) : 'Bhopal');

  const state =
    ctxState ??
    (lower.includes('madhya pradesh') || lower.includes('mp') || Boolean(matchedDistrict)
      ? 'Madhya Pradesh'
      : 'Madhya Pradesh');

  return { state, district };
}

function assessRiskLevel(goal: string): { riskLevel: RiskLevel; riskReason: string | null } {
  const lower = goal.toLowerCase();
  const highRiskPattern =
    /(submit\s+(?:[a-z]+\s+){0,3}application|on\s+my\s+behalf|send\s+(?:[a-z]+\s+){0,3}(personal|aadhaar|bank|details|form)|auto[-\s]?submit|file\s+officially\s+now|send\s+email\s+to\s+officer)/i;
  if (highRiskPattern.test(lower)) {
    return {
      riskLevel: 'high',
      riskReason:
        'Request asks to submit an external application or share personal citizen information with an external party. Explicit human approval is required before preparing or authorizing any external handoff.',
    };
  }
  if (/(draft|prepare\s+form|fill\s+template|complaint\s+letter)/i.test(lower)) {
    return {
      riskLevel: 'medium',
      riskReason: 'Drafting a form or official letter template for citizen review.',
    };
  }
  return { riskLevel: 'low', riskReason: null };
}

// NODE 1: GOAL UNDERSTANDING
export async function goalUnderstandingNode(state: AgentGraphStateType): Promise<Partial<AgentGraphStateType>> {
  const stepNumber = state.stepCounter + 1;
  await emitStepEvent({
    sessionId: state.sessionId,
    stepNumber,
    taskName: 'USER GOAL RECEIVED & UNDERSTANDING REQUEST',
    status: 'running',
    observation: `Analyzing citizen request (${state.rawGoal.length} chars)...`,
  });

  const fallbackLang = detectLanguageHeuristic(state.rawGoal, state.requestedLanguage);
  const fallbackCategory = classifyCategoryHeuristic(state.rawGoal, state.requestedCategory);
  const { state: locState, district } = extractLocationFromText(state.rawGoal, state.userContext);
  const risk = assessRiskLevel(state.rawGoal);

  const fallbackUnderstanding = (): GoalUnderstandingResult => {
    const missing: string[] = [];
    if (fallbackCategory === 'education') {
      if (!state.userContext.educationLevel && !/(10th|12th|class|college|b\.?tech|ba|bsc|bcom|ug|pg|diploma|iti)/i.test(state.rawGoal)) {
        missing.push('Current education level (e.g., Class 10/12, Undergraduate, Diploma)');
      }
      if (!state.userContext.courseStream && !/(engineering|medical|arts|science|commerce|iti|polytechnic)/i.test(state.rawGoal)) {
        missing.push('Course or stream');
      }
    }
    if (!state.userContext.district && !MP_DISTRICTS.some((d) => state.rawGoal.toLowerCase().includes(d))) {
      missing.push('Specific district in Madhya Pradesh (optional for state-wide schemes)');
    }

    return {
      extractedGoal: state.rawGoal,
      category: fallbackCategory,
      detectedLanguage: state.requestedLanguage || fallbackLang,
      state: locState,
      district,
      requirements: [
        `Category: ${fallbackCategory}`,
        `Target region: ${district}, ${locState}`,
        'Prioritize official government portals and document checklists',
      ],
      missingInformation: missing,
      constraints: [
        'Do not claim application submission without authorized integration',
        'Do not request sensitive secrets or Aadhaar numbers',
      ],
      riskLevel: risk.riskLevel,
      riskReason: risk.riskReason,
    };
  };

  const prompt = `
You are the Goal Understanding module of JANSAHAYAK AI for citizens in India (initial focus: Madhya Pradesh).
Analyze the user goal and context. Do NOT request sensitive information like passwords, OTPs, or full Aadhaar numbers.
User Goal: "${state.rawGoal}"
User Context JSON: ${JSON.stringify(state.userContext)}
Explicit Category: ${state.requestedCategory ?? 'auto'}
Preferred Language: ${state.requestedLanguage}

Return strictly valid JSON matching:
{
  "extractedGoal": string,
  "category": "education" | "civic_services" | "farming" | "healthcare" | "accessibility" | "disaster_response",
  "detectedLanguage": "en" | "hi" | "hinglish",
  "state": string,
  "district": string,
  "requirements": string[],
  "missingInformation": string[],
  "constraints": string[],
  "riskLevel": "low" | "medium" | "high",
  "riskReason": string | null
}`;

  const { data: understanding } = await generateStructuredJson<GoalUnderstandingResult>(
    prompt,
    fallbackUnderstanding
  );

  // Enforce deterministic risk safety override so high-risk intents are never downgraded by LLM
  if (risk.riskLevel === 'high') {
    understanding.riskLevel = 'high';
    understanding.riskReason = risk.riskReason;
  }
  if (state.requestedCategory && state.requestedCategory !== 'general') {
    understanding.category = state.requestedCategory;
  }
  if (state.requestedLanguage) {
    understanding.detectedLanguage = state.requestedLanguage;
  }

  await dataStore.updateSession(state.sessionId, {
    category: understanding.category,
  });

  await emitStepEvent({
    sessionId: state.sessionId,
    stepNumber,
    taskName: 'UNDERSTANDING REQUEST',
    status: 'completed',
    observation: `Goal classified as "${understanding.category}" for ${understanding.district}, ${understanding.state} (Risk: ${understanding.riskLevel.toUpperCase()}).`,
  });

  return {
    stepCounter: stepNumber,
    understanding,
  };
}

// NODE 2: CONTEXT COLLECTION
export async function contextCollectionNode(state: AgentGraphStateType): Promise<Partial<AgentGraphStateType>> {
  const stepNumber = state.stepCounter + 1;
  const u = state.understanding!;
  const questions: string[] = [];

  if (u.category === 'education') {
    if (!state.userContext.educationLevel && u.missingInformation.some((m) => m.toLowerCase().includes('education'))) {
      questions.push(
        u.detectedLanguage === 'hi'
          ? 'आपकी वर्तमान कक्षा या शैक्षणिक स्तर क्या है (जैसे कक्षा 10, 12, स्नातक, डिप्लोमा)?'
          : u.detectedLanguage === 'hinglish'
            ? 'Aap abhi kaunsi class ya course level mein hain (jaise 10th, 12th, UG, Diploma)?'
            : 'What is your current education level (e.g., Class 10, Class 12, Undergraduate, Diploma)?'
      );
    }
    if (!state.userContext.district) {
      questions.push(
        u.detectedLanguage === 'hi'
          ? 'आप मध्य प्रदेश के किस जिले से हैं?'
          : u.detectedLanguage === 'hinglish'
            ? 'Aap Madhya Pradesh ke kis district (jile) se hain?'
            : 'Which district in Madhya Pradesh are you located in?'
      );
    }
  } else if (u.category === 'civic_services' && !state.userContext.district) {
    questions.push(
      u.detectedLanguage === 'hi'
        ? 'निकटतम लोक सेवा केंद्र और जिला-स्तरीय सेवा खोजने के लिए अपना जिला बताएं।'
        : u.detectedLanguage === 'hinglish'
          ? 'Nearest Lok Sewa Kendra aur district services ke liye apna district batayein.'
          : 'Please share your district to locate nearby Lok Sewa Kendras and district services.'
    );
  }

  // Only pause for context if user gave an ultra-short/ambiguous goal AND hasn't provided context yet
  const wordCount = state.rawGoal.trim().split(/\s+/).length;
  const hasContext = Object.keys(state.userContext).length > 0;
  const needsContextPause = wordCount < 4 && !hasContext && questions.length > 0;

  await emitStepEvent({
    sessionId: state.sessionId,
    stepNumber,
    taskName: 'COLLECTING CONTEXT',
    status: 'completed',
    observation: needsContextPause
      ? `Need clarification before full execution (${questions.length} non-sensitive questions prepared).`
      : `Proceeding with available context (${u.district}, ${u.state}); prepared ${questions.length} optional refinement question(s).`,
  });

  return {
    stepCounter: stepNumber,
    clarificationQuestions: questions,
    needsContextPause,
  };
}

// NODE 3: PLANNING
export async function planningNode(state: AgentGraphStateType): Promise<Partial<AgentGraphStateType>> {
  const stepNumber = state.stepCounter + 1;
  const u = state.understanding!;

  await emitStepEvent({
    sessionId: state.sessionId,
    stepNumber,
    taskName: 'CREATING ACTION PLAN',
    status: 'running',
    observation: `Drafting structured execution steps for ${u.category}...`,
  });

  const fallbackPlan = (): ExecutionPlanStep[] => {
    if (u.category === 'education') {
      return [
        { step: 1, title: 'Clarify student education level & district', description: `Confirm ${u.district}, ${u.state} eligibility profile.`, status: 'completed' },
        { step: 2, title: 'Search official scholarship portals', description: 'Query MP Scholarship Portal 2.0, NSP, and MMVY.', status: 'pending' },
        { step: 3, title: 'Query verified community resource database', description: 'Retrieve structured eligibility & document checklists.', status: 'pending' },
        { step: 4, title: 'Locate nearby schools/colleges/support centers', description: 'Query OpenStreetMap public facilities if relevant.', status: 'pending' },
        { step: 5, title: 'Compare criteria & compile personalized steps', description: 'Produce clear checklist without guaranteeing approval.', status: 'pending' },
      ];
    }
    return [
      { step: 1, title: 'Identify civic/community service need', description: `Scope request to ${u.category} in ${u.district}, ${u.state}.`, status: 'completed' },
      { step: 2, title: 'Search official government portals', description: 'Prioritize myScheme, India.gov.in, UMANG, and MP e-District.', status: 'pending' },
      { step: 3, title: 'Query verified resource catalog', description: 'Retrieve required documents and official links.', status: 'pending' },
      { step: 4, title: 'Verify external context (weather/location)', description: 'Check live conditions or nearby public offices as needed.', status: 'pending' },
      { step: 5, title: 'Synthesize actionable citizen guidance', description: 'Deliver step-by-step instructions with disclaimers.', status: 'pending' },
    ];
  };

  const { data: plan } = await generateStructuredJson<ExecutionPlanStep[]>(
    `Create a 5-step execution plan for JANSAHAYAK AI. Goal: "${u.extractedGoal}", Category: "${u.category}", Region: "${u.district}, ${u.state}". Return a JSON array of objects with { "step": number, "title": string, "description": string, "status": "pending" | "completed" }.`,
    fallbackPlan
  );

  await emitStepEvent({
    sessionId: state.sessionId,
    stepNumber,
    taskName: 'CREATING ACTION PLAN',
    status: 'completed',
    observation: `Generated ${plan.length}-step execution plan.`,
  });

  return {
    stepCounter: stepNumber,
    plan,
  };
}

// NODE 4: TOOL SELECTION
export async function toolSelectionNode(state: AgentGraphStateType): Promise<Partial<AgentGraphStateType>> {
  const stepNumber = state.stepCounter + 1;
  const u = state.understanding!;
  const selected = new Set<string>(['official_information_search', 'supabase_resource_database']);

  const g = state.rawGoal.toLowerCase();
  if (
    u.category === 'farming' ||
    u.category === 'disaster_response' ||
    /(weather|rain|monsoon|temperature|forecast|flood|heat)/.test(g)
  ) {
    selected.add('open_meteo_weather');
  }

  if (
    u.category === 'healthcare' ||
    u.category === 'civic_services' ||
    u.category === 'education' ||
    u.category === 'disaster_response' ||
    /(near|nearby|center|kendra|hospital|college|school|map|location)/.test(g)
  ) {
    selected.add('openstreetmap_location_services');
  }

  const tools = Array.from(selected);

  await emitStepEvent({
    sessionId: state.sessionId,
    stepNumber,
    taskName: 'SELECTING TOOLS',
    status: 'completed',
    observation: `Selected ${tools.length} backend tools: ${tools.join(', ')}.`,
  });

  return {
    stepCounter: stepNumber,
    selectedTools: tools,
  };
}

// NODE 5: TOOL EXECUTION
export async function toolExecutionNode(state: AgentGraphStateType): Promise<Partial<AgentGraphStateType>> {
  let stepNumber = state.stepCounter;
  const u = state.understanding!;
  const tools = state.selectedTools;

  let officialSearchResult = state.officialSearchResult;
  let supabaseResourcesResult = state.supabaseResourcesResult;
  let weatherResult = state.weatherResult;
  let locationMapResult = state.locationMapResult;

  if (tools.includes('official_information_search')) {
    stepNumber += 1;
    await emitStepEvent({
      sessionId: state.sessionId,
      stepNumber,
      taskName: 'CALLING OFFICIAL SEARCH TOOL',
      toolName: 'official_information_search',
      status: 'running',
      observation: `Searching official portals for "${u.extractedGoal.slice(0, 70)}"...`,
    });

    officialSearchResult = await runOfficialSearchTool({
      query: u.extractedGoal,
      category: u.category,
      state: u.state,
    });

    await emitStepEvent({
      sessionId: state.sessionId,
      stepNumber,
      taskName: 'CALLING OFFICIAL SEARCH TOOL',
      toolName: 'official_information_search',
      status: officialSearchResult.status === 'failed' ? 'failed' : 'completed',
      observation: `Retrieved ${officialSearchResult.results.length} source(s) (${officialSearchResult.sourceMetadata.officialDomainCount} official domains).`,
      errorDetails: officialSearchResult.error,
    });
  }

  if (tools.includes('supabase_resource_database')) {
    stepNumber += 1;
    await emitStepEvent({
      sessionId: state.sessionId,
      stepNumber,
      taskName: 'QUERYING SUPABASE DATABASE',
      toolName: 'supabase_resource_database',
      status: 'running',
      observation: `Querying community_resources for category=${u.category}, state=${u.state}...`,
    });

    supabaseResourcesResult = await runSupabaseResourcesTool({
      category: u.category,
      state: u.state,
      district: u.district,
      keywords: u.extractedGoal,
    });

    await emitStepEvent({
      sessionId: state.sessionId,
      stepNumber,
      taskName: 'QUERYING SUPABASE DATABASE',
      toolName: 'supabase_resource_database',
      status: supabaseResourcesResult.status === 'failed' ? 'failed' : 'completed',
      observation: `Found ${supabaseResourcesResult.totalFound} matching record(s) via ${supabaseResourcesResult.sourceMetadata.store}.`,
      errorDetails: supabaseResourcesResult.error,
    });
  }

  if (tools.includes('open_meteo_weather')) {
    stepNumber += 1;
    await emitStepEvent({
      sessionId: state.sessionId,
      stepNumber,
      taskName: 'FETCHING OPEN-METEO WEATHER',
      toolName: 'open_meteo_weather',
      status: 'running',
      observation: `Fetching live weather & forecast for ${u.district}, ${u.state}...`,
    });

    weatherResult = await runWeatherTool({ location: u.district });

    await emitStepEvent({
      sessionId: state.sessionId,
      stepNumber,
      taskName: 'FETCHING OPEN-METEO WEATHER',
      toolName: 'open_meteo_weather',
      status: weatherResult.status === 'failed' ? 'failed' : 'completed',
      observation:
        weatherResult.status === 'success' && weatherResult.current
          ? `${weatherResult.locationName}: ${weatherResult.current.temperatureC}°C, ${weatherResult.current.condition}.`
          : `Weather lookup failed for ${u.district}.`,
      errorDetails: weatherResult.error,
    });
  }

  if (tools.includes('openstreetmap_location_services')) {
    stepNumber += 1;
    await emitStepEvent({
      sessionId: state.sessionId,
      stepNumber,
      taskName: 'QUERYING OPENSTREETMAP SERVICES',
      toolName: 'openstreetmap_location_services',
      status: 'running',
      observation: `Looking up public ${u.category} facilities near ${u.district}, ${u.state}...`,
    });

    const facilityType =
      u.category === 'education' ||
      u.category === 'civic_services' ||
      u.category === 'healthcare' ||
      u.category === 'disaster_response'
        ? u.category
        : 'all';

    locationMapResult = await runLocationMapTool({
      location: `${u.district}, ${u.state}`,
      facilityType,
    });

    await emitStepEvent({
      sessionId: state.sessionId,
      stepNumber,
      taskName: 'QUERYING OPENSTREETMAP SERVICES',
      toolName: 'openstreetmap_location_services',
      status: locationMapResult.status === 'failed' ? 'failed' : 'completed',
      observation:
        locationMapResult.center !== null
          ? `Geocoded ${u.district}; located ${locationMapResult.facilities.length} nearby public facility node(s).`
          : `OpenStreetMap lookup unavailable for ${u.district}.`,
      errorDetails: locationMapResult.error,
    });
  }

  return {
    stepCounter: stepNumber,
    officialSearchResult,
    supabaseResourcesResult,
    weatherResult,
    locationMapResult,
  };
}

// NODE 6: OBSERVATION
export async function observationNode(state: AgentGraphStateType): Promise<Partial<AgentGraphStateType>> {
  const stepNumber = state.stepCounter + 1;
  const observations: string[] = [];

  if (state.officialSearchResult) {
    observations.push(
      `Official Search (${state.officialSearchResult.status}): ${state.officialSearchResult.results.length} total links, ${state.officialSearchResult.sourceMetadata.officialDomainCount} official (.gov.in/.nic.in) portals.`
    );
  }
  if (state.supabaseResourcesResult) {
    observations.push(
      `Resource DB (${state.supabaseResourcesResult.sourceMetadata.store}): ${state.supabaseResourcesResult.totalFound} matching schemes/portals.`
    );
  }
  if (state.weatherResult) {
    observations.push(
      state.weatherResult.current
        ? `Weather (${state.weatherResult.locationName}): ${state.weatherResult.current.temperatureC}°C, ${state.weatherResult.current.condition}, Precipitation ${state.weatherResult.current.precipitationMm}mm.`
        : `Weather lookup failed: ${state.weatherResult.error}`
    );
  }
  if (state.locationMapResult) {
    observations.push(
      state.locationMapResult.center
        ? `Map Services: ${state.locationMapResult.facilities.length} public facilities found near ${state.locationMapResult.center.displayName}.`
        : `Map lookup failed: ${state.locationMapResult.error}`
    );
  }

  await emitStepEvent({
    sessionId: state.sessionId,
    stepNumber,
    taskName: 'ANALYZING INFORMATION',
    status: 'completed',
    observation: observations.join(' | '),
  });

  return {
    stepCounter: stepNumber,
    observations,
  };
}

// NODE 7: VALIDATION
export async function validationNode(state: AgentGraphStateType): Promise<Partial<AgentGraphStateType>> {
  const stepNumber = state.stepCounter + 1;
  const u = state.understanding!;
  const uncertaintyWarnings: string[] = [];

  const officialCount = state.officialSearchResult?.sourceMetadata.officialDomainCount ?? 0;
  const dbCount = state.supabaseResourcesResult?.totalFound ?? 0;

  if (state.officialSearchResult?.sourceMetadata.warning) {
    uncertaintyWarnings.push(state.officialSearchResult.sourceMetadata.warning);
  }
  if (state.supabaseResourcesResult?.sourceMetadata.note) {
    uncertaintyWarnings.push(state.supabaseResourcesResult.sourceMetadata.note);
  }
  if (state.supabaseResourcesResult?.resources.some((r) => r.verification_status === 'sample_record')) {
    uncertaintyWarnings.push(
      'Catalog entries labeled [SAMPLE RECORD] are reference records; verify current deadlines and income ceilings directly on the official portal.'
    );
  }
  if (state.weatherResult?.status === 'failed') {
    uncertaintyWarnings.push(`Live weather unavailable: ${state.weatherResult.error}`);
  }
  if (state.locationMapResult?.sourceMetadata.warning) {
    uncertaintyWarnings.push(state.locationMapResult.sourceMetadata.warning);
  }
  if (u.missingInformation.length > 0) {
    uncertaintyWarnings.push(
      `Missing user profile details (${u.missingInformation.join('; ')}), so eligibility guidance is broad rather than exact.`
    );
  }

  const report: ValidationReport = {
    officialSourceCount: officialCount,
    verifiedCatalogCount: dbCount,
    hasConflictingOrPartialData: uncertaintyWarnings.length > 0,
    missingInformation: u.missingInformation,
    uncertaintyWarnings,
    reliabilitySummary:
      officialCount > 0 || dbCount > 0
        ? `Validated ${officialCount} official government domain link(s) and ${dbCount} catalog resource(s).`
        : 'Limited direct matches found; fallback guidance and general national portals will be provided.',
  };

  await emitStepEvent({
    sessionId: state.sessionId,
    stepNumber,
    taskName: 'VERIFYING SOURCES',
    status: 'completed',
    observation: report.reliabilitySummary,
  });

  return {
    stepCounter: stepNumber,
    validation: report,
  };
}

// NODE 8: DECISION
export async function decisionNode(state: AgentGraphStateType): Promise<Partial<AgentGraphStateType>> {
  let stepNumber = state.stepCounter + 1;
  const u = state.understanding!;

  // 1. Context pause check comes before tool retries
  if (state.needsContextPause) {
    await dataStore.updateSession(state.sessionId, { status: 'waiting_for_context' });
    await emitStepEvent({
      sessionId: state.sessionId,
      stepNumber,
      taskName: 'WAITING FOR CLARIFICATION',
      status: 'waiting_for_approval',
      observation: 'More context requested from user to tailor exact scheme eligibility.',
    });
    return {
      stepCounter: stepNumber,
      decisionOutcome: 'await_context',
    };
  }

  // 2. If database yielded 0 results because keyword filter was too narrow and we haven't retried yet
  let broaderResult = state.supabaseResourcesResult;
  let retryAttempted = state.retryAttempted;
  if ((broaderResult?.totalFound ?? 0) === 0 && !retryAttempted) {
    broaderResult = await runSupabaseResourcesTool({
      category: u.category,
      state: u.state,
    });
    retryAttempted = true;
    await emitStepEvent({
      sessionId: state.sessionId,
      stepNumber,
      taskName: 'DECISION: RETRYING BROADER SEARCH',
      toolName: 'supabase_resource_database',
      status: 'completed',
      observation: `Broadened catalog search by category (${u.category}) and found ${broaderResult.totalFound} fallback resource(s).`,
    });
    stepNumber += 1;
  }

  // 3. Human Approval Gate for HIGH RISK requests
  if (u.riskLevel === 'high') {
    if (state.approvalDecision === 'rejected') {
      await dataStore.updateSession(state.sessionId, { status: 'rejected' });
      await emitStepEvent({
        sessionId: state.sessionId,
        stepNumber,
        taskName: 'HUMAN APPROVAL REJECTED',
        status: 'failed',
        observation: 'User rejected high-risk action. Safe read-only guidance only.',
      });
      return {
        stepCounter: stepNumber,
        supabaseResourcesResult: broaderResult,
        retryAttempted,
        decisionOutcome: 'safe_abort',
      };
    }

    if (state.approvalDecision !== 'approved') {
      const approval = await dataStore.createApprovalRequest({
        userId: state.userId,
        sessionId: state.sessionId,
        actionDescription:
          u.riskReason ?? `Authorize preparation/external handoff for goal: "${u.extractedGoal}"`,
        riskLevel: 'high',
      });

      await dataStore.updateSession(state.sessionId, { status: 'waiting_for_approval' });
      await emitStepEvent({
        sessionId: state.sessionId,
        stepNumber,
        taskName: 'AWAITING HUMAN APPROVAL',
        status: 'waiting_for_approval',
        observation: `High-risk action paused for backend-verified user approval (Request ID: ${approval.id}).`,
      });

      return {
        stepCounter: stepNumber,
        supabaseResourcesResult: broaderResult,
        retryAttempted,
        approvalRequestId: approval.id,
        approvalDecision: 'pending',
        decisionOutcome: 'await_approval',
      };
    }
  }

  await emitStepEvent({
    sessionId: state.sessionId,
    stepNumber,
    taskName: 'DECISION CONFIRMED',
    status: 'completed',
    observation: 'Sources validated; proceeding to personalized response generation.',
  });

  return {
    stepCounter: stepNumber,
    supabaseResourcesResult: broaderResult,
    retryAttempted,
    decisionOutcome: 'proceed_to_final',
  };
}

// NODE 9: FINAL RESPONSE
export async function finalResponseNode(state: AgentGraphStateType): Promise<Partial<AgentGraphStateType>> {
  const stepNumber = state.stepCounter + 1;
  const u = state.understanding!;
  const lang: SupportedLanguage = u.detectedLanguage || state.requestedLanguage || 'en';

  await emitStepEvent({
    sessionId: state.sessionId,
    stepNumber,
    taskName: 'GENERATING PERSONALIZED PLAN',
    status: 'running',
    observation: `Synthesizing personalized response in "${lang}"...`,
  });

  // Merge official links from Search Tool + Supabase Resource Database (never translate URLs!)
  const linkMap = new Map<
    string,
    {
      title: string;
      url: string;
      isOfficialDomain: boolean;
      verificationStatus: string;
      requiredDocuments?: string[];
    }
  >();

  for (const r of state.supabaseResourcesResult?.resources ?? []) {
    linkMap.set(r.official_url, {
      title: r.title,
      url: r.official_url,
      isOfficialDomain: /\.(gov|nic|ac|edu)\.in/i.test(r.official_url),
      verificationStatus: r.verification_status,
      requiredDocuments: r.required_documents,
    });
  }
  for (const r of state.officialSearchResult?.results ?? []) {
    if (!linkMap.has(r.url)) {
      linkMap.set(r.url, {
        title: r.title,
        url: r.url,
        isOfficialDomain: r.isOfficialDomain,
        verificationStatus: r.httpStatus ? `http_${r.httpStatus}` : 'unverified_reachability',
      });
    }
  }

  const officialLinks = Array.from(linkMap.values());
  for (let i = 0; i < officialLinks.length; i++) {
    await dataStore.recordOfficialReferral();
  }

  const warnings = [...(state.validation?.uncertaintyWarnings ?? [])];
  const disclaimer = getModuleDisclaimer(u.category, lang);

  // If paused for clarification or approval or rejected, return structured state summary cleanly
  if (state.decisionOutcome === 'await_context') {
    const response: FinalAgentResponse = {
      summary:
        lang === 'hi'
          ? 'सटीक योजना और पात्रता बताने के लिए कृपया कुछ जानकारी साझा करें।'
          : lang === 'hinglish'
            ? 'Exact scheme aur eligibility batane ke liye kripya niche diye gaye sawalon ka jawab dein.'
            : 'Please share a few non-sensitive details so I can match exact schemes and eligibility.',
      findings: ['Waiting for user context before executing full scheme matching.'],
      explanation: state.clarificationQuestions.join(' '),
      actionPlan: state.plan,
      clarificationQuestions: state.clarificationQuestions,
      officialLinks,
      weatherSummary: state.weatherResult ?? null,
      nearbyServices: state.locationMapResult ?? null,
      uncertaintyWarnings: warnings,
      disclaimer,
      language: lang,
      usedGemini: false,
      requiresApproval: false,
      approvalRequestId: null,
    };

    await dataStore.updateSession(state.sessionId, {
      status: 'waiting_for_context',
      final_response_json: response as unknown as Record<string, unknown>,
    });

    await emitStepEvent({
      sessionId: state.sessionId,
      stepNumber,
      taskName: 'WAITING FOR USER CONTEXT',
      status: 'completed',
      observation: 'Clarification prompt delivered to user.',
    });

    return { stepCounter: stepNumber, finalResponse: response };
  }

  if (state.decisionOutcome === 'await_approval') {
    const response: FinalAgentResponse = {
      summary:
        lang === 'hi'
          ? 'यह कार्य उच्च जोखिम वाला है (आवेदन/बाहरी कार्रवाई)। आगे बढ़ने से पहले आपकी स्पष्ट स्वीकृति आवश्यक है।'
          : lang === 'hinglish'
            ? 'Yeh action HIGH RISK category mein hai (application/external submission). Aage badhne se pehle aapki explicit approval zaroori hai.'
            : 'Human approval required: This request involves an external or high-risk action. Please review and approve or reject in the approval gate.',
      findings: officialLinks.map((l) => `Verified Portal: ${l.title} (${l.url})`),
      explanation:
        u.riskReason ??
        'JANSAHAYAK AI requires explicit backend-verified approval before preparing high-risk external actions, and never submits government applications without an authorized integration.',
      actionPlan: state.plan,
      clarificationQuestions: state.clarificationQuestions,
      officialLinks,
      weatherSummary: state.weatherResult ?? null,
      nearbyServices: state.locationMapResult ?? null,
      uncertaintyWarnings: warnings,
      disclaimer,
      language: lang,
      usedGemini: false,
      requiresApproval: true,
      approvalRequestId: state.approvalRequestId,
    };

    await dataStore.updateSession(state.sessionId, {
      status: 'waiting_for_approval',
      final_response_json: response as unknown as Record<string, unknown>,
    });

    return { stepCounter: stepNumber, finalResponse: response };
  }

  if (state.decisionOutcome === 'safe_abort') {
    const response: FinalAgentResponse = {
      summary: 'High-risk action was rejected by the user. No external submission or data sharing occurred.',
      findings: ['User declined approval request. Read-only official guidance remains available below.'],
      explanation: 'You can still review the official portals and required documents manually.',
      actionPlan: state.plan,
      clarificationQuestions: [],
      officialLinks,
      weatherSummary: state.weatherResult ?? null,
      nearbyServices: state.locationMapResult ?? null,
      uncertaintyWarnings: warnings,
      disclaimer,
      language: lang,
      usedGemini: false,
      requiresApproval: false,
      approvalRequestId: state.approvalRequestId,
    };
    await dataStore.updateSession(state.sessionId, {
      status: 'rejected',
      final_response_json: response as unknown as Record<string, unknown>,
    });
    return { stepCounter: stepNumber, finalResponse: response };
  }

  const completedPlan: ExecutionPlanStep[] = state.plan.map((s) => ({ ...s, status: 'completed' }));

  const fallbackFinal = (): { summary: string; findings: string[]; explanation: string } => {
    const topTitles = officialLinks.slice(0, 3).map((l) => l.title);
    const docs = Array.from(
      new Set(officialLinks.flatMap((l) => l.requiredDocuments ?? []))
    ).slice(0, 7);

    if (lang === 'hi') {
      return {
        summary: `${u.district}, ${u.state} के लिए ${u.category} सहायता योजना तैयार है। प्रमुख आधिकारिक स्रोत: ${topTitles.join(', ') || 'आधिकारिक पोर्टल'}।`,
        findings: [
          ...officialLinks.slice(0, 4).map((l) => `${l.title} — ${l.url}`),
          ...(docs.length ? [`आवश्यक दस्तावेज़ चेकलिस्ट: ${docs.join(', ')}`] : []),
          ...(state.weatherResult?.current
            ? [`मौसम (${state.weatherResult.locationName}): ${state.weatherResult.current.temperatureC}°C, ${state.weatherResult.current.condition}`]
            : []),
        ],
        explanation:
          'कृपया नीचे दिए गए आधिकारिक पोर्टल लिंक पर जाकर अपनी पात्रता और अंतिम तिथि की पुष्टि करें। दस्तावेज़ पहले से तैयार रखने से लोक सेवा केंद्र या ऑनलाइन आवेदन में आसानी होगी।',
      };
    }

    if (lang === 'hinglish') {
      return {
        summary: `${u.district}, ${u.state} ke liye aapki ${u.category} guidance tayyar hai. Top official portals: ${topTitles.join(', ') || 'Verified Portals'}.`,
        findings: [
          ...officialLinks.slice(0, 4).map((l) => `${l.title} — ${l.url}`),
          ...(docs.length ? [`Required documents checklist: ${docs.join(', ')}`] : []),
          ...(state.weatherResult?.current
            ? [`Live Weather (${state.weatherResult.locationName}): ${state.weatherResult.current.temperatureC}°C, ${state.weatherResult.current.condition}`]
            : []),
        ],
        explanation:
          'Kripya official government portal par jaakar apni eligibility aur deadline verify karein. Documents pehle se ready rakhne se Lok Sewa Kendra ya online portal par apply karna aasaan ho jayega.',
      };
    }

    return {
      summary: `Personalized ${u.category.replace('_', ' ')} guidance prepared for ${u.district}, ${u.state} with ${officialLinks.length} verified reference link(s).`,
      findings: [
        ...officialLinks.slice(0, 4).map((l) => `${l.title} — ${l.url}`),
        ...(docs.length ? [`Common required documents: ${docs.join(', ')}`] : []),
        ...(state.weatherResult?.current
          ? [`Current Weather (${state.weatherResult.locationName}): ${state.weatherResult.current.temperatureC}°C, ${state.weatherResult.current.condition}`]
          : []),
        ...(state.locationMapResult?.facilities.length
          ? [`Located ${state.locationMapResult.facilities.length} nearby public facility option(s) via OpenStreetMap.`]
          : []),
      ],
      explanation:
        'Review the matched official portals and document checklist below. Compare your academic/income/domicile criteria on the official website before starting your application.',
    };
  };

  const geminiPrompt = `
${SAFETY_GUARDRAILS}
${buildLanguageInstruction(lang, state.simplifiedMode)}

Synthesize a personalized response for this citizen goal:
Goal: "${u.extractedGoal}"
Category: "${u.category}"
Location: "${u.district}, ${u.state}"
User Context: ${JSON.stringify(state.userContext)}
Tool Observations: ${JSON.stringify(state.observations)}
Official Links & Docs: ${JSON.stringify(officialLinks)}
Weather Data: ${JSON.stringify(state.weatherResult)}
Nearby Public Facilities: ${JSON.stringify(state.locationMapResult?.facilities ?? [])}
Validation Warnings: ${JSON.stringify(warnings)}

Return strictly valid JSON:
{
  "summary": string,
  "findings": string[],
  "explanation": string
}`;

  const { data: synth, usedGemini, warning: geminiWarning } = await generateStructuredJson<{
    summary: string;
    findings: string[];
    explanation: string;
  }>(geminiPrompt, fallbackFinal);

  if (geminiWarning) {
    warnings.push(geminiWarning);
  }

  const finalResponse: FinalAgentResponse = {
    summary: synth.summary,
    findings: synth.findings,
    explanation: synth.explanation,
    actionPlan: completedPlan,
    clarificationQuestions: state.clarificationQuestions,
    officialLinks,
    weatherSummary: state.weatherResult ?? null,
    nearbyServices: state.locationMapResult ?? null,
    uncertaintyWarnings: Array.from(new Set(warnings)),
    disclaimer,
    language: lang,
    usedGemini,
    requiresApproval: false,
    approvalRequestId: state.approvalRequestId,
  };

  await dataStore.saveActionPlan({
    userId: state.userId,
    sessionId: state.sessionId,
    planJson: {
      steps: completedPlan,
      officialLinks,
      summary: finalResponse.summary,
    },
  });

  await dataStore.updateSession(state.sessionId, {
    status: 'completed',
    final_response_json: finalResponse as unknown as Record<string, unknown>,
  });

  await emitStepEvent({
    sessionId: state.sessionId,
    stepNumber,
    taskName: 'GENERATING PERSONALIZED PLAN',
    status: 'completed',
    observation: `Completed personalized guidance with ${officialLinks.length} official link(s).`,
  });

  return {
    stepCounter: stepNumber,
    plan: completedPlan,
    finalResponse,
  };
}
