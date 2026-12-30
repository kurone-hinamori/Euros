import { beforeAll, describe, expect, it, vi } from "vitest";
import type { Appearance, BodyShape, Revision } from "../types";
import { APPEARANCE_KEYS } from "../types";

// 読み込むときに window を見るモジュールがあるので、PC のアプリのつもりで用意する
vi.hoisted(() => vi.stubGlobal("window", { __TAURI_INTERNALS__: {} }));

let sheet: typeof import("./sheet");
let engines: typeof import("./comfy/engines").ENGINES;
beforeAll(async () => {
  sheet = await import("./sheet");
  engines = (await import("./comfy/engines")).ENGINES;
});

const look = (o: Partial<Record<keyof Appearance, string>>): Appearance => Object.fromEntries(APPEARANCE_KEYS.map((k) => [k, { ja: o[k] ?? "", en: o[k] ?? "" }])) as Appearance;
const ball = look({ hair: "none", face: "an LCD screen", body: "A perfect sphere", outfit: "None." });

type Item = { label: string; caption: string; bbox: number[] };
const draw = (notHuman: boolean, body?: BodyShape, frame = true) => {
  const moss = engines.moss;
  const prompt = sheet.sheetPrompt({ frame, style: sheet.STYLE_PRESETS[0].en, appearance: ball, sheet: { ...sheet.DEFAULT_SHEET, notHuman }, references: [], text: ["名前：玉"], body }, moss);
  const { summary, items } = JSON.parse(prompt) as { summary: { caption: string }; items: Item[] };
  const views = items.filter((x) => x.label === "character").slice(1, 4);
  return { prompt, caption: summary.caption, views, sizes: views.map(({ bbox: [y0, x0, y1, x1] }) => [x1 - x0, y1 - y0]) };
};
const HUMAN_WORDS = /head-and-shoulders|standing|full[- ]body|glossy hair|Hair:|Outfit:/i;

describe("人ではないキャラクターのシート", () => {
  it.each([true, false])("人の体を思わせる言葉を書かない(下絵 %s)", (frame) => {
    expect(draw(true, { form: "sphere", size: {} }, frame).prompt).not.toMatch(HUMAN_WORDS);
  });
  it("球の三面図の枠は正方形", () => {
    for (const [w, h] of draw(true, { form: "sphere", size: { diameter: 0.18 } }).sizes) expect(Math.abs(w / h - 1)).toBeLessThan(0.05);
  });
  it("四足は側面が横長で、三面の高さはそろう", () => {
    const [front, side, back] = draw(true, { form: "quadruped", size: { length: 2, height: 1 } }).sizes;
    expect(side[0] / side[1]).toBeCloseTo(2, 0);
    expect(front[0]).toBeLessThan(side[0]);
    expect([front[1], back[1]]).toEqual([side[1], side[1]]);
  });
  it("二足と、形が決まっていないときは縦長のまま", () => {
    for (const body of [undefined, { form: "biped_monster", size: { width: 3, height: 1 } } as BodyShape]) for (const [w, h] of draw(true, body).sizes) expect(h).toBeGreaterThan(w * 1.5);
  });
  it("範囲の区画は、小さくした枠ではなくマスの全体になる", () => {
    const region = (body?: BodyShape) => sheet.sheetRegions({ layout: 2, engine: "moss", method: "fresh", prompt: draw(true, body).prompt } as Revision, []).find((r) => r.label === "正面")!.box;
    const [tall, round] = [region(), region({ form: "sphere", size: {} })];
    tall.forEach((v, i) => i % 2 === 0 && expect(Math.abs(v - round[i])).toBeLessThan(12));
  });
});

describe("下絵の描ける範囲", () => {
  const boxes = (notHuman: boolean, body?: BodyShape) => sheet.sheetFrame({ ...sheet.DEFAULT_SHEET, notHuman }, [], body).boxes;
  it("球は三面図の上下の余りに描かせず、ほかの枠は変えない", () => {
    const [all, round] = [boxes(true), boxes(true, { form: "sphere", size: {} })];
    round.forEach((b, i) => (i >= 1 && i <= 3 ? expect(b[2] - b[0]).toBeLessThan((all[i][2] - all[i][0]) / 2) : expect(b).toEqual(all[i])));
  });
  it("人は、形を渡しても変わらない", () => expect(boxes(false, { form: "sphere", size: {} })).toEqual(boxes(false)));
});

describe("人のシート", () => {
  it("形を渡しても、文と枠は変わらない", () => {
    const plain = draw(false);
    expect(draw(false, { form: "sphere", size: {} }).prompt).toBe(plain.prompt);
    expect(plain.caption).toContain("exactly three full-body standing figures");
    expect(plain.caption).toContain("large head-and-shoulders portrait");
  });
});
