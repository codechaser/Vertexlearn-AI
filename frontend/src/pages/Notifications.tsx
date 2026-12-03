import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Bell, Check, Settings, Trash2 } from 'lucide-react';
import { api } from '../services/api';

const TYPES = ['ASSIGNMENT','QUIZ_AVAILABLE','QUIZ_RESULT','FEEDBACK','ANNOUNCEMENT','COURSE_REVIEW','CERTIFICATE','STUDY_REMINDER','PLATFORM','DISCUSSION'];
const browserTimezone = Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
type Preferences = { inApp: boolean; email: boolean; types: string[]; studyReminders: boolean; studyReminderTime: string; timezone: string };

export default function Notifications() {
  const qc = useQueryClient();
  const [saved, setSaved] = useState(false);
  const list = useQuery({ queryKey: ['notifications'], queryFn: async () => (await api.get('/notifications', { params: { page: 1, limit: 50 } })).data.data });
  const prefs = useQuery({ queryKey: ['notification-preferences'], queryFn: async () => (await api.get('/notifications/preferences')).data.data });
  const invalidate = () => { qc.invalidateQueries({ queryKey: ['notifications'] }); qc.invalidateQueries({ queryKey: ['notification-count'] }); };
  const mark = useMutation({ mutationFn: (id: string) => api.patch(`/notifications/${id}/read`), onSuccess: invalidate });
  const all = useMutation({ mutationFn: () => api.post('/notifications/read-all'), onSuccess: invalidate });
  const remove = useMutation({ mutationFn: (id: string) => api.delete(`/notifications/${id}`), onSuccess: invalidate });
  const save = useMutation({
    mutationFn: (body: Preferences) => api.put('/notifications/preferences', body),
    onSuccess: () => { setSaved(true); qc.invalidateQueries({ queryKey: ['notification-preferences'] }); setTimeout(() => setSaved(false), 2400); },
  });
  const value: Preferences = { inApp: true, email: false, types: [], studyReminders: false, studyReminderTime: '18:00', timezone: browserTimezone, ...prefs.data?.preferences };
  function update(changes: Partial<Preferences>) { save.mutate({ ...value, ...changes }); }
  function updateType(type: string, enabled: boolean) {
    const current = value.types.length ? value.types : [...TYPES];
    const types = enabled ? [...new Set([...current, type])] : current.filter(x => x !== type);
    update({ types });
  }
  const selectedTypes = value.types.length ? value.types : TYPES;
  const timezoneOptions = [...new Set([value.timezone, browserTimezone, 'UTC', 'America/New_York', 'Europe/London', 'Asia/Kolkata', 'Asia/Tokyo', 'Australia/Sydney'])];

  return <div className="notifications-page"><header className="ai-heading"><div><span className="overline">YOUR LEARNING SPACE</span><h1><Bell size={25}/> Notifications</h1><p>{list.data?.unread || 0} unread updates across your courses.</p></div><button className="button button-outline" onClick={() => all.mutate()} disabled={!list.data?.unread}><Check size={15}/> Mark all read</button></header>
    {list.isError && <div className="ai-error">Notifications could not be loaded. Refresh the page to retry.</div>}
    <div className="notifications-layout"><section className="notification-list">{list.data?.notifications?.map((n: any) => <article className={`notification-item ${n.readAt ? 'read' : ''}`} key={n._id}><span className="notification-glyph"><Bell size={15}/></span><div><b>{n.title}</b><p>{n.body}</p><small>{new Date(n.createdAt).toLocaleString()} · {n.type.toLowerCase().replace(/_/g, ' ')}</small>{n.url && <a href={n.url}>Open update →</a>}</div><div className="notification-actions">{!n.readAt && <button aria-label="Mark notification read" onClick={() => mark.mutate(n._id)}><Check size={15}/></button>}<button aria-label="Delete notification" onClick={() => remove.mutate(n._id)}><Trash2 size={15}/></button></div></article>)}{list.isLoading && <div className="ai-empty">Loading your notifications…</div>}{list.data?.notifications?.length === 0 && <div className="ai-empty"><Bell/><h2>You’re all caught up</h2><p>New course updates and results will appear here.</p></div>}</section>
      <section className="notification-settings"><h2><Settings size={17}/> Preferences</h2><p>Choose how VertexLearn sends updates.</p>
        <label><span>In-app notifications</span><input type="checkbox" checked={value.inApp} onChange={e => update({ inApp: e.target.checked })}/></label>
        <label><span>Email notifications</span><input type="checkbox" checked={value.email} disabled={!prefs.data?.emailAvailable} onChange={e => update({ email: e.target.checked })}/></label>
        {!prefs.data?.emailAvailable && <small>Email is unavailable until SMTP settings are configured.</small>}
        <label><span>Daily study reminders</span><input type="checkbox" checked={value.studyReminders} onChange={e => update({ studyReminders: e.target.checked, types: selectedTypes.includes('STUDY_REMINDER') ? value.types : [...selectedTypes, 'STUDY_REMINDER'] })}/></label>
        <label><span>Reminder time</span><input type="time" value={value.studyReminderTime} onChange={e => update({ studyReminderTime: e.target.value })}/></label>
        <label><span>Time zone</span><select value={value.timezone} onChange={e => update({ timezone: e.target.value })}>{timezoneOptions.map(tz => <option key={tz} value={tz}>{tz}</option>)}</select></label>
        <fieldset className="notification-type-list"><legend>Notification types</legend>{TYPES.map(type => <label key={type}><span>{type.toLowerCase().replace(/_/g, ' ')}</span><input type="checkbox" checked={selectedTypes.includes(type)} onChange={e => updateType(type, e.target.checked)}/></label>)}</fieldset>
        {saved && <small role="status">Preferences saved.</small>}{save.isError && <small role="alert">Could not save preferences.</small>}
      </section>
    </div>
  </div>;
}
