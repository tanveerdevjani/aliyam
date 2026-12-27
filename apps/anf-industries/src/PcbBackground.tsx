/** Drawn LED boards: round and square MCPCBs plus a flexible strip on dark solder mask. */

const f = (n: number) => n.toFixed(1);

function Led({ x, y, size, angle = 0 }: { x: number; y: number; size: number; angle?: number }) {
  return (
    <g transform={`translate(${f(x)} ${f(y)}) rotate(${f(angle)})`}>
      <rect x={-size * 0.72} y={-size * 0.5} width={size * 1.44} height={size} rx={size * 0.1} fill="#fffdf2" />
      <rect x={-size * 0.48} y={-size * 0.36} width={size * 0.96} height={size * 0.72} rx={size * 0.12} fill="#ffc531" />
    </g>
  );
}

function RoundBoard({ x, y, r, rings }: { x: number; y: number; r: number; rings: Array<[number, number]> }) {
  return (
    <g transform={`translate(${x} ${y})`}>
      <circle r={r * 1.75} fill="url(#glow)" className="pcb-glow" />
      <circle r={r} fill="#eef2ec" />
      <circle r={r * 0.975} fill="none" stroke="#c3cdc4" strokeWidth="1.5" />
      {rings.map(([radius, count]) => (
        <g key={radius}>
          <circle r={r * radius} fill="none" stroke="#d5dcd4" strokeWidth={r * 0.055} />
          {Array.from({ length: count }, (_, i) => {
            const a = (i / count) * Math.PI * 2;
            return (
              <Led key={i} x={Math.cos(a) * r * radius} y={Math.sin(a) * r * radius} size={r * 0.062} angle={(a * 180) / Math.PI + 90} />
            );
          })}
        </g>
      ))}
      {[45, 165, 285].map((deg) => {
        const a = (deg * Math.PI) / 180;
        return <circle key={deg} cx={Math.cos(a) * r * 0.27} cy={Math.sin(a) * r * 0.27} r={r * 0.032} fill="#0f241d" />;
      })}
      <rect x={-r * 0.1} y={-r * 0.045} width={r * 0.075} height={r * 0.09} fill="#c98a4b" />
      <rect x={r * 0.025} y={-r * 0.045} width={r * 0.075} height={r * 0.09} fill="#c98a4b" />
    </g>
  );
}

function SquareBoard({ x, y, size, count, angle }: { x: number; y: number; size: number; count: number; angle: number }) {
  const step = size / count;
  return (
    <g transform={`translate(${x} ${y}) rotate(${angle})`}>
      <circle r={size * 0.95} fill="url(#glow)" className="pcb-glow" />
      <rect x={-size / 2} y={-size / 2} width={size} height={size} rx={size * 0.05} fill="#eef2ec" />
      {Array.from({ length: count * count }, (_, i) => {
        const cx = (i % count) * step - size / 2 + step / 2;
        const cy = Math.floor(i / count) * step - size / 2 + step / 2;
        return Math.hypot(cx, cy) < step ? null : <Led key={i} x={cx} y={cy} size={step * 0.36} />;
      })}
    </g>
  );
}

function FlexStrip() {
  const y = (x: number) => 800 + Math.sin(x / 190) * 52;
  const points = Array.from({ length: 81 }, (_, i) => i * 21 - 40);
  const d = points.map((x, i) => `${i ? "L" : "M"}${x} ${f(y(x))}`).join("");
  return (
    <g>
      <path d={d} fill="none" stroke="#ffc531" strokeOpacity="0.3" strokeWidth="70" style={{ filter: "blur(22px)" }} />
      <path d={d} fill="none" stroke="#b96f2c" strokeWidth="44" />
      <path d={d} fill="none" stroke="#d99a55" strokeWidth="2" transform="translate(0 -15)" />
      <path d={d} fill="none" stroke="#d99a55" strokeWidth="2" transform="translate(0 15)" />
      {points.filter((_, i) => i % 2 === 0).map((x) => (
        <Led key={x} x={x} y={y(x)} size={13} angle={(Math.atan((52 / 190) * Math.cos(x / 190)) * 180) / Math.PI} />
      ))}
    </g>
  );
}

export function PcbBackground() {
  const traces = Array.from({ length: 15 }, (_, i) => {
    const x = i * 118 - 60;
    const bend = 130 + ((i * 97) % 420);
    const shift = i % 2 ? 70 : -70;
    return { x, bend, shift, end: bend + 150 + ((i * 53) % 260) };
  });
  return (
    <svg className="pcb-bg" viewBox="0 0 1600 900" preserveAspectRatio="xMidYMid slice" aria-hidden="true">
      <defs>
        <radialGradient id="glow">
          <stop offset="0.45" stopColor="#ffcf57" stopOpacity="0.42" />
          <stop offset="1" stopColor="#ffcf57" stopOpacity="0" />
        </radialGradient>
        <linearGradient id="mask" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#0a1713" />
          <stop offset="1" stopColor="#12382c" />
        </linearGradient>
      </defs>
      <rect width="1600" height="900" fill="url(#mask)" />
      <g fill="none" stroke="#2a6b55" strokeWidth="3" strokeOpacity="0.6">
        {traces.map((t) => (
          <g key={t.x}>
            <path d={`M${t.x} -10V${t.bend}l${t.shift} 70V${t.end}`} />
            <circle cx={t.x + t.shift} cy={t.end + 9} r="9" />
          </g>
        ))}
      </g>
      <FlexStrip />
      <SquareBoard x={1440} y={640} size={250} count={8} angle={12} />
      <RoundBoard x={1130} y={350} r={285} rings={[[0.42, 14], [0.6, 24], [0.76, 32], [0.91, 40]]} />
      <RoundBoard x={90} y={110} r={135} rings={[[0.55, 12], [0.84, 20]]} />
      <SquareBoard x={620} y={90} size={170} count={6} angle={-9} />
    </svg>
  );
}
