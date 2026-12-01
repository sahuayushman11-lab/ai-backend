import { Router } from 'express';
import { approveRequest, listApprovals, rejectRequest } from '../controllers/approvalsController.js';
import { requireAuth } from '../middleware/auth.js';

const router = Router();

router.use(requireAuth);
router.get('/', listApprovals);
router.post('/:id/approve', approveRequest);
router.post('/:id/reject', rejectRequest);

export default router;
