import { cablePoints } from '../model/cables.ts';
import { useEffect, useMemo, useRef, useState } from 'react';
import { scalePlan, snapTo } from '../model/planTools.ts';
import { OPENING_KINDS, ROOM_TYPES, uid, type OpeningKind, type Plan, type Rect, type RoomType } from '../model/types.ts';
import { columnsOf, deriveWalls, nearestWall, planArea, planBounds, rectArea, withoutWall, type WallSeg } from '../model/walls.ts';
import { PRODUCT } from '../catalog/products.ts';
import { corners, obb } from '../model/obb.ts';
import { RULES, fmtLen } from '../model/rules.ts';
import { useStore } from '../state/store.ts';
import { Icon } from './icons.tsx';
import { Wordmark } from './Wordmark.tsx';
import { BoqDialog } from './BoqDialog.tsx';
import { FurnitureReview } from './FurnitureReview.tsx';
import { Tap, tap, TOUCH } from '../device.ts';

type Tool = 'select' | 'room' | OpeningKind | 'scale' | 'measure';
type Sel = { k: 'room'; id: string; ri: number } | { k: 'op'; id: string } | { k: 'wall'; id: string } | null;
type Gesture =
  | { k: 'pan'; sx: number; sy: number; ox: number; oy: number; moved: boolean }
  | { k: 'move'; id: string; ri: number; start: Rect; px: number; pz: number }
  | { k: 'resize'; id: string; ri: number; start: Rect; hx: number; hz: number }
  | { k: 'draw'; x0: number; z0: number }
  | { k: 'op'; id: string };

const OP_COLOR: Record<OpeningKind, string> = { door: '#c2571f', glassdoor: '#1f8a8f', window: '#2f6fb5', glazing: '#57a9c4', open: '#8a8478' };
const TOOLS: { id: Tool; label: string; icon: string; tip: string }[] = [
  { id: 'select', label: 'Select', icon: 'select', tip: 'Move and resize rooms, slide doors and windows, click a wall to remove it' },
  { id: 'room', label: 'Room', icon: 'room', tip: 'Drag to draw a room' },
  { id: 'door', label: 'Door', icon: 'door', tip: 'Click a wall to add a door' },
  { id: 'glassdoor', label: 'Glass door', icon: 'door', tip: 'Click a wall to add a glass door' },
  { id: 'window', label: 'Window', icon: 'window', tip: 'Click an outside wall to add a window' },
  { id: 'glazing', label: 'Glass wall', icon: 'glazing', tip: 'Click a wall to add a glass partition' },
  { id: 'open', label: 'No wall', icon: 'open', tip: 'Click a wall to remove it (open-plan)' },
  { id: 'scale', label: 'Set scale', icon: 'ruler', tip: 'Click two points you know the distance between' },
  { id: 'measure', label: 'Measure', icon: 'measure', tip: 'Click two points to measure the gap between them' },
];

export function PlanEditor() {
  const plan = useStore(s => s.design.plan), items = useStore(s => s.design.items), bg = useStore(s => s.bg), boq = useStore(s => s.design.boq);
  const [boqOpen, setBoqOpen] = useState(false), [reviewOpen, setReviewOpen] = useState(false);
  /** pieces outlined after "Show" in the review panel, until the next click on the plan */
  const [marked, setMarked] = useState<string[]>([]);
  const canUndo = useStore(s => s.past.length > 0), canRedo = useStore(s => s.future.length > 0);
  const { setPlan, setBg, enterStudio, undo, redo, reset, say } = useStore.getState();
  const [draft, setDraft] = useState<Plan | null>(null);
  const cur = draft ?? plan;
  const walls = useMemo(() => deriveWalls(cur), [cur]);
  /** the building's columns: shown, never edited */
  const columns = useMemo(() => columnsOf(cur), [cur]);
  /** the floor boxes under the desks, as in 3D */
  const boxes = useMemo(() => cablePoints({ items, plan: cur }), [items, cur]);
  const [tool, setTool] = useState<Tool>(plan.rooms.length ? 'select' : bg && !bg.scaleKnown ? 'scale' : 'room');
  const [sel, setSel] = useState<Sel>(null);
  const [newType, setNewType] = useState<RoomType>('open');
  const [view, setView] = useState({ k: 40, ox: 60, oy: 60 });
  const [size, setSize] = useState({ w: 0, h: 0 });
  // the customer's drawing behind ours: strong while rooms are traced over it, faint once the rooms are read, so the
  // drawn furniture does not show twice under the pieces we placed (client, 14 Dec)
  const [bgOpacity, setBgOpacity] = useState(plan.rooms.length ? 0.2 : 0.55);
  const [hover, setHover] = useState<{ x: number; z: number } | null>(null);
  const [box, setBox] = useState<Rect | null>(null);
  const [meas, setMeas] = useState<{ a: [number, number]; b?: [number, number] } | null>(null);
  const [real, setReal] = useState('');
  const [showItems, setShowItems] = useState(true);
  const wrap = useRef<HTMLDivElement>(null), gest = useRef<Gesture | null>(null), fitted = useRef(false);
  /** fingers on the drawing, for pinch-zoom; the measurement as it was before the first finger came down */
  const fingers = useRef(new Map<number, { x: number; y: number }>()), pinch = useRef<{ d: number; mx: number; my: number } | null>(null), measBefore = useRef(meas);

  // fit the drawing to the canvas once it has a size
  useEffect(() => {
    const el = wrap.current; if (!el) return;
    const ro = new ResizeObserver(() => setSize({ w: el.clientWidth, h: el.clientHeight })); ro.observe(el); return () => ro.disconnect();
  }, []);
  /** the whole plan as large as the canvas allows, in its middle: the rooms when there are any, else the drawing to trace */
  const fit = () => {
    const b = planBounds(cur);
    let x0 = 0, z0 = 0, x1 = 30, z1 = 18;
    if (!b.empty) ({ x0, z0, x1, z1 } = b);
    else if (bg) { x1 = bg.wPx * bg.mPerPx; z1 = bg.hPx * bg.mPerPx; }
    const w = Math.max(x1 - x0, 4), h = Math.max(z1 - z0, 3), pad = size.w < 600 ? 24 : 48;
    const k = Math.min(400, Math.max(4, Math.min((size.w - 2 * pad) / w, (size.h - 2 * pad) / h)));
    setView({ k, ox: size.w / 2 - ((x0 + x1) / 2) * k, oy: size.h / 2 - ((z0 + z1) / 2) * k });
  };
  // once, when the canvas has its real size (it starts at 0 until the layout is done)
  useEffect(() => {
    if (fitted.current || size.w < 50 || size.h < 50) return; fitted.current = true; fit();
  }, [size, plan, bg]);

  const X = (x: number) => view.ox + x * view.k, Z = (z: number) => view.oy + z * view.k;
  const toM = (e: { clientX: number; clientY: number }): [number, number] => { const r = wrap.current!.getBoundingClientRect(); return [(e.clientX - r.left - view.ox) / view.k, (e.clientY - r.top - view.oy) / view.k]; };

  /** the furniture as outlines on the plan: corners in metres, x right and z down */
  const pieces = useMemo(() => items.flatMap(it => { const p = PRODUCT[it.sku]; return p ? [{ it, p, pts: corners(obb(it.x, it.z, it.r, p.w, p.d, 0)) }] : []; }), [items]);
  /** a measuring point catches the nearest wall face or furniture edge, corners first, so gaps are measured edge to edge */
  const catchPoint = (x: number, z: number, from?: [number, number]): [number, number] => {
    const lim = 10 / view.k; let best: [number, number] | null = null, bd = lim;
    const pt = (px: number, pz: number, k = 1) => { const d = Math.hypot(px - x, pz - z) * k; if (d < bd) { bd = d; best = [px, pz]; } };
    const seg = (a: readonly number[], b: readonly number[]) => { const dx = b[0] - a[0], dz = b[1] - a[1], t = Math.max(0, Math.min(1, ((x - a[0]) * dx + (z - a[1]) * dz) / (dx * dx + dz * dz || 1))); pt(a[0] + dx * t, a[1] + dz * t); pt(a[0], a[1], 0.5); pt(b[0], b[1], 0.5); };
    for (const w of walls) for (const side of [-1, 1]) { const c = w.c + (side * w.t) / 2; if (w.hz) seg([w.a0, c], [w.a1, c]); else seg([c, w.a0], [c, w.a1]); }
    for (const c of columns) { const x0 = c.x - c.w / 2, x1 = c.x + c.w / 2, z0 = c.z - c.d / 2, z1 = c.z + c.d / 2; seg([x0, z0], [x1, z0]); seg([x1, z0], [x1, z1]); seg([x1, z1], [x0, z1]); seg([x0, z1], [x0, z0]); }
    if (showItems) for (const q of pieces) q.pts.forEach((a, i) => seg(a, q.pts[(i + 1) % 4]));
    if (!best) return [x, z];
    // from an edge, the gap is measured straight across: keep the second point square to the first when it nearly is
    const b = best as [number, number];
    if (from) { const sq = 8 / view.k; if (Math.abs(b[0] - from[0]) < sq) b[0] = from[0]; if (Math.abs(b[1] - from[1]) < sq) b[1] = from[1]; }
    return b;
  };

  /** snap a coordinate to another room's edge when close, otherwise to the 5 cm grid */
  const edges = (skip?: { id: string; ri: number }) => { const xs: number[] = [], zs: number[] = []; for (const r of plan.rooms) r.rects.forEach((q, i) => { if (skip && r.id === skip.id && i === skip.ri) return; xs.push(q[0], q[2]); zs.push(q[1], q[3]); }); return { xs, zs }; };
  const near = (v: number, list: number[]) => { let best = snapTo(v), d = 0.16; for (const c of list) { const dd = Math.abs(c - v); if (dd < d) { d = dd; best = c; } } return best; };
  const update = (id: string, ri: number, q: Rect) => ({ ...plan, rooms: plan.rooms.map(r => r.id === id ? { ...r, rects: r.rects.map((o, i) => i === ri ? q : o) } : r) });

  /** two fingers zoom and slide the drawing; whatever the first finger started is dropped */
  function pinchStart() {
    const [a, b] = [...fingers.current.values()];
    pinch.current = { d: Math.hypot(a.x - b.x, a.y - b.y), mx: (a.x + b.x) / 2, my: (a.y + b.y) / 2 };
    gest.current = null; setDraft(null); setBox(null); setMeas(measBefore.current);
  }
  function pinchMove() {
    const [a, b] = [...fingers.current.values()], p = pinch.current; if (!p || !b) return;
    const d = Math.hypot(a.x - b.x, a.y - b.y), mx = (a.x + b.x) / 2, my = (a.y + b.y) / 2, r = wrap.current!.getBoundingClientRect();
    const f = p.d > 0 ? d / p.d : 1, cx = mx - r.left, cy = my - r.top;
    setView(v => { const k = Math.min(400, Math.max(4, v.k * f)), g = k / v.k; return { k, ox: cx - (cx - (mx - p.mx) - v.ox) * g, oy: cy - (cy - (my - p.my) - v.oy) * g }; });
    pinch.current = { d, mx, my };
  }
  function down(e: React.PointerEvent) {
    if (marked.length) setMarked([]);
    (e.currentTarget as Element).setPointerCapture(e.pointerId);
    if (e.pointerType === 'touch') {
      fingers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (fingers.current.size === 2) { pinchStart(); return; }
      if (fingers.current.size > 2 || pinch.current) return;
      measBefore.current = meas;
    }
    const [x, z] = toM(e), t = e.target as SVGElement, pan = (): Gesture => ({ k: 'pan', sx: e.clientX, sy: e.clientY, ox: view.ox, oy: view.oy, moved: false });
    if (e.button !== 0) { gest.current = pan(); return; }
    if (tool === 'room') { gest.current = { k: 'draw', x0: near(x, edges().xs), z0: near(z, edges().zs) }; return; }
    if (tool === 'scale') { setMeas(m => !m || m.b ? { a: [x, z] } : { ...m, b: [x, z] }); return; }
    if (tool === 'measure') { setMeas(m => !m || m.b ? { a: catchPoint(x, z) } : { ...m, b: catchPoint(x, z, m.a) }); return; }
    if (tool !== 'select') {
      const hit = nearestWall(walls, x, z, 0.7);
      if (!hit) { say(`${Tap} on a wall to place it`); return; }
      if (tool === 'open') { removeWall(hit.seg); return; }
      const len = hit.seg.a1 - hit.seg.a0;
      const o = { id: uid('o'), kind: tool, hz: hit.seg.hz, c: hit.seg.c, u: snapTo(hit.u), w: Math.min(OPENING_KINDS[tool].width, len - 0.5) };
      if (o.w < 0.5) { say('That wall is too short for it'); return; }
      setPlan({ ...plan, openings: [...plan.openings, o] }); setSel({ k: 'op', id: o.id }); return;
    }
    const op = t.dataset?.op, room = t.dataset?.room, handle = t.dataset?.handle;
    if (op) { setSel({ k: 'op', id: op }); gest.current = { k: 'op', id: op }; return; }
    const wallId = t.dataset?.wall;
    if (wallId) { setSel({ k: 'wall', id: wallId }); return; }
    if (handle && sel?.k === 'room') { const [hx, hz] = handle.split(',').map(Number), r = plan.rooms.find(q => q.id === sel.id); if (r) gest.current = { k: 'resize', id: sel.id, ri: sel.ri, start: r.rects[sel.ri], hx, hz }; return; }
    if (room) { const ri = Number(t.dataset.ri), r = plan.rooms.find(q => q.id === room)!; setSel({ k: 'room', id: room, ri }); gest.current = { k: 'move', id: room, ri, start: r.rects[ri], px: x, pz: z }; return; }
    gest.current = pan();
  }
  function move(e: React.PointerEvent) {
    if (fingers.current.has(e.pointerId)) { fingers.current.set(e.pointerId, { x: e.clientX, y: e.clientY }); if (pinch.current) { pinchMove(); return; } }
    const g = gest.current, [x, z] = toM(e); setHover({ x, z });
    if (!g) return;
    if (g.k === 'pan') { if (Math.hypot(e.clientX - g.sx, e.clientY - g.sy) > 3) g.moved = true; setView(v => ({ ...v, ox: g.ox + e.clientX - g.sx, oy: g.oy + e.clientY - g.sy })); return; }
    if (g.k === 'draw') { const ed = edges(); setBox([Math.min(g.x0, near(x, ed.xs)), Math.min(g.z0, near(z, ed.zs)), Math.max(g.x0, near(x, ed.xs)), Math.max(g.z0, near(z, ed.zs))]); return; }
    if (g.k === 'op') {
      const o = plan.openings.find(q => q.id === g.id), hit = nearestWall(walls, x, z, 1.2); if (!o || !hit) return;
      const len = hit.seg.a1 - hit.seg.a0, open = o.kind === 'open';
      if (open) { setDraft({ ...plan, openings: plan.openings.map(q => q.id === g.id ? { ...q, hz: hit.seg.hz, c: hit.seg.c, u: (hit.seg.a0 + hit.seg.a1) / 2, w: len } : q) }); return; }
      const w = Math.min(o.w, len - 0.5); if (w < 0.5) return;
      const u = Math.min(Math.max(snapTo(hit.u), hit.seg.a0 + w / 2 + 0.2), hit.seg.a1 - w / 2 - 0.2);
      setDraft({ ...plan, openings: plan.openings.map(q => q.id === g.id ? { ...q, hz: hit.seg.hz, c: hit.seg.c, u, w } : q) }); return;
    }
    const ed = edges({ id: g.id, ri: g.ri }), s = g.start; let q: Rect;
    if (g.k === 'move') {
      const dx = x - g.px, dz = z - g.pz, w = s[2] - s[0], d = s[3] - s[1];
      const a = near(s[0] + dx, ed.xs), b = near(s[2] + dx, ed.xs), nx = Math.abs(a - (s[0] + dx)) <= Math.abs(b - (s[2] + dx)) ? a : b - w;
      const c = near(s[1] + dz, ed.zs), f = near(s[3] + dz, ed.zs), nz = Math.abs(c - (s[1] + dz)) <= Math.abs(f - (s[3] + dz)) ? c : f - d;
      q = [nx, nz, nx + w, nz + d];
    } else {
      q = [...s] as Rect;
      if (g.hx < 0) q[0] = Math.min(near(x, ed.xs), s[2] - 0.8); if (g.hx > 0) q[2] = Math.max(near(x, ed.xs), s[0] + 0.8);
      if (g.hz < 0) q[1] = Math.min(near(z, ed.zs), s[3] - 0.8); if (g.hz > 0) q[3] = Math.max(near(z, ed.zs), s[1] + 0.8);
    }
    setDraft(update(g.id, g.ri, q));
  }
  function up(e: React.PointerEvent) {
    fingers.current.delete(e.pointerId);
    if (pinch.current) { if (!fingers.current.size) pinch.current = null; return; }
    const g = gest.current; gest.current = null;
    if (g?.k === 'draw') {
      if (box && box[2] - box[0] >= 0.8 && box[3] - box[1] >= 0.8) {
        const n = plan.rooms.filter(r => r.type === newType).length, id = uid('r');
        setPlan({ ...plan, rooms: [...plan.rooms, { id, name: ROOM_TYPES[newType].label + (n ? ` ${n + 1}` : ''), type: newType, rects: [box] }] }); setSel({ k: 'room', id, ri: 0 });
      } else if (box) say('Drag a larger area: rooms need to be at least 0.8 m each way');
      setBox(null); return;
    }
    if (g?.k === 'pan' && !g.moved && tool === 'select') setSel(null);
    if (draft) { setPlan(draft); setDraft(null); }
  }
  function wheel(e: React.WheelEvent) {
    const r = wrap.current!.getBoundingClientRect(), mx = e.clientX - r.left, my = e.clientY - r.top, f = Math.exp(-Math.max(-120, Math.min(120, e.deltaY)) * 0.0018);
    setView(v => { const k = Math.min(400, Math.max(4, v.k * f)); return { k, ox: mx - ((mx - v.ox) / v.k) * k, oy: my - ((my - v.oy) / v.k) * k }; });
  }

  const selRoom = sel?.k === 'room' ? cur.rooms.find(r => r.id === sel.id) : undefined;
  const selRect = selRoom && sel?.k === 'room' ? selRoom.rects[sel.ri] : undefined;
  const selOp = sel?.k === 'op' ? cur.openings.find(o => o.id === sel.id) : undefined;
  const selWall = sel?.k === 'wall' ? walls.find(w => w.id === sel.id) : undefined;
  /** take a wall away: it becomes an open side (a dashed line), selected so it can be put back */
  const removeWall = (seg: WallSeg) => {
    const next = withoutWall(plan, seg); setPlan(next);
    setSel({ k: 'op', id: next.openings[next.openings.length - 1].id });
    say('Wall removed. To build it again, select the dashed line and choose “Put the wall back”.');
  };
  const remove = () => {
    if (sel?.k === 'wall') { if (selWall) removeWall(selWall); return; }
    if (sel?.k === 'op') setPlan({ ...plan, openings: plan.openings.filter(o => o.id !== sel.id) });
    else if (sel?.k === 'room') setPlan({ ...plan, rooms: plan.rooms.map(r => r.id === sel.id ? { ...r, rects: r.rects.filter((_, i) => i !== sel.ri) } : r).filter(r => r.rects.length) });
    setSel(null);
  };
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement).closest('input,select,textarea') || boqOpen || reviewOpen) return;
      if ((e.key === 'Delete' || e.key === 'Backspace') && sel) { e.preventDefault(); remove(); }
      else if (e.key === 'Escape') { setTool('select'); setMeas(null); }
      else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') { e.preventDefault(); if (e.shiftKey) redo(); else undo(); }
    };
    addEventListener('keydown', key); return () => removeEventListener('keydown', key);
  });

  const applyScale = () => {
    const v = parseFloat(real.replace(',', '.')); if (!meas?.b || !(v > 0)) return;
    const dist = Math.hypot(meas.b[0] - meas.a[0], meas.b[1] - meas.a[1]); if (dist < 1e-3) return;
    const f = v / dist;
    setPlan(scalePlan(plan, f), false); useStore.getState().scaleItems(f); if (bg) setBg({ ...bg, mPerPx: bg.mPerPx * f, scaleKnown: true });
    setView(vw => ({ ...vw, k: vw.k / f })); setMeas(null); setReal(''); setTool(plan.rooms.length ? 'select' : 'room'); say('Scale set');
  };
  const build = () => {
    const used = new Set(walls.flatMap(w => w.ops.map(o => o.id)));
    if (plan.openings.some(o => !used.has(o.id))) setPlan({ ...plan, openings: plan.openings.filter(o => used.has(o.id)) }, false);
    enterStudio();
  };

  const area = planArea(cur), step = view.k >= 14 ? 1 : 5, b = planBounds(cur);
  const gx0 = Math.floor(-view.ox / view.k / step) * step, gz0 = Math.floor(-view.oy / view.k / step) * step;
  const wallHover = tool !== 'select' && tool !== 'room' && tool !== 'scale' && tool !== 'measure' && hover ? nearestWall(walls, hover.x, hover.z, 0.7) : null;
  const HANDLES: [number, number][] = [[-1, -1], [0, -1], [1, -1], [1, 0], [1, 1], [0, 1], [-1, 1], [-1, 0]];

  return (
    <div className="editor">
      <header className="ed-top">
        <button className="btn ghost" onClick={() => { if (!plan.rooms.length || confirm('Leave this plan and start again?')) reset(); }}><Icon name="back" size={16} /><span className="lbl">Start over</span></button>
        <div className="ed-title"><Wordmark small /><b>Check your floor plan</b><span className="muted">Step 1 of 3</span></div>
        <button className="btn primary" disabled={!plan.rooms.length} onClick={build}>Build 3D view<Icon name="arrow" size={16} /></button>
      </header>
      <div className="ed-body">
        <aside className="ed-side">
          {boq?.alts && <button className="btn sm wide" onClick={() => setReviewOpen(true)}><Icon name="check" size={16} />Review furniture from your drawing</button>}
          {boq && <button className="btn sm wide" onClick={() => setBoqOpen(true)}><Icon name="list" size={16} />Bill of quantities from your drawing</button>}
          <div className="tools">
            {TOOLS.map(t => <button key={t.id} className={'tool' + (tool === t.id ? ' on' : '')} title={t.tip} onClick={() => { setTool(t.id); setMeas(null); }}><Icon name={t.icon} size={18} /><span>{t.label}</span></button>)}
          </div>
          <p className="hint">{TOOLS.find(t => t.id === tool)!.tip.replace(/^Click/, Tap)}. {TOUCH ? 'Pinch to zoom' : 'Scroll to zoom'}, drag empty space to pan.</p>
          {tool === 'room' && <label className="field">Room type<select value={newType} onChange={e => setNewType(e.target.value as RoomType)}>{Object.entries(ROOM_TYPES).map(([k, v]) => <option key={k} value={k}>{v.label}</option>)}</select></label>}
          {tool === 'scale' && (
            <div className="panel">
              <b>Set the scale</b>
              <p className="muted">{!meas ? `${Tap} the first point, for example one end of a wall you know the length of.` : !meas.b ? `Now ${tap} the second point.` : 'Enter the real distance between the two points.'}</p>
              {meas?.b && <><label className="field">Real distance (metres)<input autoFocus inputMode="decimal" value={real} onChange={e => setReal(e.target.value)} onKeyDown={e => e.key === 'Enter' && applyScale()} placeholder="e.g. 12.5" /></label><button className="btn primary" onClick={applyScale}>Apply scale</button></>}
            </div>
          )}
          {tool === 'measure' && (
            <div className="panel">
              <b>Measure a gap</b>
              {meas?.b ? <p className="reading">{fmtLen(Math.hypot(meas.b[0] - meas.a[0], meas.b[1] - meas.a[1]))}</p> : <p className="muted">{!meas ? `${Tap} the first point. It catches wall faces and furniture edges.` : `Now ${tap} the second point.`}</p>}
              {meas?.b && <p className="muted">{Tap} again to measure something else.</p>}
              <p className="muted">Burosys planning guide: {fmtLen(RULES.seatToWall)} behind a seat, {fmtLen(RULES.backToBack)} between back-to-back rows, {fmtLen(RULES.doorDepth)} clear at doors, {fmtLen(RULES.minGap)} for a walkway.</p>
            </div>
          )}
          {selRoom && selRect && sel?.k === 'room' && (
            <div className="panel">
              <label className="field">Room name<input value={selRoom.name} onChange={e => setPlan({ ...plan, rooms: plan.rooms.map(r => r.id === selRoom.id ? { ...r, name: e.target.value.slice(0, 40) } : r) }, false)} /></label>
              <label className="field">Type<select value={selRoom.type} onChange={e => setPlan({ ...plan, rooms: plan.rooms.map(r => r.id === selRoom.id ? { ...r, type: e.target.value as RoomType } : r) })}>{Object.entries(ROOM_TYPES).map(([k, v]) => <option key={k} value={k}>{v.label}</option>)}</select></label>
              <div className="row2">
                <label className="field">Width (m)<input type="number" step="0.05" min="0.8" value={+(selRect[2] - selRect[0]).toFixed(2)} onChange={e => { const v = +e.target.value; if (v >= 0.8) setPlan(update(selRoom.id, sel.ri, [selRect[0], selRect[1], snapTo(selRect[0] + v), selRect[3]])); }} /></label>
                <label className="field">Depth (m)<input type="number" step="0.05" min="0.8" value={+(selRect[3] - selRect[1]).toFixed(2)} onChange={e => { const v = +e.target.value; if (v >= 0.8) setPlan(update(selRoom.id, sel.ri, [selRect[0], selRect[1], selRect[2], snapTo(selRect[1] + v)])); }} /></label>
              </div>
              <div className="row2">
                <button className="btn sm" title="Add a second rectangle to make an L-shaped room" onClick={() => { const q: Rect = [selRect[2], selRect[1], selRect[2] + 2, selRect[1] + 2]; setPlan({ ...plan, rooms: plan.rooms.map(r => r.id === selRoom.id ? { ...r, rects: [...r.rects, q] } : r) }); setSel({ k: 'room', id: selRoom.id, ri: selRoom.rects.length }); }}><Icon name="plus" size={14} />Add a part</button>
                <button className="btn sm danger" onClick={remove}><Icon name="trash" size={14} />Delete</button>
              </div>
            </div>
          )}
          {selOp && (
            <div className="panel">
              <label className="field">Opening<select value={selOp.kind} onChange={e => setPlan({ ...plan, openings: plan.openings.map(o => o.id === selOp.id ? { ...o, kind: e.target.value as OpeningKind } : o) })}>{Object.entries(OPENING_KINDS).map(([k, v]) => <option key={k} value={k}>{v.label}</option>)}</select></label>
              <label className="field">Width (m)<input type="number" step="0.05" min="0.6" value={+selOp.w.toFixed(2)} onChange={e => { const v = +e.target.value; if (v >= 0.6) setPlan({ ...plan, openings: plan.openings.map(o => o.id === selOp.id ? { ...o, w: v } : o) }); }} /></label>
              {selOp.kind === 'open'
                ? <button className="btn sm" onClick={remove}><Icon name="undo" size={14} />Put the wall back</button>
                : <button className="btn sm danger" onClick={remove}><Icon name="trash" size={14} />Delete</button>}
            </div>
          )}
          {selWall && (
            <div className="panel">
              <b>{selWall.ext ? 'Outer wall' : 'Wall between two rooms'}</b>
              <p className="muted">{fmtLen(selWall.a1 - selWall.a0)} long.{selWall.ops.length ? ' Its doors and windows go with it.' : ''}</p>
              <button className="btn sm danger" onClick={remove}><Icon name="trash" size={14} />Remove this wall</button>
            </div>
          )}
          <div className="ed-foot">
            <div className="stat"><span>Rooms</span><b>{cur.rooms.length}</b></div>
            <div className="stat"><span>Floor area</span><b>{area.toFixed(1)} m²<small> · {(area * 10.764).toFixed(0)} sq ft</small></b></div>
            {!b.empty && <div className="stat"><span>Overall</span><b>{(b.x1 - b.x0).toFixed(2)} × {(b.z1 - b.z0).toFixed(2)} m</b></div>}
            <label className="field inline">Ceiling height (m)<input type="number" step="0.1" min="2.2" max="6" value={plan.height} onChange={e => { const v = +e.target.value; if (v >= 2.2 && v <= 6) setPlan({ ...plan, height: v }, false); }} /></label>
            {items.length > 0 && <label className="check"><input type="checkbox" checked={showItems} onChange={e => setShowItems(e.target.checked)} />Show furniture ({items.length} pieces). Move it in the 3D view.</label>}
            {bg && <label className="field inline">Your drawing<input type="range" min="0" max="1" step="0.05" value={bgOpacity} onChange={e => setBgOpacity(+e.target.value)} /></label>}
            <div className="row2"><button className="btn sm" disabled={!canUndo} onClick={undo}><Icon name="undo" size={14} />Undo</button><button className="btn sm" disabled={!canRedo} onClick={redo}><Icon name="redo" size={14} />Redo</button></div>
          </div>
        </aside>
        <div className={'ed-canvas tool-' + tool} ref={wrap} onWheel={wheel}>
          <svg width={size.w} height={size.h} onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={up} onPointerLeave={() => setHover(null)}>
            <rect width={size.w} height={size.h} fill="#f5f5f5" />
            {bg && <image href={bg.url} x={X(0)} y={Z(0)} width={bg.wPx * bg.mPerPx * view.k} height={bg.hPx * bg.mPerPx * view.k} opacity={bgOpacity} preserveAspectRatio="none" />}
            <g stroke="rgba(28,27,25,.07)" strokeWidth="1">
              {Array.from({ length: Math.ceil(size.w / view.k / step) + 2 }, (_, i) => <line key={'x' + i} x1={X(gx0 + i * step)} x2={X(gx0 + i * step)} y1={0} y2={size.h} />)}
              {Array.from({ length: Math.ceil(size.h / view.k / step) + 2 }, (_, i) => <line key={'z' + i} y1={Z(gz0 + i * step)} y2={Z(gz0 + i * step)} x1={0} x2={size.w} />)}
            </g>
            {cur.rooms.map(r => r.rects.map((q, i) => {
              const on = sel?.k === 'room' && sel.id === r.id, hue = ROOM_TYPES[r.type].hue;
              return <rect key={r.id + i} data-room={r.id} data-ri={i} x={X(q[0])} y={Z(q[1])} width={(q[2] - q[0]) * view.k} height={(q[3] - q[1]) * view.k} fill={hue} fillOpacity={on ? 0.42 : 0.26} stroke={on && sel.ri === i ? '#1c1b19' : 'none'} strokeDasharray="5 4" style={{ cursor: tool === 'select' ? 'move' : undefined }} />;
            }))}
            <g pointerEvents="none" fill="#1a1a1a">
              {columns.map((c, i) => { const w = Math.max(2, c.w * view.k), h = Math.max(2, c.d * view.k); return <rect key={i} x={X(c.x) - w / 2} y={Z(c.z) - h / 2} width={w} height={h} />; })}
            </g>
            {walls.map(w => {
              const t = Math.max(3, (w.kind ? 0.05 : w.t) * view.k), p = (a: number) => w.hz ? [X(a), Z(w.c)] : [X(w.c), Z(a)];
              const [x1, y1] = p(w.a0), [x2, y2] = p(w.a1);
              return <g key={w.id} pointerEvents="none">
                <line x1={x1} y1={y1} x2={x2} y2={y2} stroke={wallHover?.seg === w || selWall === w ? '#ff5733' : w.kind === 'glass' ? '#2f9bb8' : w.kind === 'gypsum' ? '#8a8479' : '#1a1a1a'} strokeWidth={t} strokeLinecap="square" />
                {w.ops.map(o => { const [a1, b1] = p(o.s), [a2, b2] = p(o.s + o.w); return <line key={o.id} x1={a1} y1={b1} x2={a2} y2={b2} stroke="#f5f5f5" strokeWidth={t + 2} />; })}
              </g>;
            })}
            {tool === 'select' && walls.map(w => {
              const p = (a: number) => w.hz ? [X(a), Z(w.c)] : [X(w.c), Z(a)], [x1, y1] = p(w.a0), [x2, y2] = p(w.a1);
              return <line key={'hit' + w.id} data-wall={w.id} x1={x1} y1={y1} x2={x2} y2={y2} stroke="transparent" strokeWidth="12" style={{ cursor: 'pointer' }} />;
            })}
            {walls.flatMap(w => w.ops.map(o => {
              const p = (a: number) => w.hz ? [X(a), Z(w.c)] : [X(w.c), Z(a)], [a1, b1] = p(o.s), [a2, b2] = p(o.s + o.w), on = sel?.k === 'op' && sel.id === o.id, r = o.w * view.k;
              const swing = o.kind === 'door' || o.kind === 'glassdoor' ? (w.hz ? `M${a1} ${b1} v${r} A${r} ${r} 0 0 0 ${a2} ${b2}` : `M${a1} ${b1} h${r} A${r} ${r} 0 0 1 ${a2} ${b2}`) : null;
              return <g key={o.id}>
                {swing && <path d={swing} fill="none" stroke={OP_COLOR[o.kind]} strokeWidth="1" opacity=".55" pointerEvents="none" />}
                <line data-op={o.id} x1={a1} y1={b1} x2={a2} y2={b2} stroke={OP_COLOR[o.kind]} strokeWidth={o.kind === 'open' ? (on ? 4 : 2.5) : on ? 7 : 5} strokeDasharray={o.kind === 'open' ? '7 6' : undefined} strokeLinecap="round" style={{ cursor: tool === 'select' ? 'grab' : undefined }} />
                <line data-op={o.id} x1={a1} y1={b1} x2={a2} y2={b2} stroke="transparent" strokeWidth="18" />
              </g>;
            }))}
            {showItems && <g pointerEvents="none" className="furn">
              {pieces.map(({ it, p, pts }) => p.round
                ? <circle key={it.id} cx={X(it.x)} cy={Z(it.z)} r={(p.w / 2) * view.k} className={p.tuck ? 'chair' : undefined} />
                : <polygon key={it.id} points={pts.map(q => `${X(q[0]).toFixed(1)},${Z(q[1]).toFixed(1)}`).join(' ')} className={p.tuck ? 'chair' : undefined} />)}
            </g>}
            {marked.length > 0 && <g pointerEvents="none" className="furn-marked">
              {pieces.filter(q => q.it.src && marked.includes(q.it.src)).map(({ it, p, pts }) => p.round
                ? <circle key={it.id} cx={X(it.x)} cy={Z(it.z)} r={(p.w / 2) * view.k + 3} />
                : <polygon key={it.id} points={pts.map(q => `${X(q[0]).toFixed(1)},${Z(q[1]).toFixed(1)}`).join(' ')} />)}
            </g>}
            {showItems && boxes.map(c => <circle key={c.id} cx={X(c.x)} cy={Z(c.z)} r="4" fill="#e5261c" stroke="#fff" strokeWidth="1.5" pointerEvents="none"><title>Floor box</title></circle>)}
            {cur.rooms.map(r => { const q = r.rects.reduce((a, c) => rectArea(c) > rectArea(a) ? c : a), w = (q[2] - q[0]) * view.k, h = (q[3] - q[1]) * view.k; if (w < 54 || h < 30) return null;
              // the name and size stay inside the room: about 7.4 px a letter for the name, 6.6 for the size (a row of narrow
              // meeting rooms ran their names into each other, stress test 21 Dec)
              const size = `${(q[2] - q[0]).toFixed(2)} × ${(q[3] - q[1]).toFixed(2)} m`, fit = Math.floor((w - 8) / 7.4);
              return <text key={'t' + r.id} x={X((q[0] + q[2]) / 2)} y={Z((q[1] + q[3]) / 2)} textAnchor="middle" pointerEvents="none" className="rlabel"><tspan x={X((q[0] + q[2]) / 2)} dy="-0.2em" className="rname">{r.name.length > fit ? r.name.slice(0, Math.max(3, fit - 1)).trimEnd() + '…' : r.name}</tspan>{h > 46 && w - 8 >= size.length * 6.6 && <tspan x={X((q[0] + q[2]) / 2)} dy="1.35em">{size}</tspan>}</text>; })}
            {tool === 'select' && selRect && HANDLES.map(([hx, hz]) => <rect key={hx + ',' + hz} data-handle={hx + ',' + hz} x={X(hx < 0 ? selRect[0] : hx > 0 ? selRect[2] : (selRect[0] + selRect[2]) / 2) - 6} y={Z(hz < 0 ? selRect[1] : hz > 0 ? selRect[3] : (selRect[1] + selRect[3]) / 2) - 6} width="12" height="12" rx="3" fill="#fff" stroke="#1c1b19" strokeWidth="1.5" style={{ cursor: hx && hz ? (hx * hz > 0 ? 'nwse-resize' : 'nesw-resize') : hx ? 'ew-resize' : 'ns-resize' }} />)}
            {box && <><rect x={X(box[0])} y={Z(box[1])} width={(box[2] - box[0]) * view.k} height={(box[3] - box[1]) * view.k} fill={ROOM_TYPES[newType].hue} fillOpacity=".3" stroke="#1c1b19" strokeDasharray="5 4" pointerEvents="none" /><text x={X(box[2]) + 8} y={Z(box[3]) + 16} className="rlabel">{(box[2] - box[0]).toFixed(2)} × {(box[3] - box[1]).toFixed(2)} m</text></>}
            {meas && (() => {
              const live = tool === 'measure' && hover ? catchPoint(hover.x, hover.z, meas.a) : hover ? [hover.x, hover.z] as [number, number] : null, e = meas.b ?? live;
              const len = e ? Math.hypot(e[0] - meas.a[0], e[1] - meas.a[1]) : 0, mx = e ? (X(meas.a[0]) + X(e[0])) / 2 : 0, my = e ? (Z(meas.a[1]) + Z(e[1])) / 2 : 0;
              return <g pointerEvents="none" stroke="#ff5733" fill="#ff5733">
                <circle cx={X(meas.a[0])} cy={Z(meas.a[1])} r="5" />
                {e && <><line x1={X(meas.a[0])} y1={Z(meas.a[1])} x2={X(e[0])} y2={Z(e[1])} strokeWidth="2" strokeDasharray={meas.b ? undefined : '5 4'} /><circle cx={X(e[0])} cy={Z(e[1])} r="5" />
                  {tool === 'measure' ? <text x={mx} y={my - 10} textAnchor="middle" className="mlabel">{fmtLen(len)}</text> : <text x={mx + 8} y={my - 8} stroke="none" className="rlabel">{len.toFixed(2)} m now</text>}</>}
              </g>;
            })()}
          </svg>
          {!cur.rooms.length && tool !== 'scale' && <div className="ed-empty"><b>{bg ? 'Trace your rooms over the drawing' : 'Draw your first room'}</b><span>Pick “Room”, then drag from one corner to the opposite corner. Rooms snap to each other, and shared edges become walls.</span></div>}
          <div className="zoomer"><button onClick={fit} aria-label="Fit the plan to the screen" title="Fit the plan to the screen"><Icon name="centre" size={16} /></button><button onClick={() => setView(v => ({ ...v, k: Math.min(400, v.k * 1.25) }))} aria-label="Zoom in"><Icon name="plus" size={16} /></button><button onClick={() => setView(v => ({ ...v, k: Math.max(4, v.k / 1.25) }))} aria-label="Zoom out"><Icon name="minus" size={16} /></button></div>
        </div>
      </div>
      {boqOpen && boq && <BoqDialog boq={boq} rooms={plan.rooms} items={items} onClose={() => setBoqOpen(false)} />}
      {reviewOpen && <FurnitureReview onClose={() => setReviewOpen(false)} onShow={srcs => { setReviewOpen(false); setShowItems(true); setMarked(srcs); }} />}
    </div>
  );
}
