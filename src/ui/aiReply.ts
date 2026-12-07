import type { Style } from '../catalog/styles.ts';

/** what `api/chat-reply` answers: a few sentences and the look it suggests (one of those offered) */
export interface AiReply { reply: string; look: string | null }

// one answer per question for the whole visit: the chat on the start screen and in the studio share it
const asked = new Map<string, Promise<AiReply | null>>();

/**
 * A personal reply for the team chat, written by AI from the industry, the reason for the move and the
 * visitor's website (the server reads its home page). Nothing else is sent: no name, phone or email.
 * Null when it is off, slow (over 12 s) or fails; the chat then keeps its scripted text.
 */
export function aiReply(q: { industry: string; motive?: string; website: string; looks: Style[] }): Promise<AiReply | null> {
  const body = { industry: q.industry, motive: q.motive, website: q.website, looks: q.looks.map(s => ({ id: s.id, name: s.name, blurb: s.blurb })) };
  const key = JSON.stringify(body);
  let p = asked.get(key);
  if (!p) {
    p = fetch('/api/chat-reply', { method: 'POST', headers: { 'content-type': 'application/json' }, body: key, signal: AbortSignal.timeout(12_000) })
      .then(r => (r.ok ? r.json() : null))
      .then((d: { reply?: unknown; look?: unknown } | null) => (d && typeof d.reply === 'string' && d.reply.trim() ? { reply: d.reply.trim().slice(0, 420), look: typeof d.look === 'string' ? d.look : null } : null))
      .catch(() => null);
    asked.set(key, p);
    // a failed question may be asked again later in the visit
    p.then(r => { if (!r) asked.delete(key); });
  }
  return p;
}
