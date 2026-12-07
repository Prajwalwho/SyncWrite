import express from 'express';
import cors from 'cors';
import dotenv from 'dotenv';
import documentRoutes from './routes/documentRoutes.js';
import authRoutes from './routes/authRoutes.js';
import { rateLimit } from './middleware/rateLimit.js';

dotenv.config();

const app = express();

// Render sits behind a proxy; this makes req.ip the real visitor's IP
app.set('trust proxy', 1);

app.use(cors({ origin: process.env.FRONTEND_URL || '*', credentials: true }));
app.use(express.json({ limit: '200kb' }));

app.get('/health', (req, res) => {
  res.status(200).send('ok');
});

// Max 20 login/signup/demo attempts per 15 minutes per IP
const authLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 20,
  message: 'Too many attempts. Please wait a few minutes and try again.',
});

// Max 120 document requests per minute per IP
const apiLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 120,
  message: 'Too many requests. Please slow down.',
});

app.use('/auth/login', authLimiter);
app.use('/auth/signup', authLimiter);
app.use('/auth/demo', authLimiter);
app.use('/auth', authRoutes);
app.use('/documents', apiLimiter, documentRoutes);

// Unknown routes
app.use((req, res) => {
  res.status(404).json({ message: 'Not found' });
});

// Errors (bad JSON, request too large, anything unexpected)
// eslint-disable-next-line no-unused-vars
app.use((err, req, res, next) => {
  if (err.type === 'entity.too.large') {
    return res.status(413).json({ message: 'Request is too large' });
  }
  if (err instanceof SyntaxError) {
    return res.status(400).json({ message: 'Invalid request data' });
  }
  console.error('Unexpected error:', err);
  res.status(500).json({ message: 'Something went wrong' });
});

export default app;