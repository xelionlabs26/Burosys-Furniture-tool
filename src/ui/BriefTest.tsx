import { useState } from 'react';
import { BRIEFS } from '../../tools/brief/briefs.ts';
import { inr } from '../quote/quote.ts';
import { mistakes, planBrief, type Brief, type Planned } from '../state/brief.ts';
import { useStore, worldOf } from '../state/store.ts';

/** The AI brief test (step 8 of the 14 Dec plan), at /?brief on previews and in development. For us, not for customers. */
type Answer = { brief: Brief; tokens: { in: number; out: number }; model: string; ms: number };
async function ask(text: string): Promise<Answer> {
  const t = performance.now(), r = await fetch('/api/parse-plan', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ task: 'brief', text }) });
  const j = await r.json().catch(() => ({})) as Partial<Answer> & { error?: string };
  if (!r.ok || !j.brief || !j.tokens) throw new Error(j.error ?? `The server answered ${r.status}.`);
  return { brief: j.brief, tokens: j.tokens, model: j.model ?? '', ms: performance.now() - t };
}
/** the list as read, in words */
function readout(b: Brief): [string, string][] {
  const list = [
    ['Area', b.area && `${b.area.value.toLocaleString('en-IN')} ${{ sqft: 'sq ft', sqm: 'sq m', sqyd: 'sq yards' }[b.area.unit]}`], ['People', b.people], ['Desks', b.workstations], ['Cabins', b.cabins],
    ['Meeting rooms', b.meeting_rooms.map(m => `${m.count} × ${m.seats ? `${m.seats} people` : 'size not said'}`).join(', ')],
    ['Also', [b.reception && 'reception', b.lounge && 'lounge', b.pantry && 'pantry'].filter(Boolean).join(', ')], ['Industry', b.industry], ['Style', b.style],
    ['Budget they gave', b.budget && `${b.budget.value.toLocaleString('en-IN')} ${b.budget.unit} (${{ furniture: 'for furniture', everything: 'for the whole project', not_said: 'does not say what for' }[b.budget.covers]})`],
    ['Other requests', b.other_requests.join('; ')], ['Unclear', b.unclear.join(' ')],
  ] as [string, string | number | null][];
  return list.filter(([, v]) => v !== null && v !== '').map(([k, v]) => [k, String(v)]);
}
type Row = { id: string; text: string; wrong: string[]; error?: string; a?: Answer };

export function BriefTest({ close }: { close: () => void }) {
  const [text, setText] = useState(BRIEFS[0].text), [busy, setBusy] = useState(false), [error, setError] = useState(''), [a, setA] = useState<Answer | null>(null), [plan, setPlan] = useState<Planned | { why: string } | null>(null), [rows, setRows] = useState<Row[]>([]);
  const read = async () => {
    setBusy(true); setError(''); setA(null); setPlan(null);
    try { const r = await ask(text); setA(r); setPlan(planBrief(r.brief, worldOf)); } catch (e) { setError((e as Error).message); }
    setBusy(false);
  };
  const runAll = async () => {
    setBusy(true); setError(''); const out: Row[] = []; setRows([]);
    for (const b of BRIEFS) {
      try { const r = await ask(b.text); out.push({ id: b.id, text: b.text, wrong: mistakes(r.brief, b.want), a: r }); }
      catch (e) { out.push({ id: b.id, text: b.text, wrong: [], error: (e as Error).message }); if (out.length === 1) { setRows([...out]); break; } }
      setRows([...out]);
    }
    setBusy(false);
  };
  const open = (p: Planned) => {
    const s = useStore.getState();
    if (s.design.plan.rooms.length && !confirm('There is already a design on this device. Opening this office replaces it.')) return;
    if (s.openSaved(p.design)) close();
  };
  const done = rows.filter(r => r.a), right = done.filter(r => !r.wrong.length).length, sum = (f: (x: Answer) => number) => done.reduce((n, r) => n + f(r.a!), 0);
  const report = () => [`${right} of ${rows.length} read fully right · ${sum(x => x.tokens.in)} tokens in, ${sum(x => x.tokens.out)} out · ${(sum(x => x.ms) / 1000 / (done.length || 1)).toFixed(1)} s each · ${done[0]?.a?.model ?? ''}`,
    ...rows.map(r => `${r.id}: ${r.error ? `failed: ${r.error}` : r.wrong.length ? r.wrong.join('; ') : 'right'}${r.a ? `\n   ${JSON.stringify(r.a.brief)}` : ''}`)].join('\n');
  return (
    <main className="brieftest">
      <h1>AI brief: test page</h1>
      <p>Type what a customer might say. The AI turns the words into a list, and nothing else. Our own rules draw a simple office, place the furniture and price it. This page is not on the live site. Do not type anyone's name or phone number.</p>
      <textarea aria-label="The brief" rows={4} maxLength={2000} value={text} onChange={e => setText(e.target.value)} />
      <div className="row2">
        <button className="btn primary" disabled={busy || text.trim().length < 3} onClick={() => void read()}>{busy ? 'Reading…' : 'Read this brief'}</button>
        <button className="btn" disabled={busy} onClick={() => void runAll()}>Run the {BRIEFS.length} test briefs</button>
      </div>
      <p>Each brief is one paid call.</p>
      {error && <p role="alert"><b>{error}</b></p>}
      {a && <><h2>What the AI read</h2><table><tbody>{readout(a.brief).map(([k, v]) => <tr key={k}><th scope="row">{k}</th><td>{v}</td></tr>)}</tbody></table><p>{(a.ms / 1000).toFixed(1)} s, {a.tokens.in} tokens in, {a.tokens.out} out</p></>}
      {plan && 'why' in plan && <p><b>{plan.why}</b></p>}
      {plan && 'design' in plan && <>
        <h2>What our rules made of it</h2>
        <table><thead><tr><th scope="col">Item</th><th scope="col">Asked</th><th scope="col">Placed</th></tr></thead><tbody>{plan.lines.map(l => <tr key={l.what}><th scope="row">{l.what}</th><td>{l.asked}</td><td>{l.got}{l.ok ? '' : ' (short)'}</td></tr>)}</tbody></table>
        {plan.notes.map(n => <p key={n}>{n}</p>)}
        <p>Furniture: <b>{inr(plan.total)}</b> before GST</p>
        <button className="btn primary" onClick={() => open(plan)}>Open it in 3D</button>
      </>}
      {rows.length > 0 && <>
        <h2>{right} of {rows.length} read fully right{busy ? `, ${BRIEFS.length - rows.length} to go` : ''}</h2>
        {!busy && <button className="btn" onClick={() => void navigator.clipboard.writeText(report()).then(() => useStore.getState().say('Results copied'), () => useStore.getState().say('Could not copy. Select the text below instead.'))}>Copy the results</button>}
        <table><tbody>{rows.map(r => <tr key={r.id}><th scope="row">{r.id}</th><td>{r.text}</td><td>{r.error ? `Failed: ${r.error}` : r.wrong.length ? r.wrong.join('; ') : 'Right'}</td></tr>)}</tbody></table>
        {!busy && <details><summary>Results as text</summary><pre>{report()}</pre></details>}
      </>}
      <p><button className="link" onClick={close}>Back to the planner</button></p>
    </main>
  );
}
