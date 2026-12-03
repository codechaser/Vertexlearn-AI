import mongoose, { Schema } from 'mongoose';

const learningDaySchema = new Schema({
  user: { type: Schema.Types.ObjectId, ref: 'User', required: true },
  localDate: { type: String, required: true },
  timezone: { type: String, required: true },
  sources: { type: [String], default: [] },
}, { timestamps: true });
learningDaySchema.index({ user: 1, localDate: 1 }, { unique: true });

const badgeSchema = new Schema({ key: { type: String, required: true, unique: true }, title: { type: String, required: true }, description: { type: String, required: true }, icon: { type: String, default: '✦' } }, { timestamps: true });
const userBadgeSchema = new Schema({ user: { type: Schema.Types.ObjectId, ref: 'User', required: true }, badge: { type: Schema.Types.ObjectId, ref: 'Badge', required: true }, earnedAt: { type: Date, default: Date.now }, context: Schema.Types.Mixed }, { timestamps: true });
userBadgeSchema.index({ user: 1, badge: 1 }, { unique: true });
const streakSchema = new Schema({ user: { type: Schema.Types.ObjectId, ref: 'User', required: true, unique: true }, currentDays: { type: Number, default: 0 }, longestDays: { type: Number, default: 0 }, lastActiveDate: String, calculatedAt: Date }, { timestamps: true });

const courseStudentReviewSchema = new Schema({ course: { type: Schema.Types.ObjectId, ref: 'Course', required: true, index: true }, student: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true }, rating: { type: Number, required: true, min: 1, max: 5 }, body: { type: String, required: true, trim: true, minlength: 3, maxlength: 2000 }, status: { type: String, enum: ['VISIBLE', 'HIDDEN'], default: 'VISIBLE', index: true } }, { timestamps: true });
courseStudentReviewSchema.index({ course: 1, student: 1 }, { unique: true });
courseStudentReviewSchema.index({ course: 1, status: 1, createdAt: -1 });
const reviewReportSchema = new Schema({ review: { type: Schema.Types.ObjectId, ref: 'CourseStudentReview', required: true, index: true }, reporter: { type: Schema.Types.ObjectId, ref: 'User', required: true }, reason: { type: String, required: true, trim: true, maxlength: 1000 }, status: { type: String, enum: ['OPEN', 'RESOLVED', 'DISMISSED'], default: 'OPEN', index: true } }, { timestamps: true });
reviewReportSchema.index({ review: 1, reporter: 1 }, { unique: true });

const activityEventSchema = new Schema({ user: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true }, action: { type: String, required: true }, method: { type: String, required: true }, path: { type: String, required: true }, day: { type: Date, required: true, index: true }, occurredAt: { type: Date, required: true, default: Date.now } }, { timestamps: true });
activityEventSchema.index({ user: 1, day: 1, action: 1, path: 1 }, { unique: true });
const dailyActiveUserSchema = new Schema({ day: { type: Date, required: true, unique: true }, activeUsers: { type: Number, required: true }, eventCount: { type: Number, required: true }, rolledUpAt: { type: Date, required: true } }, { timestamps: true });

export const LearningDay = mongoose.model('LearningDay', learningDaySchema);
export const Badge = mongoose.model('Badge', badgeSchema);
export const UserBadge = mongoose.model('UserBadge', userBadgeSchema);
export const LearningStreak = mongoose.model('LearningStreak', streakSchema);
export const CourseStudentReview = mongoose.model('CourseStudentReview', courseStudentReviewSchema);
export const CourseStudentReviewReport = mongoose.model('CourseStudentReviewReport', reviewReportSchema);
export const UserActivityEvent = mongoose.model('UserActivityEvent', activityEventSchema);
export const DailyActiveUser = mongoose.model('DailyActiveUser', dailyActiveUserSchema);
