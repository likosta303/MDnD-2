export const BUCKET = 'mdnd2-maps';
export const MAX_BYTES = 20 * 1024 * 1024;
export const MAX_DIMENSION = 8192;
export const MAX_PIXELS = 40_000_000;
export const BASE_CELL = 80;
export type MapConfig = { path: string; width: number; height: number; scale: number; rotation: number };
export type GridConfig = { enabled: boolean; scale: number; offsetX: number; offsetY: number; color: 'black' | 'white'; opacity: number };
export type TableSnapshot = { sessionId: string; revision: number; map: MapConfig | null; grid: GridConfig };
export type Point = { x: number; y: number };
export type Camera = Point & { zoom: number };
export const initialCamera: Camera = { x: 0, y: 0, zoom: 1 };
export const defaultGrid: GridConfig = { enabled: true, scale: 100, offsetX: 0, offsetY: 0, color: 'black', opacity: 75 };
export const clamp = (n: number, min: number, max: number) => Math.max(min, Math.min(max, n));
function object(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {};
}
function n(value: unknown, fallback: number, min: number, max: number) {
  return typeof value === 'number' && Number.isFinite(value) ? clamp(Math.round(value), min, max) : fallback;
}
export function readSnapshot(sessionId: string, state: unknown, revision: unknown): TableSnapshot {
  const raw = object(state);
  const m = object(raw.map);
  const g = object(raw.grid);
  const width = n(m.width, 0, 1, MAX_DIMENSION), height = n(m.height, 0, 1, MAX_DIMENSION);
  const path = typeof m.path === 'string' ? m.path : '';
  const valid = path.startsWith(sessionId + '/') && /^[a-f0-9-]{36}\.(png|jpg|webp)$/.test(path.slice(sessionId.length+1)) && width > 0 && height > 0 && width * height <= MAX_PIXELS;
  return {
    sessionId, revision: n(revision, 0, 0, Number.MAX_SAFE_INTEGER),
    map: valid ? { path, width, height, scale: n(m.scale, 100, 10, 400), rotation: n(m.rotation, 0, 0, 359) } : null,
    grid: { enabled: typeof g.enabled === 'boolean' ? g.enabled : defaultGrid.enabled, scale: n(g.scale, 100, 10, 400), offsetX: n(g.offsetX, 0, 0, 99), offsetY: n(g.offsetY, 0, 0, 99), color: g.color === 'white' ? 'white' : 'black', opacity: n(g.opacity, 75, 10, 100) }
  };
}
export function anchoredZoom(camera: Camera, oldPoint: Point, newPoint: Point, zoom: number, width: number, height: number): Camera {
  const z = clamp(zoom, 0.01, 8);
  return { zoom: z, x: newPoint.x - width/2 - (oldPoint.x - width/2 - camera.x) * z / camera.zoom, y: newPoint.y - height/2 - (oldPoint.y - height/2 - camera.y) * z / camera.zoom };
}
export function fitCamera(width: number, height: number, map: MapConfig | null): Camera {
  if (!map || width <= 0 || height <= 0) return initialCamera;
  const angle = map.rotation * Math.PI / 180;
  const w = map.width * map.scale / 100, h = map.height * map.scale / 100;
  const rw = Math.abs(Math.cos(angle)) * w + Math.abs(Math.sin(angle)) * h;
  const rh = Math.abs(Math.sin(angle)) * w + Math.abs(Math.cos(angle)) * h;
  return { x: 0, y: 0, zoom: clamp(Math.min(width * .86 / rw, height * .76 / rh), .01, 8) };
}
