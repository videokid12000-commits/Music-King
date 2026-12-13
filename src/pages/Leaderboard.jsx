import { useEffect, useState } from 'react';
import { rpc } from '../lib.js';
import { Avatar, TopBar } from '../components/ui.jsx';

const monthStart = (d) => new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1));
const shift = (d, n) => new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + n, 1));
const label = (d) => d.toLocaleDateString(undefined, { month: 'long', year: 'numeric', timeZone: 'UTC' });

export default function Leaderboard({ session }) {
  const thisMonth = monthStart(new Date());
  const [month, setMonth] = useState(thisMonth);
  const [data, setData] = useState(null);
  const [err, setErr] = useState('');

  useEffect(() => {
    setData(null);
    rpc('get_leaderboard', { p_month: month.toISOString().slice(0, 10) }).then(setData).catch((e) => setErr(e.message));
  }, [month.getTime()]);

  const isCurrent = month.getTime() === thisMonth.getTime();
  const rows = data?.rows || [];

  return (
    <div className="screen">
      <TopBar title="Leaderboard" />
      <div className="month-nav">
        <button className="icon-btn" onClick={() => setMonth(shift(month, -1))} aria-label="Previous month">‹</button>
        <div className="center">
          <strong>{label(month)}</strong>
          <div className="muted tiny">{isCurrent ? 'Current season · 1 point per game won' : 'Final standings'} · ranked by points, then win rate</div>
        </div>
        <button className="icon-btn" disabled={isCurrent} onClick={() => setMonth(shift(month, 1))} aria-label="Next month">›</button>
      </div>

      {err && <p className="error">{err}</p>}
      {!data && !err && <div className="center pad"><div className="spinner" /></div>}
      {data && rows.length === 0 && <p className="muted center pad">No games finished this month yet.</p>}

      {rows.map((r, i) => (
        <div key={r.id} className={`lb-row ${r.id === session.user.id ? 'me' : ''} ${i === 0 && r.points > 0 ? 'first' : ''}`}>
          <span className="rank">{i === 0 && r.points > 0 ? (isCurrent ? '👑' : '🏆') : i + 1}</span>
          <Avatar src={r.avatar} name={r.name} size={38} />
          <span className="lb-name">{r.id === session.user.id ? 'You' : r.name}</span>
          <span className="lb-stats">
            <span className="lb-stat"><strong>{r.points}</strong><span className="muted tiny">pts</span></span>
            <span className="lb-stat"><strong>{r.win_rate ?? 0}%</strong><span className="muted tiny">{r.points}W–{r.losses ?? r.played - r.points}L</span></span>
          </span>
        </div>
      ))}
      {!isCurrent && rows[0]?.points > 0 && <p className="muted center small pad">{rows[0].name} was champion of {label(month)}.</p>}
    </div>
  );
}
