export type Kind =
  | 'resize'
  | 'fit'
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
export const templates: { extra?: string; shop?: Shop; steps: Kind[]; values?: string[]; format: string }[];
import type { Workflow, WorkflowStep } from '../../src/types';
export function allSteps(flow: Workflow): WorkflowStep[];
export function pathFor(flow: Workflow, branch?: number): Pick<Workflow, 'steps' | 'format'>;
export function variables(flow: Workflow): string[];
export function substitute(steps: WorkflowStep[], row: Record<string, string>): WorkflowStep[];
export function rowProblem(flow: Workflow, row: Record<string, string>): string | null;
export function problem(flow: unknown): string | null;
