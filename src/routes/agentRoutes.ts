import { Router } from 'express';
import {
  continueAgentSession,
  getAgentSession,
  startAgentSession,
  streamSessionEvents,
} from '../controllers/agentController.js';
import { requireAuth } from '../middleware/auth.js';

const router = Router();

router.use(requireAuth);
router.post('/start', startAgentSession);
router.get('/session/:id', getAgentSession);
router.get('/session/:id/events', streamSessionEvents);
router.post('/session/:id/continue', continueAgentSession);

export default router;
