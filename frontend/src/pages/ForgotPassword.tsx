import { useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../services/api';
import { ArrowRight, BookOpen, LoaderCircle } from 'lucide-react';

export default function ForgotPassword() {
  const [sent, setSent] = useState(false), [busy, setBusy] = useState(false), [error, setError] = useState('');
  async function submit(e: FormEvent<HTMLFormElement>) { e.preventDefault(); setBusy(true); setError(''); try { await api.post('/auth/forgot-password', { email: new FormData(e.currentTarget).get('email') }); setSent(true); } catch { setError('We could not process that request right now. Please try again.'); } finally { setBusy(false); } }
  return <div className="login-page"><div className="login-art"><Link to="/login" className="brand light-brand"><span className="brand-logo">V</span><span>VertexLearn <b>AI</b></span></Link><div className="login-art-content"><h1>A safer way<br/>back to <em>learning.</em></h1><p>We’ll send a private, time-limited link if an account matches your email.</p></div></div><div className="login-side"><div className="login-box"><span className="login-icon"><BookOpen size={21}/></span><span className="overline">ACCOUNT RECOVERY</span><h2>Forgot your password?</h2>{sent ? <div className="notice" role="status">If an account matches that email, password reset instructions will be sent.</div> : <><p>Enter your email and we’ll send reset instructions if an account matches.</p><form className="login-form" onSubmit={submit}><label>Email address<input type="email" name="email" autoComplete="email" required/></label>{error&&<div className="form-error" role="alert">{error}</div>}<button className="button button-gradient submit-button" disabled={busy}>{busy?<LoaderCircle className="spin" size={17}/>:<>Send reset link <ArrowRight size={16}/></>}</button></form></>}<div className="register-toggle"><Link to="/login">Back to sign in</Link></div></div></div></div>;
}
