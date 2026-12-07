import crypto from 'crypto';
import jwt from 'jsonwebtoken';
import User from '../models/User.js';
import Document from '../models/Document.js';

const GUEST_LIFETIME_MS = 24 * 60 * 60 * 1000; // guest accounts live for 24 hours

const generateToken = (userId, expiresIn = '7d') =>
  jwt.sign({ userId }, process.env.JWT_SECRET, { expiresIn });

const WELCOME_TEXT = [
  'Welcome to SyncWrite 👋',
  '',
  'This is your own demo document. Everything you type here is saved automatically.',
  '',
  'See real-time editing in 30 seconds:',
  '1. Click "Share" (top right), then "Copy link".',
  '2. Open the link in another browser tab — or send it to a friend.',
  '3. Type in both places and watch the text and cursors move live.',
  '',
  'Things to try:',
  '• Type on the same line from two tabs at once — both edits land in the right place.',
  '• Turn off your Wi-Fi, keep typing, then turn it back on — your changes sync.',
  '• Rename the document — the title updates everywhere.',
  '',
  'How it works: every keystroke becomes a small operation. A custom Operational',
  'Transformation (OT) engine on the server merges edits made at the same time,',
  'so every copy of the document ends up exactly the same.',
  '',
  'This guest account and its documents are deleted after 24 hours.',
  '',
].join('\n');

export const signup = async (req, res) => {
  try {
    const { email, password, name } = req.body;

    if (!email || !password || !name) {
      return res.status(400).json({ message: 'Email, password, and name are required' });
    }
    if (password.length < 8) {
      return res.status(400).json({ message: 'Password must be at least 8 characters' });
    }

    const existing = await User.findOne({ email: email.toLowerCase() });
    if (existing) {
      return res.status(409).json({ message: 'An account with this email already exists' });
    }

    const user = await User.create({ email, password, name });
    const token = generateToken(user._id);

    res.status(201).json({ user, token });
  } catch (err) {
    res.status(500).json({ message: 'Signup failed', error: err.message });
  }
};

export const login = async (req, res) => {
  try {
    const { email, password } = req.body;

    if (!email || !password) {
      return res.status(400).json({ message: 'Email and password are required' });
    }

    const user = await User.findOne({ email: email.toLowerCase() });
    if (!user) {
      return res.status(401).json({ message: 'Invalid email or password' });
    }

    const isMatch = await user.comparePassword(password);
    if (!isMatch) {
      return res.status(401).json({ message: 'Invalid email or password' });
    }

    const token = generateToken(user._id);
    res.status(200).json({ user, token });
  } catch (err) {
    res.status(500).json({ message: 'Login failed', error: err.message });
  }
};

// One click demo: a temporary guest account with a ready-made document.
export const demoLogin = async (req, res) => {
  try {
    const suffix = crypto.randomBytes(4).toString('hex');
    const user = await User.create({
      name: `Guest ${suffix.slice(0, 4).toUpperCase()}`,
      email: `guest-${suffix}-${Date.now()}@guest.syncwrite.local`,
      password: crypto.randomBytes(24).toString('hex'),
      isGuest: true,
      expiresAt: new Date(Date.now() + GUEST_LIFETIME_MS),
    });

    const doc = await Document.create({
      title: 'Welcome to SyncWrite',
      content: WELCOME_TEXT,
      owner: user._id,
      linkAccess: 'editor', // so the guest can send the link to a friend
      isPublic: true,
    });

    const token = generateToken(user._id, '1d');
    res.status(201).json({ user, token, documentId: doc._id });
  } catch (err) {
    res.status(500).json({ message: 'Could not start the demo. Please try again.', error: err.message });
  }
};

export const getMe = async (req, res) => {
  res.status(200).json({ user: req.user });
};