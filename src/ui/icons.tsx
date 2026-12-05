const P: Record<string, string> = {
  undo: 'M9 14 4 9l5-5 M4 9h10a6 6 0 0 1 0 12h-3',
  redo: 'm15 14 5-5-5-5 M20 9H10a6 6 0 0 0 0 12h3',
  centre: 'M12 3v4 M12 17v4 M3 12h4 M17 12h4 M12 9a3 3 0 1 0 0 6 3 3 0 0 0 0-6',
  plan: 'M4 4h16v16H4z M4 10h7 M11 4v10 M11 14h9 M15 14v6',
  cube: 'm12 3 8 4.5v9L12 21l-8-4.5v-9z M12 12l8-4.5 M12 12v9 M12 12 4 7.5',
  walls: 'M3 20V8l6-4v16 M9 20V10l12-3v13 M3 20h18',
  magnet: 'M6 4v8a6 6 0 0 0 12 0V4h-4v8a2 2 0 0 1-4 0V4z M6 8h4 M14 8h4',
  camera: 'M4 8h3l2-3h6l2 3h3v11H4z M12 10.5a3 3 0 1 0 0 6 3 3 0 0 0 0-6',
  edit: 'M4 20h4L19 9l-4-4L4 16z M13.5 6.5l4 4',
  rotate: 'M20 12a8 8 0 1 1-2.6-5.9 M20 4v4h-4',
  copy: 'M9 9h11v11H9z M5 15H4V4h11v1',
  trash: 'M4 7h16 M9 7V4h6v3 M6 7l1 13h10l1-13 M10 11v6 M14 11v6',
  chair: 'M7 13V5a2 2 0 0 1 2-2h6a2 2 0 0 1 2 2v8 M5 13h14v3H5z M7 16v5 M17 16v5',
  upload: 'M12 16V4 M7 9l5-5 5 5 M4 16v4h16v-4',
  close: 'M6 6l12 12 M18 6 6 18',
  check: 'm5 12 5 5 9-10',
  search: 'M11 4a7 7 0 1 0 0 14 7 7 0 0 0 0-14 M16.5 16.5 21 21',
  select: 'M5 3l14 9-6 1.5L10 20z',
  room: 'M4 5h16v14H4z M4 5l16 14',
  door: 'M5 21V4h9v17 M5 21h14 M11 12.5h.01',
  window: 'M4 5h16v14H4z M12 5v14 M4 12h16',
  glazing: 'M3 6h18 M3 18h18 M7 6v12 M12 6v12 M17 6v12',
  open: 'M4 5v14 M20 5v14 M7.5 12h2 M11 12h2 M14.5 12h2',
  walk: 'M13.5 3.5a1.5 1.5 0 1 0 0 .01 M9 21l2.5-6 3 3v3 M7 12.5l3-3.5 3.5 1.5 2 3.5 M10 9l-2 6',
  play: 'M7 4.5v15l12-7.5z',
  pause: 'M8 5v14 M16 5v14',
  replay: 'M4 12a8 8 0 1 0 2.4-5.7 M4 4v4h4',
  ruler: 'M3 16 16 3l5 5L8 21z M7 12l2 2 M10 9l2 2 M13 6l2 2',
  measure: 'M4 6v12 M20 6v12 M4 12h16 M8 9l-4 3 4 3 M16 9l4 3-4 3',
  cable: 'M12 8.5a3.5 3.5 0 1 0 0 7a3.5 3.5 0 1 0 0-7z M12 2.5v3 M12 18.5v3 M2.5 12h3 M18.5 12h3',
  plus: 'M12 5v14 M5 12h14',
  minus: 'M5 12h14',
  arrow: 'M5 12h14 M13 6l6 6-6 6',
  back: 'M19 12H5 M11 6l-6 6 6 6',
  file: 'M6 3h8l4 4v14H6z M14 3v4h4',
  sun: 'M12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8 M12 2v2 M12 20v2 M4 12H2 M22 12h-2 M5 5l1.5 1.5 M17.5 17.5 19 19 M5 19l1.5-1.5 M17.5 6.5 19 5',
  info: 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18 M12 11v6 M12 7.5h.01',
  download: 'M12 4v12 M7 11l5 5 5-5 M4 20h16',
  list: 'M9 6h11 M9 12h11 M9 18h11 M4 6h1 M4 12h1 M4 18h1',
  sparkle: 'M12 3l1.8 5.2L19 10l-5.2 1.8L12 17l-1.8-5.2L5 10l5.2-1.8z M19 16l.8 2.2L22 19l-2.2.8L19 22l-.8-2.2L16 19l2.2-.8z',
  warn: 'M12 4 2.5 20h19z M12 10v5 M12 17.5h.01',
};
export type IconName = keyof typeof P;
export function Icon({ name, size = 20 }: { name: string; size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      {(P[name] ?? '').split(' M').map((d, i) => <path key={i} d={i ? 'M' + d : d} />)}
    </svg>
  );
}
