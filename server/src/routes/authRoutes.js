import express from 'express';
import { signup, login, demoLogin, getMe } from '../controllers/authController.js';
import { requireAuth } from '../middleware/authMiddleware.js';

const router = express.Router();

router.post('/signup', signup);
router.post('/login', login);
router.post('/demo', demoLogin);
router.get('/me', requireAuth, getMe);

export default router;