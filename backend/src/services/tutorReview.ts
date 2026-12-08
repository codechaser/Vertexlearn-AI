import mongoose from 'mongoose';
import { LectureProgress, QuizAttempt } from '../models/Learning';

type ReviewLesson = {
  moduleId: string;
  moduleTitle: string;
  lectureId: string;
  lectureTitle: string;
  completed: boolean;
};

export function isReviewPlanningQuestion(message: string) {
  const normalized = message.toLowerCase().replace(/[?!.,]/g, ' ').replace(/\s+/g, ' ').trim();
  return /^(?:(?:what|which)(?: topic| topics)? should i (?:review|revise|study)(?: first| next)?(?: in (?:this|the) course)?|what do i need to (?:review|revise|study)(?: first| next)?(?: in (?:this|the) course)?|what should i focus on(?: first| next)?(?: in (?:this|the) course)?)$/.test(normalized);
}

export async function recommendCourseReview(course: any, studentId: string) {
  const [progress, topicRows] = await Promise.all([
    LectureProgress.find({ student: studentId, course: course._id }).select('lectureId completed').lean(),
    QuizAttempt.aggregate([
      { $match: { student: new mongoose.Types.ObjectId(studentId), course: course._id, submittedAt: { $ne: null } } },
      { $unwind: '$answers' },
      { $group: { _id: { $ifNull: ['$answers.topic', 'General'] }, attempts: { $sum: 1 }, correct: { $sum: { $cond: ['$answers.correct', 1, 0] } } } },
    ]),
  ]);

  const completed = new Set(progress.filter((item: any) => item.completed).map((item: any) => String(item.lectureId)));
  const lessons: ReviewLesson[] = (course.modules || []).flatMap((module: any) =>
    (module.lectures || []).map((lecture: any) => ({
      moduleId: String(module._id),
      moduleTitle: module.title,
      lectureId: String(lecture._id),
      lectureTitle: lecture.title,
      completed: completed.has(String(lecture._id)),
    })),
  );

  const weakTopics = topicRows
    .map((row: any) => ({ topic: String(row._id || 'General'), attempts: Number(row.attempts), correct: Number(row.correct) }))
    .filter((row: any) => row.correct < row.attempts)
    .sort((a: any, b: any) => (a.correct / a.attempts) - (b.correct / b.attempts) || b.attempts - a.attempts);

  const citation = (lesson: ReviewLesson) => ({
    index: 1,
    title: `${lesson.moduleTitle} — ${lesson.lectureTitle}`,
    moduleId: lesson.moduleId,
    lectureId: lesson.lectureId,
  });
  const firstIncomplete = lessons.find(lesson => !lesson.completed);

  if (weakTopics.length) {
    const weakest = weakTopics[0];
    const words = new Set(weakest.topic.toLowerCase().split(/[^a-z0-9]+/).filter((word: string) => word.length > 2));
    const matchingLesson = lessons
      .map(lesson => ({ lesson, overlap: lesson.lectureTitle.toLowerCase().split(/[^a-z0-9]+/).filter((word: string) => words.has(word)).length }))
      .sort((a, b) => b.overlap - a.overlap)[0];
    const lesson = matchingLesson?.overlap ? matchingLesson.lesson : undefined;
    const answer = `Start with “${weakest.topic}”: your submitted quizzes in this course show ${weakest.correct} of ${weakest.attempts} answers correct for that topic.`
      + (lesson ? ` Then revisit “${lesson.lectureTitle}” in “${lesson.moduleTitle}”.` : firstIncomplete ? ` The next lesson not marked complete is “${firstIncomplete.lectureTitle}” in “${firstIncomplete.moduleTitle}”.` : ' I could not match that quiz topic to a lesson title in the course outline.')
      + ' This recommendation uses your own course quiz and lesson records.';
    return { answer, citations: lesson ? [citation(lesson)] : [] };
  }

  if (firstIncomplete) {
    const hasQuizAnswers = topicRows.length > 0;
    return {
      answer: `Start with “${firstIncomplete.lectureTitle}” in “${firstIncomplete.moduleTitle}”; it is the first lesson in this course not marked complete.`
        + (hasQuizAnswers ? ' Your submitted quiz answers do not show a missed topic to prioritize.' : ' There are no submitted quiz answers for this course yet, so I cannot identify a weaker topic.')
        + ' This recommendation uses your course outline and lesson progress.',
      citations: [citation(firstIncomplete)],
    };
  }

  if (lessons.length) {
    const refresher = lessons[0];
    return {
      answer: `Your course lessons are marked complete, and your submitted quizzes do not show a missed topic to prioritize. For a refresher, start with “${refresher.lectureTitle}” in “${refresher.moduleTitle}”.`,
      citations: [citation(refresher)],
    };
  }

  return {
    answer: `I do not have lesson progress or submitted quiz records for “${course.title}” yet, and its course outline has no lessons to recommend. Ask your instructor to add course lessons, then ask me again.`,
    citations: [],
  };
}
