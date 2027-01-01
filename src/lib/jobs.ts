import type { ArtImage, Artwork, Box1000, Settings } from "../types";
import { SPREAD_GUTTER } from "../types";
import { type ComfyModels, type Graph, type ImageRequest, enhancePrompt, engineOf, generateImage, progressText } from "./comfy";
import { type ArtCatalog, artImage, artworkNegative, artworkPrompt, drawBlock, drawnTexts, enhancerInput, isSpread } from "./artwork";
import { randomSeed } from "./character";
import { commercialSettings, isApproved, judgeEdited, judgeWorkflow } from "./commercial";
import { hairPatch, patchTooBig } from "./hairPatch";
import { sameMachine, unloadModel } from "./ollama";
import { OVERFLOW, sheetOverflow } from "./sheetFit";
import { listArtworks, loadFile, saveArtwork, saveFile } from "./storage";

/**
 * 画像を作る作業。PC の画面でも、外出先のブラウザーから頼まれたときも、PC の画面がこれを行う
 * (ブラウザーを閉じても止まらない)。中身はすべて JSON にでき(画像は Uint8Array)、ブラウザーから送れる。
 */
export interface JobSpec {
  /** 画面で確かめたモデル(依頼の中身はモデルで変わるので、同じものを使う) */
  models: ComfyModels;
  /** 「販売用に作る」。ステップ数などを、PC の設定(ターボ用など)ではなく、MOSS-Image の既定値にする */
  commercial?: boolean;
  /** 1枚ずつ順に作る。meta は、できた画像と一緒に画面に返す(その画像を描いたプロンプトなど) */
  items: JobRequest[];
  /** 描く前に一度だけ、MOSS-Image のエンハンサーで説明を詳しくする */
  enhance?: { input: string; seed: number; status: string };
  /** 作品を描く。プロンプトはエンハンサーの結果から作り、できた画像はその場で作品に足して保存する */
  artwork?: { artwork: Artwork; catalog: ArtCatalog; count: number; width: number; height: number };
  /** 「髪で隠す」。囲んだ所だけを髪として描き直す。作品の画像は、保存してあるものを読み、できた画像を作品に足して保存する */
  hair?: { source: { png: Uint8Array } | { artworkId: string; imageId: string }; boxes: Box1000[]; style: string; count: number };
}

/** fit は、シートの立ち姿の枠。描いた後にはみ出しを確かめ、はみ出していたら seed を変えて描き直す(meta の seed も変わる) */
export interface JobRequest {
  request: ImageRequest;
  meta?: unknown;
  fit?: Box1000[];
}

/** はみ出したときに描き直す回数の上限 */
const REFITS = 2;

export type JobEnd = { kind: "done" | "cancelled" | "error"; message?: string; made: number };

export type JobEvent =
  | { t: "status"; text: string }
  | { t: "enhanced"; text: string }
  | { t: "result"; i: number; png: Uint8Array; workflow: Graph; promptId: string; models: ComfyModels; meta?: unknown; image?: ArtImage }
  | ({ t: "end" } & JobEnd);

/** 作品の画像の保存は1つずつ行う(同時に作った画像で、作品を上書きし合わない) */
let artworkSaves: Promise<unknown> = Promise.resolve();

/** できた作品の画像を保存し、保存してある作品に足す(画面で直している途中の内容は、画面で保存する) */
function storeArtworkImage(id: string, img: ArtImage, png: Uint8Array): Promise<void> {
  const next = artworkSaves.then(async () => {
    await saveFile(id, img.file, png, "artworks");
    const current = (await listArtworks()).find((a) => a.id === id);
    if (!current) throw new Error("作品が見つかりません(削除された可能性があります)");
    await saveArtwork({ ...current, images: [img, ...current.images], updatedAt: new Date().toISOString() });
  });
  artworkSaves = next.catch(() => undefined);
  return next;
}

/** 1枚描く。fit があって立ち姿がはみ出したら描き直し、いちばんはみ出しの少ないものを返す */
async function drawItem(s: Settings, models: ComfyModels, { request, meta, fit }: JobRequest, signal: AbortSignal, status: (text: string) => void) {
  const first = await generateImage(s, models, request, signal, (p) => status(progressText(p)));
  let best = { r: first, meta };
  if (!fit?.length) return best;
  // 確かめられなければ、そのまま使う
  let over = await sheetOverflow(first.png, fit).catch(() => 0);
  for (let n = 1; n <= REFITS && over >= OVERFLOW; n++) {
    const seed = randomSeed();
    try {
      const r = await generateImage(s, models, { ...request, seed }, signal, (p) => status(`三面図が枠からはみ出したので描き直しています(${n}/${REFITS}回目):${progressText(p)}`));
      const next = await sheetOverflow(r.png, fit).catch(() => 0);
      if (next < over) [best, over] = [{ r, meta: { ...(meta as object), seed } }, next];
    } catch {
      // 描き直しを中断・失敗しても、描けている1枚は残す(中断は、次の1枚の前に確かめる)
      break;
    }
  }
  return best;
}

const aborted = (signal: AbortSignal, e?: unknown) => signal.aborted || (e instanceof DOMException && e.name === "AbortError");

/** 「髪で隠す」。囲んだ所を1つずつ描き直す */
async function hideWithHair(s: Settings, models: ComfyModels, hair: NonNullable<JobSpec["hair"]>, signal: AbortSignal, status: (text: string) => void, emit: (e: JobEvent) => void): Promise<void> {
  if (models.engine !== "moss") throw new Error("「髪で隠す」は MOSS-Image だけで使えます。「販売用に作る」を ON にするか、設定で MOSS-Image を選んでください。");
  const { source, boxes, count } = hair;
  if (!boxes.length) throw new Error("髪で隠す所を囲んでください。");
  let parent: ArtImage | undefined;
  let png: Uint8Array;
  if ("png" in source) png = source.png;
  else {
    parent = (await listArtworks()).find((a) => a.id === source.artworkId)?.images.find((i) => i.id === source.imageId);
    if (!parent) throw new Error("元の画像が見つかりません(削除された可能性があります)");
    png = await loadFile(source.artworkId, parent.file, "artworks");
  }
  const size = await createImageBitmap(new Blob([png as BlobPart]));
  const big = boxes.some((b) => patchTooBig(b, size.width, size.height));
  size.close();
  if (big) throw new Error("囲んだ範囲が大きすぎます。隠したい所だけを小さく囲んでください。");
  for (let i = 0; i < count; i++) {
    const seed = randomSeed();
    let out = png;
    let last: Awaited<ReturnType<typeof generateImage>> | undefined;
    let prompt = "";
    let negative = "";
    for (const [n, box] of boxes.entries()) {
      if (signal.aborted) throw new DOMException("中断しました", "AbortError");
      const { request, finish } = await hairPatch(out, box, hair.style, seed, i);
      const prefix = `${count > 1 ? `${i + 1}/${count}枚目:` : ""}${boxes.length > 1 ? `${n + 1}/${boxes.length}か所目:` : ""}`;
      last = await generateImage(s, models, request, signal, (p) => status(prefix + progressText(p)));
      out = await finish(last.png);
      prompt = request.prompt;
      negative = request.negative ?? "";
    }
    if (!last) return;
    let image: ArtImage | undefined;
    if (parent && "artworkId" in source) {
      const { id: _id, file: _file, createdAt: _at, ...rest } = parent;
      image = artImage({ ...rest, editedFrom: parent.id, commercial: judgeEdited(last.workflow, parent.commercial) });
      await storeArtworkImage(source.artworkId, image, out).catch((e: unknown) => {
        throw new Error(`画像を保存できませんでした:${e instanceof Error ? e.message : String(e)}`);
      });
    }
    emit({ t: "result", i, ...last, png: out, models, meta: { seed, prompt, negative }, image });
  }
}

/** 作業を行い、進み具合と結果を emit で知らせる。最後に必ず end を知らせる */
export async function runJob(given: Settings, spec: JobSpec, signal: AbortSignal, emit: (e: JobEvent) => void): Promise<void> {
  let made = 0;
  const s = spec.commercial ? commercialSettings(given) : given;
  const status = (text: string) => !signal.aborted && emit({ t: "status", text });
  try {
    const { models } = spec;
    if (spec.commercial && ![models.unet, models.clip, models.vae, ...(models.lora ? [models.lora] : []), ...(models.upscale ? [models.upscale] : [])].every(isApproved)) {
      throw new Error("販売用に使えないモデルが選ばれているので、描くのをやめました。もう一度押してください。");
    }
    // 画面で OFF にしているはずだが、描く直前にも確かめる(ブラウザーから頼まれたときも)
    if (spec.artwork) artworkItems(spec.artwork, models, "");
    if (sameMachine(s.comfyUrl, s.ollamaUrl)) {
      status("Ollama のモデルを GPU から外しています");
      await unloadModel(s);
    }
    if (spec.hair) {
      await hideWithHair(s, models, spec.hair, signal, status, (e) => {
        if (e.t === "result") made++;
        emit(e);
      });
      emit({ t: "end", kind: "done", made });
      return;
    }
    let enhanced = "";
    if (spec.enhance) {
      status(spec.enhance.status);
      // 作品では、確かめた構成から作った文だけを使う(頼まれた文は使わない)
      const input = spec.artwork ? enhancerInput(spec.artwork.artwork, spec.artwork.catalog) : spec.enhance.input;
      enhanced = await enhancePrompt(s, models, input, spec.enhance.seed, signal, (p) => status(`エンハンサー:${progressText(p)}`));
      emit({ t: "enhanced", text: enhanced });
    }
    const items = spec.artwork ? artworkItems(spec.artwork, models, enhanced) : spec.items;
    for (let i = 0; i < items.length; i++) {
      if (signal.aborted) throw new DOMException("中断しました", "AbortError");
      const { request } = items[i];
      const prefix = items.length > 1 ? `${i + 1}/${items.length}枚目:` : "";
      const { r, meta } = await drawItem(s, models, items[i], signal, (text) => status(prefix + text));
      let image: ArtImage | undefined;
      if (spec.artwork) {
        const a = spec.artwork.artwork;
        image = artImage({ ...(meta as ArtMeta), engine: models.engine, width: request.width, height: request.height, nsfw: a.nsfw, ...(enhanced ? { enhanced } : {}), commercial: judgeWorkflow(r.workflow), texts: drawnTexts(a), ...(isSpread(a) ? { spread: true as const, spreadGutter: SPREAD_GUTTER } : {}) });
        await storeArtworkImage(a.id, image, r.png).catch((e: unknown) => {
          throw new Error(`画像を保存できませんでした:${e instanceof Error ? e.message : String(e)}`);
        });
      }
      made++;
      emit({ t: "result", i, ...r, models, meta, image });
    }
    emit({ t: "end", kind: "done", made });
  } catch (e) {
    if (aborted(signal, e)) emit({ t: "end", kind: "cancelled", made });
    else emit({ t: "end", kind: "error", message: e instanceof Error ? e.message : String(e), made });
  }
}

type ArtMeta = { seed: number; prompt: string; negative: string; cast: string[] };

/** 作品のプロンプト(エンハンサーを通したら、その文を全体の説明にする) */
function artworkItems(plan: NonNullable<JobSpec["artwork"]>, models: ComfyModels, enhanced: string): JobSpec["items"] {
  const def = engineOf(models.engine);
  const out = artworkPrompt(plan.artwork, plan.catalog, def, enhanced || undefined);
  const block = drawBlock(plan.artwork, plan.catalog, out.texts);
  if (block) throw new Error(block);
  const cast = out.boxes.filter((r) => r.box.kind === "character").map((r) => r.name);
  const negative = def.negative ? artworkNegative(plan.artwork) : "";
  return Array.from({ length: plan.count }, () => {
    const seed = randomSeed();
    const meta: ArtMeta = { seed, prompt: out.prompt, negative, cast };
    return { request: { prompt: out.prompt, negative: negative || undefined, width: plan.width, height: plan.height, seed, references: [] }, meta };
  });
}

/** 作業を頼む先。PC の画面ではその場で行い、ブラウザーでは PC の Euros に頼む */
export interface JobRunner {
  start(settings: Settings, spec: JobSpec, onEvent: (e: JobEvent) => void): { cancel: () => void };
}

export const localRunner: JobRunner = {
  start(settings, spec, onEvent) {
    const ctrl = new AbortController();
    void runJob(settings, spec, ctrl.signal, onEvent);
    return { cancel: () => ctrl.abort() };
  },
};
