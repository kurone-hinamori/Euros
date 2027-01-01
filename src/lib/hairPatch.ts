import type { Box1000 } from "../types";
import type { ImageRequest } from "./comfy";

// 「髪で隠す」。選んだ所(獣人に出た人間の耳など)を、髪として描き直す。
// 言葉だけでは人間の耳を消せなかった。髪の色で塗りつぶして強く描かせても、顔が見えているので耳を描き戻した。
// そこで、近くの髪の模様を写して耳を隠してから、まわりを拡大して、なじむように弱く描き直す。

/** 切り抜いて描く大きさ(px) */
export const PATCH_SIZE = 1024;
/** 描き直す強さ。強いほど耳が戻りやすく、弱いほど写した模様のままになる */
const DENOISE = 0.5;
/** 写した髪の境目もなじむよう、囲んだ範囲より広く描き直す幅(px) */
const BLEND = 28;
/** 囲んだ範囲の長い方の何倍を切り抜くか(まわりの髪の流れを見せる) */
const CONTEXT = 3.2;
const MIN_CROP = 160;
/** 写す所を探すときの大きさ(px) */
const SEARCH_SIZE = 256;
/** 囲める大きさの上限(画像の短い方に対する割合)。髪の少しの部分だけを直すため */
const MAX_BOX = 0.4;

export interface Patch {
  /** 切り抜く正方形(元の画像の px) */
  x: number;
  y: number;
  side: number;
  /** 切り抜いた絵の中の、描き直す範囲(PATCH_SIZE の px。[上, 左, 下, 右]) */
  box: [number, number, number, number];
}

const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));

/** 囲んだ範囲が大きすぎないか */
export const patchTooBig = ([y0, x0, y1, x1]: Box1000, w: number, h: number) => Math.max(((x1 - x0) * w) / 1000, ((y1 - y0) * h) / 1000) > Math.min(w, h) * MAX_BOX;

/** 囲んだ範囲から、切り抜く所を決める(画像の端では、はみ出さないようにずらす) */
export function patchOf(box: Box1000, w: number, h: number): Patch {
  const [y0, x0, y1, x1] = box.map((v, i) => (v * (i % 2 ? w : h)) / 1000);
  const side = Math.round(clamp(Math.max(x1 - x0, y1 - y0) * CONTEXT, Math.min(MIN_CROP, w, h), Math.min(w, h)));
  const x = Math.round(clamp((x0 + x1) / 2 - side / 2, 0, w - side));
  const y = Math.round(clamp((y0 + y1) / 2 - side / 2, 0, h - side));
  const k = PATCH_SIZE / side;
  const at = (v: number, from: number) => clamp(Math.round((v - from) * k), 0, PATCH_SIZE);
  return { x, y, side, box: [at(y0, y), at(x0, x), at(y1, y), at(x1, x)] };
}

export type Rgb = [number, number, number];

/** 範囲のまわり(左右と上)で、いちばん多い色。髪の色とみなす */
export function hairColor(data: Uint8ClampedArray, size: number, [y0, x0, y1, x1]: Patch["box"]): Rgb {
  const pad = Math.round(size * 0.07);
  const bins = new Map<number, [number, number, number, number]>();
  for (let y = Math.max(0, y0 - pad); y < y1; y += 2) {
    for (let x = Math.max(0, x0 - pad); x < Math.min(size, x1 + pad); x += 2) {
      // 囲んだ中には、消したい耳がある
      if (y >= y0 && x >= x0 && x < x1) continue;
      const i = (y * size + x) * 4;
      const key = ((data[i] >> 5) << 6) | ((data[i + 1] >> 5) << 3) | (data[i + 2] >> 5);
      const b = bins.get(key) ?? [0, 0, 0, 0];
      b[0]++;
      for (let c = 0; c < 3; c++) b[c + 1] += data[i + c];
      bins.set(key, b);
    }
  }
  const [n, r, g, b] = [...bins.values()].sort((a, c) => c[0] - a[0])[0] ?? [1, 128, 128, 128];
  return [Math.round(r / n), Math.round(g / n), Math.round(b / n)];
}

/** 髪の色との差がこれ以上なら、髪ではないとみなす(RGB の距離) */
const FAR = 90;
/** 写す所の、髪とみなせる割合がこれより小さければ使わない */
const MIN_HAIR = 0.8;

/**
 * 髪の模様を写す所(範囲からのずれ [横, 縦])を、よい順に返す。範囲と重ならず、ほとんどが髪で、
 * 範囲の縁の髪と、模様の続きが合う所を探す
 */
export function cloneShifts(data: Uint8ClampedArray, size: number, [y0, x0, y1, x1]: Patch["box"], color: Rgb, max = 3): [number, number][] {
  const far = new Float32Array(size * size);
  for (let i = 0; i < far.length; i++) {
    const j = i * 4;
    far[i] = Math.min(1, Math.hypot(data[j] - color[0], data[j + 1] - color[1], data[j + 2] - color[2]) / FAR);
  }
  // 縁のすぐ外の、髪の画素だけで、続きが合うかを見る
  const edge: number[] = [];
  const add = (x: number, y: number) => x >= 0 && y >= 0 && x < size && y < size && far[y * size + x] < 0.7 && edge.push(x, y);
  for (const d of [2, 4]) {
    for (let y = y0; y < y1; y++) add(x0 - d, y), add(x1 - 1 + d, y);
    for (let x = x0; x < x1; x++) add(x, y0 - d);
  }
  const found: { at: [number, number]; score: number }[] = [];
  const [w, h] = [x1 - x0, y1 - y0];
  for (let dy = -y0; dy <= size - y1; dy += 2) {
    for (let dx = -x0; dx <= size - x1; dx += 2) {
      if (Math.abs(dx) < w && Math.abs(dy) < h) continue;
      let sum = 0;
      let n = 0;
      let hair = 0;
      for (let y = y0 + dy; y < y1 + dy; y += 2) {
        for (let x = x0 + dx; x < x1 + dx; x += 2) {
          const v = far[y * size + x];
          sum += v;
          n++;
          if (v < 1) hair++;
        }
      }
      if (!n || hair / n < MIN_HAIR) continue;
      let diff = 0;
      let m = 0;
      for (let i = 0; i < edge.length; i += 2) {
        const [x, y] = [edge[i] + dx, edge[i + 1] + dy];
        if (x < 0 || y < 0 || x >= size || y >= size) continue;
        const [a, b] = [(edge[i + 1] * size + edge[i]) * 4, (y * size + x) * 4];
        diff += Math.min(1, Math.hypot(data[a] - data[b], data[a + 1] - data[b + 1], data[a + 2] - data[b + 2]) / FAR);
        m++;
      }
      if (m * 4 < edge.length) continue;
      found.push({ at: [dx, dy], score: sum / n + (m ? diff / m : 0) });
    }
  }
  found.sort((a, b) => a.score - b.score);
  const out: [number, number][] = [];
  // 似た所ばかりにならないよう、離れた所を選ぶ
  for (const { at } of found) {
    if (out.length >= max) break;
    if (out.every((o) => Math.abs(o[0] - at[0]) + Math.abs(o[1] - at[1]) > size / 16)) out.push(at);
  }
  return out;
}

/** 色の名前(プロンプト用) */
export function colorName([r, g, b]: Rgb): string {
  const [max, min] = [Math.max(r, g, b), Math.min(r, g, b)];
  const d = max - min;
  if (max < 60) return "black";
  if (d < 24 || d / max < 0.12) return max > 215 ? "white" : max > 140 ? "silver gray" : "dark gray";
  const hue = (max === r ? ((g - b) / d + 6) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4) * 60;
  if (hue < 8 || hue >= 345) return max < 130 ? "dark red" : d / max < 0.5 ? "pink" : "red";
  if (hue < 30) return max < 190 ? "brown" : d / max < 0.5 ? "light blond" : "orange";
  if (hue < 70) return max < 170 ? "brown" : "blond";
  const name = hue < 170 ? "green" : hue < 200 ? "light blue" : hue < 255 ? "blue" : hue < 290 ? "purple" : "pink";
  return max < 120 && name !== "pink" ? `dark ${name}` : name;
}

const NEGATIVE = "nsfw, worst quality, low quality, ear, human ear, skin, text, watermark";

/** 髪だけを描く指示。耳や人物の向きは書かない(書くと、耳が描かれやすい) */
export function hairPrompt(color: Rgb, [y0, x0, y1, x1]: Patch["box"], style: string): string {
  const hair = colorName(color);
  const half = PATCH_SIZE / 2;
  return JSON.stringify({
    summary: { caption: `${style.trim().replace(/[.,\s]+$/, "") || "Anime illustration"}. Close-up of long ${hair} hair flowing down, smooth continuous strands of ${hair} hair.` },
    items: [{ label: "object", caption: `Smooth strands of ${hair} hair flowing downward, continuous with the surrounding hair.`, bbox: [y0 - half, x0 - half, y1 - half, x1 - half] }],
    bbox_coord_space: "abs_centralized",
    bbox_format: "yxyx",
  });
}

const canvasOf = (w: number, h: number) => {
  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext("2d", { willReadFrequently: true })!;
  ctx.imageSmoothingQuality = "high";
  return { canvas, ctx };
};

const pngOf = (canvas: HTMLCanvasElement) =>
  new Promise<Uint8Array>((resolve, reject) =>
    canvas.toBlob((b) => (b ? void b.arrayBuffer().then((a) => resolve(new Uint8Array(a)), reject) : reject(new Error("画像を作れませんでした"))), "image/png"),
  );

const bitmap = (bytes: Uint8Array) => createImageBitmap(new Blob([bytes as BlobPart]));

async function nameOf(bytes: Uint8Array): Promise<string> {
  const d = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes as BufferSource));
  return `hair-${[...d.slice(0, 8)].map((v) => v.toString(16).padStart(2, "0")).join("")}.png`;
}

/** 写す髪の形。下の端は、まっすぐ切れて見えないよう毛先の形にする */
function lockPath(ctx: CanvasRenderingContext2D, [y0, x0, y1, x1]: Patch["box"]) {
  const [w, h] = [x1 - x0, y1 - y0];
  const at = (x: number, y: number): [number, number] => [x0 + w * x, y0 + h * y];
  ctx.beginPath();
  ctx.moveTo(...at(0, 0));
  ctx.lineTo(...at(1, 0));
  ctx.lineTo(...at(1, 0.8));
  ctx.quadraticCurveTo(...at(0.95, 0.92), ...at(0.8, 0.97));
  ctx.quadraticCurveTo(...at(0.78, 0.9), ...at(0.7, 0.85));
  ctx.quadraticCurveTo(...at(0.62, 0.98), ...at(0.42, 1.04));
  ctx.quadraticCurveTo(...at(0.44, 0.96), ...at(0.36, 0.9));
  ctx.quadraticCurveTo(...at(0.2, 0.98), ...at(0, 1));
  ctx.closePath();
}

/** 1か所を描き直す依頼と、できた絵を元の画像に重ねる処理。pick は、髪を写す所の選び方(何枚目か) */
export async function hairPatch(source: Uint8Array, box: Box1000, style: string, seed: number, pick = 0): Promise<{ request: ImageRequest; finish: (drawn: Uint8Array) => Promise<Uint8Array> }> {
  const src = await bitmap(source);
  const { canvas, ctx } = canvasOf(src.width, src.height);
  ctx.drawImage(src, 0, 0);
  src.close();
  const p = patchOf(box, canvas.width, canvas.height);
  const crop = canvasOf(PATCH_SIZE, PATCH_SIZE);
  crop.ctx.drawImage(canvas, p.x, p.y, p.side, p.side, 0, 0, PATCH_SIZE, PATCH_SIZE);
  const color = hairColor(crop.ctx.getImageData(0, 0, PATCH_SIZE, PATCH_SIZE).data, PATCH_SIZE, p.box);
  const [y0, x0, y1, x1] = p.box;
  // 耳を見せないよう、先に近くの髪を写す(写せる所がなければ、髪の色で塗る)。候補ごとに、写す所を変える
  const small = canvasOf(SEARCH_SIZE, SEARCH_SIZE);
  small.ctx.drawImage(crop.canvas, 0, 0, SEARCH_SIZE, SEARCH_SIZE);
  const scale = PATCH_SIZE / SEARCH_SIZE;
  const shifts = cloneShifts(small.ctx.getImageData(0, 0, SEARCH_SIZE, SEARCH_SIZE).data, SEARCH_SIZE, p.box.map((v) => Math.round(v / scale)) as Patch["box"], color);
  const cover = canvasOf(PATCH_SIZE, PATCH_SIZE);
  cover.ctx.filter = "blur(3px)";
  cover.ctx.fillStyle = `rgb(${color.join(",")})`;
  lockPath(cover.ctx, p.box);
  cover.ctx.fill();
  cover.ctx.filter = "none";
  if (shifts.length) {
    const [dx, dy] = shifts[pick % shifts.length];
    cover.ctx.globalCompositeOperation = "source-in";
    cover.ctx.drawImage(crop.canvas, -dx * scale, -dy * scale);
  }
  crop.ctx.drawImage(cover.canvas, 0, 0);
  const bytes = await pngOf(crop.canvas);
  const at = (v: number) => (v * 1000) / PATCH_SIZE;
  const [top, left] = [Math.max(0, y0 - BLEND), Math.max(0, x0 - BLEND)];
  const [bottom, right] = [Math.min(PATCH_SIZE, y1 + BLEND), Math.min(PATCH_SIZE, x1 + BLEND)];
  return {
    request: {
      prompt: hairPrompt(color, p.box, style),
      negative: NEGATIVE,
      width: PATCH_SIZE,
      height: PATCH_SIZE,
      seed,
      redraw: { name: await nameOf(bytes), bytes, boxes: [[at(top), at(left), at(bottom), at(right)]], sharp: true, denoise: DENOISE },
    },
    finish: async (drawn) => {
      const img = await bitmap(drawn);
      const layer = canvasOf(PATCH_SIZE, PATCH_SIZE);
      // 範囲の境目だけをぼかして重ねる。範囲の外の画素は、元の画像のまま
      layer.ctx.filter = "blur(10px)";
      layer.ctx.fillRect(left, top, right - left, bottom - top);
      layer.ctx.filter = "none";
      layer.ctx.globalCompositeOperation = "source-in";
      layer.ctx.drawImage(img, 0, 0, PATCH_SIZE, PATCH_SIZE);
      img.close();
      ctx.drawImage(layer.canvas, 0, 0, PATCH_SIZE, PATCH_SIZE, p.x, p.y, p.side, p.side);
      return pngOf(canvas);
    },
  };
}
