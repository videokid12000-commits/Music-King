import { useEffect, useState } from 'react';
import { configured, supabase, rpc, useRoute } from './lib.js';
import Home from './pages/Home.jsx';
import Match from './pages/Match.jsx';
import Join from './pages/Join.jsx';
import Leaderboard from './pages/Leaderboard.jsx';

export default function App() {
  const path = useRoute();
  const [session, setSession] = useState(undefined);

  useEffect(() => {
    if (!configured) return;
    supabase.auth.getSession().then(({ data }) => setSession(data.session));
    const { data } = supabase.auth.onAuthStateChange((_e, s) => setSession(s));
    return () => data.subscription.unsubscribe();
  }, []);

  useEffect(() => {
    if (session) rpc('ensure_profile').catch(() => {});
  }, [session?.user?.id]);

  if (!configured) return <Setup />;
  if (session === undefined) return <div className="screen center"><div className="spinner" /></div>;
  if (!session) return <Login />;

  const m = path.match(/^\/match\/([\w-]+)/);
  const j = path.match(/^\/join\/([\w-]+)/);
  if (m) return <Match key={m[1]} id={m[1]} session={session} />;
  if (j) return <Join code={j[1]} session={session} />;
  if (path.startsWith('/leaderboard')) return <Leaderboard session={session} />;
  return <Home session={session} />;
}

function Login() {
  const [err, setErr] = useState('');
  const signIn = async () => {
    const { error } = await supabase.auth.signInWithOAuth({
      provider: 'google',
      options: { redirectTo: window.location.href },   // come back to the same page (e.g. an invite link)
    });
    if (error) setErr(error.message);
  };
  const invited = window.location.pathname.startsWith('/join/');
  return (
    <div className="screen center">
      <img src="/icon-192.png" alt="" className="logo" />
      <h1 className="title">Music King</h1>
      <p className="muted">Spin the wheel. Pick a song. Stump your rival.</p>
      {invited && <p className="note">You've been invited to a game. Sign in to join.</p>}
      <button className="btn google" onClick={signIn}>
        <span className="g">G</span> Continue with Google
      </button>
      {err && <p className="error">{err}</p>}
    </div>
  );
}

function Setup() {
  return (
    <div className="screen center">
      <h1 className="title">Almost there</h1>
      <p className="muted">
        Add <code>VITE_SUPABASE_URL</code> and <code>VITE_SUPABASE_ANON_KEY</code> to your environment
        (a <code>.env</code> file locally, or Vercel's Environment Variables), then reload.
        The README walks through it.
      </p>
    </div>
  );
}
