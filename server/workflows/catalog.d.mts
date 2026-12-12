export type Kind =
  | 'resize'
  | 'square'
  | 'background'
  | 'rotate'
  | 'grayscale'
  | 'enhance'
  | 'remove'
  | 'colorize'
  | 'prompt'
  | 'ocr'
  | 'vector';
export const nodes: Record<Kind, { choices: Record<string, string>; image?: boolean; vision?: boolean }>;
export const formats: string[];
export const templates: { steps: Kind[]; values?: string[]; format: string }[];
export function problem(flow: unknown): string | null;
