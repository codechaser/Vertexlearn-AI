import { Router } from 'express';
import mongoose from 'mongoose';
import { Course } from '../models/Course';
import { Enrollment } from '../models/Enrollment';
import { Assignment, AssignmentSubmission, QuizAttempt, LectureProgress } from '../models/Learning';
import { CourseStudentReview } from '../models/LearnerSignals';
import { authenticate, allowRoles } from '../middleware/auth';
import { asyncHandler, HttpError, ok } from '../utils/http';
import { ensureInstructor } from '../services/learningAccess';
import { enrolledCourseStudents } from '../services/courseTargets';

const r=Router();
r.use(authenticate,allowRoles('INSTRUCTOR','ADMIN'));
r.get('/courses/:id/students',asyncHandler(async(q,s)=>{const c=await Course.findById(q.params.id);if(!c)throw new HttpError(404,'Course not found');await ensureInstructor(c,q.user!);ok(s,{students:await enrolledCourseStudents(String(c._id))})}));
r.get('/courses/:id/analytics',asyncHandler(async(q,s)=>{
  const c=await Course.findById(q.params.id);if(!c)throw new HttpError(404,'Course not found');await ensureInstructor(c,q.user!);
  const cid=new mongoose.Types.ObjectId(String(c._id));
  const [rows,allStudentIds,completedRows,quizAvg,assignmentCount,submissionCount,gradedCount,reviewStats]=await Promise.all([
    Enrollment.find({course:cid}).populate('student','name email').sort({updatedAt:-1}).limit(200),
    Enrollment.distinct('student',{course:cid}),
    LectureProgress.aggregate([{$match:{course:cid,completed:true}},{$group:{_id:'$student',count:{$sum:1}}}]),
    QuizAttempt.aggregate([{$match:{course:cid,submittedAt:{$ne:null}}},{$group:{_id:null,avg:{$avg:'$score'},count:{$sum:1}}}]),
    Assignment.countDocuments({course:cid}),AssignmentSubmission.countDocuments({course:cid}),AssignmentSubmission.countDocuments({course:cid,status:'GRADED'}),
    CourseStudentReview.aggregate([{$match:{course:cid,status:'VISIBLE'}},{$group:{_id:null,rating:{$avg:'$rating'},reviewCount:{$sum:1}}}])
  ]);
  const doneByStudent=new Map(completedRows.map(x=>[String(x._id),x.count]));
  const total=(c as any).modules.reduce((n:number,m:any)=>n+m.lectures.length,0);
  const progressOf=(id:unknown)=>{const done=doneByStudent.get(String(id))||0;return total?Math.round(done/total*100):0};
  const students=rows.map(e=>({student:e.student,progress:progressOf((e.student as any)?._id),completed:total>0&&(doneByStudent.get(String((e.student as any)?._id))||0)>=total,lastActive:e.updatedAt}));
  const progressValues=allStudentIds.map(progressOf),completed=progressValues.filter(value=>total>0&&value>=100).length,average=progressValues.length?Math.round(progressValues.reduce((a,x)=>a+x,0)/progressValues.length):0;
  ok(s,{courseId:c._id,rating:reviewStats[0]?.rating||0,reviewCount:reviewStats[0]?.reviewCount||0,studentsEnrolled:allStudentIds.length,completedCourses:completed,averageCourseProgress:average,quiz:{averageScore:Math.round(quizAvg[0]?.avg||0),attempts:quizAvg[0]?.count||0},assignments:{total:assignmentCount,submissions:submissionCount,graded:gradedCount,pending:submissionCount-gradedCount},students});
}));
export default r;
