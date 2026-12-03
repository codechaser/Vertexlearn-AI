import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Award, Download, LoaderCircle, RotateCcw } from 'lucide-react';
import { api } from '../services/api';

type Certificate = { _id: string; certificateId: string; status: 'PENDING'|'READY'|'FAILED'; issuedAt: string; course: { _id: string; title: string } };

export default function Certificates() {
  const qc = useQueryClient();
  const query = useQuery({ queryKey: ['certificates'], queryFn: async () => (await api.get('/certificates')).data.data.certificates as Certificate[] });
  const retry = useMutation({ mutationFn: (courseId: string) => api.post(`/certificates/courses/${courseId}/retry`), onSuccess: () => qc.invalidateQueries({ queryKey: ['certificates'] }) });
  async function download(certificate: Certificate) {
    const response = await api.get(`/certificates/${certificate._id}/download`, { responseType: 'blob' });
    const url = URL.createObjectURL(response.data);
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = `${certificate.certificateId}.pdf`;
    anchor.click();
    URL.revokeObjectURL(url);
  }
  return <div className="certificates-page"><header className="ai-heading"><div><span className="overline">YOUR ACHIEVEMENTS</span><h1><Award size={26}/> Certificates</h1><p>Certificates are issued when every lecture in an enrolled course is complete.</p></div></header>
    {query.isLoading ? <div className="ai-empty"><LoaderCircle className="spin"/><h2>Loading certificates…</h2></div> : query.isError ? <div className="ai-error">Your certificates could not be loaded. Refresh the page to try again.</div> : query.data?.length ? <div className="certificate-grid">{query.data.map(certificate=><article className="certificate-card" key={certificate._id}><span className="certificate-icon"><Award/></span><div><h2>{certificate.course.title}</h2><p>Certificate ID · {certificate.certificateId}</p><small>Issued {new Date(certificate.issuedAt).toLocaleDateString()}</small></div><div className="certificate-actions">{certificate.status==='READY'?<button className="button button-gradient" onClick={()=>void download(certificate)}><Download size={15}/> Download PDF</button>:certificate.status==='FAILED'?<button className="button button-outline" disabled={retry.isPending} onClick={()=>retry.mutate(certificate.course._id)}><RotateCcw size={15}/> Retry generation</button>:<span className="status-pill pending">Preparing PDF</span>}</div></article>)}</div> : <div className="ai-empty"><Award/><h2>No certificates yet</h2><p>Finish every lecture in a course to earn your first certificate.</p></div>}
    {retry.isError&&<div className="ai-error">Certificate generation could not be retried. Try again in a moment.</div>}
  </div>;
}
