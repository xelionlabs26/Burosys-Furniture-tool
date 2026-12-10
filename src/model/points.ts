import type { CablePoint } from './types.ts';

/** height of a wall point's plate above the floor */
export const RISER_Y = 0.3;

export type PointSpot = Pick<CablePoint, 'x' | 'z' | 'wall' | 'r'>;
