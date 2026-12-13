import mongoose from 'mongoose';

const { Schema } = mongoose;

const identitySchema = new Schema({
  email: { type: String, required: true, unique: true, lowercase: true, trim: true },
  role: { type: String, required: true, enum: ['student', 'tutor'] },
  profileId: { type: Schema.Types.ObjectId, required: true },
});

const studentSchema = new Schema({
  name: { type: String, required: true, trim: true },
  email: { type: String, required: true, unique: true, lowercase: true, trim: true },
  passwordHash: { type: String, required: true, select: false },
  classLevel: { type: Number, required: true, min: 1, max: 12 },
  availability: {
    type: String,
    enum: ['Busy', 'Not busy'],
    default: 'Not busy',
  },
  activeDoubtId: { type: String, default: null },
  accountBehaviour: {
    type: String,
    enum: ['New', 'Flagged', 'Normal', 'Marked for deletion', 'Suspended'],
    default: 'New',
  },
  accountBehaviourSince: { type: Date, default: Date.now },
}, { timestamps: true });

const tutorSchema = new Schema({
  name: { type: String, required: true, trim: true },
  email: { type: String, required: true, unique: true, lowercase: true, trim: true },
  passwordHash: { type: String, required: true, select: false },
  teachesFrom: { type: Number, required: true, min: 5, max: 12 },
  teachesTo: { type: Number, required: true, min: 5, max: 12 },
  subject: { type: String, required: true, trim: true },
  subjects: { type: [{ type: String, trim: true }], default: [] },
  description: { type: String, required: true, trim: true, minlength: 1 },
  rating: { type: Number, min: 0, max: 5, default: 0 },
  ratingCount: { type: Number, min: 0, default: 0 },
  accountStatus: { type: String, enum: ['online', 'offline', 'busy'], default: 'offline' },
  reviewStatus: {
    type: String,
    enum: ['Good', 'Average', 'Not acceptable', 'Excellent', 'Acceptable', 'Flagged', 'Sent for deactivation'],
    default: 'Good',
  },
  accountBehaviour: {
    type: String,
    enum: ['Not activated', 'New', 'Flagged', 'Normal', 'Marked for deletion', 'Suspended'],
    default: 'Not activated',
  },
  accountBehaviourSince: { type: Date, default: Date.now },
}, { timestamps: true });

export const Identity = mongoose.model('Identity', identitySchema);
export const Student = mongoose.model('Student', studentSchema);
export const Tutor = mongoose.model('Tutor', tutorSchema);
