// Единая семья линейных stroke-иконок 24×24 (без эмодзи).
const P = {
  route: '<circle cx="5.5" cy="18.5" r="2.5"/><circle cx="18.5" cy="5.5" r="2.5"/><path d="M8 18.5h6.2a3.3 3.3 0 0 0 0-6.6h-4.4a3.3 3.3 0 0 1 0-6.6H16"/>',
  campus: '<path d="M3.5 6.5 9 4l6 2.5L20.5 4v13.5L15 20l-6-2.5L3.5 20z"/><path d="M9 4v13.5M15 6.5V20"/>',
  bookmark: '<path d="M6.5 4.5h11v15.5l-5.5-3.8L6.5 20z"/>',
  bookmarkFill: '<path d="M6.5 4.5h11v15.5l-5.5-3.8L6.5 20z" fill="currentColor"/>',
  help: '<path d="M9.2 9.2a3 3 0 1 1 4.6 2.5c-1 .7-1.8 1.3-1.8 2.8"/><circle cx="12" cy="17.6" r=".9" fill="currentColor" stroke="none"/>',
  share: '<circle cx="6" cy="12" r="2.3"/><circle cx="17.5" cy="5.5" r="2.3"/><circle cx="17.5" cy="18.5" r="2.3"/><path d="m8 10.9 7.5-4.4M8 13.1l7.5 4.4"/>',
  swap: '<path d="M7.5 4.5v14M7.5 18.5l-3.2-3.2M7.5 18.5l3.2-3.2M16.5 19.5v-14M16.5 5.5l-3.2 3.2M16.5 5.5l3.2 3.2"/>',
  close: '<path d="m6.5 6.5 11 11M17.5 6.5l-11 11"/>',
  navigation: '<path d="M12 3.5 19 20l-7-3.6L5 20z"/><path d="M12 3.5v12.9"/>',
  arrowRight: '<path d="M4.5 12h15M14 6.5l5.5 5.5-5.5 5.5"/>',
  arrowLeft: '<path d="M19.5 12h-15M10 6.5 4.5 12l5.5 5.5"/>',
  flag: '<path d="M6 20.5V4.5M6 5h11.5l-2.3 3.7 2.3 3.8H6"/>',
  check: '<path d="m5 12.8 4.4 4.4L19.2 7"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  minus: '<path d="M5 12h14"/>',
  fit: '<path d="M4.5 9V4.5H9M15 4.5h4.5V9M19.5 15v4.5H15M9 19.5H4.5V15"/><rect x="9" y="9" width="6" height="6" rx="1.2"/>',
  chevronDown: '<path d="m6.5 9.5 5.5 5.5 5.5-5.5"/>',
  chevronUp: '<path d="m6.5 14.5 5.5-5.5 5.5 5.5"/>',
  pin: '<path d="M12 21s6.5-5.7 6.5-10.6A6.5 6.5 0 0 0 5.5 10.4C5.5 15.3 12 21 12 21z"/><circle cx="12" cy="10.4" r="2.2"/>',
  trash: '<path d="M5 7h14M9.5 7V4.8h5V7M7 7l.9 12.2h8.2L17 7M10.2 10.2v6M13.8 10.2v6"/>',
  external: '<path d="M13 5h6v6M19 5l-8.5 8.5M11 5.5H6.5A1.5 1.5 0 0 0 5 7v10.5A1.5 1.5 0 0 0 6.5 19H17a1.5 1.5 0 0 0 1.5-1.5V13"/>',
  building: '<path d="M4.5 20.5V7.5L12 4l7.5 3.5v13M3 20.5h18M9 10h1.5M13.5 10H15M9 13.5h1.5M13.5 13.5H15M10.5 20.5v-3.5h3v3.5"/>',
  walk: '<circle cx="13" cy="4.8" r="1.7"/><path d="m9 21 2.2-5.6-1.6-3.9 2.5-3 2.6 2.6 2.8.9M10.2 8.6 7.5 11l.8 3.2M13.8 11.5l-1.2 4.2 2.6 5.3"/>',
  clock: '<circle cx="12" cy="12" r="8.5"/><path d="M12 7.5V12l3 2"/>',
  info: '<circle cx="12" cy="12" r="8.5"/><path d="M12 11v5.5"/><circle cx="12" cy="7.8" r=".9" fill="currentColor" stroke="none"/>',
  star: '<path d="m12 4 2.4 4.9 5.4.8-3.9 3.8.9 5.4-4.8-2.6-4.8 2.6.9-5.4L4.2 9.7l5.4-.8z"/>',
  layers: '<path d="m12 4 8.5 4.2L12 12.4 3.5 8.2z"/><path d="m4.5 12 7.5 3.8 7.5-3.8M4.5 15.6l7.5 3.8 7.5-3.8"/>',
  metro: '<rect x="5" y="4" width="14" height="13" rx="3.5"/><path d="M8 17 6 20.5M16 17l2 3.5M5.5 11h13M9 14h.01M15 14h.01"/>',
  stairs: '<path d="M4.5 19.5h4v-4h4v-4h4v-4h3"/>',
  straight: '<path d="M12 20V5M6.8 10.2 12 5l5.2 5.2"/>',
  'turn-left': '<path d="M18 20v-7.5a3.5 3.5 0 0 0-3.5-3.5H6M10.2 4.8 6 9l4.2 4.2"/>',
  'turn-right': '<path d="M6 20v-7.5A3.5 3.5 0 0 1 9.5 9H18M13.8 4.8 18 9l-4.2 4.2"/>',
  'curve-left': '<path d="M17.5 20v-4.2a6.3 6.3 0 0 0-6.3-6.3H6M10.2 5.2 6 9.5l4.2 4.2"/>',
  'curve-right': '<path d="M6.5 20v-4.2a6.3 6.3 0 0 1 6.3-6.3H18M13.8 5.2 18 9.5l-4.2 4.2"/>',
  'stairs-up': '<path d="M4.5 19.5h4v-4h4v-4h4v-4h3"/><path d="M17.5 3.5v4M15.3 5.7l2.2-2.2 2.2 2.2"/>',
  'stairs-down': '<path d="M4.5 19.5h4v-4h4v-4h4v-4h3"/><path d="M17.5 3.5v4M15.3 5.7l2.2-2.2 2.2 2.2" transform="rotate(180 17.5 5.5)"/>',
  door: '<path d="M6 20.5V4.5h9v16M3.8 20.5h16.4M12.8 12.5h.01"/>',
  finish: '<path d="M12 21s6.5-5.7 6.5-10.6A6.5 6.5 0 0 0 5.5 10.4C5.5 15.3 12 21 12 21z"/><circle cx="12" cy="10.4" r="2.2" fill="currentColor" stroke="none"/>',
  dot: '<circle cx="12" cy="12" r="3" fill="currentColor" stroke="none"/>',
  search: '<circle cx="10.8" cy="10.8" r="6.3"/><path d="m15.6 15.6 4.4 4.4"/>',
  'rotate-left': '<path d="M5 5.5v5h5"/><path d="M5.6 10.4A7.5 7.5 0 1 1 7 16.9"/>',
  'rotate-right': '<path d="M19 5.5v5h-5"/><path d="M18.4 10.4A7.5 7.5 0 1 0 17 16.9"/>',
};

export function icon(name, cls = '', size = 20) {
  const body = P[name] || P.dot;
  return `<svg class="ic ${cls}" width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${body}</svg>`;
}

/** Графический знак: срезы плана + сложенная стрелка-навигация. */
export function logomark(size = 32) {
  return `<svg class="logomark" width="${size}" height="${size}" viewBox="0 0 40 40" fill="none" aria-hidden="true">
    <rect x="1" y="1" width="38" height="38" rx="11.5" fill="#255FF5"/>
    <path d="M9.5 28.5V13.2c0-1 .8-1.8 1.8-1.8h5.9c5 0 7.9 2.5 7.9 6.6 0 4.1-3 6.6-7.9 6.6h-2.1v3.9H9.5z" fill="#fff" fill-opacity=".92"/>
    <path d="M15 17.9h2c1.6 0 2.6.8 2.6 2.1 0 1.4-1 2.2-2.6 2.2h-2v-4.3z" fill="#255FF5"/>
    <path d="M26.2 11.5 34 19.3l-7.8 7.8v-4.6h-4.6v-6.4h4.6z" fill="#fff"/>
    <path d="M26.2 20.6v6.5" stroke="#BFD3FF" stroke-width="2" stroke-linecap="round"/>
  </svg>`;
}
