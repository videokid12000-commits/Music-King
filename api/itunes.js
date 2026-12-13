// Song search through Apple's free iTunes Search API.
// Runs on Vercel (and in `npm run dev` via vite.config.js) so the browser never hits Apple directly.
export default async function handler(req, res) {
  const q = req.query || {};
  const term = String(q.term || '').trim().slice(0, 100);
  if (!term) return res.status(400).json({ error: 'Type a song or artist to search.' });

  const limit = Math.min(50, Math.max(1, parseInt(q.limit, 10) || 25));
  const country = /^[A-Za-z]{2}$/.test(q.country || '') ? q.country : (process.env.ITUNES_COUNTRY || 'US');
  const url = 'https://itunes.apple.com/search?' + new URLSearchParams({
    term, media: 'music', entity: 'song', limit: String(limit), country,
  });

  try {
    const r = await fetch(url);
    if (!r.ok) throw new Error(`iTunes ${r.status}`);
    const data = await r.json();
    const results = (data.results || [])
      .filter((t) => t.trackId && t.previewUrl && t.trackName)
      .map((t) => ({
        trackId: t.trackId,
        title: t.trackName,
        artist: t.artistName,
        artworkUrl: (t.artworkUrl100 || '').replace('100x100bb', '300x300bb'),
        previewUrl: t.previewUrl,
        trackUrl: t.trackViewUrl,
        genre: t.primaryGenreName,
      }));
    res.setHeader('Cache-Control', 's-maxage=3600, stale-while-revalidate=86400');
    return res.status(200).json({ results });
  } catch (e) {
    return res.status(502).json({ error: 'Music search is unavailable right now. Try again in a moment.' });
  }
}
