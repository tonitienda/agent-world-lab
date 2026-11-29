// Painted-style leader portraits (SVG busts) for the Freeciv captions, in the
// spirit of strategy-game leader screens. Agents use their character palette
// from characters/roster.json; other civilizations get a generated leader in
// their map colour. No external images: everything is drawn here.

export type Look = {
  skin: string; hair: string; eyes: string; shirt: string; trim: string; light: string;
  hairStyle: 'long' | 'short' | 'hood' | 'bald' | 'beard';
  pattern: 'sash' | 'bands' | 'zip' | 'chevron' | 'plain';
  headwear: 'circlet' | 'laurel' | 'hood' | 'crown' | 'helmet' | 'none';
  backdrop: string;
};

type Character = {id: string; hair_style: string; pattern: string; palette: Record<string, string>};

function shade(hex: string, f: number): string {
  const n = parseInt(hex.replace('#', '').padEnd(6, '0').slice(0, 6), 16);
  const c = [n >> 16, (n >> 8) & 255, n & 255].map(v => Math.max(0, Math.min(255, Math.round(f >= 0 ? v + (255 - v) * f : v * (1 + f)))));
  return `#${c.map(v => v.toString(16).padStart(2, '0')).join('')}`;
}

/** A look for an agent character, from its roster palette. */
export function characterLook(c: Character, backdrop: string): Look {
  const p = c.palette;
  const hairStyle = c.hair_style === 'hood' ? 'hood' : c.hair_style === 'long' ? 'long' : 'short';
  const headwear = c.hair_style === 'hood' ? 'hood' : c.id === 'ada' ? 'circlet' : c.id === 'juno' ? 'laurel' : 'none';
  return {skin: p.skin!, hair: p.hair!, eyes: p.eyes!, shirt: p.shirt!, trim: p.trim!, light: p.light ?? '#faf9f5',
    hairStyle: hairStyle as Look['hairStyle'], pattern: (['sash', 'bands', 'zip', 'chevron'].includes(c.pattern) ? c.pattern : 'plain') as Look['pattern'], headwear, backdrop};
}

/** A generated leader for a computer civilization, stable per name. */
export function leaderLook(name: string, color: string, guardian = false): Look {
  let h = 0; for (const ch of name) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  const pick = <T,>(xs: T[], k: number) => xs[(h >>> k) % xs.length]!;
  return {skin: pick(['#e8b996', '#c68e6b', '#8d5a3c', '#f1c7a5', '#a8714f'], 1), hair: pick(['#2b2118', '#5a3a22', '#8c8c8c', '#1a1a1a', '#a0522d'], 4),
    eyes: pick(['#5a3a22', '#3b6e8f', '#4a6b3a'], 7), shirt: color, trim: '#e8c35a', light: '#faf9f5',
    hairStyle: guardian ? 'beard' : pick(['short', 'beard', 'long', 'bald'] as const, 9), pattern: 'plain',
    headwear: guardian ? 'helmet' : pick(['crown', 'crown', 'none'] as const, 12), backdrop: color};
}

/** The portrait, as an SVG string sized `size` px. */
export function portraitSvg(look: Look, size: number, id: string): string {
  const L = look, sk = L.skin, skD = shade(sk, -0.22), skL = shade(sk, 0.18), hairD = shade(L.hair, -0.3), hairL = shade(L.hair, 0.25);
  const g = (n: string) => `${id}-${n}`;
  const defs = `<defs>
    <radialGradient id="${g('bg')}" cx="50%" cy="38%" r="75%"><stop offset="0" stop-color="${shade(L.backdrop, 0.35)}"/><stop offset="1" stop-color="${shade(L.backdrop, -0.55)}"/></radialGradient>
    <radialGradient id="${g('face')}" cx="42%" cy="38%" r="70%"><stop offset="0" stop-color="${skL}"/><stop offset="0.7" stop-color="${sk}"/><stop offset="1" stop-color="${skD}"/></radialGradient>
    <linearGradient id="${g('robe')}" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="${shade(L.shirt, 0.18)}"/><stop offset="1" stop-color="${shade(L.shirt, -0.35)}"/></linearGradient>
    <linearGradient id="${g('hair')}" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${hairL}"/><stop offset="1" stop-color="${hairD}"/></linearGradient>
    <linearGradient id="${g('gold')}" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#ffe9a0"/><stop offset="0.5" stop-color="#e2b13c"/><stop offset="1" stop-color="#9c7418"/></linearGradient>
    <clipPath id="${g('clip')}"><rect width="200" height="200" rx="18"/></clipPath></defs>`;
  const bg = `<rect width="200" height="200" fill="url(#${g('bg')})"/>`
    + `<g opacity="0.18" stroke="${shade(L.backdrop, 0.6)}" stroke-width="2" fill="none">${[0, 1, 2, 3, 4, 5, 6, 7].map(i => `<path d="M100 92L${100 + Math.cos(i * 0.785 - 0.3) * 160} ${92 + Math.sin(i * 0.785 - 0.3) * 160}"/>`).join('')}</g>`;
  // Hair behind the head (long hair falls to the shoulders).
  const back = L.hairStyle === 'long' ? `<path d="M56 78Q52 40 100 34Q148 40 144 78L150 150Q100 162 50 150Z" fill="url(#${g('hair')})"/>` : '';
  // Shoulders and robe.
  const robe = `<path d="M18 200Q22 150 64 138Q82 132 100 134Q118 132 136 138Q178 150 182 200Z" fill="url(#${g('robe')})"/>`;
  const collar = `<path d="M72 136Q100 160 128 136L134 142Q100 172 66 142Z" fill="${L.trim}" stroke="${shade(L.trim, -0.4)}" stroke-width="1.5"/>`;
  const pattern = L.pattern === 'sash' ? `<path d="M52 146L76 140L150 200H118Z" fill="${L.trim}" opacity="0.95"/><path d="M52 146L76 140L150 200H118Z" fill="none" stroke="${shade(L.trim, -0.35)}" stroke-width="1.5"/>`
    : L.pattern === 'bands' ? `<path d="M26 176Q100 166 174 176V186Q100 176 26 186Z" fill="${L.trim}"/><path d="M30 160Q100 150 170 160V166Q100 156 30 166Z" fill="${L.trim}" opacity="0.8"/>`
    : L.pattern === 'zip' ? `<path d="M100 164V200" stroke="${L.trim}" stroke-width="5"/><path d="M96 170h8M96 178h8M96 186h8M96 194h8" stroke="${shade(L.trim, -0.4)}" stroke-width="1.5"/>`
    : L.pattern === 'chevron' ? `<path d="M60 168L100 190L140 168" stroke="${L.trim}" stroke-width="8" fill="none"/>`
    : `<path d="M100 150V200" stroke="${L.trim}" stroke-width="3" opacity="0.8"/><circle cx="100" cy="160" r="6" fill="url(#${g('gold')})"/>`;
  const neck = `<path d="M86 118V140Q100 150 114 140V118Z" fill="${skD}"/>`;
  // Head.
  const head = `<ellipse cx="62" cy="96" rx="7" ry="11" fill="${sk}"/><ellipse cx="138" cy="96" rx="7" ry="11" fill="${sk}"/>`
    + `<path d="M64 84Q62 44 100 42Q138 44 136 84Q136 114 118 128Q100 138 82 128Q64 114 64 84Z" fill="url(#${g('face')})"/>`;
  const eye = (x: number, f: number) => `<path d="M${x - 10} 90Q${x} 83 ${x + 10} 90Q${x} 95 ${x - 10} 90Z" fill="#f7f3ec"/>`
    + `<circle cx="${x + f}" cy="89.5" r="4.2" fill="${L.eyes}"/><circle cx="${x + f}" cy="89.5" r="1.9" fill="#111"/><circle cx="${x + f + 1.3}" cy="88.2" r="1" fill="#fff"/>`
    + `<path d="M${x - 11} 89.5Q${x} 81 ${x + 11} 89.5" stroke="${shade(sk, -0.55)}" stroke-width="2" fill="none" stroke-linecap="round"/>`;
  const face = eye(85, 0.8) + eye(115, 0.8)
    + `<path d="M74 78Q85 72 95 77M105 77Q115 72 126 78" stroke="${L.hairStyle === 'bald' ? shade(sk, -0.5) : L.hair}" stroke-width="3.4" fill="none" stroke-linecap="round"/>`
    + `<path d="M100 92Q97 104 94 108Q100 111 106 108" stroke="${shade(sk, -0.35)}" stroke-width="2" fill="none" stroke-linecap="round"/>`
    + `<ellipse cx="78" cy="106" rx="7" ry="4" fill="#d9707066"/><ellipse cx="122" cy="106" rx="7" ry="4" fill="#d9707066"/>`
    + `<path d="M89 117Q100 123 111 117" stroke="${shade(sk, -0.5)}" stroke-width="2.4" fill="none" stroke-linecap="round"/><path d="M92 118Q100 121 108 118" stroke="#b5545488" stroke-width="2" fill="none"/>`;
  // Hair on top / beard.
  const top = L.hairStyle === 'long' ? `<path d="M62 86Q58 40 100 36Q142 40 138 86Q130 62 112 56Q96 66 72 64Q66 72 62 86Z" fill="url(#${g('hair')})"/><path d="M84 46Q96 40 112 44" stroke="${hairL}" stroke-width="2" fill="none" opacity="0.6"/>`
    : L.hairStyle === 'short' ? `<path d="M63 82Q60 42 100 38Q140 42 137 82Q132 62 120 58Q108 66 98 60Q86 68 74 62Q66 70 63 82Z" fill="url(#${g('hair')})"/>`
    : L.hairStyle === 'beard' ? `<path d="M64 80Q62 42 100 40Q138 42 136 80Q130 60 100 58Q70 60 64 80Z" fill="url(#${g('hair')})"/><path d="M68 100Q70 130 100 138Q130 130 132 100Q124 122 112 120Q100 128 88 120Q76 122 68 100Z" fill="url(#${g('hair')})"/><path d="M90 114Q100 110 110 114" stroke="${hairD}" stroke-width="3" fill="none"/>`
    : L.hairStyle === 'hood' ? `<path d="M70 70Q84 56 100 60Q116 56 130 70Q122 58 100 54Q78 58 70 70Z" fill="url(#${g('hair')})"/>` : '';
  // Headwear.
  const hw = L.headwear === 'circlet' ? `<path d="M64 70Q100 56 136 70L134 76Q100 64 66 76Z" fill="url(#${g('gold')})" stroke="#7a5a12" stroke-width="1"/><path d="M100 56L106 64L100 72L94 64Z" fill="${L.trim === '#faf9f5' ? '#d97757' : L.trim}" stroke="#7a5a12" stroke-width="1.2"/>`
    : L.headwear === 'laurel' ? [0, 1, 2, 3, 4, 5].map(i => `<ellipse cx="${70 + i * 6}" cy="${68 - i * 2.4}" rx="6" ry="2.6" transform="rotate(${-30 + i * 3} ${70 + i * 6} ${68 - i * 2.4})" fill="#7f9a4e" stroke="#46602a" stroke-width="0.8"/><ellipse cx="${130 - i * 6}" cy="${68 - i * 2.4}" rx="6" ry="2.6" transform="rotate(${30 - i * 3} ${130 - i * 6} ${68 - i * 2.4})" fill="#7f9a4e" stroke="#46602a" stroke-width="0.8"/>`).join('')
    : L.headwear === 'crown' ? `<path d="M68 66L68 42L80 54L90 36L100 52L110 36L120 54L132 42L132 66Q100 58 68 66Z" fill="url(#${g('gold')})" stroke="#6e5210" stroke-width="1.5"/><circle cx="100" cy="58" r="3.5" fill="#c23b3b"/><circle cx="82" cy="60" r="2.5" fill="#2f6fb0"/><circle cx="118" cy="60" r="2.5" fill="#2f6fb0"/>`
    : L.headwear === 'helmet' ? `<path d="M60 86Q58 36 100 34Q142 36 140 86L132 86Q130 58 100 56Q70 58 68 86Z" fill="#9aa1a8" stroke="#40464d" stroke-width="2"/><path d="M96 56H104V104H96Z" fill="#7e858c" stroke="#40464d" stroke-width="1.5"/><path d="M100 34Q118 14 132 22Q116 22 108 36" fill="${L.shirt}" stroke="#40464d" stroke-width="1.5"/>`
    : L.headwear === 'hood' ? `<path d="M44 200Q40 120 56 80Q66 36 100 32Q134 36 144 80Q160 120 156 200L138 200Q140 130 132 94Q128 66 100 62Q72 66 68 94Q60 130 62 200Z" fill="url(#${g('robe')})"/><path d="M68 94Q72 66 100 62Q128 66 132 94" stroke="${L.trim}" stroke-width="4" fill="none"/>`
    : '';
  const frame = `<rect x="3" y="3" width="194" height="194" rx="16" fill="none" stroke="url(#${g('gold')})" stroke-width="6"/><rect x="9" y="9" width="182" height="182" rx="12" fill="none" stroke="#00000055" stroke-width="2"/>`;
  return `<svg width="${size}" height="${size}" viewBox="0 0 200 200" xmlns="http://www.w3.org/2000/svg">${defs}<g clip-path="url(#${g('clip')})">${bg}${back}${robe}${pattern}${collar}${neck}${head}${face}${top}${hw}</g>${frame}</svg>`;
}
