import { useEffect, useState } from 'react';
import { rpc, navigate } from '../lib.js';
import { Avatar, TopBar, perWeekLabel } from '../components/ui.jsx';

export default function Join({ code }) {
  const [inv, setInv] = useState(null);
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    rpc('get_invite', { p_code: code })
      .then((d) => {
        if (d.already_in || d.is_mine) navigate(`/match/${d.id}`);
        else setInv(d);
      })
      .catch((e) => setErr(e.message));
  }, [code]);

  const accept = async () => {
    setBusy(true); setErr('');
    try { const id = await rpc('accept_match', { p_code: code }); navigate(`/match/${id}`); }
    catch (e) { setErr(e.message); setBusy(false); }
  };

  return (
    <div className="screen">
      <TopBar title="Invite" />
      {err && <div className="card center"><p className="error">{err}</p><button className="btn ghost" onClick={() => navigate('/')}>Go home</button></div>}
      {!inv && !err && <div className="center pad"><div className="spinner" /></div>}
      {inv && (
        <div className="card center">
          <Avatar src={inv.host.avatar} name={inv.host.name} size={72} />
          <h2>{inv.host.name} challenged you!</h2>
          {inv.status === 'invited' ? (
            <>
              <div className="chip">{perWeekLabel(inv.games_per_week)}</div>
              <p className="muted">Take turns spinning the genre wheel and pick songs you think the other has never heard. First to stump the other wins the game.</p>
              <button className="btn primary big" disabled={busy} onClick={accept}>Accept challenge</button>
            </>
          ) : (
            <p className="muted">This game has already started or ended.</p>
          )}
        </div>
      )}
    </div>
  );
}
