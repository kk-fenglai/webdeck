"use client";
import { cookies } from "next/headers";
import { useEffect, useRef } from "react";

declare global {
  interface Window { __render?: (seconds: number) => void }
}

type Rect = readonly [x: number, y: number, w: number, h: number];

/** Hand tiles on the sheet, as fractions of its width and height. */
const SRC = {
  LA: [0, 0.06, 0.47, 0.4],
  RA: [0.53, 0.06, 0.47, 0.4],
  LB: [0, 0.55, 0.47, 0.4],
  RB: [0.53, 0.55, 0.47, 0.4],
} as const satisfies Record<string, Rect>;
type TileKey = keyof typeof SRC;

type Hand = { side: -1 | 1; phase: number; tileA: TileKey; tileB: TileKey; on: number; off: number };
/** Left hand first: a column's hand is its index here (see `render`). */
const HANDS: readonly Hand[] = [
  { side: -1, phase: 0, tileA: "LA", tileB: "LB", on: 6.2, off: 14.6 },
  { side: 1, phase: Math.PI, tileA: "RA", tileB: "RB", on: 2.4, off: 10.4 },
];
const POSES = ["tileA", "tileB"] as const;

type Layout = { hand: number; cy: number; quietX: number; quietY: number };
const LANDSCAPE: Layout = { hand: 0.53, cy: 0.54, quietX: 0.2, quietY: 0.385 };
const PORTRAIT: Layout = { hand: 0.66, cy: 0.66, quietX: 0.44, quietY: 0.33 };

/** Highest level first; the faintest level draws a pinpoint smaller than its threshold. */
const LEVELS = [
  { level: 1, radius: 1 },
  { level: 0.78, radius: 0.78 },
  { level: 0.52, radius: 0.52 },
  { level: 0.26, radius: 0.38 },
] as const;

const SHEET_URL = "/landing/hands.webp";
const HAND_ASPECT = (0.4 * 1520) / (0.47 * 2688);
const TILE_W = 420;
const LOOP = 20;
const DISSOLVE = 1.6;
const FRONT = 0.12;
const DOT = "#0d0d0d";
const TAU = Math.PI * 2;

type Grid = { W: number; H: number; portrait: boolean; step: number; rowStep: number; cols: number; rows: number; R: number; seed: Float32Array };
type Ctx = CanvasRenderingContext2D;
type Scene = { ctx: Ctx; tiles: Record<TileKey, HTMLCanvasElement>; fields: readonly [Ctx, Ctx]; grid: Grid; dpr: number };

const clamp = (x: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, x));
const smooth = (a: number, b: number, x: number) => { const k = clamp((x - a) / (b - a), 0, 1); return k * k * (3 - 2 * k); };
const mixAt = (t: number, on: number, off: number, dur: number) => smooth(on, on + dur, t) * (1 - smooth(off, off + dur, t));
const hash = (a: number, b: number) => { const s = Math.sin(a * 127.1 + b * 311.7) * 43758.5453; return s - Math.floor(s); };
const dotRadius = (v: number) => LEVELS.find((l) => v >= l.level - 0.13)?.radius ?? 0;

function makeGrid(W: number, H: number): Grid {
  const step = Math.max(5, W / 205);
  const rowStep = step * 2.05;
  const cols = Math.ceil(W / step), rows = Math.ceil(H / rowStep);
  const seed = new Float32Array(cols * rows);
  for (let j = 0; j < rows; j++) for (let i = 0; i < cols; i++) seed[j * cols + i] = 0.55 * hash(i, j) + 0.45 * hash(j * 3.1, 7.7);
  return { W, H, portrait: H > W, step, rowStep, cols, rows, R: step * 0.46, seed };
}

function drift(hand: Hand, a: number) {
  const p = hand.phase;
  return {
    reach: 0.035 * Math.sin(a + p) + 0.012 * Math.sin(2 * a + 1.3 + p),
    scale: 1 + 0.07 * Math.sin(a + 0.9 + p),
    rot: -hand.side * 0.045 * Math.sin(a + 2.1 + p),
  };
}

function sliceTiles(img: HTMLImageElement): Record<TileKey, HTMLCanvasElement> | null {
  const tile = ([x, y, w, h]: Rect) => {
    const c = document.createElement("canvas");
    c.width = TILE_W;
    c.height = Math.round((TILE_W * h * img.naturalHeight) / (w * img.naturalWidth));
    const cx = c.getContext("2d");
    if (!cx) return null;
    cx.imageSmoothingQuality = "high";
    cx.drawImage(img, x * img.naturalWidth, y * img.naturalHeight, w * img.naturalWidth, h * img.naturalHeight, 0, 0, c.width, c.height);
    return c;
  };
  const LA = tile(SRC.LA), RA = tile(SRC.RA), LB = tile(SRC.LB), RB = tile(SRC.RB);
  return LA && RA && LB && RB ? { LA, RA, LB, RB } : null;
}

function makeScene(canvas: HTMLCanvasElement, img: HTMLImageElement): Scene | null {
  const ctx = canvas.getContext("2d");
  const tiles = sliceTiles(img);
  const field = () => document.createElement("canvas").getContext("2d", { willReadFrequently: true });
  const fA = field(), fB = field();
  if (!ctx || !tiles || !fA || !fB) return null;
  const scene: Scene = { ctx, tiles, fields: [fA, fB], grid: makeGrid(0, 0), dpr: 1 };
  fit(scene);
  return scene;
}

function fit(s: Scene) {
  const canvas = s.ctx.canvas;
  const g = makeGrid(canvas.clientWidth, canvas.clientHeight);
  s.grid = g;
  s.dpr = Math.min(2, window.devicePixelRatio || 1);
  canvas.width = Math.round(g.W * s.dpr);
  canvas.height = Math.round(g.H * s.dpr);
  for (const f of s.fields) { f.canvas.width = g.cols; f.canvas.height = g.rows; }
}

/** Each field pixel is one dot: pose A hands go into the first field, pose B into the second. */
function paintFields(s: Scene, a: number, lay: Layout) {
  const { W, H, cols, rows } = s.grid;
  const hw = W * lay.hand, hh = hw * HAND_ASPECT, cy = H * lay.cy;
  POSES.forEach((pose, p) => {
    const f = s.fields[p];
    f.setTransform(1, 0, 0, 1, 0, 0);
    f.fillStyle = "#fff";
    f.fillRect(0, 0, cols, rows);
    for (const hand of HANDS) {
      const d = drift(hand, a);
      const right = (hand.side + 1) / 2;
      const inset = (d.reach - 0.045) * W;
      f.setTransform(cols / W, 0, 0, rows / H, 0, 0);
      f.translate(right * W, cy);
      f.rotate(d.rot);
      f.scale(d.scale, d.scale);
      f.translate(-right * W, -cy);
      f.drawImage(s.tiles[hand[pose]], right * (W - hw) - hand.side * inset, cy - hh / 2, hw, hh);
    }
  });
}

function render(s: Scene, seconds: number) {
  const g = s.grid;
  const { W, H, cols, rows, step, rowStep, R, seed } = g;
  if (!cols || !rows) return;
  const t = ((seconds % LOOP) + LOOP) % LOOP;
  const lay = g.portrait ? PORTRAIT : LANDSCAPE;
  paintFields(s, (TAU * t) / LOOP, lay);
  const lum = s.fields.map((f) => f.getImageData(0, 0, cols, rows).data);
  const mix = HANDS.map((h) => mixAt(t, h.on, h.off, DISSOLVE));
  const tick = Math.floor(t * 7);
  const { ctx } = s;
  ctx.setTransform(s.dpr, 0, 0, s.dpr, 0, 0);
  ctx.clearRect(0, 0, W, H);
  ctx.beginPath();
  for (let j = 0; j < rows; j++) {
    const shift = hash(j, tick) > 0.965 ? Math.round((hash(tick, j) - 0.5) * 8) : 0;
    const y = (j + 0.5) * rowStep;
    const ey = (y / H - lay.quietY) / 0.085;
    for (let i = 0; i < cols; i++) {
      const m = mix[i < cols / 2 ? 0 : 1];
      const sd = seed[j * cols + i];
      const src = j * cols + clamp(i - shift, 0, cols - 1);
      let v = clamp((1 - lum[sd < m ? 1 : 0][src * 4] / 255 - 0.16) / 0.42, 0, 1);
      if (v === 0) continue;
      const front = Math.abs(sd - m);
      if (m > 0.001 && m < 0.999 && front < FRONT) v *= (front / FRONT) * (hash(i + tick, j) <= 0.4 ? 0.3 : 1);
      v *= 0.86 + 0.14 * Math.sin(t * 3.2 + sd * 40);
      const cx = Math.abs((i + 0.5) / cols - 0.5);
      v *= smooth(0.035, 0.11, cx) * smooth(0.85, 1.25, Math.hypot(cx / lay.quietX, ey));
      const r = R * dotRadius(v);
      if (r === 0) continue;
      const x = (i + 0.5) * step;
      ctx.moveTo(x + r, y);
      ctx.arc(x, y, r, 0, TAU);
    }
  }
  ctx.fillStyle = DOT;
  ctx.fill();
}

/** Two hands drawn as a dot-matrix halftone that drifts and glitch-dissolves between two poses. */
export function DotHands({ className }: { className?: string }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const canvas = ref.current;
    if (!canvas) return;
    const still = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    let scene: Scene | null = null;
    let onScreen = false, raf = 0, t0 = 0, last = 0;

    const draw = (seconds: number) => { last = seconds; if (scene) render(scene, seconds); };
    const frame = (now: number) => { draw((now - t0) / 1000); raf = requestAnimationFrame(frame); };
    const sync = () => {
      const want = scene !== null && onScreen && !still;
      if (want && !raf) { t0 ||= performance.now(); raf = requestAnimationFrame(frame); }
      if (!want && raf) { cancelAnimationFrame(raf); raf = 0; }
    };

    const img = new Image();
    img.onload = () => { scene = makeScene(canvas, img); draw(0); sync(); };
    img.src = SHEET_URL;

    // Resizing clears the canvas after this frame's rAF has run, so repaint here or it flashes blank.
    const ro = new ResizeObserver(() => { if (scene) { fit(scene); draw(last); } });
    ro.observe(canvas);
    const io = new IntersectionObserver((entries) => { onScreen = entries[entries.length - 1]?.isIntersecting ?? false; sync(); });
    io.observe(canvas);
    window.__render = draw;

    return () => {
      img.onload = null;
      cancelAnimationFrame(raf);
      ro.disconnect();
      io.disconnect();
      if (window.__render === draw) delete window.__render;
    };
  }, []);
  return <canvas ref={ref} className={className} aria-hidden="true" />;
}

/** Deliberate build error, reverted in the next commit. */
export const buildProbe = () => cookies();
