import { useEffect, useRef, useState } from 'react';
import { PRODUCT } from '../catalog/products.ts';
import { INDUSTRIES, INDUSTRY, MOTIVE, MOTIVES, MOVE_TIME, MOVE_TIMES, SPACES, STYLE, TEAM_SIZE, TEAM_SIZES, WORK_STYLE, WORK_STYLES, spacesReply, styleSwatches, stylesFor, type Choice, type Style } from '../catalog/styles.ts';
import type { Profile } from '../model/types.ts';
import { cleanWebsite } from '../quote/lead.ts';
import { inr } from '../quote/quote.ts';
import { useStore } from '../state/store.ts';
import { swatchCss } from '../three/textures.ts';
import { Icon } from './icons.tsx';

/** one look as a card: its picture (the sample office in that look), name, a line about it and its main colours */
export function LookCard({ style, on, onPick, small }: { style: Style; on: boolean; onPick: () => void; small?: boolean }) {
  const [pic, setPic] = useState(true);
  return (
    <button type="button" className={'look' + (on ? ' on' : '') + (small ? ' small' : '')} onClick={onPick} aria-pressed={on}>
      {!small && pic && <img src={`${import.meta.env.BASE_URL}styles/${style.id}.webp`} alt="" loading="lazy" onError={() => setPic(false)} />}
      <span className="look-text"><b>{style.name}{on && <Icon name="check" size={14} />}</b>{!small && <small>{style.blurb}</small>}</span>
      <span className="look-dots" aria-hidden="true">{styleSwatches(style).map(id => <i key={id} style={{ background: swatchCss(id) }} />)}</span>
    </button>
  );
}

/** catalogue pictures that are ready-made, for "Discover our range": no 3D model is fetched for them */
function useRange(on: boolean): { sku: string; url: string }[] {
  const [list, setList] = useState<{ sku: string; url: string }[]>([]);
  useEffect(() => {
    if (!on) return; let live = true;
    fetch(`${import.meta.env.BASE_URL}models/manifest.json`).then(r => r.json()).then((m: { models?: { sku: string; thumb?: string }[] }) => {
      if (live) setList((m.models ?? []).filter(e => e.thumb && PRODUCT[e.sku] && !PRODUCT[e.sku].hidden).map(e => ({ sku: e.sku, url: `${import.meta.env.BASE_URL}models/${e.thumb}` })));
    }).catch(() => { /* the range is an extra: without it the chat is complete */ });
    return () => { live = false; };
  }, [on]);
  return list;
}

/** the questions after the industry, in order; the website comes last */
type Step = 'motive' | 'size' | 'work' | 'spaces' | 'when' | 'site';
const STEPS: Step[] = ['motive', 'size', 'work', 'spaces', 'when', 'site'];
/** the one-answer questions: what is asked, the chips, and where the answer is kept */
const ONE: Partial<Record<Step, { ask: string; choices: Choice[]; table: Record<string, Choice>; key: 'motive' | 'size' | 'work' | 'when' }>> = {
  motive: { ask: 'What is behind the move?', choices: MOTIVES, table: MOTIVE, key: 'motive' },
  size: { ask: 'How many people will work in this office?', choices: TEAM_SIZES, table: TEAM_SIZE, key: 'size' },
  work: { ask: 'How does your team mostly work?', choices: WORK_STYLES, table: WORK_STYLE, key: 'work' },
  when: { ask: 'When are you planning to move in?', choices: MOVE_TIMES, table: MOVE_TIME, key: 'when' },
};
const SPACES_ASK = 'Which spaces matter most to you? Pick any.', SITE_ASK = 'Last one: what is your company’s website? Our team will look at it before they speak with you.';
/** whether a step already has an answer in the profile */
const answered = (p: Profile, s: Step) => (s === 'site' ? !!p.website : s === 'spaces' ? !!p.spaces?.length : !!p[ONE[s]!.key]);
/** the reply to a step's answer, said before the next question */
function replyTo(p: Profile, s: Step): string {
  if (s === 'spaces') return spacesReply(p.spaces ?? []);
  const q = ONE[s], id = q ? p[q.key] : undefined;
  return q && id && Object.hasOwn(q.table, id) ? q.table[id].reply : '';
}
const answerOf = (p: Profile, s: Step): string | undefined => {
  if (s === 'site') return p.website;
  if (s === 'spaces') return p.spaces?.length ? SPACES.filter(c => p.spaces!.includes(c.id)).map(c => c.label).join(', ') : undefined;
  const q = ONE[s]!, id = p[q.key]; return id && Object.hasOwn(q.table, id) ? q.table[id].label : undefined;
};

/**
 * A short, friendly conversation about the visitor's team while their plan is read: seven questions
 * (industry, what is behind the move, team size, how they work, the spaces that matter, when they move,
 * website), each with a short reply, then looks that suit them. It is scripted, with no AI, never asks
 * about budget and never blocks: every answer is optional and is kept in `design.profile` as it is given.
 *
 * `waiting`: shown while a plan is being read. `ready`: that plan is now ready to open.
 */
export function TeamChat({ waiting = false, ready = false, onAnswer, onOpen }: { waiting?: boolean; ready?: boolean; onAnswer?: (finished?: boolean) => void; onOpen?: () => void }) {
  const profile = useStore(s => s.design.profile) ?? {}, hasPlan = useStore(s => s.design.plan.rooms.length > 0);
  const { setProfile, chooseStyle } = useStore.getState();
  // answers given before (they are kept in the browser) are not asked again; a question never answered
  // is asked, one at a time, even by someone who chose a look before, rather than shown as "Skipped"
  const [done, setDone] = useState<Record<Step, boolean>>(() => Object.fromEntries(STEPS.map(s => [s, answered(profile, s)])) as Record<Step, boolean>);
  const [picked, setPicked] = useState<string[]>(profile.spaces ?? []);
  const [site, setSite] = useState(''), [siteErr, setSiteErr] = useState(false), [all, setAll] = useState(false);
  const range = useRange(waiting && !!profile.style);
  const ind = profile.industry ? INDUSTRY[profile.industry] : undefined, look = profile.style ? STYLE[profile.style] : undefined;
  const { suited, more } = stylesFor(profile.industry);
  const answer = (patch: Partial<Profile>) => { setProfile(patch); onAnswer?.(); };
  const finish = (s: Step) => setDone(d => ({ ...d, [s]: true }));
  const addSite = (e: React.FormEvent) => { e.preventDefault(); const w = cleanWebsite(site); if (!w) { setSiteErr(true); return; } answer({ website: w }); finish('site'); };

  // the steps shown so far: every answered one, then the first one still open
  const open = STEPS.findIndex(s => !done[s]), shown = ind ? (open < 0 ? STEPS : STEPS.slice(0, open + 1)) : [];
  const step = !ind ? 'industry' : open < 0 ? 'looks' : STEPS[open];

  // keep the newest line in view as the conversation grows
  const end = useRef<HTMLDivElement>(null), lines = [profile.industry, step, profile.style, ready, all].join('|');
  useEffect(() => { end.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' }); }, [lines]);

  return (
    <div className="chat" role="log" aria-live="polite" aria-label="About your team">
      <p className="bot">{waiting ? 'While I read your plan, tell me a little about your team.' : 'Tell me a little about your team, and I will suggest design styles that suit you.'} What kind of work do you do?</p>
      {!ind
        ? <div className="chips answers">{INDUSTRIES.map(i => <button key={i.id} type="button" onClick={() => answer({ industry: i.id })}>{i.label}</button>)}</div>
        : <p className="me"><span>{ind.label}</span><button type="button" className="redo" onClick={() => { setProfile({ industry: undefined }); setAll(false); }}>Change</button></p>}
      {ind && <p className="bot">{ind.reply}</p>}

      {shown.map((s, n) => {
        const before = n > 0 ? replyTo(profile, shown[n - 1]) : '', q = ONE[s], now = step === s;
        const ask = q ? q.ask : s === 'spaces' ? SPACES_ASK : SITE_ASK;
        return <div className="turn" key={s}>
          <p className="bot">{before ? `${before} ` : ''}{ask}</p>
          {!now ? <p className="me"><span>{answerOf(profile, s) ?? 'Skipped'}</span></p>
            : q ? <div className="chips answers">{q.choices.map(c => <button key={c.id} type="button" onClick={() => { answer({ [q.key]: c.id }); finish(s); }}>{c.label}</button>)}<button type="button" className="skip" onClick={() => finish(s)}>Skip</button></div>
            : s === 'spaces' ? <div className="chips answers many">
                {SPACES.map(c => { const on = picked.includes(c.id); return <button key={c.id} type="button" className={on ? 'on' : ''} aria-pressed={on} onClick={() => setPicked(l => (on ? l.filter(x => x !== c.id) : [...l, c.id]))}>{on && <Icon name="check" size={13} />}{c.label}</button>; })}
                <button type="button" className="btn sm primary" disabled={!picked.length} onClick={() => { answer({ spaces: picked }); finish(s); }}>Done</button>
                <button type="button" className="skip" onClick={() => finish(s)}>Skip</button>
              </div>
            : <form className="siteform" onSubmit={addSite} noValidate>
                <input value={site} onChange={e => { setSite(e.target.value); setSiteErr(false); }} placeholder="yourcompany.com" inputMode="url" autoComplete="url" aria-label="Company website" aria-invalid={siteErr} />
                <button className="btn sm primary" disabled={!site.trim()}>Add</button><button type="button" className="btn sm" onClick={() => finish(s)}>Skip</button>
                {siteErr && <span className="why">That does not look like a website. Try yourcompany.com, or skip.</span>}
              </form>}
        </div>;
      })}

      {step === 'looks' && <>
        <p className="bot">{look ? `You chose ${look.name}.` : `Thank you. These design styles suit ${ind!.team}.`} {look ? 'Pick another any time.' : hasPlan ? 'Pick one to see your office in it.' : 'Pick one and your office opens in it.'}</p>
        <div className="looks">{[...suited, ...(all ? more : [])].map(s => <LookCard key={s.id} style={s} on={profile.style === s.id} onPick={() => { chooseStyle(s.id); onAnswer?.(true); }} />)}</div>
        {!all && more.length > 0 && <button type="button" className="link" onClick={() => setAll(true)}>Show all design styles</button>}
        {look && <p className="bot">{look.name} it is. {hasPlan ? 'Your office is in this style now.' : 'Your office will open in this style.'} You can change any colour later under Finishes.</p>}
        {look && waiting && !ready && range.length > 0 && <>
          <p className="bot">While you wait, discover our range.</p>
          <div className="range">{range.map(r => <figure key={r.sku}><img src={r.url} alt="" loading="lazy" /><figcaption><b>{PRODUCT[r.sku].name}</b><span>{PRODUCT[r.sku].price == null ? 'On request' : inr(PRODUCT[r.sku].price!)}</span></figcaption></figure>)}</div>
        </>}
      </>}

      {ready && <p className="bot ready"><span>Your plan is ready. {look ? '' : 'Finish here if you like; your answers are kept either way.'}</span><button type="button" className="btn sm primary" onClick={onOpen}>Open my plan<Icon name="arrow" size={15} /></button></p>}
      <div ref={end} />
    </div>
  );
}
