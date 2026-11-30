export type FinishGroup = 'laminate' | 'fabric' | 'leather' | 'metal' | 'mesh' | 'floor' | 'paint';
export type TexKind = 'plain' | 'wood' | 'weave' | 'carpet' | 'terrazzo' | 'concrete' | 'mesh' | 'marble';

export interface Finish {
  id: string;
  name: string;
  group: FinishGroup;
  a: string;       // base colour
  b: string;       // grain / fleck colour
  tex: TexKind;
  rough: number;
  metal?: number;
  /** metres covered by one texture tile */
  tile?: number;
}

const F = (id: string, name: string, group: FinishGroup, a: string, b: string, tex: TexKind, rough: number, extra: Partial<Finish> = {}): Finish =>
  ({ id, name, group, a, b, tex, rough, ...extra });

export const FINISHES: Record<string, Finish> = Object.fromEntries([
  F('lam-white', 'White laminate', 'laminate', '#f1efea', '#e6e3dc', 'plain', 0.55),
  F('lam-oak', 'Light oak', 'laminate', '#dcc39a', '#c5a674', 'wood', 0.6),
  F('lam-walnut', 'Walnut', 'laminate', '#8a5a3a', '#643f26', 'wood', 0.55),
  F('lam-grey', 'Stone grey', 'laminate', '#b9b8b3', '#a9a8a2', 'plain', 0.6),
  F('lam-black', 'Black', 'laminate', '#2a2a2c', '#1f1f21', 'plain', 0.5),
  F('lam-marble', 'White marble', 'laminate', '#eeece8', '#a6a9ae', 'marble', 0.25),

  F('fab-graphite', 'Graphite', 'fabric', '#4a4d52', '#3d4045', 'weave', 0.95),
  F('fab-slate', 'Slate blue', 'fabric', '#5d7389', '#4f6379', 'weave', 0.95),
  F('fab-teal', 'Teal', 'fabric', '#2f6f73', '#265c5f', 'weave', 0.95),
  F('fab-moss', 'Moss', 'fabric', '#78875c', '#67764d', 'weave', 0.95),
  F('fab-rust', 'Rust', 'fabric', '#c2703f', '#aa5f33', 'weave', 0.95),
  F('fab-ochre', 'Ochre', 'fabric', '#d8a23a', '#c18e2c', 'weave', 0.95),
  F('fab-sand', 'Sand', 'fabric', '#d9cfbd', '#c8bda9', 'weave', 0.95),
  F('fab-light', 'Light grey', 'fabric', '#c3c6ca', '#b2b5ba', 'weave', 0.95),

  F('lea-black', 'Black leatherette', 'leather', '#232325', '#1a1a1c', 'plain', 0.45),
  F('lea-tan', 'Tan leatherette', 'leather', '#a8683a', '#96592e', 'plain', 0.5),
  F('lea-cream', 'Cream leatherette', 'leather', '#e2d8c6', '#d6cbb7', 'plain', 0.5),

  F('met-black', 'Black', 'metal', '#1d1e20', '#1d1e20', 'plain', 0.45, { metal: 0.4 }),
  F('met-white', 'White', 'metal', '#ecebe7', '#ecebe7', 'plain', 0.5, { metal: 0.1 }),
  F('met-silver', 'Silver', 'metal', '#b4b7bc', '#b4b7bc', 'plain', 0.32, { metal: 0.75 }),

  F('mesh-black', 'Black mesh', 'mesh', '#2b2c2f', '#1c1d1f', 'mesh', 0.9),
  F('mesh-grey', 'Grey mesh', 'mesh', '#8d9197', '#777b81', 'mesh', 0.9),

  F('carpet-grey', 'Carpet tile, grey', 'floor', '#9a9c9f', '#888a8e', 'carpet', 1, { tile: 1 }),
  F('carpet-charcoal', 'Carpet tile, charcoal', 'floor', '#55585d', '#484b50', 'carpet', 1, { tile: 1 }),
  F('carpet-blue', 'Carpet tile, blue', 'floor', '#5b7186', '#4d6277', 'carpet', 1, { tile: 1 }),
  F('carpet-sand', 'Carpet tile, sand', 'floor', '#c4b8a3', '#b3a791', 'carpet', 1, { tile: 1 }),
  F('wood-oak', 'Oak plank', 'floor', '#d8bd92', '#bf9f6f', 'wood', 0.7, { tile: 2.4 }),
  F('wood-walnut', 'Walnut plank', 'floor', '#8b5d3d', '#69432a', 'wood', 0.65, { tile: 2.4 }),
  F('vinyl-light', 'Light vinyl', 'floor', '#dedad2', '#d0ccc3', 'plain', 0.6, { tile: 2 }),
  F('concrete', 'Polished concrete', 'floor', '#b3b2ae', '#9b9a96', 'concrete', 0.5, { tile: 3 }),
  F('stone-terrazzo', 'Terrazzo', 'floor', '#e3ddd1', '#a6765c', 'terrazzo', 0.45, { tile: 1.6 }),

  F('paint-white', 'Soft white', 'paint', '#f0ede7', '#f0ede7', 'plain', 0.92),
  F('paint-warm', 'Warm linen', 'paint', '#e6dccb', '#e6dccb', 'plain', 0.92),
  F('paint-grey', 'Light grey', 'paint', '#cfd0d1', '#cfd0d1', 'plain', 0.92),
  F('paint-sage', 'Sage', 'paint', '#aeb9a1', '#aeb9a1', 'plain', 0.92),
  F('paint-slate', 'Slate', 'paint', '#6f7c8b', '#6f7c8b', 'plain', 0.92),
  F('paint-clay', 'Clay', 'paint', '#d3b09c', '#d3b09c', 'plain', 0.92),
].map(f => [f.id, f]));

export const finishesOf = (group: FinishGroup) => Object.values(FINISHES).filter(f => f.group === group);
export const TOPS = ['lam-white', 'lam-oak', 'lam-walnut', 'lam-grey', 'lam-black'];
export const FABRICS = ['fab-graphite', 'fab-slate', 'fab-teal', 'fab-moss', 'fab-rust', 'fab-ochre', 'fab-sand', 'fab-light'];
export const LEATHERS = ['lea-black', 'lea-tan', 'lea-cream'];
export const FRAMES = ['met-black', 'met-white', 'met-silver'];
export const MESHES = ['mesh-black', 'mesh-grey'];
export const WOODS = ['lam-oak', 'lam-walnut', 'lam-black', 'lam-white'];
