import { needsPower } from '../model/cables.ts';
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { FABRICS, FINISHES, finishesOf, FRAMES, LEATHERS, MESHES, TOPS } from '../catalog/finishes.ts';
import { CATEGORIES, PRODUCT, PRODUCTS, SITE, type CategoryId, type Product } from '../catalog/products.ts';
import { stylesFor } from '../catalog/styles.ts';
import { buildQuote, inr } from '../quote/quote.ts';
import { RULE_TITLES, explain, fmtLen, openChecks, type RuleId, type Violation } from '../model/rules.ts';
import { GLASS_FILMS, PARTITION_TOPS, WALL_KINDS, type GlassFilm, type WallKind } from '../model/types.ts';
import { useStore, wallsOf, worldOf } from '../state/store.ts';
import { copiesOf, swapEvery, swapsFor } from '../state/swap.ts';
import { emptyRooms, layoutLine } from '../state/furnish.ts';
import { roomAt } from '../model/walls.ts';
import { NO_SIZE, pieceSize, usedPieces, type PieceSize } from '../quote/used.ts';
import { Engine, type RuleMark, type WalkState } from '../three/engine.ts';
import { loadModels, onModelLoaded, pictureOf, prefetchModel, renderThumbs } from '../three/models.ts';
import { swatchCss } from '../three/textures.ts';
import { Icon } from './icons.tsx';
import { QuoteDialog } from './QuoteDialog.tsx';
import { BoqDialog } from './BoqDialog.tsx';
import { FurnitureReview } from './FurnitureReview.tsx';
import { LookCard, TeamChat } from './TeamChat.tsx';
import { Wordmark } from './Wordmark.tsx';
import { isNarrow, PHONE_TOP, phoneSheet, Tap, tap, TOUCH } from '../device.ts';
import { cardSpot, type CardSide } from './cardSpot.ts';

let engine: Engine | null = null;
export const getEngine = () => engine;

const thumbs: Record<string, string> = {};
let thumbsStarted = false;
const thumbSubs = new Set<() => void>();
function useThumbs() {
  const [, bump] = useState(0);
  useEffect(() => {
    const on = () => bump(n => n + 1); thumbSubs.add(on);
    if (!thumbsStarted) {
      thumbsStarted = true;
      const put = (sku: string, url: string) => { thumbs[sku] = url; thumbSubs.forEach(f => f()); };
      // products with a model come with a ready-made picture; the rest are pictured here, from their stand-ins
      setTimeout(() => void loadModels().then(() => {
        for (const p of PRODUCTS) { const u = pictureOf(p.sku); if (u) put(p.sku, u); }
        void renderThumbs(PRODUCTS.filter(p => !pictureOf(p.sku)).map(p => ({ key: p.sku, product: p, fin: {} })), put);
      }), 250);
      // a model without a ready-made picture, or a new product from the models folder: picture it again, a few at a time
      let pending = new Set<string>(), t = 0;
      onModelLoaded(sku => { if (pictureOf(sku)) return; pending.add(sku); clearTimeout(t); t = window.setTimeout(() => { const batch = [...pending].filter(k => PRODUCT[k]); pending = new Set(); void renderThumbs(batch.map(k => ({ key: k, product: PRODUCT[k], fin: {} })), put); }, 300); });
    }
    return () => { thumbSubs.delete(on); };
  }, []);
  return thumbs;
}
const priceLabel = (p: Product) => p.price == null ? 'On request' : inr(p.price);
/** the catalogue grows when products arrive from the models folder: re-render then */
function useCatalogue() { const [v, set] = useState(0); useEffect(() => onModelLoaded(() => set(n => n + 1)), []); return v; }

const FINISH_DRAG = 'application/x-burosys-finish';
/** Round finish buttons. With `drag`, each can also be dragged onto the 3D view. */
function Swatches({ ids, value, onPick, drag }: { ids: string[]; value?: string; onPick: (id: string) => void; drag?: boolean }) {
  return <div className="swatches">{ids.map(id => (
    <button key={id} className={'sw' + (id === value ? ' on' : '') + (drag ? ' drag' : '')} style={{ background: swatchCss(id) }} title={FINISHES[id]?.name + (drag ? ' — click, or drag onto the 3D view' : '')} aria-label={FINISHES[id]?.name} aria-pressed={id === value}
      draggable={drag} onDragStart={drag ? e => { e.dataTransfer.setData(FINISH_DRAG, id); e.dataTransfer.setData('text/plain', FINISHES[id]?.name ?? id); e.dataTransfer.effectAllowed = 'copy'; } : undefined}
      onClick={() => onPick(id)} />
  ))}</div>;
}
const FURNITURE_FINISHES: [string, string[]][] = [['Tops and cabinets', [...TOPS, 'lam-marble']], ['Fabrics', FABRICS], ['Leatherette', LEATHERS], ['Frames', FRAMES], ['Mesh', MESHES]];

/* ───────── layout check: what the planning rules found ───────── */
function useChecks(): Violation[] {
  const design = useStore(s => s.design), rules = useStore(s => s.rules);
  return useMemo(() => (rules && design.items.length ? openChecks(worldOf(design, true), design.ignoredChecks) : []), [design.items, design.plan, design.ignoredChecks, rules]);
}
function LayoutCheck({ startOpen = false, onShow }: { startOpen?: boolean; onShow?: () => void }) {
  const rules = useStore(s => s.rules), items = useStore(s => s.design.items), ignored = useStore(s => s.design.ignoredChecks?.length ?? 0);
  const list = useChecks(), a = useStore.getState();
  const [open, setOpen] = useState(startOpen), [group, setGroup] = useState<RuleId | null>(null);
  if (!rules || !items.length) return null;
  const fix = list.filter(v => v.severity === 'block').length, look = list.length - fix;
  const groups = (Object.keys(RULE_TITLES) as RuleId[]).map(r => ({ r, list: list.filter(v => v.rule === r).sort((x, y) => x.measured - y.measured) })).filter(g => g.list.length);
  const show = (v: Violation) => { onShow?.(); a.select(v.itemId); engine?.lookAt(v.at[0], v.at[1]); };
  const nameOf = (id: string) => { const it = items.find(i => i.id === id); return it ? PRODUCT[it.sku]?.name ?? 'Piece' : 'Piece'; };
  return (
    <section className={'lc' + (fix ? ' bad' : look ? ' warn' : ' ok')}>
      <button className="lc-head" aria-expanded={open} disabled={!list.length && !ignored} onClick={() => setOpen(!open)}>
        <Icon name={list.length ? 'warn' : 'check'} size={16} />
        <span>{!list.length ? 'Layout check: all clear' : `Layout check: ${[fix && `${fix} to fix`, look && `${look} to look at`].filter(Boolean).join(', ')}`}</span>
        {(list.length > 0 || ignored > 0) && <em>{open ? 'Hide' : 'Show'}</em>}
      </button>
      {open && <div className="lc-body">
        <p className="hint">Planning guidance from Burosys: space behind seats, between rows, at doors and in walkways. {Tap} an entry to see it.</p>
        {groups.map(g => (
          <div className="lc-group" key={g.r}>
            <button className="lc-title" aria-expanded={group === g.r} onClick={() => setGroup(group === g.r ? null : g.r)}><i className={g.list[0].severity} /><span>{RULE_TITLES[g.r]}</span><b>{g.list.length}</b></button>
            {group === g.r && g.list.map(v => (
              <div className="lc-row" key={v.key}>
                <button className="lc-go" onClick={() => show(v)} title={explain(v)}><span>{nameOf(v.itemId)}</span><small>{explain(v)}</small></button>
                <button className="link" onClick={() => a.ignoreCheck(v.key)} title="Hide this entry">Ignore</button>
              </div>
            ))}
          </div>
        ))}
        {ignored > 0 && <button className="link" onClick={() => a.ignoreCheck(null)}>Bring back {ignored} ignored</button>}
      </div>}
    </section>
  );
}

/** short notes pinned to the floor where a rule is measured, for the piece in hand */
function RuleMarks() {
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!engine) return;
    let shown: RuleMark[] | null = null;
    return engine.onFrame(() => {
      const el = box.current, e = engine; if (!el || !e) return;
      if (e.marks !== shown) { shown = e.marks; el.replaceChildren(...shown.map(m => { const d = document.createElement('div'); d.className = 'rule-mark' + (m.block ? ' bad' : ''); d.textContent = m.text; return d; })); }
      shown.forEach((m, i) => { const p = e.project(m.x, 0.05, m.z), d = el.children[i] as HTMLElement; d.style.transform = `translate(${Math.round(p.x)}px, ${Math.round(p.y)}px) translate(-50%, -130%)`; });
    });
  }, []);
  return <div className="rule-marks" ref={box} aria-hidden="true" />;
}

/** the questions about the visitor's team, as a dialog over the 3D view: choosing a look changes the office behind it at once */
function TeamDialog({ onClose }: { onClose: () => void }) {
  return (
    <div className="scrim" role="presentation" onPointerDown={e => { if (e.target === e.currentTarget) onClose(); }}>
      <div className="team card" role="dialog" aria-modal="true" aria-label="About your team">
        <header><div><h2>About your team</h2><p>A few quick questions, then design styles that suit you.</p></div><button className="x" onClick={onClose} aria-label="Close"><Icon name="close" /></button></header>
        <TeamChat />
        <footer><button className="btn primary" onClick={onClose}>Done</button></footer>
      </div>
    </div>
  );
}

/* ───────── right-hand dock ───────── */
/**
 * "Furnish this office for me" (step 6 of the 14 Dec plan): shown in the Products tab while some rooms are empty.
 * One click on a design style furnishes every empty room by our planning guidance, in one undo step.
 */
function FurnishCard({ onTeam, onDone }: { onTeam: () => void; onDone: () => void }) {
  const design = useStore(s => s.design), furnishIn = useStore(s => s.furnishIn);
  const empty = useMemo(() => emptyRooms(design), [design]);
  const [open, setOpen] = useState(false), [busy, setBusy] = useState<string | null>(null), [hide, setHide] = useState(false);
  const profile = design.profile ?? {}, styles = useMemo(() => stylesFor(profile.industry), [profile.industry]);
  if (!empty.length || hide) return null;
  const all = !design.items.length, n = empty.length;
  const go = (id: string) => {
    setBusy(id);
    // let the button show "Furnishing…" before the work, which takes a second on a large floor; on a phone the sheet then
    // folds down so the furnished office is seen
    setTimeout(() => { furnishIn(id); setBusy(null); setOpen(false); onDone(); }, 30);
  };
  return (
    <section className={'furnishcard' + (open ? ' open' : '')} aria-label="Furnish this office for me">
      <div className="fc-head">
        <Icon name="sparkle" size={18} />
        <div><b>Furnish this office for me</b><span>{all ? `All ${n} rooms` : `${n} empty room${n > 1 ? 's' : ''}`}, laid out by our planning guidance. You can change anything after.</span></div>
        {!open && <button className="btn sm primary" onClick={() => setOpen(true)}>Choose a style</button>}
        <button className="x" onClick={() => (open ? setOpen(false) : setHide(true))} aria-label={open ? 'Close' : 'Not now'} title={open ? 'Close' : 'Not now'}><Icon name="close" size={14} /></button>
      </div>
      {open && <div className="fc-styles">
        {[...styles.suited, ...styles.more].map(s => (
          <button key={s.id} className={'fc-style' + (profile.style === s.id ? ' on' : '')} disabled={!!busy} onClick={() => go(s.id)}>
            <img src={`${import.meta.env.BASE_URL}styles/${s.id}.webp`} alt="" loading="lazy" />
            <span><b>{s.name}</b><small>{busy === s.id ? 'Furnishing…' : layoutLine(s.id)}</small></span>
          </button>
        ))}
        <p className="hint">Workstations, cabins, meeting rooms and reception. Toilets, pantries and stores stay empty.{!profile.size && <> <button className="link" onClick={onTeam}>Tell us your team size</button> and we stop there.</>}</p>
      </div>}
    </section>
  );
}

function Dock({ onQuote, onBoq, onTeam, onReview, full, setFull }: { onQuote: () => void; onBoq: () => void; onTeam: () => void; onReview: () => void; full: boolean; setFull: (f: boolean) => void }) {
  const design = useStore(s => s.design), placing = useStore(s => s.placing), selRoom = useStore(s => s.selRoom), selWall = useStore(s => s.selWall), wallMode = useStore(s => s.wallMode), snap = useStore(s => s.snap), rules = useStore(s => s.rules), cables = useStore(s => s.cables);
  const hasDesks = design.items.some(needsPower);
  const a = useStore.getState();
  const [tab, setTab] = useState<'furnish' | 'pieces' | 'finishes' | 'view'>('furnish');
  const [cat, setCat] = useState<CategoryId>('workstations');
  const [q, setQ] = useState('');
  /** on a phone the search box opens from the magnifier at the start of the categories */
  const [finding, setFinding] = useState(false), findBox = useRef<HTMLInputElement>(null);
  useEffect(() => { if (finding) findBox.current?.focus(); }, [finding]);
  const selId = useStore(s => s.sel), selItem = design.items.find(i => i.id === selId);
  /** put a finish on the selected piece: on the first of its parts that comes in it */
  const applyToSelected = (id: string) => {
    if (!selItem) { a.say(TOUCH ? 'Tap a piece in the 3D view first' : 'Drag it onto a piece, or select a piece first'); return; }
    const p = PRODUCT[selItem.sku], role = Object.keys(p.roles).find(k => p.roles[k].options.includes(id));
    if (role) a.setFinish(selItem.id, role, id); else a.say(`${p.name} does not come in ${FINISHES[id].name}`);
  };
  const profile = design.profile ?? {}, looks = useMemo(() => stylesFor(profile.industry), [profile.industry]);
  const [allLooks, setAllLooks] = useState(false);
  const [focus, setFocus] = useState('');
  const lookAt = (id: string) => { setFocus(id); engine?.focusRoom(id || null); };
  const inRoom = design.plan.rooms.some(r => r.id === focus);
  /** rooms by name, numbers in order: Cabin 2 before Cabin 10 */
  const rooms = useMemo(() => [...design.plan.rooms].sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true })), [design.plan.rooms]);
  const pics = useThumbs();
  const quote = useMemo(() => buildQuote(design), [design]);
  const catalogue = useCatalogue();
  const shown = useMemo(() => { const s = q.trim().toLowerCase(); return PRODUCTS.filter(p => !p.hidden && (s ? p.name.toLowerCase().includes(s) : p.cat === cat)); }, [q, cat, catalogue]);
  const room = design.plan.rooms.find(r => r.id === selRoom);
  useEffect(() => { if (selRoom || selWall) setTab('finishes'); }, [selRoom, selWall]);
  // a picked wall: bring its choices (build it as, remove it) into view
  const shownWall = useRef<string | null>(null), wallBox = useRef<HTMLElement>(null);
  useLayoutEffect(() => {
    if (!selWall) { shownWall.current = null; return; }
    if (tab !== 'finishes' || shownWall.current === selWall || !wallBox.current) return;
    shownWall.current = selWall; wallBox.current.scrollIntoView({ block: 'nearest' });
  }, [selWall, tab]);
  const wall = selWall ? wallsOf(design.plan).find(w => w.id === selWall) : undefined;
  const wallName = (() => {
    if (!wall) return '';
    const names = wall.rooms.map(id => design.plan.rooms.find(r => r.id === id)?.name).filter(Boolean) as string[];
    return `${names.length === 2 ? `Between ${names[0]} and ${names[1]}` : `Outer wall of ${names[0] ?? 'the office'}`} · ${fmtLen(wall.a1 - wall.a0)} long`;
  })();

  return (
    <aside className={'dock card' + (full ? ' full' : '')} aria-label="Planner">
      {/* phones: the handle pulls the panel up over the view, and lets it down again */}
      <button className="grab" onClick={() => setFull(!full)} aria-expanded={full} aria-label={full ? 'Show less of the panel' : 'Show more of the panel'} />
      <header className="dock-head">
        <div className="dock-top">
          <div className="brandline"><Wordmark small /><span className="tag">Space Planner</span></div>
          <div className="dock-actions">
            <button className="btn sm" onClick={() => a.setStage('plan')} title="Check or correct rooms, doors, windows and scale" aria-label="Edit plan"><Icon name="edit" size={15} /><span className="lbl-wide">Edit plan</span></button>
            <button className="btn sm" onClick={startNew} title="Upload a different floor plan" aria-label="New plan"><Icon name="upload" size={15} /><span className="lbl">New plan</span></button>
          </div>
        </div>
        <div className="kpis">
          <div><b>{quote.area.toFixed(0)} m²</b><span>{(quote.area * 10.764).toFixed(0)} sq ft</span></div>
          <div><b>{quote.seats}</b><span>seats</span></div>
          <button className={tab === 'pieces' ? 'on' : ''} onClick={() => setTab('pieces')} title="See every piece in the plan"><b>{quote.pieces}</b><span>pieces</span></button>
        </div>
        <div className="focusrow">
          {/* always there: one click back to the whole office, from any room */}
          <button className={'focus whole' + (inRoom ? '' : ' on')} onClick={() => lookAt('')} aria-pressed={!inRoom}><Icon name="centre" size={15} />Whole office</button>
          <label className={'focus' + (inRoom ? ' on' : '')}><span className="sr">Go to a room</span>
            <select value={inRoom ? focus : ''} onChange={e => lookAt(e.target.value)} aria-label="Go to a room">
              <option value="" disabled>Go to a room</option>
              {rooms.map(r => <option key={r.id} value={r.id}>{r.name}</option>)}
            </select>
          </label>
        </div>
        <nav className="tabs" role="tablist">
          {(['furnish', 'pieces', 'finishes', 'view'] as const).map(t => <button key={t} role="tab" aria-selected={tab === t} className={tab === t ? 'on' : ''} onClick={() => setTab(t)}><Icon name={TAB_ICONS[t]} size={22} /><span>{TAB_NAMES[t]}</span>{t === 'pieces' && quote.pieces > 0 && <i className="badge" aria-label={`${quote.pieces} pieces`}>{quote.pieces > 999 ? '999+' : quote.pieces}</i>}</button>)}
        </nav>
      </header>

      <div className="dock-body">
        {tab === 'furnish' && <>
          {!profile.style && !profile.skipped && <div className="teamcard">
            <div><b>Tell us about your team</b><span>Get design styles and colours that suit your industry.</span></div>
            <button className="btn sm primary" onClick={onTeam}>Start</button>
            <button className="x" onClick={() => a.setProfile({ skipped: true })} aria-label="Not now" title="Not now"><Icon name="close" size={14} /></button>
          </div>}
          <LayoutCheck />
          <FurnishCard onTeam={onTeam} onDone={() => setFull(false)} />
          <div className={'search' + (finding || q ? ' open' : '')}><Icon name="search" size={16} /><input ref={findBox} placeholder="Search furniture" value={q} onChange={e => setQ(e.target.value)} aria-label="Search furniture" />{(q || finding) && <button onClick={() => { setQ(''); setFinding(false); }} aria-label="Clear search"><Icon name="close" size={14} /></button>}</div>
          {!q && <div className="chips"><button className={'find' + (finding ? ' on' : '')} onClick={() => setFinding(!finding)} aria-label="Search furniture" aria-expanded={finding}><Icon name="search" size={17} /></button>{CATEGORIES.filter(c => PRODUCTS.some(p => p.cat === c.id && !p.hidden)).map(c => <button key={c.id} className={cat === c.id ? 'on' : ''} onClick={() => setCat(c.id)}>{c.label}</button>)}</div>}
          <p className="hint">{placing ? (TOUCH ? `Tap in a room to place ${PRODUCT[placing].name}. Tap its picture again to stop.` : `Click in a room to place ${PRODUCT[placing].name}. R turns it, Esc finishes.`) : `Pick a piece, then ${tap} in a room to place it.`}</p>
          <div className="grid">
            {shown.map(p => (
              <button key={p.sku} className={'tile' + (placing === p.sku ? ' on' : '')} onClick={() => { a.setPlacing(placing === p.sku ? null : p.sku); setFull(false); }} onPointerEnter={() => prefetchModel(p.sku)} onPointerLeave={() => prefetchModel(null)} onFocus={() => prefetchModel(p.sku)} title={p.name}>
                <span className="pic">{pics[p.sku] ? <img src={pics[p.sku]} alt="" /> : <span className="ph" />}</span>
                <span className="nm">{p.name}</span>
                <span className={'pr' + (p.price == null ? ' req' : '')}>{priceLabel(p)}</span>
              </button>
            ))}
            {!shown.length && <p className="muted">Nothing matches “{q}”.</p>}
          </div>
        </>}

        {tab === 'pieces' && <Pieces pics={pics} onWhole={() => lookAt('')} />}
        {tab === 'finishes' && <>
          <section>
            <h3>Design styles</h3>
            <p className="hint">One click sets the floors, wall paint and furniture colours of the whole office. You can still change any of them below.</p>
            <div className="looks small">{[...looks.suited, ...(allLooks ? looks.more : [])].map(s => <LookCard key={s.id} small style={s} on={profile.style === s.id} onPick={() => a.chooseStyle(s.id)} />)}</div>
            <p className="picked links">{!allLooks && looks.more.length > 0 && <button className="link" onClick={() => setAllLooks(true)}>Show all design styles</button>}{!profile.industry && <button className="link" onClick={onTeam}>Suggest styles for my industry</button>}</p>
          </section>
          <p className="hint">{TOUCH ? 'Tap a floor or a piece in the 3D view, then tap a finish.' : 'Drag a finish onto a floor, a wall or a piece of furniture. Or click a floor or a piece first, then click a finish.'}</p>
          <section>
            <h3>Floors</h3>
            <Swatches drag ids={finishesOf('floor').map(f => f.id)} value={room ? design.floors[room.id] : undefined} onPick={id => room ? a.setFloor(room.id, id) : a.say(TOUCH ? 'Tap a floor in the 3D view first' : 'Click a floor first, or drag this onto one')} />
            {room
              ? <><p className="picked">{room.name} · {FINISHES[design.floors[room.id]]?.name}</p><button className="link" onClick={() => a.setFloor(room.id, design.floors[room.id], true)}>Use this floor in every room</button></>
              : <p className="picked muted">No floor selected</p>}
          </section>
          <section>
            <h3>Walls</h3>
            <Swatches drag ids={finishesOf('paint').map(f => f.id)} value={design.wallFinish} onPick={a.setWallFinish} />
            <p className="picked">{FINISHES[design.wallFinish]?.name}</p>
          </section>
          <section className="thiswall" ref={wallBox}>
            <h3>Partitions</h3>
            {wall ? <>
              <p className="picked">{wallName}</p>
              <div className="seg">{([[null, 'Wall'], ['glass', 'Glass'], ['gypsum', 'Gypsum']] as [WallKind | null, string][]).map(([k, n]) => <button key={n} className={(wall.kind ?? null) === k ? 'on' : ''} onClick={() => a.setWallKind(wall.id, k)}>{n}</button>)}</div>
              <p className="hint">{wall.kind ? `${WALL_KINDS[wall.kind].label}: ${WALL_KINDS[wall.kind].note.toLowerCase()}.` : 'A built wall, painted in the wall colour above.'}{wallMode !== 'up' ? ' The selected wall stands at full height; set the walls to “All up” in the View tab to keep them all up.' : ''}</p>
              {wall.kind === 'glass' && <><div className="rolehead"><span>Film on the glass</span></div><div className="seg">{(Object.entries(GLASS_FILMS) as [GlassFilm, string][]).map(([k, n]) => <button key={k} className={(wall.film ?? 'band') === k ? 'on' : ''} onClick={() => a.setWallKind(wall.id, 'glass', k)}>{n}</button>)}</div></>}
              <button className="btn sm danger wide rmwall" onClick={() => a.removeWall(wall.id)}><Icon name="trash" size={14} />Remove this wall</button>
              {wall.kind && <><div className="rolehead"><span>Height</span></div><div className="seg tops">{([null, ...PARTITION_TOPS.filter(t => t < design.plan.height - 0.01)] as (number | null)[]).map(t => <button key={t ?? 'full'} className={(wall.top ?? null) === t ? 'on' : ''} onClick={() => a.setWallKind(wall.id, wall.kind!, undefined, t)}>{t == null ? 'To the ceiling' : fmtLen(t)}</button>)}</div></>}
            </> : <p className="picked muted">{Tap} a wall to make it a glass or gypsum partition, or to remove it.</p>}
          </section>
          <section>
            <h3>Furniture</h3>
            <p className="picked">{selItem ? `Selected: ${PRODUCT[selItem.sku].name}` : <span className="muted">No piece selected</span>}</p>
            {FURNITURE_FINISHES.map(([label, ids]) => <div className="fgroup" key={label}><span>{label}</span><Swatches drag ids={ids} onPick={id => applyToSelected(id)} /></div>)}
          </section>
        </>}

        {tab === 'view' && <>
          {/* on a phone the walls are in More: a second row of buttons above the tabs read as a menu and its sub-menu (client, 14 Dec) */}
          <section className="not-phone"><h3>Walls</h3><div className="seg">{([['cut', 'Cut-away'], ['up', 'All up'], ['down', 'All down']] as const).map(([k, n]) => <button key={k} className={wallMode === k ? 'on' : ''} onClick={() => a.setWallMode(k)}>{n}</button>)}</div><p className="hint">Cut-away lowers the walls between you and the rooms.</p></section>
          <section><h3>Cables</h3><label className="check"><input type="checkbox" checked={cables} onChange={a.toggleCables} disabled={!hasDesks} />Show cable runs</label><p className="hint">{hasDesks ? 'Every desk and table has a floor box (red dot) at its centre; desks that stand together share one. Thick lines join the floor boxes, from room to room through the doors; thin ones run up into the desks. A picture of the idea, not an electrical design.' : 'The red floor boxes appear under the desks and tables once you place some.'}</p></section>
          <section><h3>Snapping</h3><label className="check"><input type="checkbox" checked={snap} onChange={a.toggleSnap} />Snap to walls and to neighbouring pieces</label></section>
          <section><h3>Planning rules</h3><label className="check"><input type="checkbox" checked={rules} onChange={a.toggleRules} />Warn about space behind seats, between rows and at doors</label><p className="hint">1.07 m (3′6″) behind a seat, 1.83 m (6′) between back-to-back rows, 1.22 m (4′) clear at doors. A piece can still go closer: it turns amber, is placed, and the Layout check lists it.</p></section>
          <section><h3>Plan</h3>
            <button className="btn wide" onClick={() => a.setStage('plan')}><Icon name="edit" size={16} />Edit floor plan</button>
            <button className="btn wide" disabled={!design.items.length} onClick={() => { if (confirm('Remove all furniture from this plan?')) a.clearItems(); }}><Icon name="trash" size={16} />Remove all furniture</button>
            <button className="btn wide" onClick={startNew}><Icon name="upload" size={16} />Start with a new plan</button>
          </section>
        </>}
      </div>

      <footer className="dock-foot">
        <div className="total"><span>Indicative total, before GST</span><b>{inr(quote.subtotal)}</b>{quote.onRequest > 0 && <small>+ {quote.onRequest} piece{quote.onRequest > 1 ? 's' : ''} priced on request</small>}</div>
        <button className="btn primary big" disabled={!design.items.length} onClick={onQuote}>Get quotation<Icon name="arrow" size={18} /></button>
        {design.boq?.alts && <button className="linkish" onClick={onReview}><Icon name="check" size={15} />Review furniture from your drawing</button>}
        {design.boq && <button className="linkish" onClick={onBoq}><Icon name="list" size={15} />Bill of quantities from your drawing</button>}
      </footer>
    </aside>
  );
}

/**
 * What the panel's tabs are called (client, 11 Dec): the catalogue is "Products" and the list of what is placed is "BOQ".
 * Only the names changed: in the code the tabs are still `furnish` and `pieces`.
 */
export const TAB_NAMES = { furnish: 'Products', pieces: 'BOQ', finishes: 'Finishes', view: 'View' } as const;
/** the tabs' pictures, shown in the tab bar at the bottom of a phone */
const TAB_ICONS = { furnish: 'grid', pieces: 'list', finishes: 'brush', view: 'eye' } as const;

/* ───────── card beside the selected piece ───────── */
/* ───────── round handle in front of the selected piece: drag it to turn the piece ───────── */
function RotateHandle() {
  const sel = useStore(s => s.sel), ref = useRef<HTMLButtonElement>(null), turning = useRef(false);
  useEffect(() => {
    if (!sel || !engine) return;
    const place = () => { const el = ref.current, p = engine?.handlePos(sel); if (!el) return; if (!p) { el.style.display = 'none'; return; } el.style.display = ''; el.style.transform = `translate(${Math.round(p.x - 17)}px, ${Math.round(p.y - 17)}px)`; };
    place(); return engine.onFrame(place);
  }, [sel]);
  if (!sel) return null;
  return (
    <button ref={ref} className="rot-handle" aria-label="Drag to turn" title="Drag to turn (hold Alt for free angle)"
      onPointerDown={e => { e.preventDefault(); e.currentTarget.setPointerCapture(e.pointerId); turning.current = true; useStore.getState().checkpoint(); }}
      onPointerMove={e => { if (turning.current) engine?.rotateTo(sel, e.clientX, e.clientY, e.altKey); }}
      onPointerUp={() => { turning.current = false; }} onPointerCancel={() => { turning.current = false; }}>
      <Icon name="rotate" size={17} />
    </button>
  );
}

function ItemCard() {
  const sel = useStore(s => s.sel), items = useStore(s => s.design.items), chairSku = useStore(s => s.chairSku);
  const it = items.find(i => i.id === sel), ref = useRef<HTMLDivElement>(null), a = useStore.getState(), pics = useThumbs();
  useCatalogue();
  const problems = useChecks().filter(v => it && (v.itemId === it.id || v.otherId === it.id));
  const side = useRef<CardSide | undefined>(undefined);
  useEffect(() => {
    if (!it || !engine) return;
    side.current = undefined;
    const place = () => {
      const el = ref.current, p = PRODUCT[it.sku]; if (!el || !engine || !p) return;
      const cur = useStore.getState().design.items.find(i => i.id === it.id); if (!cur) return;
      if (isNarrow()) { el.style.transform = ''; el.classList.remove('over-panel'); return; }
      // beside the piece, never over it: the whole piece stays in view while its finishes are changed
      const box = engine.pieceBox(cur.id); if (!box) return;
      const W = innerWidth, H = innerHeight, d = document.querySelector('.dock')?.getBoundingClientRect();
      const panel = d && d.width ? { x0: d.left, y0: d.top, x1: d.right, y1: d.bottom } : null;
      const spot = cardSpot(box, { w: el.offsetWidth, h: el.offsetHeight }, { x0: 12, y0: 12, x1: (panel ? panel.x0 : W) - 12, y1: H - 84 }, panel, side.current);
      side.current = spot.side;
      // over the panel the card is solid, so the panel does not show through it
      el.classList.toggle('over-panel', spot.side === 'panel');
      el.style.transform = `translate(${Math.round(spot.x)}px, ${Math.round(spot.y)}px)`;
    };
    place(); return engine.onFrame(place);
  }, [it?.id, it?.sku]);
  const [chairPick, setChairPick] = useState<string | null>(null), [every, setEvery] = useState(false);
  useEffect(() => { setChairPick(null); setEvery(false); }, [it?.id]);
  if (!it) return null;
  const p = PRODUCT[it.sku], same = items.filter(i => i.sku === it.sku).length, others = swapsFor(it.sku);
  // café tables start with a café chair; everything else starts with the chair used last
  const chair = chairPick ?? (p.cat === 'cafe' ? 'cane' : chairSku);
  return (
    <div className="item-card card" ref={ref} role="dialog" aria-label={p.name}>
      <header><div><b>{p.name}</b><span>{priceLabel(p)}{p.lead ? ` · ${p.lead}` : ''}</span></div><button className="x" onClick={() => a.select(null)} aria-label="Close"><Icon name="close" size={16} /></button></header>
      {p.note && <p className="cardnote">{p.note}</p>}
      {p.generic && <p className="cardnote">Planning piece. Burosys will confirm the model and price.</p>}
      {problems.slice(0, 2).map(v => <p className={'cardnote rule ' + v.severity} key={v.key}>{explain(v)} <button className="link" onClick={() => a.ignoreCheck(v.key)}>Ignore</button></p>)}
      {others.length > 0 && <div className="swaps">
        <span className="rolehead"><span>{p.generic ? 'Use a Burosys product' : 'Switch to'}</span>
          {/* the switch can take every copy in the office at once (client call, 14 Dec) */}
          {same > 1 && <span className="seg" role="group" aria-label="Which ones">
            <button className={every ? '' : 'on'} aria-pressed={!every} onClick={() => setEvery(false)}>This one</button><button className={every ? 'on' : ''} aria-pressed={every} onClick={() => setEvery(true)}>All {same}</button>
          </span>}</span>
        <div className="swaplist">{others.map(o => (
          <button key={o.sku} className="swap" onClick={() => every ? a.swapAllOf(it.sku, o.sku) : a.swapItem(it.id, o.sku)} onPointerEnter={() => prefetchModel(o.sku)} onPointerLeave={() => prefetchModel(null)} title={every ? `Switch all ${same} to ${o.name}` : `Switch to ${o.name}`}>
            <span className="pic">{pics[o.sku] ? <img src={pics[o.sku]} alt="" /> : <span className="ph" />}</span>
            <span className="nm">{o.name}</span><span className={'pr' + (o.price == null ? ' req' : '')}>{priceLabel(o)}</span>
          </button>
        ))}</div>
      </div>}
      {Object.entries(p.roles).map(([k, r]) => (
        <div className="role" key={k}><div className="rolehead"><span>{r.label}</span><em>{FINISHES[it.fin[k] ?? r.def]?.name}</em></div><Swatches ids={r.options} value={it.fin[k] ?? r.def} onPick={id => a.setFinish(it.id, k, id)} /></div>
      ))}
      {same > 1 && Object.keys(p.roles).length > 0 && <button className="link" onClick={() => { for (const k of Object.keys(p.roles)) a.setFinish(it.id, k, it.fin[k] ?? p.roles[k].def, true); a.say(`Finish applied to all ${same}`); }}>Use these finishes on all {same}</button>}
      {p.slots && <div className="chairs">
        <label className="field">Chairs for this piece<select value={chair} onChange={e => { setChairPick(e.target.value); if (p.cat !== 'cafe') useStore.setState({ chairSku: e.target.value }); }}>{PRODUCTS.filter(c => c.tuck).map(c => <option key={c.sku} value={c.sku}>{c.name} · {priceLabel(c)}</option>)}</select></label>
        <button className="btn wide" onClick={() => a.addChairs(it.id, chair)}><Icon name="chair" size={16} />Add {p.slots.length} chair{p.slots.length > 1 ? 's' : ''}</button>
      </div>}
      <div className="acts">
        <button onClick={() => a.rotateItem(it.id, Math.PI / 2)}><Icon name="rotate" size={18} />Turn</button>
        <button onClick={() => a.duplicateItem(it.id)}><Icon name="copy" size={18} />Copy</button>
        <button onClick={() => a.removeItem(it.id)}><Icon name="trash" size={18} />Delete</button>
      </div>
      {p.slug && <a className="link" href={`${SITE}/products/${p.slug}`} target="_blank" rel="noreferrer">View on burosys.com</a>}
    </div>
  );
}

/* ───────── change every copy of a piece ───────── */
/**
 * "Change all 64" (client call, 14 Dec): every copy of a product, in the whole office or one room, as another of its kind,
 * in one undo step. Picking the product first shows how many will change and how many have no room where they stand.
 */
function ChangeAll({ sku, pics, onClose }: { sku: string; pics: Record<string, string>; onClose: () => void }) {
  const design = useStore(s => s.design), a = useStore.getState(), p = PRODUCT[sku], others = swapsFor(sku);
  const [room, setRoom] = useState(''), [to, setTo] = useState<string | null>(null);
  // the rooms that hold a copy, with how many in each
  const rooms = useMemo(() => {
    const n = new Map<string, number>();
    for (const i of design.items) if (i.sku === sku) { const r = roomAt(design.plan.rooms, i.x, i.z); if (r) n.set(r.id, (n.get(r.id) ?? 0) + 1); }
    return design.plan.rooms.filter(r => n.has(r.id)).map(r => ({ id: r.id, name: r.name, n: n.get(r.id)! })).sort((x, y) => x.name.localeCompare(y.name));
  }, [design, sku]);
  const all = copiesOf(design, sku, room || null).length;
  // what picking `to` would do, worked out on the design as it is now
  const preview = useMemo(() => to ? swapEvery(design, sku, to, worldOf, room || null) : null, [design, sku, to, room]);
  if (!p || !others.length) return null;
  const q = to ? PRODUCT[to] : null;
  // a 4-person desk switched to a 2-person one leaves two chairs fewer at each: say so before it is done
  const chairsIn = (d: typeof design) => d.items.filter(i => PRODUCT[i.sku]?.tuck).length, seatsNow = chairsIn(design), seatsThen = preview ? chairsIn(preview.design) : seatsNow;
  return (
    <div className="changeall" role="group" aria-label={`Change all ${p.name}`}>
      <div className="rolehead"><span>Change {all > 1 ? `all ${all}` : 'it'} to</span><button className="link" onClick={onClose}>Cancel</button></div>
      {rooms.length > 1 && <label className="field"><span>Where</span><select value={room} onChange={e => setRoom(e.target.value)}>
        <option value="">In the whole office ({copiesOf(design, sku).length})</option>
        {rooms.map(r => <option key={r.id} value={r.id}>In {r.name} ({r.n})</option>)}
      </select></label>}
      <div className="swaplist">{others.map(o => (
        <button key={o.sku} className={'swap' + (to === o.sku ? ' on' : '')} aria-pressed={to === o.sku} onClick={() => setTo(o.sku)} onPointerEnter={() => prefetchModel(o.sku)} onPointerLeave={() => prefetchModel(null)}>
          <span className="pic">{pics[o.sku] ? <img src={pics[o.sku]} alt="" /> : <span className="ph" />}</span>
          <span className="nm">{o.name}</span><span className={'pr' + (o.price == null ? ' req' : '')}>{priceLabel(o)}</span>
        </button>
      ))}</div>
      {preview && q && <div className="changego" aria-live="polite">
        <p>{preview.changed
          ? <>{preview.changed} will change to {q.name}.{preview.skipped.length ? ` ${preview.skipped.length} ${preview.skipped.length > 1 ? 'have' : 'has'} no room where ${preview.skipped.length > 1 ? 'they stand and stay' : 'it stands and stays'} as ${p.name}.` : ''}{seatsNow !== seatsThen ? ` The office will seat ${Math.abs(seatsThen - seatsNow)} ${seatsThen < seatsNow ? 'fewer' : 'more'} people (${seatsThen} in all).` : ''}</>
          : <>None of them has room for {q.name} where it stands. Move them first.</>}</p>
        {preview.changed > 0 && <button className="btn primary wide" onClick={() => { a.swapAllOf(sku, q.sku, room || null); onClose(); }}>Change {preview.changed}</button>}
      </div>}
    </div>
  );
}

/* ───────── the pieces in the plan ───────── */
/**
 * Every product used in the plan, with how many. Pointing at a line lights up every copy of it in the
 * 3D view; a click keeps it lit, shows the whole office, and lets the visitor step from one copy to the next.
 */
function Pieces({ pics, onWhole }: { pics: Record<string, string>; onWhole: () => void }) {
  const items = useStore(s => s.design.items), spot = useStore(s => s.spot), a = useStore.getState();
  const lines = useMemo(() => usedPieces(items), [items]);
  const [pin, setPin] = useState<string | null>(null), [step, setStep] = useState(-1), [away, setAway] = useState(0), [changing, setChanging] = useState<string | null>(null);
  // leaving the tab puts the lights out
  useEffect(() => () => useStore.getState().setSpot(null), []);
  // the pinned product was deleted or switched to another
  useEffect(() => { if (pin && !lines.some(l => l.sku === pin)) { setPin(null); a.setSpot(null); } }, [lines, pin]);
  // how many of the lit pieces are outside the 3D view, or behind this panel
  useEffect(() => {
    if (!spot || !engine) { setAway(0); return; }
    const e = engine; let last = 0;
    const count = () => {
      // a few times a second is enough
      const now = performance.now(); if (now - last < 250) return; last = now;
      const dock = document.querySelector('.dock')?.getBoundingClientRect(), W = innerWidth, H = innerHeight; let out = 0;
      for (const it of useStore.getState().design.items) {
        if (it.sku !== spot) continue;
        const p = e.project(it.x, 0.4, it.z);
        if (p.x < 0 || p.y < 0 || p.x > W || p.y > H || (dock && p.x > dock.left && p.x < dock.right && p.y > dock.top && p.y < dock.bottom)) out++;
      }
      setAway(v => (v === out ? v : out));
    };
    count(); return e.onFrame(count);
  }, [spot]);
  const lit = lines.find(l => l.sku === spot);
  // the size of the piece pointed at, in a small card by its line
  const [tip, setTip] = useState<{ sku: string; el: Element; row: DOMRect } | null>(null);
  const showTip = (sku: string, el: Element) => setTip({ sku, el, row: el.getBoundingClientRect() }), hideTip = () => setTip(null);
  // the card belongs to its line: when the list is scrolled it goes, unless the line was reached with the keyboard
  // (the list scrolls to show a focused line), and then it moves with the line
  useEffect(() => {
    if (!tip) return;
    const body = document.querySelector('.dock-body');
    const moved = () => setTip(t => (t && document.activeElement === t.el && t.el.matches(':focus-visible') ? { ...t, row: t.el.getBoundingClientRect() } : null));
    body?.addEventListener('scroll', moved, { passive: true }); addEventListener('resize', hideTip);
    return () => { body?.removeEventListener('scroll', moved); removeEventListener('resize', hideTip); };
  }, [tip?.sku]);
  const back = useRef(0);
  useEffect(() => () => clearTimeout(back.current), []);
  /**
   * Pointing at a line lights its pieces up and, after a moment on the line, steps the view back to the whole office,
   * so every copy is on screen. The line that is kept lit does not do this: the view was set when it was clicked,
   * and may have been moved on purpose since.
   */
  const point = (sku: string) => {
    a.setSpot(sku); clearTimeout(back.current); if (pin === sku) return;
    back.current = window.setTimeout(() => { if (step >= 0) { setStep(-1); a.select(null); } onWhole(); }, 160);
  };
  const leave = () => { clearTimeout(back.current); a.setSpot(pin); };
  const keep = (sku: string, el: Element) => {
    clearTimeout(back.current);
    if (pin === sku) { setPin(null); if (TOUCH) { a.setSpot(null); hideTip(); } return; }
    setPin(sku); setStep(-1); a.setSpot(sku); a.select(null); onWhole();
    // a finger cannot point: the size shows for the line that was tapped
    if (TOUCH) showTip(sku, el);
  };
  /** look at the next (or the one before) copy of the pinned product */
  const go = (l: { ids: string[] }, by: number) => {
    const k = step < 0 ? (by > 0 ? 0 : l.ids.length - 1) : (step + by + l.ids.length) % l.ids.length, it = useStore.getState().design.items.find(i => i.id === l.ids[k]);
    // the copy looked at is selected, so it has its outline and its card
    setStep(k); if (it) { engine?.lookAt(it.x, it.z); a.select(it.id); }
  };
  if (!lines.length) return <p className="hint">No furniture in the plan yet. Pick pieces in the {TAB_NAMES.furnish} tab and {tap} in a room to place them.</p>;
  return <>
    <p className="hint usedhint" aria-live="polite">{lit
      ? <><b>{lit.qty} lit up</b>{away > 0 ? ` · ${away} outside this view. ${pin === lit.sku ? 'Choose Show all to see them.' : `${Tap} the line to see them all.`}` : pin === lit.sku ? ` · ${Tap} the line again to switch the lights off.` : ` · ${Tap} to keep ${lit.qty > 1 ? 'them' : 'it'} lit.`}</>
      : TOUCH ? 'Tap a line to see every one of that piece lit up in blue on the whole plan.' : 'Point at a line to see every one of that piece lit up in blue on the whole plan. Click to keep it lit.'}</p>
    <div className="usedlist">
      {lines.map(l => (
        <div key={l.sku} className={'used' + (spot === l.sku ? ' lit' : '') + (pin === l.sku ? ' pin' : '')}>
          <button className="usedrow" aria-pressed={pin === l.sku} aria-describedby={tip?.sku === l.sku ? 'sizetip' : undefined} onClick={e => keep(l.sku, e.currentTarget)}
            onPointerEnter={e => { if (e.pointerType === 'mouse') { point(l.sku); showTip(l.sku, e.currentTarget); } }} onPointerLeave={e => { if (e.pointerType === 'mouse') { leave(); hideTip(); } }}
            onFocus={e => { point(l.sku); if (!TOUCH) showTip(l.sku, e.currentTarget); }} onBlur={() => { leave(); if (!TOUCH) hideTip(); }}>
            <span className="pic">{pics[l.sku] ? <img src={pics[l.sku]} alt="" /> : <span className="ph" />}</span>
            <span className="what"><span className="nm">{l.name}</span><span className="each">{l.unit == null ? 'Price on request' : `${inr(l.unit)} each`}</span></span>
            <span className="qty"><b>× {l.qty}</b><span>{l.amount == null ? 'On request' : inr(l.amount)}</span></span>
          </button>
          {pin === l.sku && <div className="usedstep">
            {l.qty > 1 && <><button className="back" onClick={() => go(l, -1)} aria-label="The one before"><Icon name="arrow" size={15} /></button>
              <span>{step < 0 ? `All ${l.qty}` : `${step + 1} of ${l.qty}`}</span>
              <button onClick={() => go(l, 1)} aria-label="The next one"><Icon name="arrow" size={15} /></button></>}
            <button className="link" onClick={() => { setStep(-1); a.select(null); onWhole(); }}>Show all</button>
          </div>}
          {pin === l.sku && swapsFor(l.sku).length > 0 && changing !== l.sku && <div className="usedmore">
            <button className="btn sm" onClick={() => setChanging(l.sku)} aria-expanded={false}>Change {l.qty > 1 ? `all ${l.qty}` : 'it'} to another product</button>
          </div>}
          {pin === l.sku && changing === l.sku && <ChangeAll sku={l.sku} pics={pics} onClose={() => setChanging(null)} />}
        </div>
      ))}
    </div>
    {/* the size is read when it is shown: a product's height is only known exactly once its 3D model has loaded */}
    {tip && lines.some(l => l.sku === tip.sku) && <SizeTip row={tip.row} size={pieceSize(PRODUCT[tip.sku])} />}
  </>;
}

/**
 * The size of the piece pointed at in the list: a small card under its line (above it when there is no room below),
 * kept inside the panel. It never takes the pointer, so the line stays lit while it shows.
 */
function SizeTip({ row, size }: { row: DOMRect; size: PieceSize | null }) {
  const ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const el = ref.current; if (!el) return;
    const b = document.querySelector('.dock-body')?.getBoundingClientRect() ?? new DOMRect(0, 0, innerWidth, innerHeight), w = el.offsetWidth, h = el.offsetHeight, gap = 6;
    const left = Math.max(b.left + 8, Math.min(b.right - 8 - w, row.left + 8)), below = row.bottom + gap;
    // under the line; above it when that would leave the panel; never over the line itself
    const top = below + h <= Math.min(b.bottom, innerHeight) - 4 ? below : Math.max(4, row.top - gap - h);
    el.style.left = `${Math.round(left)}px`; el.style.top = `${Math.round(top)}px`; el.style.visibility = 'visible';
  }, [row, size]);
  return createPortal(
    <div ref={ref} id="sizetip" role="tooltip" className="sizetip">{size ? <><b>{size.text}</b><span>{size.parts}</span></> : <b>{NO_SIZE}</b>}</div>,
    document.body);
}

/* ───────── toolbar ───────── */
function savePicture() {
  if (!engine) return;
  const l = document.createElement('a'); l.download = 'burosys-office-plan.png'; l.href = engine.snapshot('image/png'); l.click();
  useStore.getState().say('Picture saved to your downloads');
}
const startNew = () => { if (confirm('Start again with a new floor plan? This plan and its furniture will be cleared.')) useStore.getState().reset(); };

/**
 * The phone layout (Nitish, 12 Dec): a slim bar on top with the running total and the quotation, and three round
 * buttons on the view (Undo, Recentre, More). The toolbar's other tools, Edit plan, New plan and the team questions
 * are in More; the Layout check is a small button on the view. Hidden by the stylesheet everywhere else.
 */
function PhoneTools({ onQuote, onTeam, onBoq, onReview }: { onQuote: () => void; onTeam: () => void; onBoq: () => void; onReview: () => void }) {
  const design = useStore(s => s.design), canUndo = useStore(s => s.past.length > 0), canRedo = useStore(s => s.future.length > 0), wallMode = useStore(s => s.wallMode), rules = useStore(s => s.rules);
  const total = useMemo(() => buildQuote(design).subtotal, [design]), checks = useChecks(), a = useStore.getState();
  const [menu, setMenu] = useState(false), [lc, setLc] = useState(false), [top, setTop] = useState(false);
  const fix = checks.filter(v => v.severity === 'block').length, boq = design.boq;
  const go = (f: () => void) => () => { setMenu(false); f(); };
  const off = (close: () => void) => (e: { target: EventTarget; currentTarget: EventTarget }) => { if (e.target === e.currentTarget) close(); };
  return (
    <div className="phone-ui">
      <div className="phonebar"><Wordmark small /><button className="pquote" disabled={!design.items.length} onClick={onQuote}>Quote<i>{inr(total)}</i></button></div>
      {rules && design.items.length > 0 && checks.length > 0 && <button className={'pcheck' + (fix ? ' bad' : '')} onClick={() => setLc(true)}><Icon name="warn" size={16} />Layout check · {checks.length}</button>}
      <div className="pfab">
        <button className="rb" disabled={!canUndo} onClick={a.undo} aria-label="Undo"><Icon name="undo" /></button>
        <button className="rb" onClick={() => { setTop(false); engine?.recentre(); }} aria-label="Recentre the view"><Icon name="centre" /></button>
        <button className="rb" onClick={() => setMenu(true)} aria-label="More" aria-expanded={menu}><Icon name="more" /></button>
      </div>
      {menu && <div className="psheet-scrim" onPointerDown={off(() => setMenu(false))}>
        <div className="psheet card" role="dialog" aria-label="More">
          <div className="pwalls"><span>Walls</span><div className="seg">{([['cut', 'Cut-away'], ['up', 'All up'], ['down', 'All down']] as const).map(([k, n]) => <button key={k} className={wallMode === k ? 'on' : ''} onClick={() => a.setWallMode(k)}>{n}</button>)}</div></div>
          <button className="mi" disabled={!canRedo} onClick={go(a.redo)}><Icon name="redo" />Redo</button>
          <button className="mi" onClick={go(() => { engine?.topView(!top); setTop(!top); })}><Icon name={top ? 'cube' : 'plan'} />{top ? 'Back to the 3D view' : 'Top view'}</button>
          <button className="mi" onClick={go(() => { if (!engine?.startWalk()) a.say('Add some rooms first'); })}><Icon name="walk" />Walk through the office</button>
          <button className="mi" onClick={go(savePicture)}><Icon name="camera" />Save a picture</button>
          <hr />
          {boq?.alts && <button className="mi" onClick={go(onReview)}><Icon name="check" />Review furniture from your drawing</button>}
          {boq && <button className="mi" onClick={go(onBoq)}><Icon name="list" />Bill of quantities from your drawing</button>}
          {!design.profile?.style && <button className="mi" onClick={go(onTeam)}><Icon name="sparkle" />Tell us about your team</button>}
          <button className="mi" onClick={go(() => a.setStage('plan'))}><Icon name="edit" />Edit floor plan</button>
          <button className="mi" onClick={go(startNew)}><Icon name="upload" />New plan</button>
        </div>
      </div>}
      {lc && <div className="psheet-scrim" onPointerDown={off(() => setLc(false))}>
        <div className="psheet card lcsheet" role="dialog" aria-label="Layout check">
          <header><b>Layout check</b><button className="x" onClick={() => setLc(false)} aria-label="Close"><Icon name="close" /></button></header>
          <LayoutCheck startOpen onShow={() => setLc(false)} />
        </div>
      </div>}
    </div>
  );
}

function Toolbar() {
  const canUndo = useStore(s => s.past.length > 0), canRedo = useStore(s => s.future.length > 0), wallMode = useStore(s => s.wallMode);
  const a = useStore.getState(), [top, setTop] = useState(false), bar = useRef<HTMLDivElement>(null);
  // when the toolbar is wider than the room it has, it scrolls sideways: fade its end so people see there is more
  useEffect(() => {
    const el = bar.current; if (!el) return;
    const check = () => el.classList.toggle('more', el.scrollLeft + el.clientWidth < el.scrollWidth - 2);
    check(); el.addEventListener('scroll', check, { passive: true }); addEventListener('resize', check);
    return () => { el.removeEventListener('scroll', check); removeEventListener('resize', check); };
  }, []);
  const B = ({ icon, label, tip, on, off, cls, onClick }: { icon: string; label: string; tip: string; on?: boolean; off?: boolean; cls?: string; onClick: () => void }) =>
    <button className={'ib' + (on ? ' on' : '') + (cls ? ' ' + cls : '')} disabled={off} title={tip} aria-label={tip} onClick={onClick}><Icon name={icon} /><span>{label}</span></button>;
  return (
    <div className="toolbar card" role="toolbar" aria-label="View tools" ref={bar}>
      <B icon="undo" label="Undo" tip="Undo (Ctrl+Z)" off={!canUndo} onClick={a.undo} />
      <B icon="redo" label="Redo" tip="Redo (Ctrl+Shift+Z)" off={!canRedo} onClick={a.redo} />
      <i />
      <B icon="centre" label="Recentre" tip="Recentre the view" onClick={() => { setTop(false); engine?.recentre(); }} />
      <B icon={top ? 'cube' : 'plan'} label={top ? '3D view' : 'Top view'} tip={top ? 'Back to 3D view' : 'Top view'} on={top} onClick={() => { engine?.topView(!top); setTop(!top); }} />
      <B icon="walls" label={wallMode === 'cut' ? 'Cut-away' : wallMode === 'up' ? 'Walls up' : 'Walls down'} tip={`Walls: ${wallMode === 'cut' ? 'cut-away' : wallMode === 'up' ? 'all up' : 'all down'} (click to change)`} onClick={() => a.setWallMode(wallMode === 'cut' ? 'up' : wallMode === 'up' ? 'down' : 'cut')} />
      {/* Snap, Rules and Edit plan are not here (Nitish, 12 Dec): the View tab has the two switches, and Edit plan is at the top of the panel */}
      <i />
      <B icon="walk" label="Walkthrough" tip="Walk through the office at eye level" onClick={() => { if (!engine?.startWalk()) a.say('Add some rooms first'); }} />
      <B icon="camera" label="Picture" tip="Save a picture" onClick={savePicture} />
    </div>
  );
}

const clock = (s: number) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;

/** Controls while the walkthrough plays: where you are, how far along, pause, speed, leave. */
function WalkBar({ walk }: { walk: WalkState }) {
  const bar = useRef<HTMLDivElement>(null), fade = useRef<HTMLDivElement>(null), time = useRef<HTMLSpanElement>(null);
  useEffect(() => engine?.onWalk(s => {
    if (bar.current) bar.current.style.width = `${(s.time / Math.max(1, s.total)) * 100}%`;
    if (fade.current) fade.current.style.opacity = String(s.fade);
    if (time.current) time.current.textContent = `${clock(s.time)} / ${clock(s.total)}`;
  }), []);
  const ended = !walk.playing && walk.time >= walk.total - 0.01;
  return (
    <>
      <div className="walk-fade" ref={fade} aria-hidden="true" />
      <div className="walk-room" aria-live="polite">{walk.room}</div>
      <div className="walk-bar card" role="group" aria-label="Walkthrough">
        <button className="wb-main" onClick={() => engine?.playWalk()} aria-label={walk.playing ? 'Pause' : ended ? 'Play again' : 'Play'}><Icon name={walk.playing ? 'pause' : ended ? 'replay' : 'play'} size={20} /></button>
        <div className="wb-track" onPointerDown={e => { const r = e.currentTarget.getBoundingClientRect(); engine?.seekWalk((e.clientX - r.left) / r.width); }}>
          <div className="wb-fill" ref={bar} />
        </div>
        <span className="wb-time" ref={time}>0:00 / {clock(walk.total)}</span>
        <button className={'wb-rate' + (walk.rate !== 1 ? ' on' : '')} onClick={() => engine?.setWalkRate(walk.rate === 1 ? 2 : 1)} aria-label="Speed">{walk.rate}×</button>
        <button className="wb-exit" onClick={() => engine?.stopWalk()}><Icon name="close" size={16} />Exit</button>
      </div>
      <p className="walk-hint">{TOUCH ? 'Drag to look around · tap to pause' : 'Drag to look around · click to pause · Esc to leave'}</p>
    </>
  );
}

export function Studio() {
  const canvas = useRef<HTMLCanvasElement>(null);
  const [ready, setReady] = useState(false), [quoteOpen, setQuoteOpen] = useState(false), [boqOpen, setBoqOpen] = useState(false), [teamOpen, setTeamOpen] = useState(false), [reviewOpen, setReviewOpen] = useState(false);
  /** "Show" in the review panel: select the line's first desk or table and look at it, as the Layout check does */
  const showDrawn = (srcs: string[]) => {
    setReviewOpen(false);
    const list = useStore.getState().design.items.filter(i => i.src && srcs.includes(i.src)), main = list.find(i => !PRODUCT[i.sku]?.tuck) ?? list[0];
    if (main) { useStore.getState().select(main.id); engine?.lookAt(main.x, main.z); }
  };
  const boq = useStore(s => s.design.boq), rooms = useStore(s => s.design.plan.rooms), items = useStore(s => s.design.items);
  const empty = useStore(s => s.design.items.length === 0), placing = useStore(s => s.placing);
  const [walk, setWalk] = useState<WalkState | null>(null), walking = !!walk?.active;
  /** phones: the panel pulled up over the view */
  const [sheetFull, setSheetFull] = useState(false);

  useEffect(() => {
    const e = engine = new Engine(canvas.current!);
    if (import.meta.env.DEV) (window as unknown as Record<string, unknown>).__planner = { engine: e, store: useStore };
    // the panels leave room for the model; during a walkthrough the view takes the whole screen
    let full = false;
    // phones: between the top bar and the panel at its usual height (pulled up, it covers the view for a while)
    const inset = () => full ? e.setInset(0, 0) : !isNarrow() ? e.setInset(392, 64) : e.setInset(0, phoneSheet(innerHeight), PHONE_TOP); inset(); addEventListener('resize', inset);
    let was = false;
    const offWalk = e.onWalk(s => { if (s.active !== was) { was = s.active; full = s.active; inset(); } setWalk(prev => (prev && prev.active === s.active && prev.playing === s.playing && prev.room === s.room && prev.rate === s.rate && prev.total === s.total) ? prev : s); });
    setReady(true);
    return () => { offWalk(); removeEventListener('resize', inset); e.dispose(); engine = null; };
  }, []);

  useEffect(() => {
    const key = (ev: KeyboardEvent) => {
      if ((ev.target as HTMLElement).closest('input,select,textarea') || quoteOpen || boqOpen || teamOpen || reviewOpen) return;
      const s = useStore.getState(), k = ev.key.toLowerCase(), mod = ev.ctrlKey || ev.metaKey;
      if (walking) { if (k === 'escape') engine?.stopWalk(); else if (k === ' ') { ev.preventDefault(); engine?.playWalk(); } return; }
      if (k === 'escape') { if (s.placing) s.setPlacing(null); else { s.select(null); s.selectRoom(null); } }
      else if (k === 'r' && !mod) { const dr = ev.shiftKey ? Math.PI / 12 : Math.PI / 2; if (s.placing) engine?.rotateGhost(dr); else if (s.sel) s.rotateItem(s.sel, dr); }
      else if ((k === 'delete' || k === 'backspace') && s.sel) { ev.preventDefault(); s.removeItem(s.sel); }
      else if ((k === 'delete' || k === 'backspace') && s.selWall) { ev.preventDefault(); s.removeWall(s.selWall); }
      else if (mod && k === 'z') { ev.preventDefault(); if (ev.shiftKey) s.redo(); else s.undo(); }
      else if (mod && k === 'y') { ev.preventDefault(); s.redo(); }
      else if (mod && k === 'd' && s.sel) { ev.preventDefault(); s.duplicateItem(s.sel); }
    };
    addEventListener('keydown', key); return () => removeEventListener('keydown', key);
  }, [quoteOpen, boqOpen, teamOpen, reviewOpen, walking]);

  return (
    <div className={'studio' + (walking ? ' walking' : '')}>
      <canvas ref={canvas} className="gl"
        onDragOver={e => { if (e.dataTransfer.types.includes(FINISH_DRAG)) { e.preventDefault(); e.dataTransfer.dropEffect = 'copy'; } }}
        onDrop={e => { const id = e.dataTransfer.getData(FINISH_DRAG); if (!id) return; e.preventDefault(); const msg = engine?.dropFinish(id, e.clientX, e.clientY); if (msg) useStore.getState().say(msg); }} />
      <div className="vignette" aria-hidden="true" />
      {ready && <>
        {empty && !placing && <div className="coach card"><b>Your office in 3D</b><span>{TOUCH ? 'Drag to turn the view, pinch to zoom, drag with two fingers to slide. Pick a piece on the right and tap in a room to place it.' : 'Drag to turn the view, scroll to zoom, right-drag to slide. Pick a piece on the right and click in a room to place it.'}</span></div>}
        <Toolbar />
        <PhoneTools onQuote={() => setQuoteOpen(true)} onTeam={() => setTeamOpen(true)} onBoq={() => setBoqOpen(true)} onReview={() => setReviewOpen(true)} />
        <RuleMarks />
        <RotateHandle />
        <ItemCard />
        <Dock onQuote={() => setQuoteOpen(true)} onBoq={() => setBoqOpen(true)} onTeam={() => setTeamOpen(true)} onReview={() => setReviewOpen(true)} full={sheetFull} setFull={setSheetFull} />
        {boqOpen && boq && <BoqDialog boq={boq} rooms={rooms} items={items} onClose={() => setBoqOpen(false)} />}
        {reviewOpen && <FurnitureReview onClose={() => setReviewOpen(false)} onShow={showDrawn} />}
        {quoteOpen && <QuoteDialog onClose={() => setQuoteOpen(false)} />}
        {teamOpen && <TeamDialog onClose={() => setTeamOpen(false)} />}
        {walking && walk && <WalkBar walk={walk} />}
      </>}
    </div>
  );
}
