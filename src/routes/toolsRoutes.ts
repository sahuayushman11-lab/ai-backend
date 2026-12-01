import { Router } from 'express';
import {
  getNearbyServices,
  getWeather,
  queryToolResources,
  searchOfficialInfo,
} from '../controllers/toolsController.js';

const router = Router();

router.get('/search', searchOfficialInfo);
router.get('/weather', getWeather);
router.get('/resources', queryToolResources);
router.get('/nearby-services', getNearbyServices);

export default router;
