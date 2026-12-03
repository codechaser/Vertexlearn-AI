import mongoose from 'mongoose';
import { QuizAttempt } from '../models/Learning';
import { CodeSubmission, TopicMastery } from '../models/Milestone6';

/** Rebuilds topic totals from submitted quiz answers; repeat calls produce the same values. */
export async function recalculateTopicMastery(userId: string) {
  const rows = await QuizAttempt.aggregate([
    { $match: { student: new mongoose.Types.ObjectId(userId), submittedAt: { $ne: null } } },
    { $unwind: '$answers' },
    { $group: { _id: '$answers.topic', attempts: { $sum: 1 }, correct: { $sum: { $cond: ['$answers.correct', 1, 0] } }, lastAttemptAt: { $max: '$submittedAt' } } },
  ]);
  const codingRows = await CodeSubmission.aggregate([{ $match: { user: new mongoose.Types.ObjectId(userId), verdict: { $ne: 'RUNNER_ERROR' } } }, { $lookup: { from: 'codingproblems', localField: 'problem', foreignField: '_id', as: 'problem' } }, { $unwind: '$problem' }, { $group: { _id: '$problem.topic', attempts: { $sum: 1 }, correct: { $sum: { $cond: [{ $eq: ['$verdict', 'ACCEPTED'] }, 1, 0] } }, lastAttemptAt: { $max: '$submittedAt' } } }]);
  const combined = new Map<string, { attempts:number; correct:number; lastAttemptAt:Date }>();
  for (const row of [...rows, ...codingRows]) { const topic=String(row._id||'General'), current=combined.get(topic); combined.set(topic,{attempts:(current?.attempts||0)+row.attempts,correct:(current?.correct||0)+row.correct,lastAttemptAt:!current||row.lastAttemptAt>current.lastAttemptAt?row.lastAttemptAt:current.lastAttemptAt}); }
  const topics = [...combined.entries()].map(([topic,row]) => ({ topic, ...row, accuracy: Math.round(100 * row.correct / row.attempts) }));
  if (topics.length) {
    await TopicMastery.bulkWrite(topics.map(topic => ({ updateOne: { filter: { user: userId, topic: topic.topic }, update: { $set: topic }, upsert: true } })), { ordered: false });
    await TopicMastery.deleteMany({ user: userId, topic: { $nin: topics.map(topic => topic.topic) } });
  } else await TopicMastery.deleteMany({ user: userId });
  return topics.sort((a, b) => a.accuracy - b.accuracy || b.attempts - a.attempts);
}

export async function getTopicMastery(userId: string) {
  const existing = await TopicMastery.find({ user: userId }).sort({ accuracy: 1, attempts: -1 }).lean();
  if (existing.length) return existing;
  return recalculateTopicMastery(userId);
}
