declare module '@/anatomy/engine/atlas.js' {
  export function startAtlas(settings: Record<string, unknown>): Promise<{ destroy: () => void }>;
  export function subIn(...subs: string[]): (d: any) => boolean;
  export function notIn(...subs: string[]): (d: any) => boolean;
  export function areaIs(...areas: string[]): (d: any) => boolean;
  export function unitIn(units: string[], ...subs: string[]): (d: any) => boolean;
}

declare module '@/anatomy/engine/memory.js' {
  export const RETAIN: number;
  export const AGAIN: number;
  export const HARD: number;
  export const GOOD: number;
  export function recall(card: number[] | undefined, now?: number): number | null;
}

