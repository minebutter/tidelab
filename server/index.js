import { validateLevel } from './validate-level.js';
import express from 'express';
import mongoose from 'mongoose';
import bcrypt from 'bcryptjs';
import session from 'express-session';
import MongoStore from 'connect-mongo';
import 'dotenv/config';
import User from '../models/user.js';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

if (!process.env.MONGODB_URI || !process.env.SESSION_SECRET || process.env.SESSION_SECRET.length < 32) {
  throw new Error('no uri and/or session secret');
}
await mongoose.connect(process.env.MONGODB_URI);
await User.init();
const Save = mongoose.model('Save', new mongoose.Schema({
  owner: { type: mongoose.Schema.Types.ObjectId, required: true, index: true },
  title: { type: String, required: true },
  level: { type: mongoose.Schema.Types.Mixed, required: true }
}, { timestamps: true }));
const app = express();

if (process.env.TRUST_PROXY) {
  app.set('trust proxy', process.env.TRUST_PROXY.split(',').map(address => address.trim()));
}

app.use(express.json({ limit: '2mb' }));
app.use(session({
  secret: process.env.SESSION_SECRET,
  resave: false, saveUninitialized: false,
  store: MongoStore.create({ mongoUrl: process.env.MONGODB_URI }),
  cookie: { httpOnly: true, sameSite: 'strict', secure: process.env.NODE_ENV === 'production', maxAge: 604800000 }
}));

function route(handler) {
  return async (req, res, next) => {
    try {
      await handler(req, res);
    } catch (error) {
      next(error);
    }
  };
}
app.use('/api', (req, res, next) => {
  res.set('Cache-Control', 'no-store');
  if (req.method !== 'GET' && req.get('X-Tidelab') !== '1') return res.sendStatus(403);
  next();
});
const attempts = new Map();
app.use('/api/auth', (req, res, next) => {
  if (req.method !== 'POST' || req.path === '/logout') return next();
  const now = Date.now();
  for (const [ip, attempt] of attempts) {
    if (attempt.until < now) attempts.delete(ip);
  }
  const value = attempts.get(req.ip) || { count: 0, until: now + 900000 };
  attempts.set(req.ip, value);
  if (++value.count > 30) return res.status(429).json({ error: 'too many attempts. Try again in 15 minutes.' });
  next();
});

async function sessionUser(req, id) {
  await new Promise((resolve, reject) => {
    req.session.regenerate(error => {
      if (error) reject(error);
      else resolve();
    });
  });

  req.session.userId = String(id);

  await new Promise((resolve, reject) => {
    req.session.save(error => {
      if (error) reject(error);
      else resolve();
    });
  });
}

function checkCredentials(req, res, next) {
  const { email, password } = req.body;
  const validEmail = typeof email === 'string' &&
    /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) && email.length <= 254;
  const validPassword = typeof password === 'string' &&
    password.length >= 10 && Buffer.byteLength(password) <= 72;

  if (!validEmail || !validPassword) {
    return res.status(400).json({
      error: 'Use a valid email and a password of at least 10 characters (at most 72 bytes).'
    });
  }
  req.body.email = email.trim().toLowerCase();
  next();
}

app.post('/api/auth/signup', checkCredentials, route(async (req, res) => {
  const { email, password } = req.body;
  const passwordHash = await bcrypt.hash(password, 12);
  const user = await User.create({ email, password: passwordHash });
  await sessionUser(req, user.id);
  res.json({ email: user.email });
}));

app.post('/api/auth/login', checkCredentials, route(async (req, res) => {
  const { email, password } = req.body;
  const user = await User.findOne({ email });
  if (!user || !await bcrypt.compare(password, user.password)) {
    return res.status(401).json({ error: 'Invalid email or password.' });
  }
  await sessionUser(req, user.id);
  res.json({ email: user.email });
}));

app.get('/api/auth/me', route(async (req, res) => {
  const user = req.session.userId ? await User.findById(req.session.userId) : null;
  res.json({ email: user?.email ?? null });
}));
app.post('/api/auth/logout', (req, res, next) => req.session.destroy(error => {
  if (error) return next(error);
  res.clearCookie('connect.sid');
  res.sendStatus(204);
}));
app.use('/api/saves', (req, res, next) => {
  if (!req.session.userId) return res.status(401).json({ error: 'Please log in.' });
  next();
});
app.get('/api/saves', route(async (req, res) => {
  res.json(await Save.find({ owner: req.session.userId }).select('title updatedAt').sort({ updatedAt: -1 }).lean());
}));
app.post('/api/saves', route(async (req, res) => {
  const { title, level } = req.body;
  if (typeof title !== 'string' || !title.trim() || title.length > 80 ||
      level?.format !== 'tidelab' || level.version !== 1 || !Array.isArray(level.objects) || level.objects.length > 150) {
    return res.status(400).json({ error: 'Invalid title or Tidelab save.' });
  }
  try {
    validateLevel(level);
  } catch (error) {
    return res.status(400).json({ error: error.message });
  }
  const saved = await Save.create({ owner: req.session.userId, title: title.trim(), level });
  res.status(201).json({ id: saved.id });
}));
app.param('id', (req, res, next, id) => {
  if (!mongoose.isObjectIdOrHexString(id)) {
    return res.sendStatus(404);
  }
  next();
});
app.get('/api/saves/:id', route(async (req, res) => {
  const saved = await Save.findOne({ _id: req.params.id, owner: req.session.userId });
  if (!saved) return res.sendStatus(404);
  res.json(saved);
}));
app.patch('/api/saves/:id', route(async (req, res) => {
  const title = req.body.title;
  if (typeof title !== 'string' || !title.trim() || title.length > 80) return res.status(400).json({ error: 'Title must be 1–80 characters.' });
  const saved = await Save.findOneAndUpdate({ _id: req.params.id, owner: req.session.userId }, { title: title.trim() });
  res.sendStatus(saved ? 204 : 404);
}));
app.delete('/api/saves/:id', route(async (req, res) => {
  const result = await Save.deleteOne({ _id: req.params.id, owner: req.session.userId });
  res.sendStatus(result.deletedCount ? 204 : 404);
}));
app.use(express.static(path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../engine')));
app.use((error, req, res, next) => {
  console.error(error.message);
  res.status(error.code === 11000 ? 409 : error.status || 500).json({
    error: error.code === 11000 ? 'email is already registered.' : 'request failed'
  });
});
app.listen(process.env.PORT || 3000, () => console.log('ready on port ' + (process.env.PORT || 3000)));
