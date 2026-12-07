import { useEffect, useRef, useState } from 'react';
import { PRODUCT } from '../catalog/products.ts';
import { INDUSTRIES, INDUSTRY, MOTIVE, MOTIVES, STYLE, styleSwatches, stylesFor, type Style } from '../catalog/styles.ts';
import { cleanWebsite } from '../quote/lead.ts';
import { inr } from '../quote/quote.ts';
import { useStore } from '../state/store.ts';
import { aiReply, type AiReply } from './aiReply.ts';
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

/**
 * A short, friendly conversation about the visitor's team: industry, what is behind the move, website,
 * then looks that suit them. It is scripted, never asks about budget and never blocks: every answer is
 * optional and is kept in `design.profile` as it is given. When a website is given, one reply is written
 * by AI from the industry, the reason and the home page (`aiReply`), and its suggested look comes first;
 * the chat says so before the website is asked for. Without it, or if that fails, the script carries on.
 *
 * `waiting`: shown while a plan is being read. `ready`: that plan is now ready to open.
 */
export function TeamChat({ waiting = false, ready = false, onAnswer, onOpen }: { waiting?: boolean; ready?: boolean; onAnswer?: () => void; onOpen?: () => void }) {
  const profile = useStore(s => s.design.profile) ?? {}, hasPlan = useStore(s => s.design.plan.rooms.length > 0);
  const { setProfile, chooseStyle } = useStore.getState();
  // someone who has chosen a look before is not asked the two side questions again
  const [asked, setAsked] = useState({ motive: !!profile.style || !!profile.motive, site: !!profile.style || !!profile.website });
  const [site, setSite] = useState(''), [siteErr, setSiteErr] = useState(false), [all, setAll] = useState(false);
  // the AI reply: asked only for a website typed in this chat, never for one remembered from before
  const [fresh, setFresh] = useState(false), [ai, setAi] = useState<AiReply | 'busy' | null>(null);
  const range = useRange(waiting && !!profile.style);
  const ind = profile.industry ? INDUSTRY[profile.industry] : undefined, motive = profile.motive ? MOTIVE[profile.motive] : undefined, look = profile.style ? STYLE[profile.style] : undefined;
  const { suited, more } = stylesFor(profile.industry);
  const answer = (patch: Parameters<typeof setProfile>[0]) => { setProfile(patch); onAnswer?.(); };
  const addSite = (e: React.FormEvent) => { e.preventDefault(); const w = cleanWebsite(site); if (!w) { setSiteErr(true); return; } answer({ website: w }); setAsked(a => ({ ...a, site: true })); setFresh(true); };

  // keep the newest line in view as the conversation grows
  const end = useRef<HTMLDivElement>(null), lines = [profile.industry, asked.motive, asked.site, profile.style, ready, all, !!ai].join('|');
  useEffect(() => { end.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' }); }, [lines]);

  const step = !ind ? 'industry' : !asked.motive ? 'motive' : !asked.site ? 'site' : 'looks';
  useEffect(() => {
    if (step !== 'looks' || !fresh || !ind || !profile.website) { setAi(null); return; }
    let live = true; setAi('busy');
    aiReply({ industry: ind.label, motive: motive?.label, website: profile.website, looks: [...suited, ...more] }).then(r => { if (live) setAi(r); });
    return () => { live = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- asked again only when an answer changes
  }, [step, fresh, profile.industry, profile.motive, profile.website]);
  const said = ai && ai !== 'busy' ? ai : null, pick = said?.look ? STYLE[said.look] : undefined;
  const shown = [...suited, ...(all ? more : [])], offered = pick ? [pick, ...shown.filter(s => s !== pick)] : shown;
  return (
    <div className="chat" role="log" aria-live="polite" aria-label="About your team">
      <p className="bot">{waiting ? 'While I read your plan, tell me a little about your team.' : 'Tell me a little about your team, and I will suggest looks that suit you.'} What kind of work do you do?</p>
      {!ind
        ? <div className="chips answers">{INDUSTRIES.map(i => <button key={i.id} type="button" onClick={() => answer({ industry: i.id })}>{i.label}</button>)}</div>
        : <p className="me"><span>{ind.label}</span><button type="button" className="redo" onClick={() => { setProfile({ industry: undefined }); setAll(false); }}>Change</button></p>}

      {ind && <>
        <p className="bot">{ind.reply}</p>
        <p className="bot">What is behind the move?</p>
        {step === 'motive'
          ? <div className="chips answers">{MOTIVES.map(m => <button key={m.id} type="button" onClick={() => { answer({ motive: m.id }); setAsked(a => ({ ...a, motive: true })); }}>{m.label}</button>)}<button type="button" className="skip" onClick={() => setAsked(a => ({ ...a, motive: true }))}>Skip</button></div>
          : <p className="me"><span>{motive?.label ?? 'Skipped'}</span></p>}
      </>}

      {ind && asked.motive && <>
        <p className="bot">{motive ? `${motive.reply} ` : ''}What is your company’s website? Our team will look at it before they speak with you.</p>
        {step === 'site'
          ? <form className="siteform" onSubmit={addSite} noValidate>
              <input value={site} onChange={e => { setSite(e.target.value); setSiteErr(false); }} placeholder="yourcompany.com" inputMode="url" autoComplete="url" aria-label="Company website" aria-invalid={siteErr} />
              <button className="btn sm primary" disabled={!site.trim()}>Add</button><button type="button" className="btn sm" onClick={() => setAsked(a => ({ ...a, site: true }))}>Skip</button>
              {siteErr && <span className="why">That does not look like a website. Try yourcompany.com, or skip.</span>}
              <small className="ainote">If you add it, an AI service reads your home page to suggest a look. Only your website, industry and reason for the move are sent to it.</small>
            </form>
          : <p className="me"><span>{profile.website || 'Skipped'}</span></p>}
      </>}

      {step === 'looks' && ai === 'busy' && <p className="bot typing" aria-label="Looking at your website"><i /><i /><i /></p>}
      {step === 'looks' && ai !== 'busy' && <>
        {said && <p className="bot">{said.reply}</p>}
        <p className="bot">{look ? `You chose ${look.name}.` : said ? '' : `These looks suit ${ind!.team}.`} {look ? 'Pick another any time.' : hasPlan ? 'Pick one to see your office in it.' : 'Pick one and your office opens in it.'}</p>
        <div className="looks">{offered.map(s => <LookCard key={s.id} style={s} on={profile.style === s.id} onPick={() => { chooseStyle(s.id); onAnswer?.(); }} />)}</div>
        {!all && more.length > 0 && <button type="button" className="link" onClick={() => setAll(true)}>Show all looks</button>}
        {look && <p className="bot">{look.name} it is. {hasPlan ? 'Your office is in this look now.' : 'Your office will open in this look.'} You can change any colour later under Finishes.</p>}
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
