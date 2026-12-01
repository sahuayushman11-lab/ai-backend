import { NextFunction, Response } from 'express';
import { sseBus } from '../events/sseBus.js';
import { AuthenticatedRequest } from '../middleware/auth.js';
import { AppError } from '../middleware/errorHandler.js';
import { dataStore } from '../services/dataStore.js';

export async function listApprovals(
  req: AuthenticatedRequest,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const userId = req.user?.userId;
    if (!userId) throw new AppError('Unauthorized', 401, 'UNAUTHORIZED');

    const approvals = await dataStore.listApprovalsByUser(userId);
    res.json({ approvals });
  } catch (err) {
    next(err);
  }
}

export async function approveRequest(
  req: AuthenticatedRequest,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const userId = req.user?.userId;
    if (!userId) throw new AppError('Unauthorized', 401, 'UNAUTHORIZED');

    const approvalId = String(req.params.id);
    const existing = await dataStore.getApprovalById(approvalId);
    if (!existing || existing.user_id !== userId) {
      throw new AppError('Approval request not found', 404, 'APPROVAL_NOT_FOUND');
    }
    if (existing.approval_status !== 'pending') {
      throw new AppError(
        `Approval request already resolved as "${existing.approval_status}"`,
        409,
        'APPROVAL_ALREADY_RESOLVED'
      );
    }

    const resolved = await dataStore.resolveApproval(approvalId, userId, 'approved');
    await dataStore.addAuditLog({
      userId,
      action: 'APPROVAL_GRANTED',
      resourceType: 'approval_request',
      resourceId: approvalId,
      metadata: { sessionId: existing.session_id, riskLevel: existing.risk_level },
    });

    const ev = sseBus.publish({
      sessionId: existing.session_id,
      stepNumber: 90,
      taskName: 'HUMAN APPROVAL GRANTED',
      status: 'completed',
      observation: 'User explicitly approved the action on backend.',
    });
    await dataStore.saveEvent(ev);

    res.json({ approval: resolved });
  } catch (err) {
    next(err);
  }
}

export async function rejectRequest(
  req: AuthenticatedRequest,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const userId = req.user?.userId;
    if (!userId) throw new AppError('Unauthorized', 401, 'UNAUTHORIZED');

    const approvalId = String(req.params.id);
    const existing = await dataStore.getApprovalById(approvalId);
    if (!existing || existing.user_id !== userId) {
      throw new AppError('Approval request not found', 404, 'APPROVAL_NOT_FOUND');
    }
    if (existing.approval_status !== 'pending') {
      throw new AppError(
        `Approval request already resolved as "${existing.approval_status}"`,
        409,
        'APPROVAL_ALREADY_RESOLVED'
      );
    }

    const resolved = await dataStore.resolveApproval(approvalId, userId, 'rejected');
    await dataStore.addAuditLog({
      userId,
      action: 'APPROVAL_REJECTED',
      resourceType: 'approval_request',
      resourceId: approvalId,
      metadata: { sessionId: existing.session_id, riskLevel: existing.risk_level },
    });

    const ev = sseBus.publish({
      sessionId: existing.session_id,
      stepNumber: 90,
      taskName: 'HUMAN APPROVAL REJECTED',
      status: 'failed',
      observation: 'User rejected the high-risk action on backend.',
    });
    await dataStore.saveEvent(ev);

    res.json({ approval: resolved });
  } catch (err) {
    next(err);
  }
}
