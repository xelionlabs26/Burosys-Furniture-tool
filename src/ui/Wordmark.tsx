const BASE = import.meta.env.BASE_URL;
export const WORDMARK_BLACK = `${BASE}brand/burosys-wordmark-black.png`;

/** The Burosys wordmark, as used on burosys.com. */
export function Wordmark({ small }: { small?: boolean }) {
  return <img className={'wordmark' + (small ? ' sm' : '')} src={WORDMARK_BLACK} alt="Burosys" width={1200} height={195} draggable={false} />;
}
