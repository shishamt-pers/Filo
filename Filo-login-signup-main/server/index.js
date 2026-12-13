import 'dotenv/config';
import express from 'express';
import cors from 'cors';
import mongoose from 'mongoose';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import { timingSafeEqual } from 'node:crypto';
import { Identity, Student, Tutor } from './models.js';

const app = express();
const port = Number(process.env.PORT || 3001);
const emailPattern = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const subjects = ['Physics', 'Chemistry', 'Biology', 'Science', 'Maths', 'English'];
const studentAccountBehaviours = ['New', 'Flagged', 'Normal', 'Marked for deletion', 'Suspended'];
const tutorAccountBehaviours = ['Not activated', ...studentAccountBehaviours];
const tutorReviewStatuses = ['Good', 'Average', 'Not acceptable', 'Excellent', 'Acceptable', 'Flagged', 'Sent for deactivation'];

app.use(cors({ origin: process.env.CLIENT_ORIGIN || 'http://localhost:5173' }));
app.use(express.json({ limit: '8mb' }));

function publicProfile(profile, role, { includeInternal = false } = {}) {
  const record = profile.toObject();
  delete record.passwordHash;
  delete record.accountBehaviourSince;
  delete record.lastSeenAt;
  if (!includeInternal) delete record.accountBehaviour;
  return { ...record, role };
}

function signToken(payload) {
  return jwt.sign(payload, process.env.JWT_SECRET, { expiresIn: '7d' });
}

function auth(requiredRole) {
  return async (req, res, next) => {
    const token = req.headers.authorization?.replace(/^Bearer\s+/i, '');
    if (!token) return res.status(401).json({ error: 'Please sign in to continue.' });
    let payload;
    try {
      payload = jwt.verify(token, process.env.JWT_SECRET);
    } catch {
      return res.status(401).json({ error: 'Your session has expired. Please sign in again.' });
    }
    if (requiredRole && payload.role !== requiredRole) {
      return res.status(403).json({ error: 'You do not have permission to do that.' });
    }
    try {
      if (payload.role === 'student' || payload.role === 'tutor') {
        const statusFields = payload.role === 'student' ? 'availability accountBehaviour' : 'accountStatus accountBehaviour';
        const profile = await profileModel(payload.role).findById(payload.id).select(statusFields);
        const unavailableTutor = payload.role === 'tutor' && ['flagged', 'deleted'].includes(profile?.accountStatus);
        const inactiveTutor = payload.role === 'tutor' && profile?.accountBehaviour === 'Not activated';
        if (!profile || unavailableTutor || inactiveTutor || profile.accountBehaviour === 'Suspended') {
          return res.status(403).json({ error: 'This account is currently unavailable. Please contact the Filo team.' });
        }
      }
      req.auth = payload;
      return next();
    } catch (error) {
      return next(error);
    }
  };
}

function wordCount(value) {
  return value.trim().split(/\s+/).filter(Boolean).length;
}

function selectedSubjects(body) {
  if (Array.isArray(body.subjects)) return body.subjects;
  if (typeof body.subject === 'string') return body.subject.split(',').map((subject) => subject.trim()).filter(Boolean);
  return [];
}

async function transitionExpiredNewAccounts() {
  const cutoff = new Date(Date.now() - 3 * 24 * 60 * 60 * 1000);
  const expiredNewAccount = {
    accountBehaviour: 'New',
    $or: [
      { accountBehaviourSince: { $lt: cutoff } },
      { accountBehaviourSince: { $exists: false }, createdAt: { $lt: cutoff } },
    ],
  };
  await Promise.all([
    Student.updateMany(expiredNewAccount, { $set: { accountBehaviour: 'Normal' } }),
    Tutor.updateMany(expiredNewAccount, { $set: { accountBehaviour: 'Normal' } }),
  ]);
}

async function migrateAccountBehaviour() {
  await Promise.all([
    Student.collection.updateMany({
      $or: [
        { accountBehaviour: { $exists: false } },
        { accountBehaviourSince: { $exists: false } },
        { teamReview: { $exists: true } },
        { availability: { $exists: false } },
        { availability: { $nin: ['Busy', 'Not busy'] } },
        { lastSeenAt: { $exists: true } },
        { accountStatus: { $exists: true } },
      ],
    }, [
      {
        $set: {
          accountBehaviourSince: { $ifNull: ['$accountBehaviourSince', '$createdAt'] },
          accountBehaviour: {
            $cond: [
              { $in: ['$accountStatus', ['flagged', 'deleted']] },
              'Suspended',
              { $ifNull: ['$accountBehaviour', { $ifNull: ['$teamReview', 'New'] }] },
            ],
          },
          availability: {
            $cond: [
              { $in: ['$availability', ['Busy', 'Not busy']] },
              '$availability',
              'Not busy',
            ],
          },
        },
      },
      { $unset: ['teamReview', 'accountStatus', 'lastSeenAt'] },
    ]),
    Tutor.collection.updateMany({
      $or: [
        { accountBehaviour: { $exists: false } },
        { accountTeam: { $exists: true } },
        { accountBehaviourSince: { $exists: false } },
      ],
    }, [
      {
        $set: {
          accountBehaviourSince: { $ifNull: ['$accountBehaviourSince', '$createdAt'] },
          accountBehaviour: { $ifNull: ['$accountBehaviour', { $ifNull: ['$accountTeam', 'New'] }] },
        },
      },
      { $unset: 'accountTeam' },
    ]),
  ]);
}

function validateProfile(role, body, { signup = false } = {}) {
  if (!['student', 'tutor'].includes(role)) return 'Choose a student or tutor account.';
  if (!body.name?.trim()) return 'Name is required.';
  if (!emailPattern.test(body.email || '')) return 'Enter a valid email address.';
  if (signup && (typeof body.password !== 'string' || body.password.length < 8)) {
    return 'Password must be at least 8 characters.';
  }
  if (role === 'student') {
    const classLevel = Number(body.classLevel);
    if (!Number.isInteger(classLevel) || classLevel < 1 || classLevel > 12) {
      return 'Choose a class between 1 and 12.';
    }
  } else {
    const from = Number(body.teachesFrom);
    const to = Number(body.teachesTo);
    if (!Number.isInteger(from) || !Number.isInteger(to) || from < 5 || to > 12 || from > to) {
      return 'Choose a valid teaching range from class 5 to class 12.';
    }
    const selected = selectedSubjects(body);
    if (!selected.length || selected.some((subject) => !subjects.includes(subject))) {
      return 'Choose at least one valid teaching subject.';
    }
    const count = wordCount(body.description || '');
    if (count < 60 || count > 79) return 'Your introduction must be 60–79 words.';
  }
  return null;
}

const profileModel = (role) => role === 'student' ? Student : Tutor;

app.get('/api/health', (_req, res) => res.json({ ok: true }));

app.post('/api/auth/signup', async (req, res, next) => {
  try {
    const { role, password, ...details } = req.body;
    const validationError = validateProfile(role, { ...details, password }, { signup: true });
    if (validationError) return res.status(400).json({ error: validationError });

    const email = details.email.trim().toLowerCase();
    const data = { ...details, email, passwordHash: await bcrypt.hash(password, 12) };
    data.accountBehaviour = role === 'tutor' ? 'Not activated' : 'New';
    data.accountBehaviourSince = new Date();
    if (role === 'student') {
      data.classLevel = Number(data.classLevel);
      data.availability = 'Not busy';
    }
    else {
      data.teachesFrom = Number(data.teachesFrom);
      data.teachesTo = Number(data.teachesTo);
      data.accountStatus = 'offline';
      data.subjects = selectedSubjects(data);
      data.subject = data.subjects.join(', ');
    }

    const profile = await profileModel(role).create(data);
    try {
      await Identity.create({ email, role, profileId: profile._id });
    } catch (error) {
      await profileModel(role).deleteOne({ _id: profile._id });
      if (error.code === 11000) return res.status(409).json({ error: 'An account already uses that email.' });
      throw error;
    }
    if (role === 'tutor') {
      return res.status(201).json({
        requiresActivation: true,
        message: 'Your account has been created and is awaiting admin activation.',
      });
    }
    return res.status(201).json({
      token: signToken({ id: profile.id, role }),
      profile: publicProfile(profile, role),
    });
  } catch (error) {
    if (error.code === 11000) return res.status(409).json({ error: 'An account already uses that email.' });
    return next(error);
  }
});

app.post('/api/auth/login', async (req, res, next) => {
  try {
    const email = (req.body.email || '').trim().toLowerCase();
    const { password, role } = req.body;
    if (!emailPattern.test(email) || typeof password !== 'string' || !['student', 'tutor'].includes(role)) {
      return res.status(400).json({ error: 'Enter your email and password.' });
    }
    const identity = await Identity.findOne({ email, role });
    if (!identity) return res.status(401).json({ error: 'Email or password is incorrect.' });
    const Model = profileModel(role);
    const profile = await Model.findById(identity.profileId).select('+passwordHash');
    if (!profile || !(await bcrypt.compare(password, profile.passwordHash))) {
      return res.status(401).json({ error: 'Email or password is incorrect.' });
    }
    if (role === 'tutor' && profile.accountBehaviour === 'Not activated') {
      return res.status(403).json({ error: 'Sorry, your account has not been activated yet.' });
    }
    if ((role === 'tutor' && ['flagged', 'deleted'].includes(profile.accountStatus)) || profile.accountBehaviour === 'Suspended') {
      return res.status(403).json({ error: 'This account is currently unavailable. Please contact the Filo team.' });
    }
    if (role === 'tutor') profile.accountStatus = 'offline';
    await profile.save();
    return res.json({ token: signToken({ id: profile.id, role }), profile: publicProfile(profile, role) });
  } catch (error) {
    return next(error);
  }
});

app.post('/api/auth/admin', (req, res) => {
  if (!process.env.ADMIN_PASSWORD) return res.status(503).json({ error: 'Admin access is not configured.' });
  const password = req.body.password || '';
  const expected = process.env.ADMIN_PASSWORD;
  const suppliedBuffer = Buffer.from(password);
  const expectedBuffer = Buffer.from(expected);
  const matches = suppliedBuffer.length === expectedBuffer.length
    && timingSafeEqual(suppliedBuffer, expectedBuffer);
  if (!matches) return res.status(401).json({ error: 'That admin password is not correct.' });
  return res.json({ token: signToken({ role: 'admin' }) });
});

app.get('/api/me', auth(), async (req, res, next) => {
  try {
    await transitionExpiredNewAccounts();
    const profile = await profileModel(req.auth.role).findById(req.auth.id);
    if (!profile) return res.status(404).json({ error: 'Account not found.' });
    return res.json({ profile: publicProfile(profile, req.auth.role) });
  } catch (error) {
    return next(error);
  }
});

app.put('/api/me', auth(), async (req, res, next) => {
  try {
    const role = req.auth.role;
    const existing = await profileModel(role).findById(req.auth.id);
    if (!existing) return res.status(404).json({ error: 'Account not found.' });
    const input = { ...req.body, password: undefined };
    const validationError = validateProfile(role, input);
    if (validationError) return res.status(400).json({ error: validationError });
    const email = input.email.trim().toLowerCase();
    const previousEmail = existing.email;
    let reservedEmail = false;
    if (email !== previousEmail) {
      try {
        await Identity.create({ email, role, profileId: existing._id });
        reservedEmail = true;
      } catch (error) {
        if (error.code === 11000) return res.status(409).json({ error: 'An account already uses that email.' });
        throw error;
      }
    }
    existing.name = input.name.trim();
    existing.email = email;
    if (role === 'student') existing.classLevel = Number(input.classLevel);
    else {
      existing.teachesFrom = Number(input.teachesFrom);
      existing.teachesTo = Number(input.teachesTo);
      existing.subjects = selectedSubjects(input);
      existing.subject = existing.subjects.join(', ');
      existing.description = input.description.trim();
    }
    try {
      await existing.save();
    } catch (error) {
      if (reservedEmail) await Identity.deleteOne({ email, profileId: existing._id });
      throw error;
    }
    if (reservedEmail) await Identity.deleteOne({ email: previousEmail, profileId: existing._id });
    return res.json({ profile: publicProfile(existing, role) });
  } catch (error) {
    if (error.code === 11000) return res.status(409).json({ error: 'An account already uses that email.' });
    return next(error);
  }
});

app.put('/api/me/status', auth(), async (req, res, next) => {
  try {
    const allowed = req.auth.role === 'student' ? ['Busy', 'Not busy'] : ['online', 'offline'];
    if (!allowed.includes(req.body.status)) return res.status(400).json({ error: 'Choose a valid availability status.' });
    const profile = await profileModel(req.auth.role).findById(req.auth.id);
    if (!profile || (req.auth.role === 'tutor' && ['flagged', 'deleted'].includes(profile.accountStatus))
      || profile.accountBehaviour === 'Suspended') {
      return res.status(403).json({ error: 'This account cannot change its status.' });
    }
    if (req.auth.role === 'student') {
      profile.availability = req.body.status;
    }
    else profile.accountStatus = req.body.status;
    await profile.save();
    return res.json({ profile: publicProfile(profile, req.auth.role) });
  } catch (error) {
    return next(error);
  }
});

app.get('/api/admin/students', auth('admin'), async (_req, res, next) => {
  try {
    await transitionExpiredNewAccounts();
    const students = await Student.find().sort({ createdAt: -1 });
    return res.json({ records: students.map((profile) => publicProfile(profile, 'student', { includeInternal: true })) });
  } catch (error) {
    return next(error);
  }
});

app.get('/api/admin/tutors', auth('admin'), async (_req, res, next) => {
  try {
    await transitionExpiredNewAccounts();
    const tutors = await Tutor.find().sort({ createdAt: -1 });
    return res.json({ records: tutors.map((profile) => publicProfile(profile, 'tutor', { includeInternal: true })) });
  } catch (error) {
    return next(error);
  }
});

app.patch('/api/admin/:role/:id', auth('admin'), async (req, res, next) => {
  try {
    if (!['student', 'tutor'].includes(req.params.role)) return res.status(404).json({ error: 'Unknown account type.' });
    const role = req.params.role;
    const Model = profileModel(role);
    const record = await Model.findById(req.params.id);
    if (!record) return res.status(404).json({ error: 'Account not found.' });

    const incoming = { ...req.body };
    const editableFields = role === 'student'
      ? ['name', 'email', 'classLevel', 'availability', 'accountBehaviour']
      : ['name', 'email', 'teachesFrom', 'teachesTo', 'subjects', 'description', 'rating', 'ratingCount', 'accountStatus', 'reviewStatus', 'accountBehaviour'];
    const unknownField = Object.keys(incoming).find((key) => !editableFields.includes(key));
    if (unknownField) return res.status(400).json({ error: `The ${unknownField} field cannot be edited here.` });
    if (role === 'student' && incoming.availability && !['Busy', 'Not busy'].includes(incoming.availability)) {
      return res.status(400).json({ error: 'Invalid student availability.' });
    }
    const allowedAccountBehaviours = role === 'student' ? studentAccountBehaviours : tutorAccountBehaviours;
    if (incoming.accountBehaviour && !allowedAccountBehaviours.includes(incoming.accountBehaviour)) {
      return res.status(400).json({ error: 'Invalid account behaviour.' });
    }
    if (role === 'tutor') {
      if (incoming.accountStatus && !['online', 'offline', 'busy'].includes(incoming.accountStatus)) {
        return res.status(400).json({ error: 'Invalid tutor availability status.' });
      }
      if (incoming.reviewStatus && !tutorReviewStatuses.includes(incoming.reviewStatus)) {
        return res.status(400).json({ error: 'Invalid team review status.' });
      }
      if (incoming.subjects && (!Array.isArray(incoming.subjects) || !incoming.subjects.length
        || incoming.subjects.some((subject) => !subjects.includes(subject)))) {
        return res.status(400).json({ error: 'Choose at least one valid teaching subject.' });
      }
    }
    if (role === 'tutor' && incoming.subjects) incoming.subject = incoming.subjects.join(', ');
    if (incoming.accountBehaviour && incoming.accountBehaviour !== record.accountBehaviour) {
      record.accountBehaviourSince = new Date();
    }
    let reservedEmail = false;
    const previousEmail = record.email;
    if (incoming.email && incoming.email.trim().toLowerCase() !== record.email) {
      const email = incoming.email.trim().toLowerCase();
      try {
        await Identity.create({ email, role, profileId: record._id });
        reservedEmail = true;
      } catch (error) {
        if (error.code === 11000) return res.status(409).json({ error: 'An account already uses that email.' });
        throw error;
      }
      incoming.email = email;
    }
    for (const [key, value] of Object.entries(incoming)) {
      if (record.schema.path(key) && key !== 'passwordHash') record.set(key, value);
    }
    try {
      await record.save();
    } catch (error) {
      if (reservedEmail) await Identity.deleteOne({ email: incoming.email, profileId: record._id });
      throw error;
    }
    if (reservedEmail) await Identity.deleteOne({ email: previousEmail, profileId: record._id });
    return res.json({ record: publicProfile(record, role, { includeInternal: true }) });
  } catch (error) {
    if (error.code === 11000) return res.status(409).json({ error: 'An account already uses that email.' });
    if (error.name === 'ValidationError') return res.status(400).json({ error: error.message });
    return next(error);
  }
});

app.delete('/api/admin/:role/:id', auth('admin'), async (req, res, next) => {
  try {
    if (!['student', 'tutor'].includes(req.params.role)) return res.status(404).json({ error: 'Unknown account type.' });
    const role = req.params.role;
    const Model = profileModel(role);
    const record = await Model.findById(req.params.id);
    if (!record) return res.status(404).json({ error: 'Account not found.' });

    const result = await Model.deleteOne({ _id: record._id });
    if (!result.deletedCount) return res.status(404).json({ error: 'Account not found.' });
    await Identity.deleteOne({ role, profileId: record._id });
    return res.status(204).end();
  } catch (error) {
    return next(error);
  }
});

app.use((error, _req, res, _next) => {
  console.error(error);
  return res.status(500).json({ error: 'Something went wrong. Please try again.' });
});

async function start() {
  if (!process.env.MONGODB_URI || !process.env.JWT_SECRET) {
    throw new Error('MONGODB_URI and JWT_SECRET must be set in the environment.');
  }
  await mongoose.connect(process.env.MONGODB_URI);
  await Promise.all([Identity.init(), Student.init(), Tutor.init()]);
  await migrateAccountBehaviour();
  await transitionExpiredNewAccounts();
  const lifecycleTimer = setInterval(() => {
    transitionExpiredNewAccounts()
      .catch((error) => console.error('Unable to update account statuses:', error));
  }, 30 * 1000);
  lifecycleTimer.unref();
  app.listen(port, '0.0.0.0', () => console.log(`Filo API listening on ${port}`));
}

start().catch((error) => {
  console.error('Unable to start Filo API:', error.message);
  process.exitCode = 1;
});
