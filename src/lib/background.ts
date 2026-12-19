import type { AppearanceField, Background, BackgroundAspect, BackgroundCategory, Settings, TimeOfDay } from "../types";
import { BACKGROUND_SCHEMA_VERSION } from "../types";
import { DEFAULT_NEGATIVE, type EngineDef } from "./comfy";
import { chatJson } from "./ollama";
import { newId, saveBackground, saveFile } from "./storage";

// 登録した背景。キャラクターと組み合わせて使い回せるよう、人のいない場所だけの絵にする。

/** 向きごとの画像の大きさ */
export const BACKGROUND_SIZE: Record<BackgroundAspect, [number, number]> = {
  landscape: [2048, 1152],
  portrait: [1152, 2048],
  square: [1536, 1536],
};

const TIME_EN: Record<TimeOfDay, string> = {
  any: "",
  morning: "early morning, soft morning light",
  day: "daytime, bright natural daylight",
  evening: "evening at sunset, warm orange light, long shadows",
  night: "night, dark sky, artificial lights and moonlight",
};

const CATEGORY_EN: Record<BackgroundCategory, string> = { outdoor: "outdoor scene", indoor: "indoor scene", other: "scene" };

const trimDot = (t: string) => t.trim().replace(/[.。、,;]+$/, "");

/**
 * 背景の画像を描くプロンプト。人も文字もない、場所だけの絵にする。
 * similar なら1枚目の参照画像を同じ場所として見せ、場所や構図を保ったまま、説明と時間帯に合わせて描き直す
 */
export function backgroundPrompt(input: { description: string; category: BackgroundCategory; timeOfDay: TimeOfDay; style: string }, engine: EngineDef, similar = false): string {
  const lead = similar
    ? `${engine.id === "minimax_h3" ? "<Picture 1>" : "The reference image"} shows the same place. Keep its layout, buildings, objects and camera angle, and redraw it as described below (time of day, lighting and the described changes).`
    : "";
  return [
    lead,
    trimDot(input.style) ? `${trimDot(input.style)}.` : "",
    `Background art, ${CATEGORY_EN[input.category]}: ${trimDot(input.description)}.`,
    TIME_EN[input.timeOfDay] ? `${TIME_EN[input.timeOfDay]}.` : "",
    "Detailed environment only, with depth and a clear perspective, as a backdrop for characters to be placed in front of later. Empty of people: no person, no character, no animals in the foreground. No text, no signs with readable letters, no borders, no frame.",
  ]
    .filter(Boolean)
    .join("\n");
}

/** 背景の画像の否定のプロンプト */
export const backgroundNegative = () => [DEFAULT_NEGATIVE, "person, people, human, girl, boy, character, crowd, text, letters, logo, border, frame"].join(", ");

/** 日本語の場所の説明を、画像生成に使う英語にする */
export async function translateBackground(s: Settings, ja: string, signal?: AbortSignal): Promise<string> {
  const out = await chatJson<{ en: string }>(s, {
    messages: [
      {
        role: "system",
        content: `背景(場所)の日本語の説明を、画像生成に使う英語にします。出力は JSON で、en は英語の文字列です。
- 見えるものを、具体的な英語の語句で書く(場所の種類・建物や家具・素材・色・天気・光・季節・広さ・見る位置)。比喩や物語は書かない。
- 人やキャラクターは書かない(説明にあっても書かない)。
- 説明が短いときは、説明に合う無難な小物や景色を少し足して、絵になる場所にする。
- 1〜4文か、カンマ区切りの語句。`,
      },
      { role: "user", content: ja.trim() },
    ],
    schema: { type: "object", properties: { en: { type: "string" } }, required: ["en"] },
    signal,
  });
  return String(out.en ?? "").trim();
}

/** 画像を入れ替える(null なら外す)。保存はしない */
export async function setBackgroundImage(b: Background, image: { bytes: Uint8Array; ext: string } | null): Promise<Background> {
  if (!image) return { ...b, image: undefined };
  const file = `refs/${newId()}.${image.ext}`;
  await saveFile(b.id, file, image.bytes, "backgrounds");
  return { ...b, image: file };
}

/** 背景を新しく登録する */
export async function createBackground(input: {
  name: string;
  category: BackgroundCategory;
  timeOfDay: TimeOfDay;
  aspect: BackgroundAspect;
  description: AppearanceField;
  image?: { bytes: Uint8Array; ext: string };
  basedOn?: string;
}): Promise<Background> {
  const now = new Date().toISOString();
  const base: Background = {
    schemaVersion: BACKGROUND_SCHEMA_VERSION,
    app: "Euros",
    id: newId(),
    createdAt: now,
    updatedAt: now,
    name: input.name.trim() || "名前のない背景",
    category: input.category,
    timeOfDay: input.timeOfDay,
    aspect: input.aspect,
    description: input.description,
    ...(input.basedOn ? { basedOn: input.basedOn } : {}),
  };
  const b = await setBackgroundImage(base, input.image ?? null);
  await saveBackground(b);
  return b;
}
