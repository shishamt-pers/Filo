import mongoose from "mongoose";

const sessionSchema = new mongoose.Schema({
  roomId: { type: String, required: true, index: true },
  status: { type: String, enum: ["live", "ended"], required: true },
  doubtId: { type: mongoose.Schema.Types.ObjectId, ref: "Doubt", default: null },
  studentId: { type: String, default: null },
  tutorId: { type: String, default: null },
  startedAt: { type: Date, required: true },
  secondJoinedAt: Date,
  endedAt: Date,
  durationSec: { type: Number, default: 0 },
  wasSoloOnly: { type: Boolean, default: true },
  peakParticipants: { type: Number, enum: [1, 2], default: 1 },
  endReason: {
    type: String,
    enum: ["peer_left", "intentional_leave", "network_issue", "connection_lost", "timeout_25m", "error", "closed"],
  },
  endedByRole: { type: String, enum: ["student", "tutor"], default: null },
  endedByPeerId: { type: String, default: null },
  recordingKey: { type: String, default: null },
  recordingDeletedAt: { type: Date, default: null },
  rating: { type: Number, min: 1, max: 5, default: null },
  feedback: { type: String, maxlength: 1000, default: "" },
  reviewedAt: { type: Date, default: null },
  participants: {
    type: [{
      userId: { type: String, required: true },
      role: { type: String, enum: ["student", "tutor"], required: true },
      joinedAt: { type: Date },
    }],
    default: [],
  },
}, { versionKey: false });

sessionSchema.index({ status: 1, startedAt: -1 });
sessionSchema.index({ endedAt: -1 });
sessionSchema.index({ "participants.userId": 1, endedAt: -1 });
sessionSchema.index({ studentId: 1, status: 1 });
sessionSchema.index({ tutorId: 1, status: 1 });

export const Session = mongoose.models.Session || mongoose.model("Session", sessionSchema);

const doubtSchema = new mongoose.Schema({
  studentId: { type: String, required: true, index: true },
  studentName: { type: String, required: true },
  classLevel: { type: Number, required: true, min: 1, max: 12 },
  question: { type: String, maxlength: 3000, default: "" },
  subject: { type: String, required: true },
  imageKey: { type: String, default: null },
  status: {
    type: String,
    enum: ["draft", "pending", "accepted", "ended", "unmatched", "cancelled"],
    default: "draft",
    index: true,
  },
  candidateTutorIds: { type: [String], default: [] },
  tutorId: { type: String, default: null },
  sessionId: { type: String, default: null },
  roomId: { type: String, default: null },
  acceptedAt: { type: Date, default: null },
}, { timestamps: true, versionKey: false });

doubtSchema.index({ status: 1, candidateTutorIds: 1, createdAt: 1 });

export const Doubt = mongoose.models.Doubt || mongoose.model("Doubt", doubtSchema);

const throttleSchema = new mongoose.Schema({
  key: { type: String, required: true, unique: true },
  count: { type: Number, default: 0 },
  windowEnds: { type: Date, required: true, index: { expires: 0 } },
}, { versionKey: false });

export const LoginThrottle = mongoose.models.LoginThrottle || mongoose.model("LoginThrottle", throttleSchema);

export async function connectMongo() {
  const uri = process.env.MONGODB_URI || process.env.MONGO_URI;
  if (!uri) throw new Error("MONGODB_URI is required");
  if (mongoose.connection.readyState === 1) return;
  await mongoose.connect(uri, {
    dbName: "filo",
    maxPoolSize: 20,
    serverSelectionTimeoutMS: 8000,
    autoIndex: process.env.NODE_ENV !== "production",
  });
}
