import { NextFunction, Response } from 'express';
import { executeAgentWorkflow } from '../agents/graph/agentGraph.js';
import { sseBus } from '../events/sseBus.js';
import { AuthenticatedRequest } from '../middleware/auth.js';
import { AppError } from '../middleware/errorHandler.js';
import { dataStore } from '../services/dataStore.js';
import { AgentEvent, SupportedLanguage } from '../types/domain.js';
import { sanitizeText } from '../utils/sanitize.js';
import { agentContinueSchema, agentStartSchema } from '../validators/schemas.js';

export async function startAgentSession(
  req: AuthenticatedRequest,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const userId = req.user?.userId;
    if (!userId) throw new AppError('Unauthorized', 401, 'UNAUTHORIZED');

    const parsed = agentStartSchema.parse(req.body);
    const goal = sanitizeText(parsed.goal, 2000);
    const profile = await dataStore.findProfileById(userId);

    const language: SupportedLanguage = parsed.language ?? profile?.preferred_language ?? 'en';
    const simplifiedMode = Boolean(profile?.accessibility_preferences?.simplifiedMode);

    const session = await dataStore.createSession({
      userId,
      goal,
      category: parsed.category ?? 'general',
      language,
      contextJson: parsed.context ?? {},
    });

    await dataStore.addAuditLog({
      userId,
      action: 'AGENT_SESSION_STARTED',
      resourceType: 'agent_session',
      resourceId: session.id,
      metadata: { category: session.category, language },
    });

    const runWorkflow = async () => {
      const startedAt = Date.now();
      try {
        const result = await executeAgentWorkflow({
          sessionId: session.id,
          userId,
          goal,
          category: parsed.category,
          language,
          simplifiedMode,
          context: parsed.context ?? {},
        });
        await dataStore.updateSession(session.id, {
          duration_ms: Date.now() - startedAt,
        });
        return result;
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Agent execution error';
        await dataStore.updateSession(session.id, {
          status: 'failed',
          duration_ms: Date.now() - startedAt,
        });
        const failEvent = sseBus.publish({
          sessionId: session.id,
          stepNumber: 99,
          taskName: 'AGENT EXECUTION ERROR',
          status: 'failed',
          observation: 'Workflow terminated due to unexpected error.',
          errorDetails: msg,
        });
        await dataStore.saveEvent(failEvent);
        throw err;
      }
    };

    const isAsync = req.query.async === 'true';
    if (isAsync) {
      // Launch workflow asynchronously so frontend can subscribe via SSE immediately
      void runWorkflow().catch((err) => {
        console.error('[Agent async run error]', err);
      });
      res.status(202).json({
        session,
        message: 'Agent execution started; stream progress via SSE.',
      });
      return;
    }

    const result = await runWorkflow();
    const updatedSession = await dataStore.getSessionById(session.id);
    const events = await dataStore.getEventsBySession(session.id);

    res.status(201).json({
      session: updatedSession ?? session,
      events,
      finalResponse: result.finalResponse,
      plan: result.plan,
      approvalRequestId: result.approvalRequestId,
    });
  } catch (err) {
    next(err);
  }
}

export async function getAgentSession(
  req: AuthenticatedRequest,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const userId = req.user?.userId;
    if (!userId) throw new AppError('Unauthorized', 401, 'UNAUTHORIZED');

    const sessionId = String(req.params.id);
    const session = await dataStore.getSessionById(sessionId);
    if (!session || session.user_id !== userId) {
      throw new AppError('Agent session not found', 404, 'SESSION_NOT_FOUND');
    }

    const [events, actionPlans] = await Promise.all([
      dataStore.getEventsBySession(session.id),
      dataStore.getActionPlansBySession(session.id),
    ]);

    res.json({
      session,
      events,
      actionPlans,
    });
  } catch (err) {
    next(err);
  }
}

export async function streamSessionEvents(
  req: AuthenticatedRequest,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const userId = req.user?.userId;
    if (!userId) throw new AppError('Unauthorized', 401, 'UNAUTHORIZED');

    const sessionId = String(req.params.id);
    const session = await dataStore.getSessionById(sessionId);
    if (!session || session.user_id !== userId) {
      throw new AppError('Agent session not found', 404, 'SESSION_NOT_FOUND');
    }

    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.flushHeaders?.();

    const sendEvent = (event: AgentEvent) => {
      res.write(`id: ${event.id}\n`);
      res.write(`event: agent_step\n`);
      res.write(`data: ${JSON.stringify(event)}\n\n`);
    };

    // Replay persisted/buffered events first
    const existingEvents = sseBus.getHistory(sessionId);
    const persisted = existingEvents.length > 0 ? existingEvents : await dataStore.getEventsBySession(sessionId);
    const sentIds = new Set<string>();
    for (const ev of persisted) {
      sentIds.add(ev.id);
      sendEvent(ev);
    }

    const listener = (ev: AgentEvent) => {
      if (!sentIds.has(ev.id)) {
        sentIds.add(ev.id);
        sendEvent(ev);
      }
      if (
        ev.task_name === 'GENERATING PERSONALIZED PLAN' && ev.status === 'completed'
      ) {
        res.write(`event: stream_end\ndata: ${JSON.stringify({ sessionId, status: 'completed' })}\n\n`);
      }
    };

    sseBus.on(`session:${sessionId}`, listener);

    const heartbeat = setInterval(() => {
      res.write(`: heartbeat\n\n`);
    }, 15000);

    // If session already reached terminal/paused state before SSE connected, notify cleanly
    if (
      session.status === 'completed' ||
      session.status === 'failed' ||
      session.status === 'rejected'
    ) {
      res.write(`event: stream_end\ndata: ${JSON.stringify({ sessionId, status: session.status })}\n\n`);
    }

    req.on('close', () => {
      clearInterval(heartbeat);
      sseBus.off(`session:${sessionId}`, listener);
      res.end();
    });
  } catch (err) {
    next(err);
  }
}

export async function continueAgentSession(
  req: AuthenticatedRequest,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const userId = req.user?.userId;
    if (!userId) throw new AppError('Unauthorized', 401, 'UNAUTHORIZED');

    const sessionId = String(req.params.id);
    const session = await dataStore.getSessionById(sessionId);
    if (!session || session.user_id !== userId) {
      throw new AppError('Agent session not found', 404, 'SESSION_NOT_FOUND');
    }

    const parsed = agentContinueSchema.parse(req.body);
    const mergedContext: Record<string, unknown> = {
      ...session.context_json,
      ...(parsed.contextUpdates ?? {}),
    };
    const updatedGoal = parsed.answer
      ? `${session.goal}\nAdditional Citizen Context: ${sanitizeText(parsed.answer, 1000)}`
      : session.goal;

    let approvalDecision: 'none' | 'pending' | 'approved' | 'rejected' = 'none';
    if (parsed.approvalId) {
      const approval = await dataStore.getApprovalById(parsed.approvalId);
      if (!approval || approval.user_id !== userId || approval.session_id !== session.id) {
        throw new AppError('Approval record not found for this session', 404, 'APPROVAL_NOT_FOUND');
      }
      if (approval.approval_status === 'pending') {
        throw new AppError(
          'Approval request is still pending. Approve or reject it via /api/approvals/:id first.',
          409,
          'APPROVAL_PENDING'
        );
      }
      approvalDecision = approval.approval_status;
    }

    await dataStore.updateSession(session.id, {
      status: 'running',
      context_json: mergedContext,
    });

    const profile = await dataStore.findProfileById(userId);
    const startedAt = Date.now();
    const result = await executeAgentWorkflow({
      sessionId: session.id,
      userId,
      goal: updatedGoal,
      category: session.category,
      language: session.language,
      simplifiedMode: Boolean(profile?.accessibility_preferences?.simplifiedMode),
      context: mergedContext,
      approvalDecision,
      approvalRequestId: parsed.approvalId ?? null,
    });

    await dataStore.updateSession(session.id, {
      duration_ms: Date.now() - startedAt,
    });

    const updatedSession = await dataStore.getSessionById(session.id);
    const events = await dataStore.getEventsBySession(session.id);

    res.json({
      session: updatedSession,
      events,
      finalResponse: result.finalResponse,
      plan: result.plan,
    });
  } catch (err) {
    next(err);
  }
}
