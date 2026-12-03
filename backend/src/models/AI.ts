import mongoose, { Schema } from 'mongoose';

const chunkSchema = new Schema({
  courseId: { type: Schema.Types.ObjectId, ref: 'Course', required: true, index: true },
  moduleId: { type: Schema.Types.ObjectId }, lectureId: { type: Schema.Types.ObjectId }, resourceId: { type: Schema.Types.ObjectId },
  sourceTitle: { type: String, required: true }, chunkText: { type: String, required: true }, embedding: { type: [Number], default: [] },
  // Records the model + dimension that produced the vector. Retrieval filters
  // to one embedding space so legacy OpenAI vectors are never mixed with Gemini.
  embeddingSpace: { type: String, index: true },
  chunkIndex: { type: Number, required: true }, page: Number, timestampSeconds: Number,
  sourceKey: { type: String, required: true }, status: { type: String, enum: ['pending','processing','completed','failed'], default: 'pending', index: true },
  error: String,
}, { timestamps: true });
chunkSchema.index({ courseId: 1, sourceKey: 1, chunkIndex: 1 }, { unique: true });
chunkSchema.index({ courseId: 1, status: 1, embeddingSpace: 1 });

const messageSchema = new Schema({ role: { type: String, enum: ['user','assistant'], required: true }, content: { type: String, required: true, maxlength: 12000 }, citations: { type: [Schema.Types.Mixed], default: [] }, requestId: { type: String, maxlength: 80 }, generationStatus: { type: String, enum: ['pending','complete','failed'], default: 'complete' } }, { timestamps: true });
const sourceSchema = new Schema({ courseId: { type: Schema.Types.ObjectId, ref: 'Course', required: true, index: true }, moduleId: Schema.Types.ObjectId, lectureId: Schema.Types.ObjectId, resourceId: Schema.Types.ObjectId, sourceKey: { type: String, required: true }, sourceTitle: { type: String, required: true }, status: { type: String, enum: ['pending','processing','completed','failed'], default: 'pending' }, error: String, updatedAt: { type: Date, default: Date.now } }, { timestamps: true });
sourceSchema.index({ courseId: 1, sourceKey: 1 }, { unique: true });
const sessionSchema = new Schema({ user: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true }, course: { type: Schema.Types.ObjectId, ref: 'Course', required: true, index: true }, title: { type: String, default: 'New conversation', maxlength: 160 }, mode: { type: String, enum: ['Beginner','Intermediate','Advanced'], default: 'Intermediate' }, messages: { type: [messageSchema], default: [] } }, { timestamps: true });
sessionSchema.index({ user: 1, course: 1, updatedAt: -1 });

const flashcardSchema = new Schema({ moduleId: { type: Schema.Types.ObjectId, required: true }, front: { type: String, required: true }, back: { type: String, required: true }, difficultBy: [{ type: Schema.Types.ObjectId, ref: 'User' }], reviewedBy: [{ type: Schema.Types.ObjectId, ref: 'User' }], sourceLectureId: Schema.Types.ObjectId }, { timestamps: true });
const studyTaskSchema = new Schema({ day: { type: Date, required: true }, title: { type: String, required: true }, topic: String, course: { type: Schema.Types.ObjectId, ref: 'Course' }, type: { type: String, enum: ['lesson','revision','practice','assignment'], default: 'practice' }, durationMinutes: { type: Number, default: 20 }, completedAt: Date });
const studyPlanSchema = new Schema({ user: { type: Schema.Types.ObjectId, ref: 'User', required: true, unique: true }, goal: { type: String, default: 'Build consistent learning habits' }, dailyMinutes: { type: Number, default: 30 }, weeklyTargets: { type: [String], default: [] }, tasks: { type: [studyTaskSchema], default: [] }, generatedAt: { type: Date, default: Date.now } }, { timestamps: true });
const usageSchema = new Schema({ user: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true }, feature: { type: String, required: true }, inputTokens: Number, outputTokens: Number, createdAt: { type: Date, default: Date.now, expires: 60 * 60 * 24 * 90 } });
export const DocumentChunk = mongoose.model('DocumentChunk', chunkSchema);
export const DocumentSource = mongoose.model('DocumentSource', sourceSchema);
export const TutorSession = mongoose.model('TutorSession', sessionSchema);
export const Flashcard = mongoose.model('Flashcard', flashcardSchema);
export const StudyPlan = mongoose.model('StudyPlan', studyPlanSchema);
export const AIUsage = mongoose.model('AIUsage', usageSchema);
