import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { createHash, randomUUID } from 'node:crypto';
import bcrypt from 'bcryptjs';
import { User } from './models/User';
import { Course } from './models/Course';
import { Enrollment } from './models/Enrollment';
import { Assignment, AssignmentSubmission, LectureProgress, Quiz, QuizAttempt } from './models/Learning';
import { CodeSubmission, CodingProblem, PasswordResetToken, TopicMastery } from './models/Milestone6';
import { recalculateTopicMastery } from './services/topicMastery';

async function main() {
  process.env.NODE_ENV='test';process.env.CODE_EXECUTION_ENABLED='false';process.env.CODE_RUNNER_URL='';process.env.CODE_RUNNER_AUTH_TOKEN='';process.env.CODE_RUNNER_AUTH_USER='';process.env.EMAIL_DELIVERY_ENABLED='false';
  const [{app},{env},{storage}]=await Promise.all([import('./app'),import('./config/env'),import('./services/storage')]);
  await mongoose.connect(env.MONGODB_URI);
  await Promise.all([User.init(), Course.init(), Enrollment.init(), Quiz.init(), QuizAttempt.init(), CodeSubmission.init(), CodingProblem.init(), PasswordResetToken.init(), TopicMastery.init()]);
  const server = app.listen(0); await new Promise<void>(resolve => server.once('listening', resolve));
  const address=server.address(); assert(address&&typeof address!=='string'); const base=`http://127.0.0.1:${address.port}/api/v1`;
  const request=(path:string,method='GET',token='',body?:unknown)=>fetch(base+path,{method,headers:{...(token?{Authorization:`Bearer ${token}`}:{ }),...(body?{'Content-Type':'application/json'}:{})},...(body?{body:JSON.stringify(body)}:{})});
  const data=async(r:Response)=>r.json() as Promise<any>;
  const stamp=randomUUID().slice(0,10), users:string[]=[], courseIds:string[]=[], quizIds:string[]=[], attemptIds:string[]=[], problemIds:string[]=[], assignmentIds:string[]=[], uploadedFiles:string[]=[];
  try {
    const registered=await request('/auth/register','POST','',{name:`M6 Learner ${stamp}`,email:`m6-${stamp}@example.test`,password:'Milestone6Old123!'}); assert.equal(registered.status,201);const account=(await data(registered)).data;users.push(account.user.id);
    const [unknownReset,knownReset]=await Promise.all([
      request('/auth/forgot-password','POST','',{email:`missing-${stamp}@example.test`}),request('/auth/forgot-password','POST','',{email:`m6-${stamp}@example.test`})
    ]); const unknownResetBody=await data(unknownReset),knownResetBody=await data(knownReset);assert.equal(unknownReset.status,503);assert.equal(knownReset.status,503);assert.equal(unknownResetBody.error,knownResetBody.error,'disabled reset delivery is non-enumerating');assert.match(knownResetBody.error,/unavailable.*contact support/i,'disabled reset email shows a clear unavailable message');assert.equal(await PasswordResetToken.countDocuments({user:account.user.id}),0,'disabled email delivery creates no unusable reset token');

    const resetValue=`0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef`;
    const reset=await PasswordResetToken.create({user:account.user.id,tokenHash:createHash('sha256').update(resetValue).digest('hex'),expiresAt:new Date(Date.now()+60_000)});
    let response=await request('/auth/reset-password','POST','',{token:resetValue,password:'Milestone6New123!'});assert.equal(response.status,200);
    response=await request('/auth/reset-password','POST','',{token:resetValue,password:'Milestone6New123!'});assert.equal(response.status,400,'reset token is single use');
    const expiredValue='ffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffff';await PasswordResetToken.create({user:account.user.id,tokenHash:createHash('sha256').update(expiredValue).digest('hex'),expiresAt:new Date(Date.now()-1000)});response=await request('/auth/reset-password','POST','',{token:expiredValue,password:'Milestone6New123!'});assert.equal(response.status,400,'expired reset tokens are rejected');
    response=await request('/auth/login','POST','',{email:`m6-${stamp}@example.test`,password:'Milestone6New123!'});assert.equal(response.status,200);const initialTokens=(await data(response)).data;const studentToken=initialTokens.accessToken;
    response=await request('/users/me','GET',studentToken);assert.equal(response.status,200);
    response=await request('/users/me','PATCH',studentToken,{name:'Milestone Six Learner'});assert.equal(response.status,200);assert.equal((await data(response)).data.user.name,'Milestone Six Learner');
    response=await request('/users/me/password','PUT',studentToken,{currentPassword:'WrongPassword!',newPassword:'Milestone6Third123!'});assert.equal(response.status,400);
    response=await request('/users/me/password','PUT',studentToken,{currentPassword:'Milestone6New123!',newPassword:'Milestone6Third123!'});assert.equal(response.status,200);
    assert.equal((await request('/auth/refresh','POST','',{refreshToken:initialTokens.refreshToken})).status,401,'password change revokes the stored refresh token');

    const instructor=await User.create({name:`M6 Instructor ${stamp}`,email:`m6-instructor-${stamp}@example.test`,password:await bcrypt.hash('Instructor123!',12),role:'INSTRUCTOR'});users.push(String(instructor._id));
    const course=await Course.create({title:`M6 Topic Course ${stamp}`,description:'A complete course used for topic mastery acceptance testing.',category:'Computer Science',instructor:instructor._id,status:'PUBLISHED',modules:[{title:'Arrays',lectures:[{title:'Array basics',duration:5}]}]});courseIds.push(String(course._id));
    await Enrollment.create({student:account.user.id,course:course._id});
    const quiz=await Quiz.create({course:course._id,instructor:instructor._id,title:`Topic quiz ${stamp}`,published:true,questions:[{prompt:'Which data structure stores ordered values?',type:'MCQ',options:['Array','Graph'],correctAnswers:['Array'],topic:'Arrays',explanation:'Arrays store ordered values.'}]});quizIds.push(String(quiz._id));
    const instructorLogin=await request('/auth/login','POST','',{email:instructor.email,password:'Instructor123!'});assert.equal(instructorLogin.status,200);const instructorToken=(await data(instructorLogin)).data.accessToken;
    const avatarForm=new FormData();avatarForm.append('avatar',new Blob([Uint8Array.from([137,80,78,71,13,10,26,10])],{type:'image/png'}),'avatar.png');
    const avatarResponse=await fetch(base+'/users/me/avatar',{method:'POST',headers:{Authorization:`Bearer ${studentToken}`},body:avatarForm});assert.equal(avatarResponse.status,200);const avatarUser=(await data(avatarResponse)).data.user;assert.match(avatarUser.avatar,/^\/api\/v1\/files\//);const avatarName=avatarUser.avatar.split('/').pop();uploadedFiles.push(avatarName);
    assert.equal((await request(`/files/${avatarName}`,'GET',instructorToken)).status,403,'another user cannot download a private profile picture');assert.equal((await request(`/files/${avatarName}`,'GET',studentToken)).status,200,'avatar owner can retrieve their private profile picture');
    const runAttempt=async(answer:string)=>{
      const started=await request(`/quizzes/${quiz._id}/attempt`,'POST',studentToken,{});assert.equal(started.status,201);const attempt=(await data(started)).data.attempt;attemptIds.push(String(attempt.id));
      const submitted=await request(`/attempts/${attempt.id}/submit`,'POST',studentToken,{answers:[{questionId:attempt.questions[0].id,response:answer}]});assert.equal(submitted.status,200);
    };
    await runAttempt('Graph');await runAttempt('Array');
    const practiceQuizData=(await data(await request('/practice/quizzes','GET',studentToken))).data.quizzes;assert.equal(practiceQuizData.length,1);assert(practiceQuizData[0].topics.includes('Arrays'));assert.equal(JSON.stringify(practiceQuizData).includes('correctAnswers'),false,'practice quiz listing never exposes answer keys');
    const history=(await data(await request('/practice/history','GET',studentToken))).data.attempts;assert.equal(history.length,2);assert.equal(JSON.stringify(history).includes('correctAnswers'),false);
    let topics=(await data(await request('/practice/topics','GET',studentToken))).data.topics;assert.equal(topics.length,1);assert.equal(topics[0].topic,'Arrays');assert.equal(topics[0].attempts,2);assert.equal(topics[0].correct,1);assert.equal(topics[0].accuracy,50);
    await recalculateTopicMastery(account.user.id);await recalculateTopicMastery(account.user.id);assert.equal(await TopicMastery.countDocuments({user:account.user.id,topic:'Arrays'}),1,'topic summaries are idempotent');
    assert.equal((await request(`/instructor/courses/${course._id}/analytics`,'GET',studentToken)).status,403);

    const problem=await CodingProblem.create({slug:`m6-${stamp}`,title:'M6 Sum Test',statement:'Read two numbers and print their sum.',topic:'Input and Output',difficulty:'Beginner',languages:['python'],starterCode:{python:'a, b = map(int, input().split())\nprint(a+b)'},visibleTestcases:[{input:'1 2\n',expectedOutput:'3'}],hiddenTestcases:[{input:'0 0\n',expectedOutput:'0'}],published:true});problemIds.push(String(problem._id));
    assert.equal((await request('/practice','GET',studentToken)).status,200,'practice workspace remains available with execution disabled');
    await CodeSubmission.create([{user:account.user.id,problem:problem._id,language:'python',sourceCode:'print(3)',verdict:'ACCEPTED',passed:2,total:2},{user:account.user.id,problem:problem._id,language:'python',sourceCode:'print(0)',verdict:'WRONG_ANSWER',passed:0,total:2}]);
    await recalculateTopicMastery(account.user.id);
    const dashboard=(await data(await request('/courses/dashboard','GET',studentToken))).data;assert.equal(dashboard.stats.problemsSolved,1);assert.equal(dashboard.stats.problemSubmissions,2);assert(Array.isArray(dashboard.upcomingAssignments));assert(Array.isArray(dashboard.recentQuizResults));
    topics=(await data(await request('/practice/topics','GET',studentToken))).data.topics;assert.equal(topics.find((t:any)=>t.topic==='Input and Output')?.attempts,2,'coding verdicts contribute to topic tracking');
    response=await request(`/practice/${problem._id}/submit`,'POST',studentToken,{language:'python',sourceCode:'print(1+2)'});assert.equal(response.status,503,'disabled execution fails closed before looking up or executing the problem');assert.match((await data(response)).error,/disabled/i);
    assert.equal((await request('/practice','GET',instructorToken)).status,403,'coding practice is student-only');
    const assignment=await Assignment.create({course:course._id,instructor:instructor._id,title:`M6 assignment ${stamp}`,instructions:'Submit a short response to this acceptance task.',deadline:new Date(Date.now()+86400000)});assignmentIds.push(String(assignment._id));
    await AssignmentSubmission.create({assignment:assignment._id,course:course._id,student:account.user.id,text:'Completed',status:'GRADED',grade:90});
    const lecture=(course as any).modules[0].lectures[0];await LectureProgress.create({student:account.user.id,course:course._id,lectureId:lecture._id,completed:true,durationSeconds:300,secondsWatched:300});
    const cohort=await User.insertMany(Array.from({length:201},(_,i)=>({name:`M6 Cohort ${stamp} ${i}`,email:`m6-cohort-${stamp}-${i}@example.test`,password:'not-used-in-test',role:'STUDENT'})));users.push(...cohort.map(u=>String(u._id)));
    await Enrollment.insertMany(cohort.map(u=>({student:u._id,course:course._id,progress:0})));
    const analytics=(await data(await request(`/instructor/courses/${course._id}/analytics`,'GET',instructorToken))).data;
    assert.equal(analytics.studentsEnrolled,202,'analytics count includes learners beyond the returned list cap');assert.equal(analytics.students.length,200,'student detail response stays capped at 200');assert.equal(analytics.completedCourses,1);assert.equal(analytics.quiz.attempts,2);assert.equal(analytics.quiz.averageScore,50);assert.deepEqual(analytics.assignments,{total:1,submissions:1,graded:1,pending:0});
    console.log('Milestone 6 integration passed: generic reset responses, expiring single-use reset tokens, profile/password validation, quiz and coding topic mastery, idempotent topic summaries, dashboard aggregates, student authorization and fail-closed runner configuration.');
  } finally {
    await Promise.all([
      QuizAttempt.deleteMany({_id:{$in:attemptIds}}),Quiz.deleteMany({_id:{$in:quizIds}}),Enrollment.deleteMany({student:{$in:users},course:{$in:courseIds}}),Course.deleteMany({_id:{$in:courseIds}}),
      CodeSubmission.deleteMany({user:{$in:users},problem:{$in:problemIds}}),CodingProblem.deleteMany({_id:{$in:problemIds}}),AssignmentSubmission.deleteMany({assignment:{$in:assignmentIds}}),Assignment.deleteMany({_id:{$in:assignmentIds}}),LectureProgress.deleteMany({course:{$in:courseIds},student:{$in:users}}),PasswordResetToken.deleteMany({user:{$in:users}}),TopicMastery.deleteMany({user:{$in:users}}),User.deleteMany({_id:{$in:users}})
    ]);
    await Promise.all(uploadedFiles.map(file=>storage.delete(file)));
    server.close(); await mongoose.disconnect();
  }
}
main().catch(error=>{console.error(error);process.exitCode=1;});
