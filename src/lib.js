import { useEffect, useState } from 'react';
import { createClient } from '@supabase/supabase-js';

// ---------- Supabase ----------
const url = import.meta.env.VITE_SUPABASE_URL;
const key = import.meta.env.VITE_SUPABASE_ANON_KEY;
export const configured = Boolean(url && key);
export const supabase = configured ? createClient(url, key) : null;

export async function rpc(name, args = {}) {
  const { data, error } = await supabase.rpc(name, args);
  if (error) throw new Error(error.message || 'Something went wrong.');
  return data;
}

// ---------- Tiny router ----------
export function useRoute() {
  const [path, setPath] = useState(window.location.pathname);
  useEffect(() => {
    const f = () => setPath(window.location.pathname);
    window.addEventListener('popstate', f);
    return () => window.removeEventListener('popstate', f);
  }, []);
  return path;
}
export function navigate(to) {
  window.history.pushState({}, '', to);
  window.dispatchEvent(new PopStateEvent('popstate'));
}

// ---------- Clock (synced to the server so both phones show the same countdown) ----------
export function useNow(offset = 0) {
  const [now, setNow] = useState(Date.now() + offset);
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now() + offset), 250);
    return () => clearInterval(t);
  }, [offset]);
  return now;
}
export function secondsLeft(deadline, now) {
  if (!deadline) return 0;
  return Math.max(0, Math.ceil((Date.parse(deadline) - now) / 1000));
}
export function fmtClock(s) {
  const m = Math.floor(s / 60);
  return m > 0 ? `${m}:${String(s % 60).padStart(2, '0')}` : `${s}s`;
}

// ---------- Music search (iTunes, through /api/itunes) ----------
export async function searchSongs(term, limit = 25) {
  const r = await fetch(`/api/itunes?term=${encodeURIComponent(term)}&limit=${limit}`);
  const d = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(d.error || 'Search failed.');
  return d.results || [];
}

const norm = (s = '') =>
  s.toLowerCase().replace(/\s*[([].*?[)\]]/g, '').replace(/[^a-z0-9]+/g, ' ').trim();

const shuffle = (a) => {
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
};

// Three wrong answers for the opponent's "prove it" quiz, drawn from the same genre
export async function makeDecoys(song, genreName) {
  const terms = [genreName, `${genreName} hits`, `${genreName} classics`, 'love', 'night'];
  const seen = new Set([norm(song.title)]);
  const picked = [];
  for (const t of terms) {
    let res = [];
    try { res = shuffle(await searchSongs(t, 50)); } catch { /* try the next term */ }
    for (const x of res) {
      const k = norm(x.title);
      if (!k || seen.has(k) || x.artist === song.artist) continue;
      seen.add(k);
      picked.push({ title: x.title, artist: x.artist });
      if (picked.length === 3) return picked;
    }
  }
  throw new Error("Couldn't build the quiz for this song. Please try again.");
}
