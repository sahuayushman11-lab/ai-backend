import { Router } from 'express';
import { getResourceById, listResources, saveResource } from '../controllers/resourcesController.js';
import { requireAuth } from '../middleware/auth.js';

const router = Router();

router.get('/', listResources);
router.get('/:id', getResourceById);
router.post('/save', requireAuth, saveResource);

export default router;
