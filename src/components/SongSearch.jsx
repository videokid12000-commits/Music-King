import { useEffect, useRef, useState } from 'react';
import { searchSongs, makeDecoys } from '../lib.js';

// Search Apple's catalogue and lock in a song for this round
export default function SongSearch({ genreName, onLockIn }) {
  const [term, setTerm] = useState('');
  const [results, setResults] = useState([]);
  const [loading, setLoading] = useState(false);
  const [err, setErr] = useState('');
  const [chosen, setChosen] = useState(null);
  const [saving, setSaving] = useState(false);
  const [playing, setPlaying] = useState(false);
  const audio = useRef(null);

  useEffect(() => {
    const t = term.trim();
    if (t.length < 2) { setResults([]); return; }
    let live = true;
    setLoading(true);
    const h = setTimeout(async () => {
      try {
        const r = await searchSongs(t, 25);
        if (live) { setResults(r); setErr(r.length ? '' : 'No playable songs found. Try another search.'); }
      } catch (e) { if (live) setErr(e.message); }
      finally { if (live) setLoading(false); }
    }, 400);
    return () => { live = false; clearTimeout(h); };
  }, [term]);

  const togglePreview = () => {
    const a = audio.current;
    if (!a) return;
    if (a.paused) { a.currentTime = 0; a.play(); setPlaying(true); } else { a.pause(); setPlaying(false); }
  };

  const lockIn = async () => {
    setSaving(true); setErr('');
    try {
      const decoys = await makeDecoys(chosen, genreName);
      audio.current?.pause();
      await onLockIn(chosen, decoys);
    } catch (e) {
      setErr(e.message);
      setSaving(false);
    }
  };

  if (chosen) {
    return (
      <div className="card">
        <div className="song big">
          {chosen.artworkUrl ? <img src={chosen.artworkUrl} alt="" /> : <div className="art-blank">♪</div>}
          <div className="song-text">
            <div className="song-title">{chosen.title}</div>
            <div className="song-artist">{chosen.artist}</div>
            <button className="link" onClick={togglePreview}>{playing ? '■ Stop preview' : '▶ Play preview'}</button>
          </div>
        </div>
        <audio ref={audio} src={chosen.previewUrl} onEnded={() => setPlaying(false)} preload="none" />
        <p className="muted small">Your opponent will hear 30 seconds of this without seeing the title.</p>
        {err && <p className="error">{err}</p>}
        <div className="row">
          <button className="btn ghost" disabled={saving} onClick={() => { audio.current?.pause(); setPlaying(false); setChosen(null); setErr(''); }}>Back</button>
          <button className="btn primary" disabled={saving} onClick={lockIn}>{saving ? 'Locking in…' : 'Lock in this song'}</button>
        </div>
      </div>
    );
  }

  return (
    <div className="card">
      <input
        className="input" autoFocus value={term} onChange={(e) => setTerm(e.target.value)}
        placeholder={`Search a ${genreName} song or artist`} enterKeyHint="search"
      />
      {loading && <div className="muted small pad">Searching…</div>}
      {err && !loading && <p className="error">{err}</p>}
      <div className="results">
        {results.map((s) => (
          <button key={s.trackId} className="result-item" onClick={() => setChosen(s)}>
            {s.artworkUrl ? <img src={s.artworkUrl} alt="" loading="lazy" /> : <span className="art-blank small">♪</span>}
            <span className="song-text">
              <span className="song-title">{s.title}</span>
              <span className="song-artist">{s.artist}{s.genre ? ` · ${s.genre}` : ''}</span>
            </span>
          </button>
        ))}
      </div>
    </div>
  );
}
