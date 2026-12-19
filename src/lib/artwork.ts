import type { Appearance, ArtBox, ArtImage, ArtText, Artwork, Background, Box1000, Character, Outfit, Settings, TimeOfDay } from "../types";
import { placeText } from "./background";
import { ARTWORK_SCHEMA_VERSION, ART_SIZE } from "../types";
import { DEFAULT_NEGATIVE, type EngineDef } from "./comfy";
import { chatJson } from "./ollama";
import { wearOutfit } from "./outfits";
import { STYLE_PRESETS, appearanceText } from "./sheet";
import { listBackgrounds, listOutfits, loadCharacter, newId } from "./storage";

// 作品:この背景で、このキャラが、この衣装で、こんなことをしている、を枠(BBOX)で組み立てて描く。
// キャラクターは外見の英語を枠の説明に入れて描く(シートの画像を参照すると、シートの白い背景や並びまで写ったため)。

export const emptyText = (): ArtText => ({ ja: "", en: "", from: "" });

/** 訳すときの NSFW の決まり(Freyja と同じ) */
const NSFW_RULE = {
  on: `- 性的な内容や露出、暴力などの表現が文章にあれば、和らげたり省いたりせず、そのまま具体的に書く。
- 文章にない性的な内容は足さない。`,
  off: `- 一般向け(SFW)の絵にする。文章に性的な内容や過度な露出があれば、一般向けの範囲の表現に和らげる。`,
};

/** NSFW を切り替えたとき、日本語のある文をすべて訳し直すことにする(訳し方の決まりが変わるため) */
export function retranslateAll(a: Artwork): Artwork {
  const re = (t: ArtText): ArtText => (t.ja.trim() ? { ...t, from: "" } : t);
  return {
    ...a,
    scene: re(a.scene),
    background: a.background.text ? { ...a.background, text: re(a.background.text) } : a.background,
    boxes: a.boxes.map((b) => ({
      ...b,
      action: re(b.action),
      ...(b.character?.text ? { character: { ...b.character, text: re(b.character.text) } } : {}),
      ...(b.outfit?.text ? { outfit: { ...b.outfit, text: re(b.outfit.text) } } : {}),
    })),
  };
}

/** 日本語を直したのに、英語を訳し直していない */
export const staleText = (t: ArtText | undefined) => !!t && !!t.ja.trim() && (t.ja !== t.from || !t.en.trim());

export function newArtwork(): Artwork {
  const now = new Date().toISOString();
  return {
    schemaVersion: ARTWORK_SCHEMA_VERSION,
    app: "Euros",
    id: newId(),
    createdAt: now,
    updatedAt: now,
    title: "",
    aspect: "portrait23",
    nsfw: false,
    enhance: false,
    style: STYLE_PRESETS[0].en,
    scene: emptyText(),
    background: { timeOfDay: "any" },
    boxes: [],
    images: [],
  };
}

/** 同じ構成で、新しい作品にする(画像は引き継がない) */
export function copyArtwork(a: Artwork): Artwork {
  const now = new Date().toISOString();
  return { ...structuredClone(a), id: newId(), createdAt: now, updatedAt: now, title: `${a.title}(複製)`, images: [], basedOn: a.id };
}

export function newBox(kind: ArtBox["kind"]): ArtBox {
  return {
    id: newId(),
    kind,
    bbox: kind === "character" ? [250, 300, 1000, 700] : kind === "text" ? [40, 100, 160, 900] : [550, 650, 850, 950],
    ...(kind === "character" ? { character: {} } : {}),
    ...(kind === "text" ? { text: "" } : {}),
    action: kind === "text" ? { ja: "白い太い文字。黒い縁取り", en: "Bold white text with a dark outline", from: "白い太い文字。黒い縁取り" } : emptyText(),
  };
}

// ---------------------------------------------------------------- 訳す

/** 作品の中で、英語に訳し直す文(キーは置き場所) */
function staleTexts(a: Artwork): Record<string, string> {
  const out: Record<string, string> = {};
  if (staleText(a.scene)) out.scene = a.scene.ja;
  if (!a.background.id && staleText(a.background.text)) out.background = a.background.text!.ja;
  for (const b of a.boxes) {
    if (staleText(b.action)) out[`${b.id}.action`] = b.action.ja;
    if (!b.character?.id && staleText(b.character?.text)) out[`${b.id}.character`] = b.character!.text!.ja;
    if (!b.outfit?.id && staleText(b.outfit?.text)) out[`${b.id}.outfit`] = b.outfit!.text!.ja;
  }
  return out;
}

export const needsTranslation = (a: Artwork) => Object.keys(staleTexts(a)).length > 0;

/** 日本語を直した文をまとめて英語にする(直した作品を返す) */
export async function translateArtwork(s: Settings, a: Artwork, signal?: AbortSignal): Promise<Artwork> {
  const texts = staleTexts(a);
  const keys = Object.keys(texts);
  if (!keys.length) return a;
  const res = await chatJson<Record<string, string>>(s, {
    messages: [
      {
        role: "system",
        content: `イラストを描くための日本語の説明を、画像生成のモデルに渡す英語に訳します。出力は、受け取ったのと同じキーを持つ JSON です。
- scene は場面の全体、background は場所、*.action は人物のしていること・ポーズ・表情(物の枠では描く物、文字の枠では文字の見た目)、*.character は人物の外見、*.outfit は人物の服装です。
- 見た目を具体的に書いた自然な英語にする(1〜3文)。意味を足したり省いたりしない。
- 人の名前は書かない(英語では "the girl" "the man" などにする)。
- 「」で囲まれた文字は、絵に描く文字なので訳さずそのまま残す。
${a.nsfw ? NSFW_RULE.on : NSFW_RULE.off}`,
      },
      { role: "user", content: JSON.stringify(texts) },
    ],
    schema: { type: "object", properties: Object.fromEntries(keys.map((k) => [k, { type: "string" }])), required: keys },
    signal,
  });
  const en = (k: string) => String(res[k] ?? "").trim();
  const done = (t: ArtText, k: string): ArtText => (k in texts && en(k) ? { ...t, en: en(k), from: t.ja } : t);
  return {
    ...a,
    scene: done(a.scene, "scene"),
    background: a.background.text ? { ...a.background, text: done(a.background.text, "background") } : a.background,
    boxes: a.boxes.map((b) => ({
      ...b,
      action: done(b.action, `${b.id}.action`),
      ...(b.character?.text ? { character: { ...b.character, text: done(b.character.text, `${b.id}.character`) } } : {}),
      ...(b.outfit?.text ? { outfit: { ...b.outfit, text: done(b.outfit.text, `${b.id}.outfit`) } } : {}),
    })),
  };
}

// ---------------------------------------------------------------- 組み立てる

/** 描くときに使う、登録したものの中身 */
export interface ArtCatalog {
  characters: Record<string, Character>;
  outfits: Record<string, Outfit>;
  backgrounds: Record<string, Background>;
}

/** 作品が使う、登録したキャラクター・衣装・背景を読む。消えていたものは入れない */
export async function loadCatalog(a: Artwork): Promise<ArtCatalog> {
  const ids = [...new Set(a.boxes.map((b) => b.character?.id).filter((x): x is string => !!x))];
  const characters: Record<string, Character> = {};
  for (const id of ids) {
    try {
      characters[id] = await loadCharacter(id);
    } catch {
      // 消したキャラクター。名前の欄で知らせる
    }
  }
  const needOutfits = a.boxes.some((b) => b.outfit?.id);
  const outfits = needOutfits ? Object.fromEntries((await listOutfits()).map((o) => [o.id, o])) : {};
  const backgrounds = a.background.id ? Object.fromEntries((await listBackgrounds()).map((b) => [b.id, b])) : {};
  return { characters, outfits, backgrounds };
}

const trimDot = (t: string) => t.trim().replace(/[.。]+$/, "");

/** 枠の位置を言葉にする(Freyja・Notos と同じ。小さい枠は、位置を言葉でも書かないと守られなかった) */
export function placeOf([y0, x0, y1, x1]: Box1000): string {
  const third = (a: number, b: number, words: [string, string, string]) => {
    const c = (a + b) / 2;
    return c < 333 ? words[0] : c > 667 ? words[2] : words[1];
  };
  const v = third(y0, y1, ["top", "middle", "bottom"]);
  const h = third(x0, x1, ["left", "center", "right"]);
  if (v === "middle" && h === "center") return "placed in the center of the image";
  if (v === "middle") return `placed on the ${h} side of the image`;
  if (h === "center") return `placed at the ${v} center of the image`;
  return `placed at the ${v} ${h} corner of the image`;
}

/** 0〜1000 の [上, 左, 下, 右] を、画像の中心を原点にした画素に直す(MOSS-Image Layout Prompt と同じ) */
function pixelBox([y0, x0, y1, x1]: Box1000, width: number, height: number): number[] {
  const at = (v: number, size: number, round: (n: number) => number) => round(Math.round(((v * size) / 1000) * 1e9) / 1e9) - Math.floor(size / 2);
  return [at(y0, height, Math.floor), at(x0, width, Math.floor), at(y1, height, Math.ceil), at(x1, width, Math.ceil)];
}

const TIME_EN: Record<TimeOfDay, string> = {
  any: "",
  morning: "early morning, soft morning light",
  day: "daytime, bright natural daylight",
  evening: "evening at sunset, warm orange light, long shadows",
  night: "night, dark sky, artificial lights and moonlight",
};

/** 人物の呼び方(年齢と性別から。分からなければ "a person") */
function personWord(c: Character | undefined): string {
  if (!c) return "a person";
  if (c.sheet.notHuman) return "a non-human character";
  const g = c.profile.gender;
  const female = /女|female|woman|girl/i.test(g);
  const male = /男|male|man|boy/i.test(g) && !female;
  const age = Number((c.profile.age.match(/\d+/) ?? [""])[0]);
  const young = age > 0 && age < 20;
  const noun = female ? (young ? "girl" : "woman") : male ? (young ? "boy" : "man") : "person";
  return `a ${age > 0 ? `${age}-year-old ` : ""}${noun}`;
}

/** 枠を描くための中身。name は画面と履歴に出す配役 */
export interface ResolvedBox {
  box: ArtBox;
  caption: string;
  name: string;
  /** 描けない理由(キャラクターを選んでいない、消えた、など) */
  problem?: string;
}

/** 人物の枠の外見と配役 */
function resolveCharacter(b: ArtBox, cat: ArtCatalog): { appearance: string; who: string; name: string; problem?: string } {
  const src = b.character ?? {};
  let appearance: Appearance | null = null;
  let who = "a person";
  let name = "";
  if (src.id) {
    const c = cat.characters[src.id];
    if (!c) return { appearance: "", who, name: "(消えたキャラクター)", problem: "選んだキャラクターが見つかりません" };
    // 装備品は持たせない(場面に合わない武器まで描かれるため)。持たせたいときは、していることに書く
    appearance = { ...c.appearance, equipment: { ja: "", en: "" } };
    who = personWord(c);
    name = c.profile.name || "名前のないキャラクター";
  } else if (src.text?.en.trim()) {
    name = src.text.ja.trim().slice(0, 16) || "文章の人物";
    who = trimDot(src.text.en);
  } else {
    return { appearance: "", who, name: "(人物なし)", problem: "人物を選ぶか、外見を書いてください" };
  }
  let outfitName = "";
  if (b.outfit?.id) {
    const o = cat.outfits[b.outfit.id];
    if (!o) return { appearance: "", who, name, problem: "選んだ衣装が見つかりません" };
    outfitName = o.name;
    if (appearance) appearance = wearOutfit(appearance, o).next;
    else who = `${who}, wearing ${trimDot(o.outfit.en)}${o.accessories.en.trim() ? `, with ${trimDot(o.accessories.en)}` : ""}`;
  } else if (b.outfit?.text?.en.trim()) {
    outfitName = b.outfit.text.ja.trim().slice(0, 16) || "文章の衣装";
    if (appearance) appearance = { ...appearance, outfit: { ja: b.outfit.text.ja, en: b.outfit.text.en }, accessories: { ja: "", en: "" } };
    else who = `${who}, wearing ${trimDot(b.outfit.text.en)}`;
  }
  return { appearance: appearance ? appearanceText(appearance) : "", who, name: outfitName ? `${name}(${outfitName})` : name };
}

/** 枠ごとの説明を作る */
export function resolveBoxes(a: Artwork, cat: ArtCatalog): ResolvedBox[] {
  return a.boxes.map((b) => {
    const action = trimDot(b.action.en);
    if (b.kind === "text") {
      const text = (b.text ?? "").trim();
      return { box: b, caption: `${action || "Text"}, ${placeOf(b.bbox)}`, name: `文字:${text.slice(0, 12)}`, ...(text ? {} : { problem: "描く文字を書いてください" }) };
    }
    if (b.kind === "object") return { box: b, caption: `${action}, ${placeOf(b.bbox)}`, name: `物:${b.action.ja.slice(0, 12)}`, ...(action ? {} : { problem: "描く物を書いてください" }) };
    const r = resolveCharacter(b, cat);
    const caption = [`${r.who.charAt(0).toUpperCase()}${r.who.slice(1)}${action ? `, ${action}` : ""}, ${placeOf(b.bbox)}.`, r.appearance].filter(Boolean).join(" ");
    return { box: b, caption, name: r.name, problem: r.problem };
  });
}

/** 背景の英語(登録した背景か、文章の場所) */
function backgroundText(a: Artwork, cat: ArtCatalog): string {
  const bg = a.background.id ? cat.backgrounds[a.background.id] : undefined;
  // 登録した背景は、エンハンサーで詳しくした説明があればそれを使う(どの作品でも同じ場所に見えるように)
  const place = bg ? placeText(bg) : (a.background.text?.en ?? "");
  // 登録した背景の時間帯は、作品の時間帯を決めていないときだけ使う
  const time = a.background.timeOfDay !== "any" ? a.background.timeOfDay : (bg?.timeOfDay ?? "any");
  return [trimDot(place), TIME_EN[time]].filter(Boolean).join(", ");
}

/**
 * エンハンサーに渡す、全体の説明(画風・場面・背景と、誰が何をしているか)。
 * 外見は枠の説明に入れるので渡さない(書き直した文が、枠の外見と食い違わないように)
 */
export function enhancerInput(a: Artwork, cat: ArtCatalog): string {
  const boxes = resolveBoxes(a, cat);
  const bg = backgroundText(a, cat);
  const who = boxes
    .filter((r) => r.box.kind === "character")
    .map((r) => {
      const c = r.box.character?.id ? cat.characters[r.box.character.id] : undefined;
      const person = c ? personWord(c) : trimDot(r.box.character?.text?.en ?? "a person");
      return `${person}${trimDot(r.box.action.en) ? ` ${trimDot(r.box.action.en)}` : ""} (${placeOf(r.box.bbox).replace(/^placed /, "")})`;
    });
  return [
    trimDot(a.style) ? `${trimDot(a.style)}.` : "",
    trimDot(a.scene.en) ? `${trimDot(a.scene.en)}.` : "",
    bg ? `Background: ${bg}.` : "",
    who.length ? `People: ${who.join("; ")}.` : "",
    // 服や髪を書き足すと、枠に入れた登録の外見と食い違った(黒い靴下など)
    who.length ? "Describe the setting, lighting, mood and the poses, but do not describe the people's hair, faces or clothing (they are specified separately)." : "",
  ]
    .filter(Boolean)
    .join(" ");
}

/**
 * 作品のプロンプト。MOSS-Image は枠の位置を JSON レイアウトで渡し、ほかのモデルは位置を言葉で書く。
 * enhanced があれば、全体の説明をエンハンサーが書き直した文にする(枠はそのまま)
 */
export function artworkPrompt(a: Artwork, cat: ArtCatalog, engine: EngineDef, enhanced?: string): { prompt: string; boxes: ResolvedBox[] } {
  const boxes = resolveBoxes(a, cat);
  const people = boxes.filter((r) => r.box.kind === "character").length;
  const texts = boxes.filter((r) => r.box.kind === "text");
  const bg = backgroundText(a, cat);
  const rules = [
    people ? `${people === 1 ? "One person" : `${people} people`} in the scene${people > 1 ? ", each one different as described" : ""}; no other people.` : "",
    texts.length ? `Only this text in the image: ${texts.map((t) => `"${(t.box.text ?? "").trim()}"`).join(", ")}.` : "No text, no letters, no signature.",
    "Not a character sheet: one scene, no panels, no multiple views.",
  ];
  const summary = (
    enhanced?.trim()
      ? [enhanced.trim(), ...rules]
      : [
          trimDot(a.style) ? `${trimDot(a.style)}.` : "",
          `A single finished illustration${trimDot(a.scene.en) ? `: ${trimDot(a.scene.en)}` : ""}.`,
          bg ? `Background: ${bg}.` : "",
          ...rules,
        ]
  )
    .filter(Boolean)
    .join("\n");
  if (!boxes.length) return { prompt: summary, boxes };
  if (engine.id !== "moss") {
    // 枠を言葉で並べる(MiniMax-H3-Image などは JSON レイアウトを読まない)
    const lines = boxes.map((r) => (r.box.kind === "text" ? `Text "${(r.box.text ?? "").trim()}": ${r.caption}.` : `${r.caption}`));
    return { prompt: [summary, ...lines].join("\n"), boxes };
  }
  const [w, h] = engine.drawSize(...ART_SIZE[a.aspect]);
  const items = boxes.map((r) => {
    const bbox = pixelBox(r.box.bbox, w, h);
    if (r.box.kind === "text") return { label: "text", caption: `${r.caption}.`, text: (r.box.text ?? "").trim(), bbox };
    return { label: r.box.kind, caption: r.box.kind === "object" ? `${r.caption}.` : r.caption, bbox };
  });
  return { prompt: JSON.stringify({ summary: { caption: summary }, items, bbox_coord_space: "abs_centralized", bbox_format: "yxyx" }), boxes };
}

/** 作品の否定のプロンプト。NSFW が OFF なら nsfw などを足し、ON なら既定の否定から nsfw を外す */
export const artworkNegative = (a: Artwork) =>
  [
    a.nsfw ? DEFAULT_NEGATIVE.replace(/^nsfw,\s*/, "") : `nsfw, nude, explicit, ${DEFAULT_NEGATIVE.replace(/^nsfw,\s*/, "")}`,
    "character sheet, reference sheet, multiple views, split screen, panels",
    a.boxes.some((b) => b.kind === "text") ? "" : "text, letters",
  ]
    .filter(Boolean)
    .join(", ");

/** 作った画像の記録 */
export const artImage = (input: Omit<ArtImage, "id" | "file" | "createdAt">): ArtImage => {
  const id = newId();
  return { id, file: `sheets/${id}.png`, createdAt: new Date().toISOString(), ...input };
};
