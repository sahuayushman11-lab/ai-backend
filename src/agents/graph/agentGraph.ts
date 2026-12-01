import { END, START, StateGraph } from '@langchain/langgraph';
import { AgentGraphState, AgentGraphStateType } from './state.js';
import {
  contextCollectionNode,
  decisionNode,
  finalResponseNode,
  goalUnderstandingNode,
  observationNode,
  planningNode,
  toolExecutionNode,
  toolSelectionNode,
  validationNode,
} from '../nodes/workflowNodes.js';
import { AgentCategory, SupportedLanguage } from '../../types/domain.js';

function routeAfterContext(state: AgentGraphStateType): string {
  return state.needsContextPause ? 'node_decision' : 'node_planning';
}

export function buildJanSahayakGraph() {
  const workflow = new StateGraph(AgentGraphState)
    .addNode('node_goal_understanding', goalUnderstandingNode)
    .addNode('node_context_collection', contextCollectionNode)
    .addNode('node_planning', planningNode)
    .addNode('node_tool_selection', toolSelectionNode)
    .addNode('node_tool_execution', toolExecutionNode)
    .addNode('node_observation', observationNode)
    .addNode('node_validation', validationNode)
    .addNode('node_decision', decisionNode)
    .addNode('node_final_response', finalResponseNode)
    .addEdge(START, 'node_goal_understanding')
    .addEdge('node_goal_understanding', 'node_context_collection')
    .addConditionalEdges('node_context_collection', routeAfterContext, {
      node_decision: 'node_decision',
      node_planning: 'node_planning',
    })
    .addEdge('node_planning', 'node_tool_selection')
    .addEdge('node_tool_selection', 'node_tool_execution')
    .addEdge('node_tool_execution', 'node_observation')
    .addEdge('node_observation', 'node_validation')
    .addEdge('node_validation', 'node_decision')
    .addEdge('node_decision', 'node_final_response')
    .addEdge('node_final_response', END);

  return workflow.compile();
}

export interface RunAgentInput {
  sessionId: string;
  userId: string;
  goal: string;
  category?: AgentCategory;
  language: SupportedLanguage;
  simplifiedMode?: boolean;
  context?: Record<string, unknown>;
  approvalDecision?: 'none' | 'pending' | 'approved' | 'rejected';
  approvalRequestId?: string | null;
}

export async function executeAgentWorkflow(input: RunAgentInput): Promise<AgentGraphStateType> {
  const graph = buildJanSahayakGraph();
  const initialState = {
    sessionId: input.sessionId,
    userId: input.userId,
    rawGoal: input.goal,
    requestedCategory: input.category,
    requestedLanguage: input.language,
    simplifiedMode: Boolean(input.simplifiedMode),
    userContext: input.context ?? {},
    approvalDecision: input.approvalDecision ?? ('none' as const),
    approvalRequestId: input.approvalRequestId ?? null,
    stepCounter: 0,
    understanding: null,
    clarificationQuestions: [],
    needsContextPause: false,
    plan: [],
    selectedTools: [],
    officialSearchResult: null,
    supabaseResourcesResult: null,
    weatherResult: null,
    locationMapResult: null,
    observations: [],
    validation: null,
    decisionOutcome: 'proceed_to_final' as const,
    retryAttempted: false,
    finalResponse: null,
  };

  return await graph.invoke(initialState);
}
