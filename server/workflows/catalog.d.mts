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
export const posterFonts: Record<'sans' | 'serif' | 'monospace', string>;
export type Shop = 'white' | 'poster' | 'outfit' | 'cutout' | 'studio' | 'scene';
export const templates: { extra?: string; shop?: Shop; steps: Kind[]; values?: string[]; format: string }[];
import type { PosterLayout, Workflow, WorkflowStep, WorkflowRun } from '../../src/types';
export function posterOrder(layout: PosterLayout): number[];
export function posterSize(width: number, height: number): boolean;
export function rebaseBranches(flow: Workflow, steps: WorkflowStep[]): Workflow['branches'];
export function trialSpec(flow: Workflow, skip: ReadonlySet<WorkflowStep>): Workflow;
export function blockedByMain(run: WorkflowRun, index: number): boolean;
export function allSteps(flow: Workflow): WorkflowStep[];
export function pathFor(flow: Workflow, branch?: number): Pick<Workflow, 'steps' | 'format'>;
export function variables(flow: Workflow): string[];
export function substitute(steps: WorkflowStep[], row: Record<string, string>): WorkflowStep[];
export function rowProblem(flow: Workflow, row: Record<string, string>): string | null;
export function problem(flow: unknown): string | null;
