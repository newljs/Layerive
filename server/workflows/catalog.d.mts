export type Kind =
  | 'resize'
  | 'square'
  | 'background'
  | 'rotate'
  | 'grayscale'
  | 'poster'
  | 'outfit'
  | 'product'
  | 'enhance'
  | 'remove'
  | 'colorize'
  | 'prompt'
  | 'ocr'
  | 'vector';
export const nodes: Record<Kind, { choices: Record<string, string>; image?: boolean; vision?: boolean }>;
export const formats: string[];
export const posterThemes: Record<string, { base: string; ink: string; accent: string }>;
export type Shop = 'white' | 'poster' | 'outfit' | 'cutout' | 'studio' | 'scene';
export const templates: { shop?: Shop; steps: Kind[]; values?: string[]; format: string }[];
export function problem(flow: unknown): string | null;
