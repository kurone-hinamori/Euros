import type { AppearanceField, Background, BackgroundAspect, BackgroundCategory, Settings, TimeOfDay } from "../types";
import { BACKGROUND_SCHEMA_VERSION } from "../types";
import { DEFAULT_NEGATIVE, type EngineDef } from "./comfy";
import { chatJson } from "./ollama";
import { newId, saveBackground, saveFile } from "./storage";
import { markOfImage } from "./commercial";
import { styleForThings } from "./sheet";

// 登録した背景。キャラクターと組み合わせて使い回せるよう、人のいない場所だけの絵にする。

/** 向きごとの画像の大きさ */
export const BACKGROUND_SIZE: Record<BackgroundAspect, [number, number]> = {
  portrait23: [1024, 1536],
  portrait34: [1536, 2048],
  portrait: [1152, 2048],
  square: [1536, 1536],
  landscape43: [2048, 1536],
  landscape: [2048, 1152],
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

/** 背景を描くときに使う場所の説明(英語)。エンハンサーで詳しくした説明があれば、それを使う */
export function placeText(b: Pick<Background, "description" | "detail">): string {
  return b.detail && b.detail.from.trim() === b.description.en.trim() && b.detail.en.trim() ? b.detail.en.trim() : b.description.en.trim();
}

/**
 * エンハンサーが書いた場所の説明を整える。
 * 頭の画風(「Studio photograph of」など)と、指示を言い返しただけの文(「No time of day … is described」など)を除く
 */
export function cleanDetail(text: string): string {
  const out = text
    .trim()
    .replace(/^(an?\s+)?((studio|digital|anime[- ]style|realistic|detailed)\s+)*(photograph|photo|illustration|image|picture|render(ing)?|painting|artwork)\s+of\s+/i, "")
    .replace(/,?\s*(focusing strictly on[^,.]*?)?\s*without any (people|persons|humans)(?=[,.])/gi, "")
    .split(/(?<=\.)\s+/)
    .filter((t) => !/\b(is|are) (described|included|shown|depicted)\b|\bno (time of day|living|people|person|humans?)\b/i.test(t))
    .join(" ");
  return out.charAt(0).toUpperCase() + out.slice(1);
}

/**
 * エンハンサーに渡す文。場所の作り(配置・建物・家具・素材・色)だけを詳しくさせる。
 * 時間帯・光・画風は、背景を描くときや作品で別に決めるので書かせない
 */
export function backgroundEnhancerInput(en: string, category: BackgroundCategory): string {
  return [
    `Background art, ${CATEGORY_EN[category]}: ${trimDot(en)}.`,
    "Describe only the place itself in concrete detail: its layout, architecture, furniture and objects and where they are, materials, colors and the camera viewpoint.",
    "Do not describe the time of day, lighting, weather, mood or art style, and do not include any people or animals.",
    "About 100 words.",
  ].join(" ");
}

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
    trimDot(input.style) ? `${trimDot(styleForThings(input.style))}.` : "",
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
  if (!image) return { ...b, image: undefined, commercial: undefined };
  const file = `refs/${newId()}.${image.ext}`;
  await saveFile(b.id, file, image.bytes, "backgrounds");
  return { ...b, image: file, commercial: markOfImage(image.bytes) };
}

/** 背景を新しく登録する */
export async function createBackground(input: {
  name: string;
  category: BackgroundCategory;
  timeOfDay: TimeOfDay;
  aspect: BackgroundAspect;
  description: AppearanceField;
  detail?: Background["detail"];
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
    ...(input.detail ? { detail: input.detail } : {}),
    ...(input.basedOn ? { basedOn: input.basedOn } : {}),
  };
  const b = await setBackgroundImage(base, input.image ?? null);
  await saveBackground(b);
  return b;
}
