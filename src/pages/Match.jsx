import { useCallback, useEffect, useRef, useState } from 'react';
import { supabase, rpc, useNow, secondsLeft, navigate } from '../lib.js';
import { Avatar, TopBar, Countdown, SongCard, RoundResult, perWeekLabel } from '../components/ui.jsx';
import Wheel, { SPIN_MS } from '../components/Wheel.jsx';
import SongSearch from '../components/SongSearch.jsx';

const PICK_S = 300, LISTEN_S = 30, QUIZ_S = 30;

export default function Match({ id, session }) {
  const me = session.user.id;
  const [st, setSt] = useState(null);
  const [genres, setGenres] = useState([]);
  const [online, setOnline] = useState([]);
  const [offset, setOffset] = useState(0);
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const [settledSpin, setSettledSpin] = useState(null);
  const lastTimeoutCall = useRef(0);
  const now = useNow(offset);

  const load = useCallback(async () => {
    try {
      const t0 = Date.now();
      const s = await rpc('get_state', { p_match: id });
      const t1 = Date.now();
      setOffset(Date.parse(s.server_now) - (t0 + t1) / 2);
      setSt(s);
    } catch (e) { setErr(e.message); }
  }, [id]);

  useEffect(() => {
    supabase.from('genres').select('*').order('id').then(({ data }) => setGenres(data || []));
  }, []);

  // Live updates: presence (who has the game open) + a ping whenever the game changes
  useEffect(() => {
    load();
    const ch = supabase.channel(`match-${id}`, { config: { presence: { key: me } } });
    ch.on('presence', { event: 'sync' }, () => setOnline(Object.keys(ch.presenceState())))
      .on('postgres_changes', { event: 'UPDATE', schema: 'public', table: 'matches', filter: `id=eq.${id}` }, () => load())
      .subscribe(async (status) => { if (status === 'SUBSCRIBED') await ch.track({ at: Date.now() }); });
    const poll = setInterval(load, 15000);          // safety net if the live connection drops
    const vis = () => { if (document.visibilityState === 'visible') load(); };
    document.addEventListener('visibilitychange', vis);
    return () => { supabase.removeChannel(ch); clearInterval(poll); document.removeEventListener('visibilitychange', vis); };
  }, [id, me, load]);

  // When any clock in the game runs out, ask the server to apply it
  useEffect(() => {
    const r = st?.round;
    if (!r || st.match.status !== 'active') return;
    const ds = [];
    for (const side of [r.mine, r.opponent]) {
      if (side.song_status === 'pending' && (r.phase === 'pick' || r.phase === 'listen')) ds.push(side.pick_deadline);
      if (side.listen_status === 'listening') ds.push(side.listen_deadline);
      if (side.listen_status === 'quiz') ds.push(side.quiz_deadline);
    }
    const expired = ds.some((d) => d && now > Date.parse(d) + 3500);
    if (expired && Date.now() - lastTimeoutCall.current > 5000) {
      lastTimeoutCall.current = Date.now();
      rpc('resolve_timeouts', { p_match: id }).then(load).catch(() => {});
    }
  }, [now, st, id, load]);

  const act = async (name, args = {}) => {
    setBusy(true); setErr('');
    try { const out = await rpc(name, { p_match: id, ...args }); await load(); return out; }
    catch (e) { setErr(e.message); }
    finally { setBusy(false); }
  };

  if (!st) {
    return (
      <div className="screen">
        <TopBar title="Game" />
        {err ? <p className="error">{err}</p> : <div className="center pad"><div className="spinner" /></div>}
      </div>
    );
  }

  const { match, players, round, history } = st;
  const meP = players.find((p) => p.id === me);
  const opp = players.find((p) => p.id !== me);
  const oppName = (opp?.name || 'Your opponent').split(' ')[0];
  const oppOnline = opp && online.includes(opp.id);
  const genre = round && genres.find((g) => g.id === round.genre_id);
  // during the spin, the latest result is already shown above the wheel
  const shownHistory = (match.status === 'active' && round?.phase === 'spin') ? history.slice(1) : history;

  return (
    <div className="screen">
      <TopBar title={match.status === 'active' ? `Round ${match.round_no}` : 'Game'} />

      <div className="players">
        <PlayerTag p={meP} label="You" online />
        <span className="vs">vs</span>
        {opp ? <PlayerTag p={opp} online={oppOnline} /> : <div className="player muted">Waiting…</div>}
      </div>

      {err && <p className="error" onClick={() => setErr('')}>{err}</p>}

      {match.status === 'invited' && <InvitePanel match={match} isHost={match.player1 === me} act={act} />}
      {match.status === 'cancelled' && <div className="card center">This invite was cancelled.</div>}

      {match.status === 'finished' && (
        <div className={`card banner ${match.winner === me ? 'win' : 'lose'}`}>
          <div className="big-emoji">{match.winner === me ? '🏆' : '🎧'}</div>
          <h2>{match.winner === me ? 'You won this game!' : `${oppName} won this game`}</h2>
          <p className="muted">The point goes on the monthly leaderboard.</p>
          <button className="btn ghost" onClick={() => navigate('/leaderboard')}>See leaderboard</button>
        </div>
      )}

      {match.status === 'active' && round && (
        <ActiveRound
          {...{ round, me, opp, oppName, oppOnline, genres, genre, now, busy, act, history, players, settledSpin, setSettledSpin }}
        />
      )}

      {shownHistory.length > 0 && (
        <div className="history">
          <h3>{match.status === 'active' ? 'Earlier rounds' : 'Rounds'}</h3>
          {shownHistory.map((h) => <RoundResult key={h.no} round={h} players={players} me={me} />)}
        </div>
      )}
    </div>
  );
}

function PlayerTag({ p, label, online }) {
  return (
    <div className="player">
      <Avatar src={p?.avatar} name={p?.name} size={44} online={online} />
      <div className="player-name">{label || (p?.name || '').split(' ')[0]}</div>
      <div className="muted tiny">{online ? 'in the game' : 'away'}</div>
    </div>
  );
}

function InvitePanel({ match, isHost, act }) {
  const link = `${window.location.origin}/join/${match.invite_code}`;
  const [copied, setCopied] = useState(false);
  const share = async () => {
    if (navigator.share) {
      try { await navigator.share({ title: 'Music King', text: 'I challenge you to Music King! Think you know more music than me?', url: link }); return; } catch { /* fall back to copy */ }
    }
    await navigator.clipboard.writeText(link);
    setCopied(true); setTimeout(() => setCopied(false), 2000);
  };
  if (!isHost) return <div className="card center">Waiting for the game to start…</div>;
  return (
    <div className="card center">
      <h2>Invite your opponent</h2>
      <p className="muted">Send this private link. The game starts as soon as they accept.</p>
      <div className="chip">{perWeekLabel(match.games_per_week)}</div>
      <div className="linkbox">{link}</div>
      <button className="btn primary" onClick={share}>{copied ? 'Link copied!' : 'Share invite link'}</button>
      <button className="btn ghost" onClick={() => act('cancel_match')}>Cancel invite</button>
    </div>
  );
}

function ActiveRound({ round, me, opp, oppName, oppOnline, genres, genre, now, busy, act, history, players, settledSpin, setSettledSpin }) {
  const mine = round.mine, theirs = round.opponent;
  const myTurnToSpin = round.spinner === me;
  const spinAge = round.spun_at ? now - Date.parse(round.spun_at) : Infinity;
  const showWheel = round.phase === 'spin' || (round.phase === 'pick' && settledSpin !== round.spun_at && spinAge < SPIN_MS + 1500);
  const last = history[0];

  if (showWheel) {
    return (
      <>
        {round.phase === 'spin' && last && <RoundResult round={last} players={players} me={me} />}
        <div className="card center">
          <Wheel genres={genres} genreId={round.genre_id} spunAt={round.spun_at} now={now}
                 onSettled={() => setSettledSpin(round.spun_at)} />
          {round.phase === 'spin' && myTurnToSpin && (
            <>
              <button className="btn primary big" disabled={busy || !oppOnline} onClick={() => act('spin')}>Spin the wheel</button>
              {!oppOnline && <p className="muted small">Waiting for {oppName} to open the game so you can both watch the spin.</p>}
            </>
          )}
          {round.phase === 'spin' && !myTurnToSpin && (
            <p className="muted">{oppOnline ? `${oppName} is about to spin…` : `It's ${oppName}'s turn to spin. Waiting for them to open the game.`}</p>
          )}
          {round.phase === 'pick' && <p className="muted">Spinning…</p>}
        </div>
      </>
    );
  }

  const genreName = genre?.name || 'this genre';
  const genreChip = (
    <div className="genre-chip" style={{ background: genre?.color }}>
      <span>Genre</span><strong>{genreName}</strong>
    </div>
  );

  // My song still needs picking (start of round, or after a veto)
  if (mine.song_status === 'pending') {
    const left = secondsLeft(mine.pick_deadline, now);
    return (
      <>
        {genreChip}
        {mine.vetoed_count > 0 && <div className="card warn">{oppName} vetoed your song as not {genreName}. Pick another one.</div>}
        <div className="section-head">
          <h2>Pick a {genreName} song</h2>
          <Countdown seconds={left} total={PICK_S} />
        </div>
        <p className="muted small">Choose something you think {oppName} has never heard.</p>
        <SongSearch
          genreName={genreName}
          onLockIn={(t, decoys) => act('submit_pick', {
            p_track: { trackId: t.trackId, title: t.title, artist: t.artist, artworkUrl: t.artworkUrl, previewUrl: t.previewUrl, trackUrl: t.trackUrl },
            p_decoys: decoys,
          })}
        />
      </>
    );
  }

  const myPick = mine.song && (
    <div className="card">
      <div className="muted small">Your song</div>
      <SongCard song={mine.song} />
    </div>
  );

  if (round.phase === 'pick' || mine.listen_status === 'waiting') {
    const oppPicking = theirs.song_status === 'pending';
    return (
      <>
        {genreChip}
        {myPick}
        {mine.song_status === 'forfeit' && <div className="card warn">You ran out of time to pick, so {oppName} can't be stumped this round.</div>}
        <div className="card center">
          <div className="spinner" />
          {oppPicking
            ? <>
                <p>{theirs.vetoed_count > 0 || round.phase === 'listen' ? `${oppName} is picking a new song…` : `${oppName} is picking a song…`}</p>
                <Countdown seconds={secondsLeft(theirs.pick_deadline, now)} total={PICK_S} />
              </>
            : <p>Waiting for {oppName}…</p>}
        </div>
      </>
    );
  }

  if (mine.listen_status === 'listening' || mine.listen_status === 'quiz') {
    return (
      <>
        {genreChip}
        <ListenPanel key={mine.clip_url} {...{ mine, now, busy, act, oppName, genreName }} />
      </>
    );
  }

  // I'm done listening; waiting on the opponent
  const oppStatus = {
    listening: `${oppName} is listening to your song…`,
    quiz: `${oppName} says they know it. Now they have to prove it…`,
    waiting: `${oppName} is getting ready…`,
    done: 'Revealing…',
  }[theirs.listen_status];
  return (
    <>
      {genreChip}
      {myPick}
      <div className="card center">
        <p><strong>Your answer is locked in.</strong></p>
        <div className="spinner" />
        <p className="muted">{oppStatus}</p>
        {theirs.listen_status === 'listening' && <Countdown seconds={secondsLeft(theirs.listen_deadline, now)} total={LISTEN_S} />}
        {theirs.listen_status === 'quiz' && <Countdown seconds={secondsLeft(theirs.quiz_deadline, now)} total={QUIZ_S} />}
      </div>
    </>
  );
}

function ListenPanel({ mine, now, busy, act, oppName, genreName }) {
  const audio = useRef(null);
  const [playing, setPlaying] = useState(false);
  const [progress, setProgress] = useState(0);
  const quiz = mine.listen_status === 'quiz';

  useEffect(() => {
    const a = audio.current;
    if (!a) return;
    a.play().then(() => setPlaying(true)).catch(() => setPlaying(false));   // phones may block autoplay
    return () => a.pause();
  }, []);

  const toggle = () => {
    const a = audio.current;
    if (a.paused) { a.play(); setPlaying(true); } else { a.pause(); setPlaying(false); }
  };

  return (
    <div className="card center">
      <audio
        ref={audio} src={mine.clip_url} preload="auto"
        onTimeUpdate={(e) => setProgress(e.target.duration ? e.target.currentTime / e.target.duration : 0)}
        onEnded={() => setPlaying(false)}
      />
      <button className={`play ${playing ? 'on' : ''}`} onClick={toggle} aria-label={playing ? 'Pause' : 'Play'}>
        {playing ? '❚❚' : '▶'}
      </button>
      <div className="clipbar"><div style={{ width: `${progress * 100}%` }} /></div>
      <p className="muted small">{oppName}'s mystery {genreName} song</p>

      {!quiz && (
        <>
          <Countdown seconds={secondsLeft(mine.listen_deadline, now)} total={LISTEN_S} />
          <h2>Do you know this song?</h2>
          <div className="row">
            <button className="btn yes" disabled={busy} onClick={() => act('answer', { p_answer: 'yes' })}>Yes, I know it</button>
            <button className="btn no" disabled={busy} onClick={() => act('answer', { p_answer: 'no' })}>No, never heard it</button>
          </div>
          {!mine.veto_used && (
            <button className="btn ghost small" disabled={busy}
              onClick={() => { if (window.confirm(`Veto this song as not ${genreName}? ${oppName} will have to pick another. You get one veto per round.`)) act('veto'); }}>
              Veto: not {genreName}
            </button>
          )}
        </>
      )}

      {quiz && (
        <>
          <Countdown seconds={secondsLeft(mine.quiz_deadline, now)} total={QUIZ_S} />
          <h2>Prove it! Which song is it?</h2>
          <div className="options">
            {(mine.options || []).map((o, i) => (
              <button key={i} className="option" disabled={busy}
                onClick={() => act('answer_quiz', { p_choice: i })}>
                <span className="song-title">{o.title}</span>
                <span className="song-artist">{o.artist}</span>
              </button>
            ))}
          </div>
        </>
      )}
    </div>
  );
}
