/**
 * What kind of screen the planner is on. Used for wording ("tap" or "click") and for the phone layout.
 * Safe to import in node (tests): without a browser everything reads as a desktop.
 */
const media = (q: string) => typeof matchMedia === 'function' && matchMedia(q).matches;

/** the main pointer is a finger: phones and tablets */
export const TOUCH = media('(pointer: coarse)');
/** "tap" on a touch screen, "click" with a mouse */
export const tap = TOUCH ? 'tap' : 'click';
export const Tap = TOUCH ? 'Tap' : 'Click';

/**
 * The phone layout: the panel sits under the 3D view instead of beside it. Phones, tablets held upright
 * and narrow windows. This exact text is also in styles.css (a test checks they match).
 */
export const NARROW = '(max-width: 899px) and (orientation: portrait), (max-width: 599px)';
export const isNarrow = () => media(NARROW);

/**
 * The phone layout's bars (Nitish, 12 Dec): a slim bar at the top of the 3D view and, at the bottom, a sheet with
 * the tab bar under it, at most PHONE_SHEET px or that share of the screen. styles.css has the same numbers
 * (`--phone-top`, `--phone-sheet`; a test checks they match), so the office is fitted between them.
 */
export const PHONE_TOP = 56;
export const PHONE_SHEET = { px: 400, share: 0.46 };
export const phoneSheet = (h: number) => Math.round(Math.min(PHONE_SHEET.px, h * PHONE_SHEET.share));
