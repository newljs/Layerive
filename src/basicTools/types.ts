export type Box = { left: number; top: number; width: number; height: number };
export type LayerBounds = Partial<Record<'text' | 'logo', Box>>;
export type Mask = Box & { mode: 'pixel' | 'cover'; block: number };
export type Position = { size: number; opacity: number; x: number; y: number; tile: boolean };
export type Caption = Position & { value: string; color: string; bold: boolean };
export type Logo = Position & { id: string };
export type BasicOptions = {
  crop: Box;
  masks: Mask[];
  width: number;
  height: number;
  angle: number;
  flipX: boolean;
  flipY: boolean;
  brightness: number;
  contrast: number;
  saturation: number;
  bg: 'none' | 'alpha' | 'edge';
  color: string;
  tolerance: number;
  text: Caption | null;
  logo: Logo | null;
  format: 'png' | 'jpeg' | 'webp';
  quality: number;
  kb: number;
};
export function defaults(width: number, height: number): BasicOptions {
  return {
    crop: { left: 0, top: 0, width, height },
    masks: [],
    width,
    height,
    angle: 0,
    flipX: false,
    flipY: false,
    brightness: 100,
    contrast: 100,
    saturation: 100,
    bg: 'none',
    color: '#ffffff',
    tolerance: 24,
    text: null,
    logo: null,
    format: 'png',
    quality: 90,
    kb: 0,
  };
}
