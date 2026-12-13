import { useEffect, useRef, useState } from 'react';

export const SPIN_MS = 4800;

// The genre wheel. Both phones get the same genre from the server and animate to it.
export default function Wheel({ genres, genreId, spunAt, now, onSettled }) {
  const n = genres.length || 1;
  const seg = 360 / n;
  const idx = genres.findIndex((g) => g.id === genreId);
  const [rot, setRot] = useState(0);
  const [animate, setAnimate] = useState(false);
  const nowRef = useRef(now);
  nowRef.current = now;
  const settledRef = useRef(onSettled);
  settledRef.current = onSettled;

  useEffect(() => {
    if (idx < 0 || !spunAt) { setAnimate(false); setRot(0); return; }
    const final = 360 * 6 - (idx + 0.5) * seg;
    const age = nowRef.current - Date.parse(spunAt);
    if (age > SPIN_MS) {             // opened the page after the spin finished
      setAnimate(false); setRot(final); settledRef.current?.();
      return;
    }
    setAnimate(false); setRot(0);
    const t1 = setTimeout(() => { setAnimate(true); setRot(final); }, 60);
    const t2 = setTimeout(() => settledRef.current?.(), SPIN_MS + 400);
    return () => { clearTimeout(t1); clearTimeout(t2); };
  }, [spunAt, idx, seg]);

  const size = 300, c = size / 2, R = c - 6;
  const pt = (deg) => {
    const a = (deg - 90) * Math.PI / 180;
    return [c + R * Math.cos(a), c + R * Math.sin(a)];
  };

  return (
    <div className="wheel-wrap">
      <div className="pointer" />
      <div
        className="wheel"
        style={{
          transform: `rotate(${rot}deg)`,
          transition: animate ? `transform ${SPIN_MS}ms cubic-bezier(.12,.8,.18,1)` : 'none',
        }}
      >
        <svg viewBox={`0 0 ${size} ${size}`} width="100%" height="100%">
          {genres.map((g, i) => {
            const [x0, y0] = pt(i * seg);
            const [x1, y1] = pt((i + 1) * seg);
            const mid = i * seg + seg / 2;
            return (
              <g key={g.id}>
                <path d={`M${c},${c} L${x0},${y0} A${R},${R} 0 0 1 ${x1},${y1} Z`} fill={g.color} stroke="#14112a" strokeWidth="2" />
                <text
                  x={c} y={c - R * 0.62}
                  transform={`rotate(${mid} ${c} ${c}) rotate(-90 ${c} ${c - R * 0.62})`}
                  textAnchor="middle" dominantBaseline="middle" className="wheel-label"
                >{g.name}</text>
              </g>
            );
          })}
          <circle cx={c} cy={c} r={26} fill="#14112a" stroke="#fff" strokeWidth="3" />
        </svg>
      </div>
    </div>
  );
}
