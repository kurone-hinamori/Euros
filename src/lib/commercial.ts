import type { Character, Commercial, ImageFiles, Revision, Settings } from "../types";
import type { Graph } from "./comfy";
import { listCharacters, loadCharacter, saveCharacter } from "./storage";

// 作った画像を販売に使えるかの判定。使ったモデルのライセンスだけを見た目安で、ComfyUI に送ったワークフローから決める。
// Notos は、画像ごとに保存した印(commercial)だけを見る。形は docs/character-format.md に書く。

/** 判定の決まりの版。APPROVED や条件を変えたら上げる */
export const COMMERCIAL_RULE = 2;

/** 「販売用に作る」で使うファイル(MOSS-Image の通常の版) */
export const COMMERCIAL_FILES: Required<ImageFiles> = {
  unet: "moss_image_sft_int8_convrot.safetensors",
  clip: "qwen3.5_9b_w4a8_gptq.safetensors",
  vae: "flux2-vae_small.safetensors",
};

/**
 * 販売に使えると確かめたファイル。名前がすべて同じものだけを認める。
 * MOSS-Image の3つは Comfy-Org/MOSS-Image の配布物(Apache-2.0)、拡大は Real-ESRGAN(BSD-3-Clause)。2026-12-27 に確かめた。
 * 入れないもの:ターボ(ライセンスの記載がない)、Edit LoRA(重みのライセンスが不明)、MiniMax-H3-Image(配れない国がある)
 */
export const APPROVED: readonly string[] = [...Object.values(COMMERCIAL_FILES), "RealESRGAN_x4plus_anime_6B.safetensors"];

const fileName = (path: string) => path.split(/[\\/]/).pop()!;
export const isApproved = (path: string) => APPROVED.includes(fileName(path));

const MODEL_FILE = /\.(?:safetensors|sft|pth|pt|ckpt|gguf|bin)$/i;

const inputsOf = (g: Graph) => Object.values(g).flatMap((n) => Object.values(n.inputs ?? {}).map((v) => ({ type: n.class_type, v })));

/** ワークフローが読み込むモデルのファイル(拡散モデル・テキストエンコーダー・VAE・LoRA・拡大) */
export const workflowModels = (g: Graph): string[] => [...new Set(inputsOf(g).flatMap(({ v }) => (typeof v === "string" && MODEL_FILE.test(v.trim()) ? [fileName(v.trim())] : [])))];

/** ワークフローが読み込む画像。アプリが描いたシートの下絵(frame-)は数えない */
const workflowImages = (g: Graph): string[] => inputsOf(g).flatMap(({ type, v }) => (type === "LoadImage" && typeof v === "string" && !fileName(v).startsWith("frame-") ? [v] : []));

const isGraph = (w: unknown): w is Graph => !!w && typeof w === "object" && Object.values(w).some((n) => !!n && typeof n === "object" && "class_type" in n);

const mark = (reasons: string[], models: string[]): Commercial => ({ ok: !reasons.length, reasons, models, rule: COMMERCIAL_RULE, checkedAt: new Date().toISOString() });

function modelReasons(workflow: unknown): { reasons: string[]; models: string[] } {
  const models = isGraph(workflow) ? workflowModels(workflow) : [];
  if (!models.length) return { reasons: ["使ったモデルの記録がありません"], models };
  const bad = models.filter((m) => !isApproved(m));
  return { reasons: bad.length ? [`販売に使えると確かめていないモデルを使っています:${bad.join("、")}`] : [], models };
}

const REFERENCED = "参照画像を使っています";

/** 作った1枚の判定(衣装・装備品・背景・作品) */
export function judgeWorkflow(workflow: unknown): Commercial {
  const { reasons, models } = modelReasons(workflow);
  if (isGraph(workflow) && workflowImages(workflow).length) reasons.push(REFERENCED);
  return mark(reasons, models);
}

/** 作品の画像の一部を描き直した1枚の判定。元の画像も、販売に使えるものでなければならない */
export function judgeEdited(workflow: unknown, parent: Commercial | undefined): Commercial {
  const { reasons, models } = modelReasons(workflow);
  if (!parent?.ok) reasons.push("元にした画像が販売に使えません");
  return mark(reasons, [...new Set([...(parent?.models ?? []), ...models])]);
}

export type Judged = Pick<Revision, "workflow" | "references" | "method" | "parentId" | "imported">;

/** シートの版の判定。前の版の画像を元に描いた版(参照・範囲の描き直し)は、元の版もたどる */
export function judgeRevision(r: Judged, revisions: Revision[], seen: string[] = []): Commercial {
  // ファイルの中身は書き換えられるので、モデルの記録があっても認めない
  if (r.imported) return mark([".euros から読み込んだシートです(作り方を Euros で確かめられません)"], []);
  const { reasons, models } = modelReasons(r.workflow);
  if (r.references.some((x) => !x.startsWith("sheet:"))) reasons.push(REFERENCED);
  const from = r.references.filter((x) => x.startsWith("sheet:")).map((x) => x.slice(6));
  if (r.method === "redraw" || (r.method === "reference" && !from.length)) from.push(r.parentId ?? "");
  for (const id of new Set(from)) {
    const parent = seen.includes(id) ? undefined : revisions.find((x) => x.id === id);
    if (!parent) reasons.push("元にした版が見つかりません");
    else if (!judgeRevision(parent, revisions, [...seen, id]).ok) reasons.push(`元にした版 ${revisions.indexOf(parent) + 1} が販売に使えません`);
  }
  // 記録にない画像を読み込んでいれば、使えないことにする
  if (!from.length && !reasons.includes(REFERENCED) && isGraph(r.workflow) && workflowImages(r.workflow).length) reasons.push(REFERENCED);
  return mark(reasons, models);
}

const same = (a: Commercial | undefined, b: Commercial) => !!a && a.ok === b.ok && a.rule === b.rule && a.reasons.join("\n") === b.reasons.join("\n") && a.models.join("\n") === b.models.join("\n");

/** シートの版すべてに印を付ける。変わらなければ同じキャラクターを返す */
export function markRevisions(ch: Character): Character {
  let changed = false;
  const revisions = ch.revisions.map((r) => {
    if (!r.image) return r;
    const m = judgeRevision(r, ch.revisions);
    if (same(r.commercial, m)) return r;
    changed = true;
    return { ...r, commercial: m };
  });
  return changed ? { ...ch, revisions } : ch;
}

/** 保存してあるキャラクターすべてのシートに印を付ける(画像と更新日時は変えない) */
export async function markLibrary(onProgress: (done: number, total: number) => void): Promise<{ characters: number; sheets: number; ok: number; failed: string[] }> {
  const list = await listCharacters();
  const out = { characters: 0, sheets: 0, ok: 0, failed: [] as string[] };
  for (const [i, c] of list.entries()) {
    try {
      const ch = await loadCharacter(c.id);
      const next = markRevisions(ch);
      if (next !== ch) await saveCharacter(next);
      const marks = next.revisions.flatMap((r) => (r.commercial ? [r.commercial] : []));
      out.characters++;
      out.sheets += marks.length;
      out.ok += marks.filter((m) => m.ok).length;
    } catch {
      out.failed.push(c.name || c.id);
    }
    onProgress(i + 1, list.length);
  }
  return out;
}

// ---------------------------------------------------------------- 登録する画像の出どころ

/** アプリで作った画像の判定。登録するときに、画像のバイト列から引く(記録のない画像は、読み込んだファイルとして扱う) */
const made = new WeakMap<Uint8Array, Commercial>();
export const rememberMark = (bytes: Uint8Array, m: Commercial) => void made.set(bytes, m);
export const markOfImage = (bytes: Uint8Array): Commercial => made.get(bytes) ?? mark(["読み込んだ画像です(権利が Euros では分かりません)"], []);

// ---------------------------------------------------------------- 「販売用に作る」

/** 「販売用に作る」のときの設定。MOSS-Image の通常の版に固定し、ターボ用のステップ数などは使わない */
export const commercialSettings = (s: Settings): Settings => ({
  ...s,
  imageEngine: "moss",
  imageFiles: { ...s.imageFiles, moss: { ...COMMERCIAL_FILES } },
  sampling: { ...s.sampling, moss: undefined },
  commercialOnly: true,
});
