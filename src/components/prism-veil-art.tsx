/**
 * PRISM VEIL · 中性棱镜
 * 纯 SVG 装饰：玻璃本身保持中性，只沿边缘折射主题光色。
 */
export default function PrismVeilArt({
  idPrefix = 'v',
  className = '',
}: {
  idPrefix?: string;
  className?: string;
}) {
  const p = idPrefix;
  return (
    <svg className={`v-bloom-svg ${className}`.trim()} viewBox="0 0 680 680" role="img" aria-label="中性透明玻璃棱镜与轨道光圈">
      <defs>
        <radialGradient id={`${p}-lens`} cx=".34" cy=".27" r=".8">
          <stop offset="0" stopColor="#ffffff" stopOpacity=".98" />
          <stop offset=".25" stopColor="#fffdfc" stopOpacity=".78" />
          <stop offset=".52" stopColor="#fff7f4" stopOpacity=".46" />
          <stop offset=".76" stopColor="#fac9d5" stopOpacity=".24" />
          <stop offset="1" stopColor="#9650a8" stopOpacity=".15" />
        </radialGradient>
        <radialGradient id={`${p}-edge-teal`} cx="0" cy=".8" r="1">
          <stop offset="0" stopColor="#0f969f" stopOpacity=".34" />
          <stop offset=".6" stopColor="#0f969f" stopOpacity=".06" />
          <stop offset="1" stopColor="#0f969f" stopOpacity="0" />
        </radialGradient>
        <radialGradient id={`${p}-edge-plum`} cx="1" cy=".2" r="1">
          <stop offset="0" stopColor="#9650a8" stopOpacity=".28" />
          <stop offset=".62" stopColor="#9650a8" stopOpacity=".04" />
          <stop offset="1" stopColor="#9650a8" stopOpacity="0" />
        </radialGradient>
        <linearGradient id={`${p}-ring`} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#0f969f" stopOpacity=".55" />
          <stop offset=".42" stopColor="#fac9d5" stopOpacity=".34" />
          <stop offset=".72" stopColor="#9650a8" stopOpacity=".42" />
          <stop offset="1" stopColor="#0f969f" stopOpacity=".08" />
        </linearGradient>
        <radialGradient id={`${p}-bubble`} cx=".32" cy=".28" r=".8">
          <stop offset="0" stopColor="#ffffff" stopOpacity=".92" />
          <stop offset=".5" stopColor="#fff7f4" stopOpacity=".24" />
          <stop offset="1" stopColor="#9650a8" stopOpacity=".24" />
        </radialGradient>
        <filter id={`${p}-soft`} x="-30%" y="-30%" width="160%" height="160%"><feGaussianBlur stdDeviation="8" /></filter>
        <filter id={`${p}-shadow`} x="-40%" y="-40%" width="180%" height="180%"><feDropShadow dx="0" dy="26" stdDeviation="24" floodColor="#430923" floodOpacity=".18" /></filter>
      </defs>
      <g filter={`url(#${p}-soft)`} opacity=".7">
        <circle cx="340" cy="340" r="250" fill="none" stroke={`url(#${p}-ring)`} strokeWidth="28" opacity=".24" />
      </g>
      <g className="v-inner-sway" fill="none">
        <circle cx="340" cy="340" r="214" stroke={`url(#${p}-ring)`} strokeWidth="1.4" opacity=".68" />
        <circle cx="340" cy="340" r="168" stroke="#ffffff" strokeOpacity=".68" strokeWidth="1.2" />
        <path d="M138 307 A214 214 0 0 1 428 152" stroke="#0f969f" strokeOpacity=".26" strokeWidth="5" strokeLinecap="round" filter={`url(#${p}-soft)`} />
        <path d="M520 398 A214 214 0 0 1 280 534" stroke="#9650a8" strokeOpacity=".24" strokeWidth="6" strokeLinecap="round" filter={`url(#${p}-soft)`} />
      </g>
      <g className="v-petal-sway">
        <ellipse cx="340" cy="338" rx="228" ry="96" transform="rotate(-18 340 338)" fill="none" stroke="#ffffff" strokeOpacity=".34" strokeWidth="1" />
        <path d="M126 340 C204 234 405 172 552 268" fill="none" stroke="#0f969f" strokeOpacity=".14" strokeWidth="2" />
      </g>
      <g className="v-pearl-float" filter={`url(#${p}-shadow)`}>
        <circle cx="340" cy="340" r="134" fill={`url(#${p}-edge-teal)`} />
        <circle cx="340" cy="340" r="134" fill={`url(#${p}-edge-plum)`} />
        <circle cx="340" cy="340" r="130" fill={`url(#${p}-lens)`} stroke="#ffffff" strokeOpacity=".92" strokeWidth="1.6" />
        <ellipse cx="296" cy="280" rx="62" ry="34" fill="#ffffff" opacity=".58" filter={`url(#${p}-soft)`} transform="rotate(-28 296 280)" />
        <ellipse cx="381" cy="396" rx="48" ry="28" fill="#0f969f" opacity=".10" filter={`url(#${p}-soft)`} transform="rotate(-26 381 396)" />
        <circle cx="435" cy="308" r="13" fill="#ffffff" opacity=".56" filter={`url(#${p}-soft)`} />
        <text x="340" y="386" textAnchor="middle" fontFamily="Prism Display, Georgia, serif" fontSize="142" fontStyle="italic" fill="#430923">P</text>
      </g>
      <g fill={`url(#${p}-bubble)`} stroke="#ffffff" strokeOpacity=".72" strokeWidth="1">
        <g className="v-bubble-1"><circle cx="152" cy="212" r="12" /><circle cx="148" cy="207" r="3" fill="#ffffff" stroke="none" opacity=".8" /></g>
        <g className="v-bubble-2"><circle cx="556" cy="202" r="7" /><circle cx="554" cy="199" r="2" fill="#ffffff" stroke="none" opacity=".82" /></g>
        <g className="v-bubble-3"><circle cx="548" cy="482" r="5" /><circle cx="132" cy="478" r="4" /><circle cx="252" cy="562" r="6" /></g>
      </g>
      <g fill="#ffffff">
        <path d="M0 -8 C.8 -2 2 -.8 8 0 C2 .8 .8 2 0 8 C-.8 2 -2 .8 -8 0 C-2 -.8 -.8 -2 0 -8Z" transform="translate(178 132)" opacity=".84" />
        <path d="M0 -6 C.6 -1.5 1.5 -.6 6 0 C1.5 .6 .6 1.5 0 6 C-.6 1.5 -1.5 .6 -6 0 C-1.5 -.6 -.6 -1.5 0 -6Z" transform="translate(548 302)" opacity=".74" />
        <path d="M0 -5 C.5 -1.2 1.2 -.5 5 0 C1.2 .5 .5 1.2 0 5 C-.5 1.2 -1.2 .5 -5 0 C-1.2 -.5 -.5 -1.2 0 -5Z" transform="translate(190 550)" opacity=".62" />
      </g>
    </svg>
  );
}
