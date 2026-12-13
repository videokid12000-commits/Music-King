import { navigate } from '../lib.js';

export const perWeekLabel = (n) => {
  const v = Number(n) || 1;
  return v === 1 ? '1 game a week' : v === 7 ? 'Up to 1 game a day' : `Up to ${v} games a week`;
};

export function Avatar({ src, name, size = 40, online }) {
  return (
    <span className="avatar" style={{ width: size, height: size }}>
      {src ? <img src={src} alt="" referrerPolicy="no-referrer" />
           : <span className="initial">{(name || '?').slice(0, 1).toUpperCase()}</span>}
      {online !== undefined && <span className={`dot ${online ? 'on' : ''}`} />}
    </span>
  );
}

export function TopBar({ title, back = '/', right }) {
  return (
    <div className="topbar">
      {back ? <button className="icon-btn" onClick={() => navigate(back)} aria-label="Back">←</button> : <span />}
      <div className="topbar-title">{title}</div>
      <div>{right}</div>
    </div>
  );
}

export function Countdown({ seconds, total }) {
  const pct = total ? Math.max(0, Math.min(1, seconds / total)) : 0;
  const urgent = seconds <= 10;
  return (
    <div className={`countdown ${urgent ? 'urgent' : ''}`}>
      <div className="bar"><div className="fill" style={{ width: `${pct * 100}%` }} /></div>
      <span>{seconds >= 60 ? `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}` : `${seconds}s`}</span>
    </div>
  );
}

export function SongCard({ song, sub }) {
  if (!song) return null;
  return (
    <div className="song">
      {song.artwork ? <img src={song.artwork} alt="" /> : <div className="art-blank">♪</div>}
      <div className="song-text">
        <div className="song-title">{song.title}</div>
        <div className="song-artist">{song.artist}</div>
        {sub && <div className="song-sub">{sub}</div>}
      </div>
    </div>
  );
}

// One finished round: both songs, who knew what, and the outcome
export function RoundResult({ round, players, me, compact }) {
  const p1 = players.find((p) => p.slot === 1);
  const p2 = players.find((p) => p.slot === 2);
  const first = (p) => (p?.id === me ? 'You' : (p?.name || 'Player').split(' ')[0]);
  const verdict = (listener, entry) => {
    if (entry.timed_out) return `${first(listener)} ran out of time ✗`;
    if (entry.knew) return `${first(listener)} knew it ✓`;
    if (entry.answer === 'yes') return `${first(listener)} said yes, but failed the quiz ✗`;
    return `${first(listener)} didn't know it ✗`;
  };
  const rows = [
    { owner: p1, own: round.p1, listener: p2, heard: round.p2 },
    { owner: p2, own: round.p2, listener: p1, heard: round.p1 },
  ];
  const headline = round.outcome === 'draw' ? 'Draw — no points'
    : `${first(round.outcome === 'p1' ? p1 : p2)} ${round.outcome === 'p1' ? (p1?.id === me ? 'score' : 'scores') : (p2?.id === me ? 'score' : 'scores')} the point!`;
  return (
    <div className={`card result ${round.outcome === 'draw' ? '' : 'win'}`}>
      <div className="result-head">
        <span className="chip">Round {round.no} · {round.genre}</span>
        <strong>{headline}</strong>
      </div>
      {!compact && rows.map(({ owner, own, listener, heard }) => (
        <div key={owner?.id} className="result-row">
          <div className="muted small">{first(owner)} played</div>
          {own.forfeit
            ? <div className="muted">No song picked in time</div>
            : <SongCard song={own.song} sub={verdict(listener, heard)} />}
        </div>
      ))}
    </div>
  );
}
