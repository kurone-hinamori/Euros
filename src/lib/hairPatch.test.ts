import { expect, it, vi } from "vitest";

// 読み込むときに window を見るモジュールがあるので、PC のアプリのつもりで用意する
vi.hoisted(() => vi.stubGlobal("window", { __TAURI_INTERNALS__: {} }));

import { comfyWorkflow } from "./comfy";
import { COMMERCIAL_FILES, judgeEdited } from "./commercial";
import { PATCH_SIZE, type Patch, type Rgb, cloneShifts, colorName, hairColor, hairPrompt, patchOf, patchTooBig } from "./hairPatch";

/** 一色で塗った絵に、四角([上, 左, 下, 右])を重ねる */
function picture(size: number, base: Rgb, ...rects: [Patch["box"], Rgb][]) {
  const data = new Uint8ClampedArray(size * size * 4);
  for (let y = 0; y < size; y++)
    for (let x = 0; x < size; x++) {
      const c = rects.filter(([b]) => y >= b[0] && x >= b[1] && y < b[2] && x < b[3]).at(-1)?.[1] ?? base;
      data.set([...c, 255], (y * size + x) * 4);
    }
  return data;
}

it("画像の端で囲んでも、切り抜く所は画像の中に収まる", () => {
  for (const box of [[0, 0, 60, 20], [940, 980, 1000, 1000], [480, 490, 540, 510]] as Patch["box"][]) {
    const p = patchOf(box, 1536, 1024);
    expect(p.x).toBeGreaterThanOrEqual(0);
    expect(p.y).toBeGreaterThanOrEqual(0);
    expect(p.x + p.side).toBeLessThanOrEqual(1536);
    expect(p.y + p.side).toBeLessThanOrEqual(1024);
    expect(p.box[0]).toBeLessThan(p.box[2]);
    expect(p.box[1]).toBeLessThan(p.box[3]);
    expect(Math.max(...p.box)).toBeLessThanOrEqual(PATCH_SIZE);
  }
});

it("大きすぎる範囲は断る", () => {
  expect(patchTooBig([300, 500, 420, 530], 1536, 1024)).toBe(false);
  expect(patchTooBig([100, 100, 900, 900], 1536, 1024)).toBe(true);
});

const HAIR: Rgb = [230, 190, 90];
const SKIN: Rgb = [250, 215, 200];
const EAR: Patch["box"] = [50, 60, 80, 74];

it("耳のまわりの髪の色を拾い、髪の所だけから写す", () => {
  // 左は顔、中は髪(耳がある)、右は背景
  const data = picture(128, HAIR, [[0, 0, 128, 40], SKIN], [EAR, SKIN], [[0, 110, 128, 128], [40, 90, 200]]);
  const color = hairColor(data, 128, EAR);
  expect(color).toEqual(HAIR);
  expect(colorName(color)).toBe("blond");
  const shifts = cloneShifts(data, 128, EAR, color);
  expect(shifts.length).toBeGreaterThan(0);
  for (const [dx, dy] of shifts) {
    expect(EAR[1] + dx).toBeGreaterThanOrEqual(36);
    expect(EAR[3] + dx).toBeLessThanOrEqual(114);
    expect(Math.abs(dx) >= 14 || Math.abs(dy) >= 30).toBe(true);
  }
});

it("写せる髪がなければ、写す所を返さない", () => {
  const data = picture(128, SKIN, [[40, 54, 90, 80], HAIR], [EAR, SKIN]);
  expect(cloneShifts(data, 128, EAR, HAIR)).toEqual([]);
});

it("色の名前", () => {
  const names: [Rgb, string][] = [[[250, 250, 252], "white"], [[190, 180, 182], "silver gray"], [[45, 38, 40], "black"], [[120, 65, 45], "brown"], [[60, 90, 190], "blue"]];
  for (const [c, name] of names) expect(colorName(c)).toBe(name);
});

it("描く指示では耳に触れない", () => {
  expect(hairPrompt(HAIR, [300, 400, 700, 600], "anime illustration")).not.toMatch(/\bears?\b/i);
});

it("描き直す強さは、指定したときだけ変わる", () => {
  const draw = (denoise?: number) =>
    comfyWorkflow({ engine: "moss", ...COMMERCIAL_FILES }, { prompt: "p", width: 1024, height: 1024, seed: 1, references: [], redraw: { name: "a.png", boxes: [[0, 0, 500, 500]], denoise } }).sampler.inputs.denoise;
  expect(draw(0.5)).toBe(0.5);
  expect(draw()).toBe(1);
});

it("直した画像は、元の画像も販売に使えるときだけ、販売に使える", () => {
  const graph = comfyWorkflow({ engine: "moss", ...COMMERCIAL_FILES }, { prompt: "p", width: 1024, height: 1024, seed: 1, references: [], redraw: { name: "a.png", boxes: [[0, 0, 500, 500]] } });
  const parent = { ok: true, reasons: [], models: Object.values(COMMERCIAL_FILES), rule: 2, checkedAt: "" };
  expect(judgeEdited(graph, parent).ok).toBe(true);
  expect(judgeEdited(graph, { ...parent, ok: false }).ok).toBe(false);
  expect(judgeEdited(graph, undefined).ok).toBe(false);
  const turbo = comfyWorkflow({ engine: "moss", ...COMMERCIAL_FILES, unet: "other.safetensors" }, { prompt: "p", width: 1024, height: 1024, seed: 1, references: [] });
  expect(judgeEdited(turbo, parent).ok).toBe(false);
});
