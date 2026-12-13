import type { ProjectImage, Version } from '../src/types';
export type Rect = [number, number, number, number];
export type Alignment = { scale: number; dx: number; dy: number };
export type Stroke = Alignment & {
  id: string;
  radius: number;
  opacity: number;
  hardness: number;
  points: number[];
  rect?: Rect;
  outside?: boolean;
};
export function placement(
  width: number,
  height: number,
  source: { width: number; height: number },
  fit: Alignment,
): { w: number; h: number; x: number; y: number };
export function bounds(width: number, height: number, rect: Rect): Rect;
export function paint(base: ImageData, source: ImageData, stroke: Stroke): boolean;
export function difference(
  base: ImageData,
  source: ImageData,
  alignment: Alignment,
  threshold: number,
  rect?: Rect,
): { heat: Uint8ClampedArray<ArrayBuffer>; total: number; inside: number; area: number; pixels: number };
export function similarity(a: Uint8ClampedArray, b: Uint8ClampedArray): number;
export function lineage(image: ProjectImage, versions: Version[]): ProjectImage[];
