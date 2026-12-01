import { Router } from 'express';
import {
  getDashboardHistory,
  getDashboardSummary,
  submitFeedback,
} from '../controllers/dashboardController.js';
import { requireAuth } from '../middleware/auth.js';

const router = Router();

router.use(requireAuth);
router.get('/summary', getDashboardSummary);
router.get('/history', getDashboardHistory);
router.post('/feedback', submitFeedback);

export default router;
