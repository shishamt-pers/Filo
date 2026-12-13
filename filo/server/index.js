import 'dotenv/config';
import express from 'express';
import cors from 'cors';
import mongoose from 'mongoose';
import { randomUUID } from 'node:crypto';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import { DeleteObjectCommand, GetObjectCommand, PutObjectCommand, S3Client } from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import { createHmac, timingSafeEqual } from 'node:crypto';
import { Identity, Student, Tutor } from './models.js';
import { Doubt, LoginThrottle, Session } from '../lib/model.js';
import { parseStartedAtRange } from '../lib/session-date-range.js';

const app = express();
const port = Number(process.env.API_PORT || process.env.PORT || 3001);
const emailPattern = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const subjects = ['Physics', 'Chemistry', 'Biology', 'Science', 'Maths', 'English'];
const studentAccountBehaviours = ['New', 'Flagged', 'Normal', 'Marked for deletion', 'Suspended'];
const tutorAccountBehaviours = ['Not activated', ...studentAccountBehaviours];
const tutorReviewStatuses = ['Good', 'Average', 'Not acceptable', 'Excellent', 'Acceptable', 'Flagged', 'Sent for deactivation'];
const recordingBucket = process.env.TIGRIS_BUCKET;
const recordingStore = new S3Client({
  endpoint: process.env.AWS_ENDPOINT_URL_S3,
  region: process.env.AWS_REGION || 'auto',
  forcePathStyle: true,
  credentials: process.env.AWS_ACCESS_KEY_ID && process.env.AWS_SECRET_ACCESS_KEY
    ? { accessKeyId: process.env.AWS_ACCESS_KEY_ID, secretAccessKey: process.env.AWS_SECRET_ACCESS_KEY }
    : undefined,
});

app.use(cors({ origin: process.env.CLIENT_ORIGIN || 'http://localhost:5173' }));
app.set('trust proxy', 1);
app.use(express.json({ limit: '256kb' }));

function publicProfile(profile, role, { includeInternal = false } = {}) {
  const record = profile.toObject();
  delete record.passwordHash;
  delete record.accountBehaviourSince;
  delete record.lastSeenAt;
  if (!includeInternal) delete record.accountBehaviour;
  if (!includeInternal && role === 'student') {
    delete record.availability;
    delete record.activeDoubtId;
  }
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

async function allowAdminLogin(req) {
  const key = createHmac('sha256', process.env.JWT_SECRET)
    .update(String(req.ip || req.socket.remoteAddress || 'unknown'))
    .digest('hex');
  const now = new Date();
  try {
    await LoginThrottle.updateOne({ key }, {
      $setOnInsert: { key, count: 0, windowEnds: new Date(now.getTime() + 15 * 60_000) },
    }, { upsert: true });
  } catch (error) {
    if (error.code !== 11000) throw error;
  }
  await LoginThrottle.updateOne({ key, windowEnds: { $lte: now } }, {
    $set: { count: 0, windowEnds: new Date(now.getTime() + 15 * 60_000) },
  });
  return Boolean(await LoginThrottle.findOneAndUpdate(
    { key, windowEnds: { $gt: now }, count: { $lt: 10 } },
    { $inc: { count: 1 } },
    { returnDocument: 'after', projection: { count: 1 } },
  ).lean());
}

app.post('/api/auth/admin', async (req, res, next) => {
  try {
    if (!process.env.ADMIN_PASSWORD) return res.status(503).json({ error: 'Admin access is not configured.' });
    if (!await allowAdminLogin(req)) return res.status(429).json({ error: 'Too many admin login attempts. Try again in 15 minutes.' });
    const password = req.body.password;
    if (typeof password !== 'string' || password.length > 512) {
      return res.status(400).json({ error: 'Enter a valid admin password.' });
    }
    const expectedBuffer = Buffer.from(process.env.ADMIN_PASSWORD);
    const suppliedBuffer = Buffer.from(password);
    const matches = suppliedBuffer.length === expectedBuffer.length
      && timingSafeEqual(suppliedBuffer, expectedBuffer);
    if (!matches) return res.status(401).json({ error: 'That admin password is not correct.' });
    return res.json({ token: signToken({ role: 'admin' }) });
  } catch (error) {
    return next(error);
  }
});

app.post('/api/classes/ticket', auth(), async (req, res, next) => {
  try {
    if (!['student', 'tutor'].includes(req.auth.role) || !req.auth.id) {
      return res.status(403).json({ error: 'Only signed-in students and tutors can join a tutoring session.' });
    }
    const { roomId } = req.body;
    if (typeof roomId !== 'string' || !/^[a-zA-Z0-9_-]{3,80}$/.test(roomId)) {
      return res.status(400).json({ error: 'Enter a valid session link.' });
    }
    const session = await Session.findOne({ roomId, status: 'live' }).lean();
    const isParticipant = session && (
      req.auth.role === 'student' ? session.studentId === req.auth.id : session.tutorId === req.auth.id
    );
    if (!isParticipant) return res.status(403).json({ error: 'This tutoring session is not assigned to your account.' });
    const ticket = jwt.sign(
      { id: req.auth.id, role: req.auth.role, roomId, sessionId: String(session._id) },
      process.env.JWT_SECRET,
      { expiresIn: '5m', audience: 'filo-call' },
    );
    const doubt = await Doubt.findById(session.doubtId).select('question subject classLevel').lean();
    return res.json({ ticket, sessionId: String(session._id), doubt });
  } catch (error) {
    return next(error);
  }
});

app.get('/api/tutoring/sessions/:id/status', auth(), async (req, res, next) => {
  try {
    if (!/^[a-f\d]{24}$/i.test(req.params.id)) return res.status(400).json({ error: 'Invalid session id.' });
    if (!['student', 'tutor'].includes(req.auth.role)) return res.status(403).json({ error: 'This session is not available to your account.' });
    const session = await Session.findOne({ _id: req.params.id }).select('status studentId tutorId secondJoinedAt').lean();
    const isParticipant = session && (
      req.auth.role === 'student' ? session.studentId === req.auth.id : session.tutorId === req.auth.id
    );
    if (!isParticipant) return res.status(404).json({ error: 'Session not found.' });
    return res.json({ status: session.status, secondJoinedAt: session.secondJoinedAt || null });
  } catch (error) {
    return next(error);
  }
});

app.post('/api/tutoring/sessions/:id/cancel', auth(), async (req, res, next) => {
  try {
    if (!/^[a-f\d]{24}$/i.test(req.params.id)) return res.status(400).json({ error: 'Invalid session id.' });
    if (!['student', 'tutor'].includes(req.auth.role)) return res.status(403).json({ error: 'This session is not available to your account.' });
    const participantFilter = req.auth.role === 'student'
      ? { studentId: req.auth.id }
      : { tutorId: req.auth.id };
    const endedAt = new Date();
    const session = await Session.findOneAndUpdate({
      _id: req.params.id,
      status: 'live',
      secondJoinedAt: null,
      ...participantFilter,
    }, {
      $set: {
        status: 'ended',
        endedAt,
        endReason: 'intentional_leave',
        endedByRole: req.auth.role,
        durationSec: 0,
      },
    }, { returnDocument: 'after' }).lean();
    if (!session) {
      const current = await Session.findOne({ _id: req.params.id, ...participantFilter }).select('status').lean();
      if (current?.status === 'ended') return res.json({ ended: true });
      return res.status(409).json({ error: 'This session has already started or is no longer available.' });
    }
    await Promise.all([
      Student.updateOne({ _id: session.studentId }, {
        $set: { availability: 'Not busy', activeDoubtId: null },
      }),
      Tutor.updateOne({ _id: session.tutorId, accountStatus: 'busy' }, {
        $set: { accountStatus: 'online' },
      }),
      Doubt.updateOne({ _id: session.doubtId, status: { $in: ['pending', 'accepted'] } }, {
        $set: { status: 'ended' },
      }),
    ]);
    return res.json({ ended: true });
  } catch (error) {
    return next(error);
  }
});

app.post('/api/tutoring/doubts', auth('student'), async (req, res, next) => {
  try {
    const question = typeof req.body.question === 'string' ? req.body.question.trim() : '';
    const subject = req.body.subject;
    if (question.length > 3000 || (question.length === 0 && !req.body.hasImage)) {
      return res.status(400).json({ error: 'Add a question or image, up to 3,000 characters.' });
    }
    if (!subjects.includes(subject)) return res.status(400).json({ error: 'Choose a valid subject.' });
    const unreviewedSession = await Session.exists({
      studentId: req.auth.id,
      status: 'ended',
      rating: null,
    });
    if (unreviewedSession) return res.status(409).json({ error: 'Please rate your last tutoring session before posting another doubt.' });
    const student = await Student.findById(req.auth.id).select('name classLevel availability');
    if (!student) return res.status(404).json({ error: 'Student account not found.' });
    if (student.availability === 'Busy') return res.status(409).json({ error: 'Finish your current tutoring session before posting another doubt.' });
    const doubt = await Doubt.create({
      studentId: req.auth.id,
      studentName: student.name,
      classLevel: student.classLevel,
      question,
      subject,
      status: 'draft',
    });
    return res.status(201).json({ doubtId: String(doubt._id) });
  } catch (error) {
    return next(error);
  }
});

app.put('/api/tutoring/doubts/:id/image', auth('student'), express.raw({ type: 'image/*', limit: '5mb' }), async (req, res, next) => {
  try {
    if (!/^[a-f\d]{24}$/i.test(req.params.id)) return res.status(400).json({ error: 'Invalid doubt id.' });
    const contentType = req.get('content-type')?.split(';')[0].toLowerCase();
    const extensions = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp' };
    if (!extensions[contentType] || !Buffer.isBuffer(req.body) || !req.body.length) {
      return res.status(400).json({ error: 'Upload a JPEG, PNG, or WebP image.' });
    }
    if (!recordingBucket || !process.env.AWS_ENDPOINT_URL_S3 ||
        !process.env.AWS_ACCESS_KEY_ID || !process.env.AWS_SECRET_ACCESS_KEY) {
      return res.status(503).json({ error: 'Image storage is not configured.' });
    }
    const doubt = await Doubt.findOne({ _id: req.params.id, studentId: req.auth.id, status: 'draft' });
    if (!doubt) return res.status(404).json({ error: 'Draft doubt not found.' });
    const imageKey = `doubts/${req.auth.id}/${doubt.id}/${randomUUID()}.${extensions[contentType]}`;
    await recordingStore.send(new PutObjectCommand({
      Bucket: recordingBucket,
      Key: imageKey,
      Body: req.body,
      ContentType: contentType,
    }));
    doubt.imageKey = imageKey;
    await doubt.save();
    return res.json({ uploaded: true });
  } catch (error) {
    return next(error);
  }
});

app.post('/api/tutoring/doubts/:id/connect', auth('student'), async (req, res, next) => {
  try {
    if (!/^[a-f\d]{24}$/i.test(req.params.id)) return res.status(400).json({ error: 'Invalid doubt id.' });
    const doubt = await Doubt.findOne({ _id: req.params.id, studentId: req.auth.id });
    if (!doubt) return res.status(404).json({ error: 'Doubt not found.' });
    if (doubt.status === 'pending' || doubt.status === 'accepted') {
      return res.json({ status: doubt.status, roomId: doubt.roomId, sessionId: doubt.sessionId });
    }
    if (doubt.status !== 'draft') return res.status(409).json({ error: 'This doubt can no longer be sent to tutors.' });
    if (!doubt.question && !doubt.imageKey) {
      return res.status(400).json({ error: 'Add a question or upload an image before connecting.' });
    }
    const unreviewedSession = await Session.exists({
      studentId: req.auth.id,
      status: 'ended',
      rating: null,
    });
    if (unreviewedSession) return res.status(409).json({ error: 'Please rate your last tutoring session before posting another doubt.' });
    const student = await Student.findById(req.auth.id).select('availability activeDoubtId');
    if (!student || student.availability === 'Busy' || student.activeDoubtId) {
      return res.status(409).json({ error: 'Finish your current tutoring request before starting another.' });
    }
    const classFilter = doubt.classLevel < 5
      ? {}
      : { teachesFrom: { $lte: doubt.classLevel }, teachesTo: { $gte: doubt.classLevel } };
    const matchingTutors = await Tutor.find({
      accountStatus: 'online',
      accountBehaviour: { $nin: ['Not activated', 'Suspended', 'Marked for deletion'] },
      $and: [
        { $or: [{ subjects: doubt.subject }, { subject: doubt.subject }, { subject: new RegExp(`(^|,\\s*)${doubt.subject}(\\s*,|$)`, 'i') }] },
        classFilter,
      ],
    }).select('_id rating ratingCount').sort({ rating: -1, ratingCount: -1, createdAt: 1 }).lean();
    if (!matchingTutors.length) {
      doubt.status = 'unmatched';
      await doubt.save();
      return res.json({ status: 'unmatched' });
    }
    const candidateTutorIds = matchingTutors.map((tutor) => String(tutor._id));
    const lockedStudent = await Student.findOneAndUpdate({
      _id: req.auth.id,
      availability: 'Not busy',
      $or: [{ activeDoubtId: null }, { activeDoubtId: { $exists: false } }],
    }, { $set: { activeDoubtId: String(doubt._id) } }, { returnDocument: 'after' });
    if (!lockedStudent) return res.status(409).json({ error: 'Finish your current tutoring request before starting another.' });
    const pendingDoubt = await Doubt.findOneAndUpdate({
      _id: doubt._id,
      studentId: req.auth.id,
      status: 'draft',
    }, { $set: { status: 'pending', candidateTutorIds } }, { returnDocument: 'after' });
    if (!pendingDoubt) {
      await Student.updateOne({ _id: req.auth.id, activeDoubtId: String(doubt._id) }, { $set: { activeDoubtId: null } });
      return res.status(409).json({ error: 'This doubt has already been sent.' });
    }
    return res.json({ status: 'pending', eligibleTutors: candidateTutorIds.length });
  } catch (error) {
    return next(error);
  }
});

app.get('/api/tutoring/active', auth('student'), async (req, res, next) => {
  try {
    const student = await Student.findById(req.auth.id).select('activeDoubtId');
    if (!student?.activeDoubtId) {
      const session = await Session.findOne({
        studentId: req.auth.id,
        status: 'ended',
        rating: null,
      }).select('_id').sort({ endedAt: -1 }).lean();
      return res.json({ doubt: null, reviewSessionId: session ? String(session._id) : null });
    }
    const doubt = await Doubt.findOne({
      _id: student.activeDoubtId,
      studentId: req.auth.id,
      status: { $in: ['pending', 'accepted'] },
    }).select('status roomId sessionId').lean();
    if (!doubt) {
      await Student.updateOne({ _id: req.auth.id, activeDoubtId: student.activeDoubtId }, { $set: { activeDoubtId: null } });
      const session = await Session.findOne({
        studentId: req.auth.id,
        status: 'ended',
        rating: null,
      }).select('_id').sort({ endedAt: -1 }).lean();
      return res.json({ doubt: null, reviewSessionId: session ? String(session._id) : null });
    }
    return res.json({ doubt: { id: String(doubt._id), ...doubt } });
  } catch (error) {
    return next(error);
  }
});

app.get('/api/tutoring/doubts/:id', auth(), async (req, res, next) => {
  try {
    if (!/^[a-f\d]{24}$/i.test(req.params.id)) return res.status(400).json({ error: 'Invalid doubt id.' });
    if (!['student', 'tutor'].includes(req.auth.role)) return res.status(403).json({ error: 'This doubt is not available to your account.' });
    const query = req.auth.role === 'student'
      ? { _id: req.params.id, studentId: req.auth.id }
      : { _id: req.params.id, $or: [{ status: 'pending', candidateTutorIds: req.auth.id }, { tutorId: req.auth.id }] };
    const doubt = await Doubt.findOne(query).select('status roomId sessionId tutorId').lean();
    if (!doubt) return res.status(404).json({ error: 'Doubt not found.' });
    return res.json({ doubt: { ...doubt, id: String(doubt._id) } });
  } catch (error) {
    return next(error);
  }
});

app.get('/api/tutoring/offers', auth('tutor'), async (req, res, next) => {
  try {
    const tutor = await Tutor.findById(req.auth.id).select('accountStatus');
    if (!tutor || tutor.accountStatus !== 'online') return res.json({ offers: [] });
    const offers = await Doubt.find({
      status: 'pending',
      candidateTutorIds: req.auth.id,
    }).select('studentName classLevel question subject imageKey createdAt').sort({ createdAt: 1 }).lean();
    const formattedOffers = await Promise.all(offers.map(async ({ imageKey, ...offer }) => ({
      ...offer,
      id: String(offer._id),
      imageUrl: imageKey && recordingBucket && process.env.AWS_ENDPOINT_URL_S3
        && process.env.AWS_ACCESS_KEY_ID && process.env.AWS_SECRET_ACCESS_KEY
        ? await getSignedUrl(recordingStore, new GetObjectCommand({
          Bucket: recordingBucket,
          Key: imageKey,
        }), { expiresIn: 300 })
        : null,
    })));
    return res.json({ offers: formattedOffers });
  } catch (error) {
    return next(error);
  }
});

app.post('/api/tutoring/doubts/:id/accept', auth('tutor'), async (req, res, next) => {
  let offeredDoubt;
  let lockedTutor;
  let lockedStudent;
  let session;
  let doubt;
  try {
    if (!/^[a-f\d]{24}$/i.test(req.params.id)) return res.status(400).json({ error: 'Invalid doubt id.' });
    offeredDoubt = await Doubt.findOne({
      _id: req.params.id,
      status: 'pending',
      candidateTutorIds: req.auth.id,
    }).lean();
    if (!offeredDoubt) return res.status(409).json({ error: 'This tutoring request has already been accepted.' });
    lockedTutor = await Tutor.findOneAndUpdate({
      _id: req.auth.id,
      accountStatus: 'online',
      accountBehaviour: { $nin: ['Not activated', 'Suspended', 'Marked for deletion'] },
    }, { $set: { accountStatus: 'busy' } }, { returnDocument: 'after' });
    if (!lockedTutor) return res.status(409).json({ error: 'You are no longer available for a tutoring session.' });
    lockedStudent = await Student.findOneAndUpdate({
      _id: offeredDoubt.studentId,
      availability: 'Not busy',
      activeDoubtId: String(offeredDoubt._id),
    }, { $set: { availability: 'Busy' } }, { returnDocument: 'after' });
    if (!lockedStudent) {
      await Tutor.updateOne({ _id: req.auth.id, accountStatus: 'busy' }, { $set: { accountStatus: 'online' } });
      return res.status(409).json({ error: 'The student is no longer available for this request.' });
    }
    const roomId = randomUUID().replaceAll('-', '');
    session = await Session.create({
      roomId,
      status: 'live',
      doubtId: offeredDoubt._id,
      studentId: offeredDoubt.studentId,
      tutorId: req.auth.id,
      startedAt: new Date(),
      participants: [],
    });
    doubt = await Doubt.findOneAndUpdate({
      _id: offeredDoubt._id,
      status: 'pending',
      candidateTutorIds: req.auth.id,
    }, {
      $set: {
        status: 'accepted',
        tutorId: req.auth.id,
        sessionId: String(session._id),
        roomId,
        acceptedAt: new Date(),
      },
    }, { returnDocument: 'after' });
    if (!doubt) {
      await Session.updateOne({ _id: session._id, status: 'live' }, {
        $set: { status: 'ended', endedAt: new Date(), endReason: 'error' },
      });
      await Student.updateOne({ _id: offeredDoubt.studentId, activeDoubtId: String(offeredDoubt._id) }, {
        $set: { availability: 'Not busy', activeDoubtId: null },
      });
      await Tutor.updateOne({ _id: req.auth.id, accountStatus: 'busy' }, { $set: { accountStatus: 'online' } });
      return res.status(409).json({ error: 'Another tutor accepted this request first.' });
    }
    return res.json({ sessionId: String(session._id), roomId });
  } catch (error) {
    if (lockedStudent && offeredDoubt) {
      await Student.updateOne({ _id: lockedStudent._id, activeDoubtId: String(offeredDoubt._id) }, {
        $set: { availability: 'Not busy' },
      });
    }
    if (lockedTutor) {
      await Tutor.updateOne({ _id: lockedTutor._id, accountStatus: 'busy' }, { $set: { accountStatus: 'online' } });
    }
    if (session) {
      await Session.updateOne({ _id: session._id, status: 'live' }, {
        $set: { status: 'ended', endedAt: new Date(), endReason: 'error' },
      });
    }
    return next(error);
  }
});

app.get('/api/tutoring/sessions/:id', auth('student'), async (req, res, next) => {
  try {
    if (!/^[a-f\d]{24}$/i.test(req.params.id)) return res.status(400).json({ error: 'Invalid session id.' });
    const session = await Session.findOne({
      _id: req.params.id,
      studentId: req.auth.id,
    }).select('status doubtId tutorId startedAt endedAt durationSec rating feedback reviewedAt').lean();
    if (!session) return res.status(404).json({ error: 'Completed session not found.' });
    if (session.status !== 'ended') return res.status(202).json({ ready: false });
    const doubt = await Doubt.findById(session.doubtId).select('question subject classLevel imageKey').lean();
    const tutor = await Tutor.findById(session.tutorId).select('name').lean();
    return res.json({ session, doubt, tutorName: tutor?.name || 'your tutor' });
  } catch (error) {
    return next(error);
  }
});

app.post('/api/tutoring/sessions/:id/review', auth('student'), async (req, res, next) => {
  try {
    if (!/^[a-f\d]{24}$/i.test(req.params.id)) return res.status(400).json({ error: 'Invalid session id.' });
    const rating = Number(req.body.rating);
    const feedback = typeof req.body.feedback === 'string' ? req.body.feedback.trim() : '';
    if (!Number.isInteger(rating) || rating < 1 || rating > 5) {
      return res.status(400).json({ error: 'Choose a star rating from 1 to 5.' });
    }
    if (feedback.length > 1000) return res.status(400).json({ error: 'Feedback must be 1,000 characters or fewer.' });
    const session = await Session.findOneAndUpdate({
      _id: req.params.id,
      studentId: req.auth.id,
      status: 'ended',
      rating: null,
    }, { $set: { rating, feedback, reviewedAt: new Date() } }, { returnDocument: 'after' }).lean();
    if (!session) return res.status(409).json({ error: 'This session has already been reviewed or is not ready for review.' });
    const [ratingSummary] = await Session.aggregate([
      { $match: { tutorId: session.tutorId, rating: { $gte: 1 } } },
      { $group: { _id: null, rating: { $avg: '$rating' }, ratingCount: { $sum: 1 } } },
    ]);
    if (ratingSummary) {
      await Tutor.updateOne({ _id: session.tutorId }, {
        $set: {
          rating: Number(ratingSummary.rating.toFixed(2)),
          ratingCount: ratingSummary.ratingCount,
        },
      });
    }
    return res.json({ submitted: true });
  } catch (error) {
    return next(error);
  }
});

app.get('/api/tutoring/doubts/:id/image-url', auth(), async (req, res, next) => {
  try {
    if (!/^[a-f\d]{24}$/i.test(req.params.id)) return res.status(400).json({ error: 'Invalid doubt id.' });
    const query = req.auth.role === 'student'
      ? { _id: req.params.id, studentId: req.auth.id }
      : { _id: req.params.id, $or: [{ status: 'pending', candidateTutorIds: req.auth.id }, { tutorId: req.auth.id }] };
    const doubt = await Doubt.findOne(query).select('imageKey').lean();
    if (!doubt) return res.status(404).json({ error: 'Doubt not found.' });
    if (!doubt.imageKey) return res.status(404).json({ error: 'This doubt has no image.' });
    if (!recordingBucket || !process.env.AWS_ENDPOINT_URL_S3 ||
        !process.env.AWS_ACCESS_KEY_ID || !process.env.AWS_SECRET_ACCESS_KEY) {
      return res.status(503).json({ error: 'Image storage is not configured.' });
    }
    const url = await getSignedUrl(recordingStore, new GetObjectCommand({
      Bucket: recordingBucket,
      Key: doubt.imageKey,
    }), { expiresIn: 300 });
    return res.json({ url, expiresIn: 300 });
  } catch (error) {
    return next(error);
  }
});

app.get('/api/classes/recordings', auth(), async (req, res, next) => {
  try {
    const query = {
      status: 'ended',
      'participants.userId': req.auth.id,
    };
    const { error, startedAt } = parseStartedAtRange(req.query.from, req.query.to);
    if (error) return res.status(400).json({ error });
    if (Object.keys(startedAt).length) query.startedAt = startedAt;
    if (req.query.after !== undefined) {
      if (typeof req.query.after !== 'string' || !/^[a-f\d]{24}$/i.test(req.query.after)) {
        return res.status(400).json({ error: 'Invalid recording history cursor.' });
      }
      const cursor = await Session.findOne({ ...query, _id: req.query.after }).select('_id startedAt').lean();
      if (!cursor) return res.status(400).json({ error: 'That recording history page is no longer available. Refresh and try again.' });
      query.$or = [
        { startedAt: { $lt: cursor.startedAt } },
        { startedAt: cursor.startedAt, _id: { $lt: cursor._id } },
      ];
    }
    const page = await Session.find(query)
      .select('startedAt endedAt durationSec recordingKey recordingDeletedAt')
      .sort({ startedAt: -1, _id: -1 }).limit(11).lean();
    const hasMore = page.length > 10;
    const sessions = page.slice(0, 10);
    const nextCursor = hasMore ? String(sessions.at(-1)._id) : null;
    return res.json({
      sessions: sessions.map(({ recordingKey, ...session }) => ({
        ...session,
        hasRecording: Boolean(recordingKey),
      })),
      nextCursor,
    });
  } catch (error) {
    return next(error);
  }
});

async function recordingUrl(sessionId, allowedUserId) {
  if (!/^[a-f\d]{24}$/i.test(sessionId)) return { status: 400, error: 'Invalid class id.' };
  const query = { _id: sessionId, recordingKey: { $ne: null } };
  if (allowedUserId) query['participants.userId'] = allowedUserId;
  const session = await Session.findOne(query).select('recordingKey').lean();
  if (!session) return { status: 404, error: 'Recording not found.' };
  if (!recordingBucket || !process.env.AWS_ENDPOINT_URL_S3 ||
      !process.env.AWS_ACCESS_KEY_ID || !process.env.AWS_SECRET_ACCESS_KEY) {
    return { status: 503, error: 'Recording storage is not configured.' };
  }
  const url = await getSignedUrl(recordingStore, new GetObjectCommand({
    Bucket: recordingBucket,
    Key: session.recordingKey,
  }), { expiresIn: 300 });
  return { status: 200, url, expiresIn: 300 };
}

app.get('/api/classes/recordings/:id/url', auth(), async (req, res, next) => {
  try {
    const result = await recordingUrl(req.params.id, req.auth.id);
    return res.status(result.status).json(result.status === 200
      ? { url: result.url, expiresIn: result.expiresIn }
      : { error: result.error });
  } catch (error) {
    return next(error);
  }
});

app.get('/api/admin/live', auth('admin'), async (_req, res) => {
  const workerUrl = process.env.PUBLIC_WORKER_HTTP_URL;
  if (!workerUrl || !process.env.INTERNAL_API_SECRET) {
    return res.json({ activeRooms: 0, sessions: [], unavailable: true });
  }
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 2500);
  try {
    const response = await fetch(`${workerUrl.replace(/\/$/, '')}/internal/sessions`, {
      headers: { authorization: `Bearer ${process.env.INTERNAL_API_SECRET}` },
      signal: controller.signal,
    });
    if (!response.ok) throw new Error(`Worker returned ${response.status}`);
    return res.json(await response.json());
  } catch (error) {
    console.error('Could not load worker metrics:', error.message);
    return res.json({ activeRooms: 0, sessions: [], unavailable: true });
  } finally {
    clearTimeout(timeout);
  }
});

app.get('/api/admin/sessions', auth('admin'), async (req, res, next) => {
  try {
    const status = req.query.status === 'live' ? 'live' : 'ended';
    const { error, startedAt } = parseStartedAtRange(req.query.from, req.query.to);
    if (error) return res.status(400).json({ error });
    const query = { status };
    if (Object.keys(startedAt).length) query.startedAt = startedAt;
    const sessions = await Session.find(query)
      .select('roomId status startedAt secondJoinedAt endedAt durationSec wasSoloOnly peakParticipants endReason endedByRole endedByPeerId recordingKey recordingDeletedAt participants studentId tutorId doubtId rating feedback reviewedAt')
      .sort(status === 'live' ? { startedAt: -1 } : { endedAt: -1 }).limit(100).lean();
    return res.json({ sessions });
  } catch (error) {
    return next(error);
  }
});

app.get('/api/admin/sessions/:id', auth('admin'), async (req, res, next) => {
  try {
    if (!/^[a-f\d]{24}$/i.test(req.params.id)) return res.status(400).json({ error: 'Invalid session id.' });
    const session = await Session.findById(req.params.id).lean();
    if (!session) return res.status(404).json({ error: 'Session not found.' });
    const [student, tutor, doubt] = await Promise.all([
      session.studentId ? Student.findById(session.studentId).select('name email classLevel').lean() : null,
      session.tutorId ? Tutor.findById(session.tutorId).select('name email teachesFrom teachesTo subjects').lean() : null,
      session.doubtId ? Doubt.findById(session.doubtId).select('question subject classLevel imageKey createdAt').lean() : null,
    ]);
    const profiles = { student, tutor };
    const participants = (session.participants || []).map((participant) => ({
      ...participant,
      name: profiles[participant.role]?.name || 'Deleted account',
      email: profiles[participant.role]?.email || null,
    }));
    let imageUrl = null;
    if (doubt?.imageKey && recordingBucket && process.env.AWS_ENDPOINT_URL_S3 &&
        process.env.AWS_ACCESS_KEY_ID && process.env.AWS_SECRET_ACCESS_KEY) {
      imageUrl = await getSignedUrl(recordingStore, new GetObjectCommand({
        Bucket: recordingBucket,
        Key: doubt.imageKey,
      }), { expiresIn: 300 });
    }
    return res.json({
      session,
      participants,
      participantAttendanceKnown: Array.isArray(session.participants) &&
        session.participants.every((participant) => participant.joinedAt),
      student,
      tutor,
      doubt: doubt ? {
        id: String(doubt._id),
        question: doubt.question,
        subject: doubt.subject,
        classLevel: doubt.classLevel,
        createdAt: doubt.createdAt,
        hasImage: Boolean(doubt.imageKey),
        imageUrl,
      } : null,
    });
  } catch (error) {
    return next(error);
  }
});

app.get('/api/admin/recording/:id', auth('admin'), async (req, res, next) => {
  try {
    const result = await recordingUrl(req.params.id);
    return res.status(result.status).json(result.status === 200
      ? { url: result.url, expiresIn: result.expiresIn }
      : { error: result.error });
  } catch (error) {
    return next(error);
  }
});

app.delete('/api/admin/sessions/:id/recording', auth('admin'), async (req, res, next) => {
  try {
    if (!/^[a-f\d]{24}$/i.test(req.params.id)) return res.status(400).json({ error: 'Invalid session id.' });
    const session = await Session.findById(req.params.id).select('recordingKey').lean();
    if (!session) return res.status(404).json({ error: 'Session not found.' });
    if (!session.recordingKey) return res.status(404).json({ error: 'This session has no recording.' });
    if (!recordingBucket || !process.env.AWS_ENDPOINT_URL_S3 ||
        !process.env.AWS_ACCESS_KEY_ID || !process.env.AWS_SECRET_ACCESS_KEY) {
      return res.status(503).json({ error: 'Recording storage is not configured.' });
    }
    await recordingStore.send(new DeleteObjectCommand({
      Bucket: recordingBucket,
      Key: session.recordingKey,
    }));
    const recordingDeletedAt = new Date();
    const result = await Session.updateOne({ _id: req.params.id, recordingKey: session.recordingKey }, {
      $set: { recordingKey: null, recordingDeletedAt },
    });
    if (!result.modifiedCount) return res.status(409).json({ error: 'The recording changed. Refresh the session and try again.' });
    return res.json({ deleted: true, recordingDeletedAt });
  } catch (error) {
    return next(error);
  }
});

app.delete('/api/admin/doubts/:id/image', auth('admin'), async (req, res, next) => {
  try {
    if (!/^[a-f\d]{24}$/i.test(req.params.id)) return res.status(400).json({ error: 'Invalid doubt id.' });
    const doubt = await Doubt.findById(req.params.id).select('imageKey').lean();
    if (!doubt) return res.status(404).json({ error: 'Doubt not found.' });
    if (!doubt.imageKey) return res.status(404).json({ error: 'This doubt has no image.' });
    if (!recordingBucket || !process.env.AWS_ENDPOINT_URL_S3 ||
        !process.env.AWS_ACCESS_KEY_ID || !process.env.AWS_SECRET_ACCESS_KEY) {
      return res.status(503).json({ error: 'Image storage is not configured.' });
    }
    await recordingStore.send(new DeleteObjectCommand({
      Bucket: recordingBucket,
      Key: doubt.imageKey,
    }));
    const result = await Doubt.updateOne({ _id: req.params.id, imageKey: doubt.imageKey }, {
      $set: { imageKey: null },
    });
    if (!result.modifiedCount) return res.status(409).json({ error: 'The image changed. Refresh the session and try again.' });
    return res.json({ deleted: true });
  } catch (error) {
    return next(error);
  }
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
    if (req.auth.role !== 'tutor') {
      return res.status(403).json({ error: 'Student availability is managed automatically.' });
    }
    if (!['online', 'offline'].includes(req.body.status)) {
      return res.status(400).json({ error: 'Choose online or offline.' });
    }
    const profile = await Tutor.findOneAndUpdate({
      _id: req.auth.id,
      accountStatus: { $in: ['online', 'offline'] },
      accountBehaviour: { $nin: ['Not activated', 'Suspended', 'Marked for deletion'] },
    }, { $set: { accountStatus: req.body.status } }, { returnDocument: 'after' });
    if (!profile) return res.status(409).json({ error: 'Your availability cannot be changed during a tutoring session.' });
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
      ? ['name', 'email', 'classLevel', 'accountBehaviour']
      : ['name', 'email', 'teachesFrom', 'teachesTo', 'subjects', 'description', 'rating', 'ratingCount', 'accountStatus', 'reviewStatus', 'accountBehaviour'];
    const unknownField = Object.keys(incoming).find((key) => !editableFields.includes(key));
    if (unknownField) return res.status(400).json({ error: `The ${unknownField} field cannot be edited here.` });
    const allowedAccountBehaviours = role === 'student' ? studentAccountBehaviours : tutorAccountBehaviours;
    if (incoming.accountBehaviour && !allowedAccountBehaviours.includes(incoming.accountBehaviour)) {
      return res.status(400).json({ error: 'Invalid account behaviour.' });
    }
    if (role === 'tutor') {
      if (incoming.accountStatus && !['online', 'offline', 'busy'].includes(incoming.accountStatus)) {
        return res.status(400).json({ error: 'Invalid tutor availability status.' });
      }
      if (incoming.accountStatus === 'busy' && record.accountStatus !== 'busy') {
        return res.status(400).json({ error: 'Tutor busy status is managed automatically during sessions.' });
      }
      if (record.accountStatus === 'busy' && incoming.accountStatus && incoming.accountStatus !== 'busy') {
        return res.status(409).json({ error: 'Tutor availability cannot be changed during a session.' });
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
  if (error.type === 'entity.too.large') {
    return res.status(413).json({ error: 'The image must be 5 MB or smaller.' });
  }
  return res.status(500).json({ error: 'Something went wrong. Please try again.' });
});

async function start() {
  if (!(process.env.MONGODB_URI || process.env.MONGO_URI) || !process.env.JWT_SECRET) {
    throw new Error('MONGODB_URI and JWT_SECRET must be set in the environment.');
  }
  await mongoose.connect(process.env.MONGODB_URI || process.env.MONGO_URI, {
    dbName: 'filo',
    maxPoolSize: 20,
    serverSelectionTimeoutMS: 8000,
    autoIndex: process.env.NODE_ENV !== 'production',
  });
  await Promise.all([Identity.init(), Student.init(), Tutor.init(), LoginThrottle.init(), Session.init(), Doubt.init()]);
  await migrateAccountBehaviour();
  await transitionExpiredNewAccounts();
  app.listen(port, '0.0.0.0', () => console.log(`Filo API listening on ${port}`));
}

start().catch((error) => {
  console.error('Unable to start Filo API:', error.message);
  process.exitCode = 1;
});
