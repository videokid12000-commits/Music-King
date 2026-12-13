import { useEffect, useState } from 'react';
import { supabase, rpc, navigate } from '../lib.js';
import { Avatar, perWeekLabel } from '../components/ui.jsx';

export default function Home({ session }) {
  const [games, setGames] = useState(null);
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const [choosing, setChoosing] = useState(false);
  const [perWeek, setPerWeek] = useState(1);
  const meta = session.user.user_metadata || {};

  const load = () => rpc('list_my_matches').then(setGames).catch((e) => setErr(e.message));
  useEffect(() => {
    load();
    const t = setInterval(load, 20000);
    return () => clearInterval(t);
  }, []);

  const newGame = async () => {
    setBusy(true);
    try { const m = await rpc('create_match', { p_games_per_week: perWeek }); navigate(`/match/${m.id}`); }
    catch (e) { setErr(e.message); setBusy(false); }
  };

  const active = (games || []).filter((g) => g.status === 'active' || g.status === 'invited');
  const done = (games || []).filter((g) => g.status === 'finished');

  return (
    <div className="screen">
      <div className="home-head">
        <div>
          <div className="muted small">Signed in as</div>
          <strong>{meta.full_name || meta.name || session.user.email}</strong>
        </div>
        <button className="icon-btn" onClick={() => supabase.auth.signOut()} title="Sign out">
          <Avatar src={meta.avatar_url || meta.picture} name={meta.full_name} size={36} />
        </button>
      </div>

      <div className="hero">
        <img src="/icon-192.png" alt="" className="logo small" />
        <h1 className="title">Music King</h1>
        {!choosing && <button className="btn primary big" onClick={() => setChoosing(true)}>Challenge someone</button>}
        {choosing && (
          <div className="card freq">
            <h2>How many games a week?</h2>
            <p className="muted small">Your opponent agrees to this when they accept. Each game lasts until someone scores.</p>
            <div className="freq-chips">
              {[1, 2, 3, 4, 5, 6, 7].map((n) => (
                <button key={n} className={`chip-btn ${perWeek === n ? 'on' : ''}`} onClick={() => setPerWeek(n)}
                  aria-label={`${n} per week`}>{n}</button>
              ))}
            </div>
            <div className="muted small">{perWeekLabel(perWeek)}</div>
            <div className="row">
              <button className="btn ghost" disabled={busy} onClick={() => setChoosing(false)}>Cancel</button>
              <button className="btn primary" disabled={busy} onClick={newGame}>Create invite</button>
            </div>
          </div>
        )}
        <button className="btn ghost" onClick={() => navigate('/leaderboard')}>Monthly leaderboard</button>
      </div>

      {err && <p className="error">{err}</p>}
      {games === null && <div className="center pad"><div className="spinner" /></div>}

      {active.length > 0 && <h3>This week</h3>}
      {active.map((g) => <GameRow key={g.id} g={g} me={session.user.id} />)}

      {done.length > 0 && <h3>Past games</h3>}
      {done.map((g) => <GameRow key={g.id} g={g} me={session.user.id} />)}

      {games && games.length === 0 && (
        <p className="muted center pad">No games yet. Tap “Challenge someone” and send the invite link to a friend.</p>
      )}
    </div>
  );
}

function GameRow({ g, me }) {
  const name = g.opponent?.name || 'Invite not accepted yet';
  let status;
  if (g.status === 'invited') status = `Waiting for them to accept · ${perWeekLabel(g.games_per_week)}`;
  else if (g.status === 'active') status = g.your_turn ? 'Your turn!' : `Round ${g.round_no} · their turn`;
  else status = g.winner === me ? 'You won 🏆' : 'They won';
  return (
    <button className={`game-row ${g.your_turn ? 'turn' : ''}`} onClick={() => navigate(`/match/${g.id}`)}>
      <Avatar src={g.opponent?.avatar} name={g.opponent?.name} size={42} />
      <span className="game-text">
        <span className="song-title">{name}</span>
        <span className="song-artist">{status}</span>
      </span>
      <span className="chev">›</span>
    </button>
  );
}
