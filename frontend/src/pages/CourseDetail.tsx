import { useParams, useSearchParams, Link } from 'react-router-dom';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { api } from '../services/api';
import { ArrowLeft, ArrowRight, BookOpen, Clock3, LoaderCircle, Play, Users, Star } from 'lucide-react';
import { useState, useEffect } from 'react';
import { useSelector } from 'react-redux';
import type { RootState } from '../store';
type C = { _id: string; title: string; description: string; category: string; difficulty: string; status?: string; preview?: boolean; instructor?: { _id?: string; name: string }; enrollmentCount: number; modules: { title: string; lectures: { title: string; duration: number }[] }[] };
export default function CourseDetail() {
  const { id } = useParams();
  const [searchParams] = useSearchParams();
  const preview = searchParams.get('preview') === '1';
  const user = useSelector((state: RootState) => state.auth.user);
  const qc = useQueryClient();
  const { data, isLoading, error } = useQuery({
    queryKey: ['course', id, preview],
    queryFn: async () => (await api.get(preview ? `/courses/${id}/preview` : `/courses/${id}`)).data.data.course as C,
    enabled: !!id,
  });
  const enroll = useMutation({
    mutationFn: () => api.post(`/courses/${id}/enroll`),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['dashboard'] });
      qc.invalidateQueries({ queryKey: ['enrollments'] });
      qc.invalidateQueries({ queryKey: ['my-course-review', id] });
    },
  });
  if (isLoading) return <div className="loading"><LoaderCircle className="spin" /> Opening your course…</div>;
  const errorStatus = (error as { response?: { status?: number } } | null)?.response?.status;
  const isPreview = preview || !!data?.preview;
  if (error || !data) {
    const message = preview
      ? errorStatus === 403 ? 'You are not allowed to preview this course.' : 'This course preview is unavailable. It may have been removed.'
      : errorStatus === 404 ? 'This course is not available to learners yet. It may be awaiting approval, or this link may be outdated.' : 'We could not load this course. Check your connection and try again.';
    return <div className="error-state" role="alert">{message} <Link to={preview ? '/instructor/learning' : '/courses'}>{preview ? 'Return to Instructor Studio' : 'Browse the catalog'}</Link></div>;
  }
  const total = data.modules.reduce((sum, module) => sum + module.lectures.length, 0);
  const canEnroll = user?.role === 'STUDENT';
  const isCourseOwner = user?.role === 'ADMIN' || (user?.role === 'INSTRUCTOR' && data.instructor?._id === user.id);
  return <div className="course-detail">
    <Link to={isPreview ? '/instructor/learning' : '/courses'} className="back-link"><ArrowLeft size={15} /> {isPreview ? 'Back to Instructor Studio' : 'Back to courses'}</Link>
    {isPreview && <div className="course-preview-banner" role="status"><strong>Instructor preview</strong><span>{data.status === 'PENDING' ? 'Awaiting admin approval. Learners cannot see this course yet.' : 'Only course owners and admins can view this preview.'}</span></div>}
    <div className="detail-hero">
      <span className="overline">{data.category} · {data.difficulty}</span>
      <h1>{data.title}</h1><p>{data.description}</p>
      <div className="detail-meta"><span><Users size={15} />{data.enrollmentCount} learners</span><span><BookOpen size={15} />{data.modules.length} modules</span><span><Play size={14} />{total} lessons</span><span>with {data.instructor?.name || 'VertexLearn'}</span></div>
      {!isPreview && canEnroll && <button className="button button-gradient" onClick={() => enroll.mutate()} disabled={enroll.isPending}>{enroll.isPending ? <LoaderCircle size={16} className="spin" /> : <>Enroll and start learning <ArrowRight size={15} /></>}</button>}
      {!isPreview && user?.role === 'INSTRUCTOR' && isCourseOwner && <Link className="button button-gradient" to="/instructor/learning">Manage this course <ArrowRight size={15} /></Link>}
      {!isPreview && user?.role === 'INSTRUCTOR' && !isCourseOwner && <p className="course-role-note">Instructor accounts can’t enroll. Sign in with a student account to take this course.</p>}
      {!isPreview && user?.role === 'ADMIN' && <p className="course-role-note">Admin view · Enrollment and lessons are available to student accounts.</p>}
      {enroll.isSuccess && <span className="enroll-success">You're enrolled. Your learning journey starts now.</span>}
      {enroll.isError && <span className="enroll-error">{(enroll.error as { response?: { data?: { error?: string } } }).response?.data?.error || 'Please sign in as a student to enroll.'}</span>}
      {!isPreview && canEnroll && <div className="detail-actions"><Link to={'/learn/' + id} className="button button-white"><Play size={14} /> Open course player</Link><Link to={'/courses/' + id + '/work'} className="button button-outline">Assignments & quizzes</Link></div>}
    </div>
    {!isPreview && <CourseReviews id={id!} />}
    <div className="curriculum"><div><span className="overline">A LOOK INSIDE</span><h2>Your course path</h2><p>One lesson at a time. No rush.</p></div>{data.modules.length ? data.modules.map((module, index) => <section className="module-card" key={module.title}><div className="module-number">{String(index + 1).padStart(2, '0')}</div><div className="module-body"><h3>{module.title}</h3>{module.lectures.map((lecture, lectureIndex) => <div className="lesson-row" key={`${lecture.title}-${lectureIndex}`}><span className="lesson-play"><Play size={11} /></span><span>{lecture.title}</span><small><Clock3 size={12} />{lecture.duration || '—'} min</small></div>)}</div></section>) : <div className="empty-enroll"><BookOpen size={19} /> Course outline is being prepared.</div>}</div>
  </div>;
}

function CourseReviews({id}:{id:string}){const user=useSelector((s:RootState)=>s.auth.user),qc=useQueryClient(),[rating,setRating]=useState(5),[body,setBody]=useState(''),[notice,setNotice]=useState('');const reviews=useQuery({queryKey:['course-reviews',id],queryFn:async()=>(await api.get(`/courses/${id}/reviews`)).data.data,enabled:!!id});const mine=useQuery({queryKey:['my-course-review',id],queryFn:async()=>(await api.get(`/courses/${id}/my-review`)).data.data,enabled:user?.role==='STUDENT'});useEffect(()=>{if(mine.data?.review){setRating(mine.data.review.rating);setBody(mine.data.review.body)}},[mine.data]);const save=useMutation({mutationFn:()=>mine.data?.review?api.put(`/courses/${id}/reviews/mine`,{rating,body}):api.post(`/courses/${id}/reviews`,{rating,body}),onSuccess:(response:any)=>{const updated=response.data.data.review;setNotice('Your course review was saved.');qc.setQueryData(['my-course-review',id],(current:any)=>current?{...current,review:updated}:current);qc.setQueryData(['course-reviews',id],(current:any)=>current?{...current,reviews:current.reviews.map((review:any)=>String(review._id)===String(updated._id)?{...review,...updated,student:review.student}:review)}:current);void qc.invalidateQueries({queryKey:['course-reviews',id]});void qc.invalidateQueries({queryKey:['my-course-review',id]})},onError:(e:any)=>setNotice(e.response?.data?.error||'Could not save your review.')});const reportMutation=useMutation({mutationFn:({reviewId,reason}:{reviewId:string;reason:string})=>api.post(`/courses/${id}/reviews/${reviewId}/report`,{reason}),onSuccess:()=>setNotice('Review sent to course moderators.'),onError:(e:any)=>setNotice(e.response?.data?.error||'Could not report this review.')});return <section className="course-reviews"><div className="section-heading"><div><span className="overline">LEARNER FEEDBACK</span><h2>Ratings & reviews</h2><p><Star size={15} fill="#efa943" color="#efa943"/> {reviews.data?.reviewCount?`${Number(reviews.data.rating).toFixed(1)} average · ${reviews.data.reviewCount} reviews`:'No reviews yet'}</p></div></div>{user?.role==='STUDENT'&&mine.data?.eligible&&<form className="review-form" onSubmit={e=>{e.preventDefault();save.mutate()}}><h3>{mine.data?.review?'Edit your review':'Share your experience'}</h3><label>Rating<select aria-label="Course rating" value={rating} onChange={e=>setRating(Number(e.target.value))}><option value={5}>5 stars</option><option value={4}>4 stars</option><option value={3}>3 stars</option><option value={2}>2 stars</option><option value={1}>1 star</option></select></label><label>Review<textarea aria-label="Written review" value={body} onChange={e=>setBody(e.target.value)} minLength={3} maxLength={2000} required placeholder="What did you learn?"/></label><button className="button button-gradient" disabled={save.isPending}>{save.isPending?'Saving…':mine.data?.review?'Update review':'Submit review'}</button>{notice&&<span role="status">{notice}</span>}</form>}{reviews.isLoading?<p className="subtle-empty">Loading learner reviews…</p>:reviews.isError?<p className="error-state">Reviews are temporarily unavailable.</p>:reviews.data?.reviews?.length?reviews.data.reviews.map((r:any)=><article className="course-review" key={r._id}><strong>{r.student?.name||'Learner'}</strong><span aria-label={`${r.rating} out of 5 stars`}>{'★'.repeat(r.rating)}{'☆'.repeat(5-r.rating)}</span><p>{r.body}</p><small>{new Date(r.createdAt).toLocaleDateString()}</small>{user&&String(user.id)!==String(r.student?._id)&&<button className="text-link" onClick={()=>{const reason=window.prompt('Why should moderators review this rating?');if(reason?.trim())reportMutation.mutate({reviewId:r._id,reason:reason.trim()})}}>Report review</button>}</article>):<p className="subtle-empty">Be the first learner to review this course.</p>}</section>}
