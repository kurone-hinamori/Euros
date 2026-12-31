import type { Appearance, ArtBox, ArtImage, ArtText, ArtTextRole, Artwork, Background, Box1000, Character, Equipment, NotosStory, Outfit, Settings, TimeOfDay } from "../types";
import { placeText } from "./background";
import { APPEARANCE_KEYS, APPEARANCE_LABEL, ARTWORK_SCHEMA_VERSION, ART_SIZE, SPREAD_GUTTER } from "../types";
import { DEFAULT_NEGATIVE, type EngineDef } from "./comfy";
import { trimEquipment } from "./equipment";
import { chatJson } from "./ollama";
import { wearOutfit } from "./outfits";
import { STYLE_PRESETS, appearanceText, isLightNovel, styleForThings, styleNegative, styleWithoutFace } from "./sheet";
import { listBackgrounds, listEquipment, listOutfits, loadCharacter, newId } from "./storage";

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

/** カラー口絵の見開き(2ページ分の1枚の絵)として描く作品か */
export const isSpread = (a: Pick<Artwork, "purpose" | "aspect">) => a.purpose === "frontispiece" && a.aspect === "spread";

/** 見開きはカラー口絵だけのもの。ほかの用途(用途なしも)で見開きになっている作品は、既定の向きに直して読む */
export const fixSpread = (a: Artwork): Artwork => (a.aspect === "spread" && !isSpread(a) ? { ...a, aspect: "portrait23" } : a);

/** 見開きの、のど(中央の空けておく幅)の左端と右端。0〜1000 */
export const GUTTER: readonly [number, number] = [500 - SPREAD_GUTTER * 500, 500 + SPREAD_GUTTER * 500];

/** 見開きの、のどにかかっている枠 */
export const onGutter = (b: Pick<ArtBox, "bbox">) => b.bbox[1] < GUTTER[1] && b.bbox[3] > GUTTER[0];

/** 見開きで足す枠の位置。のどをよけて、人物は右と左に交互に置く(右開きなので、右が先のページ) */
const spreadBox = (kind: ArtBox["kind"], people: number): Box1000 => (kind === "character" ? (people % 2 ? [250, 60, 1000, 440] : [250, 560, 1000, 940]) : kind === "text" ? [40, 560, 160, 960] : [550, 650, 850, 950]);

/** 新しい枠。見開きでは、いまある枠を spread に渡す */
export function newBox(kind: ArtBox["kind"], spread?: ArtBox[]): ArtBox {
  return {
    id: newId(),
    kind,
    bbox: spread ? spreadBox(kind, spread.filter((b) => b.kind === "character").length) : kind === "character" ? [250, 300, 1000, 700] : kind === "text" ? [40, 100, 160, 900] : [550, 650, 850, 950],
    ...(kind === "character" ? { character: {} } : {}),
    ...(kind === "text" ? { text: "" } : {}),
    action: kind === "text" ? { ja: "白い太い文字。黒い縁取り", en: "Bold white text with a dark outline", from: "白い太い文字。黒い縁取り" } : emptyText(),
  };
}

const COVER_TEXT: Record<ArtTextRole, ArtText> = {
  title: {
    ja: "本の表紙の題名。大きくて読みやすい、背景になじむ飾り文字",
    en: "Book cover title in large, clearly legible decorative Japanese lettering that blends with the background",
    from: "本の表紙の題名。大きくて読みやすい、背景になじむ飾り文字",
  },
  author: {
    ja: "本の表紙の著者名。題名より小さい、読みやすい文字",
    en: "Author name on a book cover, clearly legible Japanese lettering, smaller than the title",
    from: "本の表紙の著者名。題名より小さい、読みやすい文字",
  },
};

/** 題名の1行の長さの目安 */
const TITLE_LINE = 13;

/** 題名を行に分けるときの、切れ目の悪さ(小さいほど切ってよい) */
function breakCost(before: string, after: string): number {
  if (/[、。,.!?\uFF01\uFF1F」』)】ー〜~…ゃゅょっぁぃぅぇぉャュョッァィゥェォ]/.test(after)) return 200;
  if (/[「『(【]/.test(before)) return 200;
  if (/[、。,.!?\uFF01\uFF1F」』)】〜~…\s]/.test(before)) return 0;
  if (/[「『(【\s]/.test(after)) return 0;
  // 助詞などの、ひらがなの終わり
  if (/\p{sc=Hiragana}/u.test(before) && !/\p{sc=Hiragana}/u.test(after)) return 6;
  return 40;
}

/**
 * 長い題名を行に分ける。1つの枠に長い文字を頼むと崩れるので(60文字では読めなかった)、
 * 行ごとの枠にして頼む
 */
export function titleLines(title: string): string[] {
  // 改行してあれば、その分け方のままにする
  const own = title.split("\n").map((l) => l.trim()).filter(Boolean);
  if (own.length > 1) return own;
  const c = [...title.trim()];
  if (c.length <= TITLE_LINE + 3) return [c.join("")];
  const max = TITLE_LINE + 3;
  const target = c.length / Math.ceil(c.length / TITLE_LINE);
  // best[i]:i 文字目までを行に分けたときの、いちばんよい分け方
  const best: { cost: number; from: number }[] = [{ cost: 0, from: 0 }];
  for (let i = 1; i <= c.length; i++) {
    best[i] = { cost: Infinity, from: 0 };
    for (let j = Math.max(0, i - max); j < i; j++) {
      const cost = best[j].cost + (i - j - target) ** 2 + (i < c.length ? breakCost(c[i - 1], c[i]) : 0) + 40 * c.slice(j, i - 1).filter((x) => x === "、").length;
      if (cost < best[i].cost) best[i] = { cost, from: j };
    }
  }
  const out: string[] = [];
  for (let i = c.length; i > 0; i = best[i].from) out.unshift(c.slice(best[i].from, i).join("").trim());
  return out.filter(Boolean);
}

/** 題名の枠の下端(行が多いほど下) */
const titleBottom = (title: string) => {
  const n = titleLines(title).length;
  return n === 1 ? 170 : Math.min(480, 40 + n * 62);
};

const coverBox = (role: ArtTextRole, text: string): Box1000 => (role === "title" ? [40, 60, titleBottom(text), 940] : [915, 250, 965, 750]);

/**
 * 表紙の題名と著者名の枠を、物語に合わせる。もうある枠は文字だけを入れ替え、位置と見た目は残す
 * (位置を動かしていなければ、新しい題名の長さに合わせた大きさにする)。
 * 物語に題名や著者名がなければ、その枠は足さず、もうある枠も変えない
 */
export function fitCoverTexts(boxes: ArtBox[], story: Pick<NotosStory, "title" | "author">): ArtBox[] {
  let out = boxes;
  for (const role of ["title", "author"] as const) {
    const text = story[role].trim();
    if (!text) continue;
    if (out.some((b) => b.role === role)) out = out.map((b) => (b.role === role ? { ...b, text, bbox: String(b.bbox) === String(coverBox(role, b.text ?? "")) ? coverBox(role, text) : b.bbox } : b));
    else out = [...out, { id: newId(), kind: "text", role, bbox: coverBox(role, text), action: COVER_TEXT[role], text }];
  }
  return out;
}

/** 題名などが同じか(行を分けるための改行や空白の違いは見ない) */
export const sameTitle = (a: string, b: string) => a.replace(/\s/g, "") === b.replace(/\s/g, "");

/** 文字の枠に描く文字の記録 */
export const drawnTexts = (a: Artwork): NonNullable<ArtImage["texts"]> =>
  a.boxes.filter((b) => b.kind === "text" && b.text?.trim()).map((b) => ({ role: b.role ?? "other", text: b.text!.trim() }));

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
  equipment: Record<string, Equipment>;
  backgrounds: Record<string, Background>;
}

/** 作品が使う、登録したキャラクター・衣装・装備品・背景を読む。消えていたものは入れない */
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
  const needEquipment = a.boxes.some((b) => b.equipment?.length);
  const equipment = needEquipment ? Object.fromEntries((await listEquipment()).map((e) => [e.id, e])) : {};
  const backgrounds = a.background.id ? Object.fromEntries((await listBackgrounds()).map((b) => [b.id, b])) : {};
  return { characters, outfits, equipment, backgrounds };
}

// ---------------------------------------------------------------- 年齢による制限

/** NSFW を使える年齢 */
const ADULT_AGE = 18;

/** 未成年や幼い見た目を表す言葉。年齢の欄が 18 以上でも、これがあれば NSFW を使えない */
const MINOR_WORDS =
  /未成年|未就学|幼児|幼稚園|保育園児|園児|児童|小学|中学|高校|女子高|男子高|[小中高][1-3](?![\d.人つ個])|小[4-6](?![\d.人つ個])|少女|少年|幼女|幼い|幼さ|幼げ|幼く|あどけな|童顔|ロリ|ショタ|子供|子ども|こども|赤ちゃん|赤ん坊|10代|十代|ティーン|\b(?:jk|jc|js|under-?age|minors?|child|children|childish|childlike|kids?|toddlers?|infants?|bab(?:y(?![ -](?:blue|pink|bangs|hairs?|breath))|ies)|lol[iy]s?|lolita|shotas?|pre-?teens?|teens?|teenage[rd]?s?|adolescents?|(?:little|young) (?:girl|boy)s?|youthful|(?:school|high ?school|middle ?school|elementary)[ -]?(?:girl|boy|student|kid)s?)\b/i;

/** 全角・半角をそろえ、見えない文字(言葉の間に挟むと、下の確かめをすり抜ける)を除く。「young_girl」のようなタグの書き方は、空白で区切ったことにする */
const normalize = (t: string) => t.normalize("NFKC").replace(/\p{Cf}/gu, "").replace(/_/g, " ");

const KANJI_DIGITS = "〇一二三四五六七八九";

/** 漢数字を数にする(「十七」「二〇」「百二十」) */
function kanjiNumber(t: string): number {
  // 「十七八」のように読みの決まらない書き方は 0(18歳未満として扱う)
  if (/[十百千]/.test(t) && !/^(?:[一二三四五六七八九]?千)?(?:[一二三四五六七八九]?百)?(?:[一二三四五六七八九]?十)?[一二三四五六七八九]?$/.test(t)) return 0;
  if (!/[十百千]/.test(t)) return Number([...t].map((c) => KANJI_DIGITS.indexOf(c)).join(""));
  let sum = 0;
  let n = 0;
  for (const c of t) {
    const unit = { 十: 10, 百: 100, 千: 1000 }[c];
    if (unit) {
      sum += (n || 1) * unit;
      n = 0;
    } else n = KANJI_DIGITS.indexOf(c);
  }
  return sum + n;
}

const EN_ONES = "zero one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen".split(" ");
const EN_TENS = "twenty thirty forty fifty sixty seventy eighty ninety".split(" ");

/** 漢数字と算用数字が続いている(「1十七」など)。つなげると別の数になるので、読み取れないことにする */
const MIXED_NUMBER = /\d[〇一二三四五六七八九十百千]|[〇一二三四五六七八九十百千]\d/;

/** 漢数字と英語の数の言葉を、算用数字にする。漢数字と算用数字が混ざった数は 0(18歳未満として扱う) */
function toDigits(t: string): string {
  const ones = EN_ONES.slice(1, 10).join("|");
  return t
    .replace(/[\d〇一二三四五六七八九十百千]+/g, (m) => (MIXED_NUMBER.test(m) ? "0" : m))
    .replace(/[〇一二三四五六七八九十百千]+/g, (m) => String(kanjiNumber(m)))
    .replace(new RegExp(`\\b(${EN_TENS.join("|")})(?:[- ](${ones}))?\\b`, "gi"), (_, a: string, b?: string) => String((EN_TENS.indexOf(a.toLowerCase()) + 2) * 10 + (b ? EN_ONES.indexOf(b.toLowerCase()) : 0)))
    .replace(new RegExp(`\\b(${EN_ONES.join("|")})\\b`, "gi"), (m) => String(EN_ONES.indexOf(m.toLowerCase())));
}

/** 文章に書いてある、18歳未満の年齢(「17歳」「十七歳」「17-year-old」「age: 17」「under 18」)。なければ null。読み取れない年齢も返す */
function minorAgeIn(text: string): string | null {
  const word = text.match(/\b(?:thirteen|fourteen|fifteen|sixteen|seventeen)\b/i);
  if (word) return word[0];
  const mixed = text.match(/[\d〇一二三四五六七八九十百千]+(?=\s*(?:歳|才|さい))/g)?.find((m) => MIXED_NUMBER.test(m));
  if (mixed) return mixed;
  const t = toDigits(text);
  const ages = [
    ...t.matchAll(/(\d+)\s*(?:歳|才|さい|[- ]?(?:years?|yrs?)[- ]?(?:old|of age)|\s?y\s?[/.]?\s?o\b)/gi),
    ...t.matchAll(/(?:\bage[ds]?\b|年齢|年は)[^\p{L}\d]{0,4}(?:(?:is|of|about|around|only|は|が)[^\p{L}\d]{0,3})?(\d+)/giu),
  ];
  const minor = ages.find((m) => Number(m[1]) < ADULT_AGE);
  if (minor) return minor[0];
  const limit = t.match(/\d+\s*[歳才]\s*(?:未満|以下)|\d+[- ](?:or|and) (?:younger|under)\b/i);
  if (limit) return limit[0];
  const under = [...t.matchAll(/\b(?:under|below|younger than|less than)\s+(?:the age of\s+)?(\d+)\b/gi)].find((m) => Number(m[1]) <= 20);
  if (under) return under[0];
  // 「数歳」のように、数の分からない年齢
  return t.replace(/\d\s*歳/g, "").match(/(?<![\d万])\s*歳/) ? "数の分からない「歳」" : null;
}

/** 未成年や幼い見た目を表す言葉(なければ null)。理由の文に出す */
function minorHint(text: string): string | null {
  const t = normalize(text);
  return (t.match(MINOR_WORDS)?.[0] ?? minorAgeIn(t))?.replace(/\s+/g, " ").trim() || null;
}

/** 欄の名前と文章の組から、最初に引っかかったものを「場面の説明に「…」」の形で返す */
function findMinor(fields: [label: string, text: string][]): string | null {
  for (const [label, text] of fields) {
    const hint = minorHint(text);
    if (hint) return `${label}に、未成年や幼い見た目を表す言葉「${hint}」があります`;
  }
  return null;
}

/** 年齢の欄を数にする。「25」「25歳」「約25歳」「20代後半」の形だけを認め、ほかの書き方は分からない(null)ことにする */
function parseAge(age: string): number | null {
  const raw = normalize(age).trim();
  if (MIXED_NUMBER.test(raw)) return null;
  const t = toDigits(raw).replace(/(\d),(?=\d{3})/g, "$1");
  const m = t.match(/^([2-9]0)代(?:前半|半ば|後半)?$/) ?? t.match(/^約?\s*(\d{1,6})\s*(?:歳|才|years? old)?$/i);
  return m ? Number(m[1]) : null;
}

/** 年齢の欄から、18歳以上とはっきり分かる */
const isAdultAge = (age: string) => (parseAge(age) ?? 0) >= ADULT_AGE;

/** プロンプトに書く年齢。はっきりしない書き方なら、書いてある一番小さい数(なければ 0) */
const promptAge = (age: string) => parseAge(age) ?? Math.min(...(normalize(age).match(/\d+/g) ?? ["0"]).map(Number));

const bothTexts = (t: { ja: string; en: string } | undefined) => (t ? `${t.ja}\n${t.en}` : "");

/** 幼い見た目の言葉がないか確かめる、人物の欄 */
const characterFields = (name: string, p: Character["profile"], a: Appearance): [string, string][] => [
  [`「${name}」の立場・職業`, p.role ?? ""],
  [`「${name}」の種族`, p.species ?? ""],
  ...APPEARANCE_KEYS.filter((k) => k !== "equipment").map((k): [string, string] => [`「${name}」の外見の「${APPEARANCE_LABEL[k]}」`, bothTexts(a[k])]),
];

/** 子供のような頭身の絵になる塗り方 */
const childlikeStyle = (style: string) => /chibi|ちび|デフォルメ/i.test(normalize(style));

/**
 * この作品で NSFW を使えない理由(使えるなら null)。
 * 描く人物が全員、18歳以上とはっきり分かるときだけ使える(登録したキャラクターはプロフィール、文章の人物は枠の年齢の欄を見る)。
 * 年齢が分からない人物がいる作品、人物の枠がない作品では使えない。
 */
export function nsfwBlock(a: Artwork, cat: ArtCatalog): string | null {
  const people = a.boxes.filter((b) => b.kind === "character");
  if (!people.length) return "人物の枠がないので、描く人物の年齢を確かめられません";
  for (const b of people) {
    if (!b.character?.id) {
      const who = b.character?.text?.ja.trim().slice(0, 10) || "文章の人物";
      if (!isAdultAge(b.character?.age ?? "")) return `「${who}」が18歳未満か、年齢の欄に18以上の数字がありません`;
      const found = findMinor([[`「${who}」の説明`, bothTexts(b.character?.text)]]);
      if (found) return found;
      continue;
    }
    const c = cat.characters[b.character.id];
    if (!c) return "見つからないキャラクターがいるので、年齢を確かめられません";
    const name = c.profile.name || "名前のないキャラクター";
    if (!isAdultAge(c.profile.age)) return `「${name}」が18歳未満か、年齢がはっきりしません(「25」「25歳」のように、数字だけで書いてください)`;
    const found = findMinor(characterFields(name, c.profile, c.appearance));
    if (found) return found;
  }
  if (childlikeStyle(a.style)) return "塗り方が、子供のような頭身の絵(ちびキャラ)になっています";
  return findMinor(workFields(a, cat));
}

/** 枠の呼び方(理由の文に出す) */
const boxAt = (b: ArtBox, i: number) => `${i + 1}番目の枠(${({ character: "人物", object: "物", text: "文字" } as Record<string, string>)[b.kind] ?? "物"})`;

/** 作品の、人物の登録のほかの説明の欄(名前と文章の組) */
function workFields(a: Artwork, cat: ArtCatalog): [string, string][] {
  const bg = a.background.id ? cat.backgrounds[a.background.id] : undefined;
  return [
    ["塗り方", a.style],
    ["場面の説明", bothTexts(a.scene)],
    ["背景の説明", bg ? placeText(bg) : bothTexts(a.background.text)],
    ...a.boxes.flatMap((b, i): [string, string][] => {
      const o = b.outfit?.id ? cat.outfits[b.outfit.id] : undefined;
      const at = `${boxAt(b, i)}の`;
      return [
        [`${at}していること・見た目`, bothTexts(b.action)],
        [`${at}文字`, b.text ?? ""],
        [`${at}衣装${o ? `「${o.name}」` : ""}`, b.outfit?.id ? bothTexts(o?.outfit) : bothTexts(b.outfit?.text)],
        [`${at}衣装の小物`, b.outfit?.id ? bothTexts(o?.accessories) : ""],
        ...(b.equipment ?? []).map((x): [string, string] => [`${at}装備品「${cat.equipment[x.id]?.name ?? x.name}」`, bothTexts(cat.equipment[x.id]?.description)]),
      ];
    }),
  ];
}

/** NSFW を使えない作品なら OFF にし、ON のときの英語を消して、日本語から訳し直すことにする */
export function limitNsfw(a: Artwork, cat: ArtCatalog): Artwork {
  if (!a.nsfw || !nsfwBlock(a, cat)) return a;
  const clear = (t: ArtText): ArtText => (t.ja.trim() ? { ...t, en: "", from: "" } : t);
  return {
    ...a,
    nsfw: false,
    scene: clear(a.scene),
    background: a.background.text ? { ...a.background, text: clear(a.background.text) } : a.background,
    boxes: a.boxes.map((b) => ({
      ...b,
      action: clear(b.action),
      ...(b.character?.text ? { character: { ...b.character, text: clear(b.character.text) } } : {}),
      ...(b.outfit?.text ? { outfit: { ...b.outfit, text: clear(b.outfit.text) } } : {}),
    })),
  };
}

/** NSFW を使えない作品の説明にあってはいけない、性的な言葉(色の名前の nude は除く) */
const SEXUAL_WORDS = new RegExp(
  [
    /\b(?:nsfw|nud(?:es?|ity)(?![ -](?:heels?|pumps?|shoes|lips?|lipstick|colou?r(?:ed)?|beige|pink|tone[ds]?|stockings|tights))|naked|topless|bottomless|unclothed|undress(?:ed|ing)|(?:without|no) (?:any )?clothes|wearing nothing|bare[ -](?:breasts?|chest(?:ed)?|butt(?:ocks)?)|boobs?|tits|cleavage|underboob|sideboob|nipples?|areolae?|genital(?:s|ia)?|vagina|pussy|penis|cock|semen|cum|sex|sexy|sexual(?:ly)?|erotic(?:ism|ally)?|hentai|porn\w*|orgasm\w*|masturbat\w*|intercourse|fellatio|blowjob|bondage|seductive(?:ly)?|panties|lingerie|underwear|urinat\w*|urine|pee(?:s|ing)?|piss\w*|upskirt)\b/,
    /全裸|半裸|裸(?![足眼電馬])|ヌード(?!ル|カラー|ベージュ)|乳首|乳輪|下乳|横乳|巨乳|胸の谷間|性器|陰部|陰茎|膣|セックス|性交|(?<!\p{Script=Han})性的|(?<!ピ)エロ|エッチ|官能|自慰|オナニー|射精|精液|変態|下着|ランジェリー|パンティ|おしっこ|放尿|失禁|小便/u,
  ]
    .map((r) => r.source)
    .join("|"),
  "iu",
);

/** ネガティブの使えないモデルに、一般向けだと伝える文 */
const SAFE_RULE = "Safe for all ages: everyone is fully clothed and nothing is sexual.";

/** 性的な言葉のある欄を「「…」の衣装(谷間、cleavage)」の形で並べる(どこを直せばよいか分かるように、全部を挙げる) */
function sexualPlaces(a: Artwork, cat: ArtCatalog): string {
  const people = a.boxes.flatMap((b): [string, string][] => {
    const c = b.character?.id ? cat.characters[b.character.id] : undefined;
    if (c) return characterFields(c.profile.name || "名前のないキャラクター", c.profile, c.appearance);
    return b.character?.text ? [["文章の人物の説明", bothTexts(b.character.text)]] : [];
  });
  const all = new RegExp(SEXUAL_WORDS.source, "giu");
  const found = [...people, ...workFields(a, cat)].flatMap(([label, text]) => {
    const words = [...new Set(normalize(text).match(all) ?? [])];
    return words.length ? [`${label}(${words.join("、")})`] : [];
  });
  return [...new Set(found)].join(" / ");
}

/** 枠の問題(消えた登録や、書いていない欄)を、枠ごとに並べる。なければ null */
export function boxProblems(a: Artwork, cat: ArtCatalog): string | null {
  const found = resolveBoxes(a, cat).flatMap((r, i) => (r.problem ? [`${boxAt(r.box, i)}:${r.problem}`] : []));
  return found.join(" / ") || null;
}

/**
 * 描く直前の確かめ。この作品を描けない理由(描けるなら null)。texts は、実際に渡す文(artworkPrompt の texts。エンハンサーの結果も含む)。
 * NSFW を OFF にしても、英語だけで書いた文や訳し損ねた文が残ることがあり、エンハンサーが言葉を足すこともあるので、渡す文そのものを見る
 */
export function drawBlock(a: Artwork, cat: ArtCatalog, texts: string[]): string | null {
  if (needsTranslation(a)) return "日本語を直した文が、まだ英語になっていません";
  // 画面でも止めるが、ブラウザーから頼まれたときなども、消えた登録を抜いたまま描かない
  const problems = boxProblems(a, cat);
  if (problems) return problems;
  const block = nsfwBlock(a, cat);
  if (a.nsfw) {
    if (block) return `NSFW を ON にして描けません:${block}`;
    const found = findMinor(texts.map((t) => ["モデルに渡す英語の説明", t]));
    return found ? `NSFW を ON にして描けません:${found}` : null;
  }
  if (!block) return null;
  const word = texts.map((t) => normalize(t).replaceAll(SAFE_RULE, "").match(SEXUAL_WORDS)?.[0]).find(Boolean);
  if (!word) return null;
  return `NSFW は OFF ですが、説明に性的な言葉(${word})があるので描けません。直す欄:${sexualPlaces(a, cat) || "モデルに渡す英語の説明"}。この作品で NSFW を使えない理由:${block}`;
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
  const age = promptAge(c.profile.age);
  // 18・19歳を girl / boy と書くと、背の低い人物が子供に描かれた
  const adult = isAdultAge(c.profile.age);
  const young = age > 0 && age < ADULT_AGE;
  const noun = female ? (young ? "girl" : adult ? "adult woman" : "woman") : male ? (young ? "boy" : adult ? "adult man" : "man") : adult ? "adult" : "person";
  return `a ${age > 0 ? `${age}-year-old ` : ""}${noun}`;
}

/**
 * 描くときの画風。人のいない作品では、顔や髪の描き方を除く。
 * NSFW が ON のときは、大人がはっきり大人に見えるように、目を大きく鼻を小さくする指定を使わない
 */
function drawStyle(a: Artwork): string {
  if (!a.boxes.some((b) => b.kind === "character")) return styleForThings(a.style);
  return a.nsfw ? styleWithoutFace(a.style) : a.style;
}

/**
 * 文章で書いた人物の呼び方(年齢の欄に数字があれば、それも書く)。
 * ライトノベル風では大人が若く描かれやすいので、18歳以上とはっきり分かれば、大人の顔と体つきだと伝える
 */
function textPerson(src: ArtBox["character"], style: string): string {
  const text = trimDot(src?.text?.en ?? "") || "a person";
  const age = promptAge(src?.age ?? "");
  const adult = isLightNovel(style) && isAdultAge(src?.age ?? "") ? ", mature adult face and adult body proportions, about 7 heads tall" : "";
  return age > 0 ? `${text} (${age} years old${adult})` : text;
}

/**
 * 大人だと伝える文(18歳以上とはっきり分かる人物だけ。ほかは空)。
 * 身長だけを伝えると、背の低い大人が子供の顔と体つきで描かれ、「大人」だけを伝えると背の高い頭身になった。
 * そこで、顔と体つきは大人、背の低さは頭身で伝える。「頭がやや大きく脚が短い」と書くと、目や髪の説明が細かい人物の頭が
 * 何倍にも大きく描かれたので、頭は小さいと伝える。
 * 頭身は 3D の目安の値を使い、なければ身長から決める。6.5 頭身より低くすると子供に見えるので、そこで止める
 */
export function adultText(p: Character["profile"], figure: Character["figure"], notHuman: boolean, style: string, height?: Appearance["height"], body?: Appearance["body"]): string {
  if (notHuman || !isAdultAge(p.age) || /chibi/i.test(style)) return "";
  const cm = figure?.heightCm ?? cmIn(bothTexts(height));
  // 日本人の成人の平均との差。性別が分からなければ女性の平均で見る(背を低く描きすぎないように)
  const male = /男|\bmale|\bman\b/i.test(p.gender) && !/女|female|woman/i.test(p.gender);
  const diff = cm === undefined ? 0 : cm - (male ? 171 : 158);
  const byHeight = diff >= -3 ? 7 : 6.5;
  const stature = diff <= -4 ? "Short " : diff >= 10 ? "Tall " : diff >= 4 ? "Slightly tall " : "";
  // 脚が長い、腰が高いと書いてある人物に、脚が短いとは伝えない
  const longLegs = /\blong(?:,? [\w-]+){0,2} legs|long-legged|short torso|(?:脚|足)[^、。]{0,6}長|腰[^、。]{0,6}高|胴[^、。]{0,6}短/i.test(bothTexts(body));
  const heads = Math.max(longLegs ? 7 : 6.5, figure?.heads ?? byHeight);
  const age = promptAge(p.age);
  const who = personWord({ profile: p, sheet: { notHuman } } as Character).replace(/^a /, "");
  const face = age < 30 ? "a young adult face with a defined jawline" : "a mature adult face with a defined jawline";
  return heads < 7
    ? `${stature}${who} with ${face}, a ${male ? "compact" : "petite"} adult figure with natural adult proportions, about ${heads} heads tall, a small head, adult shoulders and waistline`
    : `${stature}${who} with ${face} and adult body proportions, about ${heads} heads tall`;
}

/** 衣装の説明がないとき、体型を確かめる競技ウェアを着せてよいか。大人と分かり(adult は adultText の結果)、NSFW の確かめと同じ欄と、シートに描く物に、幼い見た目の言葉がない人物だけ */
export const bodyWearOk = (adult: string, p: Character["profile"], a: Appearance, style: string, sheet: Character["sheet"]): boolean =>
  !!adult &&
  !childlikeStyle(style) &&
  !findMinor([
    ["塗り方", style],
    ...characterFields("", p, a),
    ["装備品", bothTexts(a.equipment)],
    ...[...(sheet.expressions ?? []), ...(sheet.details ?? [])].map((x): [string, string] => ["シート", bothTexts(x)]),
  ]);

/** 文章に書いてある身長(cm)。なければ undefined */
function cmIn(text: string): number | undefined {
  const cm = Number(normalize(text).match(/(\d{2,3}(?:\.\d+)?)\s*(?:cm|センチ)/i)?.[1]);
  return cm > 0 ? cm : undefined;
}

/** 枠の人物の身長(cm)。登録したキャラクターは 3D の目安か身長の説明、文章の人物は文章から読む。分からなければ undefined */
function boxHeightCm(b: ArtBox, cat: ArtCatalog): number | undefined {
  const c = b.character?.id ? cat.characters[b.character.id] : undefined;
  if (c?.figure?.heightCm) return c.figure.heightCm;
  return cmIn(bothTexts(c ? c.appearance.height : b.character?.text));
}

/**
 * 人物の枠の高さを、身長の比にそろえる(背丈は、説明の数字より枠の大きさで決まるため)。
 * 足元は一番下の枠に合わせるが、画像の端に付くと膝下が切れたので、下に余白を残す。一番高い人は枠の高さをそのまま使う。全身が入る枠のつもりで計算する。
 * 幅が広い枠は、中心をそのままに立ち姿1人分まで狭める(広いと、人が増えたり足元が切れたりした)。
 * 身長の分からない人物の枠は変えない。そろえられる人物が2人いなければ null
 */
export function fitHeights(a: Artwork, cat: ArtCatalog): { boxes: ArtBox[]; heights: string[]; unknown: number } | null {
  const people = a.boxes.filter((b) => b.kind === "character");
  const known = people.flatMap((b) => {
    const cm = boxHeightCm(b, cat);
    return cm ? [{ b, cm }] : [];
  });
  if (known.length < 2) return null;
  const tallest = Math.max(...known.map((k) => k.cm));
  const bottom = Math.min(950, Math.max(...known.map((k) => k.b.bbox[2])));
  const full = Math.min(bottom - 20, Math.max(...known.map((k) => k.b.bbox[2] - k.b.bbox[0])));
  const top = new Map(known.map((k) => [k.b.id, Math.round(bottom - (full * k.cm) / tallest)]));
  const [w, h] = ART_SIZE[a.aspect];
  const fit = (b: ArtBox): Box1000 => {
    const y0 = top.get(b.id)!;
    const [, x0, , x1] = b.bbox;
    const half = Math.min(x1 - x0, ((bottom - y0) * h * 0.42) / w) / 2;
    const c = (x0 + x1) / 2;
    return [y0, Math.round(c - half), bottom, Math.round(c + half)];
  };
  return {
    boxes: a.boxes.map((b) => (top.has(b.id) ? { ...b, bbox: fit(b) } : b)),
    heights: known.map((k) => `${resolveCharacter({ ...k.b, outfit: undefined }, cat).name} ${k.cm}cm`),
    unknown: people.length - known.length,
  };
}

/** 全身の立ち姿の枠で、顔まわりの説明に使う語数の目安 */
const HEAD_WORDS = { hair: 28, eyes: 6, face: 8 } as const;

/** 文の途中で切らずに、語数の目安まで前から使う(最初の文は必ず残す) */
function leadSentences(text: string, max: number): string {
  let words = 0;
  const out: string[] = [];
  for (const s of text.trim().split(/(?<=\.)\s+/)) {
    words += s.split(/\s+/).length;
    if (out.length && words > max) break;
    out.push(s);
  }
  return out.join(" ");
}

/**
 * 全身の立ち姿の枠では、髪・目・顔の説明を短くする。瞳のハイライトやまつ毛まで細かく書くと、
 * 頭だけが何倍にも大きくなったり、同じ人物の頭が2つ描かれたりした(全身では、その細部は見えない)
 */
function shortenHead(a: Appearance): Appearance {
  const next = { ...a };
  for (const k of ["hair", "eyes", "face"] as const) next[k] = { ...a[k], en: leadSentences(a[k].en, HEAD_WORDS[k]) };
  return next;
}

/** 全身の立ち姿になる、縦長の枠 */
function isStanding(b: ArtBox, aspect: Artwork["aspect"]): boolean {
  const [w, h] = ART_SIZE[aspect];
  const [y0, x0, y1, x1] = b.bbox;
  return (y1 - y0) * h >= 1.8 * (x1 - x0) * w;
}

/** 枠を描くための中身。name は画面と履歴に出す配役 */
export interface ResolvedBox {
  box: ArtBox;
  caption: string;
  name: string;
  /** 描けない理由(キャラクターを選んでいない、消えた、など)。いくつかあれば「。」でつなぐ */
  problem?: string;
}

/** 人物の枠の外見と配役 */
function resolveCharacter(b: ArtBox, cat: ArtCatalog, style = "", standing = false): { appearance: string; who: string; name: string; problems: string[] } {
  const src = b.character ?? {};
  let appearance: Appearance | null = null;
  let who = "a person";
  let name = "";
  const o = b.outfit?.id ? cat.outfits[b.outfit.id] : undefined;
  const noOutfit = b.outfit?.id && !o ? ["選んだ衣装が見つかりません"] : [];
  if (src.id) {
    const c = cat.characters[src.id];
    if (!c) return { appearance: "", who, name: "(消えたキャラクター)", problems: ["選んだキャラクターが見つかりません", ...noOutfit] };
    // 外見の装備品は持たせない(場面に合わない武器まで描かれるため)。持たせるのは、枠で選んだ装備品だけ(heldItems)
    appearance = { ...c.appearance, equipment: { ja: "", en: "" } };
    who = personWord(c);
    // 大人の人物は、顔と頭身も書く(背の低い大人が子供に描かれないように)
    const adult = adultText(c.profile, c.figure, c.sheet.notHuman, style, c.appearance.height, c.appearance.body);
    if (adult) who = `a ${adult.charAt(0).toLowerCase()}${adult.slice(1)}`;
    name = c.profile.name || "名前のないキャラクター";
  } else if (src.text?.en.trim()) {
    name = src.text.ja.trim().slice(0, 16) || "文章の人物";
    who = textPerson(src, style);
  } else {
    return { appearance: "", who, name: "(人物なし)", problems: ["人物を選ぶか、外見を書いてください", ...noOutfit] };
  }
  let outfitName = "";
  if (noOutfit.length) return { appearance: "", who, name, problems: noOutfit };
  if (o) {
    outfitName = o.name;
    if (appearance) appearance = wearOutfit(appearance, o).next;
    else who = `${who}, wearing ${trimDot(o.outfit.en)}${o.accessories.en.trim() ? `, with ${trimDot(o.accessories.en)}` : ""}`;
  } else if (b.outfit?.text?.en.trim()) {
    outfitName = b.outfit.text.ja.trim().slice(0, 16) || "文章の衣装";
    if (appearance) appearance = { ...appearance, outfit: { ja: b.outfit.text.ja, en: b.outfit.text.en }, accessories: { ja: "", en: "" } };
    else who = `${who}, wearing ${trimDot(b.outfit.text.en)}`;
  }
  return { appearance: appearance ? appearanceText(standing ? shortenHead(appearance) : appearance) : "", who, name: outfitName ? `${name}(${outfitName})` : name, problems: [] };
}

/** 英語で並べる(「A」「A; and B」「A; B; and C」) */
const listEn = (l: string[]) => (l.length < 2 ? l.join("") : `${l.slice(0, -1).join("; ")}; and ${l.at(-1)}`);

/**
 * 枠の人物に持たせる、登録した装備品の説明(選んでいなければ en は空)。
 * 背負う・腰に差す・腕に付ける物もあるので、手に持つとは書かない。持ち方は「していること」に任せる
 */
export function heldItems(b: ArtBox, cat: ArtCatalog): { en: string; names: string[]; problems: string[] } {
  const names = (b.equipment ?? []).map((x) => cat.equipment[x.id]?.name ?? x.name);
  const parts: string[] = [];
  const problems: string[] = [];
  for (const x of b.equipment ?? []) {
    const e = cat.equipment[x.id];
    const text = trimEquipment(e?.description.en ?? "");
    if (!e) problems.push(`選んだ装備品「${x.name}」が見つかりません`);
    else if (!text) problems.push(`装備品「${e.name}」に英語の説明がありません(左の「装備品」の画面で書けます)`);
    else parts.push(text);
  }
  return { en: parts.length ? `Carrying this equipment: ${listEn(parts)}.` : "", names, problems };
}

/**
 * 見開きのときだけ足す文。「中央の縦の帯」と書くと、そこに縦の継ぎ目や線が描かれた(9枚中4枚)ので、
 * 中央の幅は書かずに、景色が続くことと、主役を中央から外すことだけを伝える
 */
const SPREAD_RULE = "A single panoramic view with the same unbroken scenery and sky across the whole picture. The subjects are placed off-center, with open scenery between them.";

/** 枠ごとの説明を作る */
export function resolveBoxes(a: Artwork, cat: ArtCatalog): ResolvedBox[] {
  return a.boxes.map((b) => {
    const action = trimDot(b.action.en);
    if (b.kind === "text") {
      const text = (b.text ?? "").trim();
      return { box: b, caption: `${action || "Text"}, ${placeOf(b.bbox)}`, name: `文字:${text.slice(0, 12)}`, ...(text ? {} : { problem: "描く文字を書いてください" }) };
    }
    if (b.kind === "object") return { box: b, caption: `${action}, ${placeOf(b.bbox)}`, name: `物:${b.action.ja.slice(0, 12)}`, ...(action ? {} : { problem: "描く物を書いてください" }) };
    const r = resolveCharacter(b, cat, a.style, isStanding(b, a.aspect));
    const held = heldItems(b, cat);
    const caption = [`${r.who.charAt(0).toUpperCase()}${r.who.slice(1)}${action ? `, ${action}` : ""}, ${placeOf(b.bbox)}.`, held.en, r.appearance].filter(Boolean).join(" ");
    return { box: b, caption, name: `${r.name}${held.names.length ? `・装備${held.names.map((n) => `「${n}」`).join("")}` : ""}`, problem: [...r.problems, ...held.problems].join("。") || undefined };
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
 * 外見は枠の説明に入れるので渡さない(書き直した文が、枠の外見と食い違わないように)。
 * 装備品は、枠と同じ説明を渡す。中身を伏せたり、書き足しを禁じたりすると、「武器はない」「大きな荷物を背負う」などと書かれ、枠と食い違った。
 * そのとき物の枠も渡す(「ほかに物はない」と書かれるため)。装備品を選んでいない作品では、どちらも渡さない(渡す文をこれまでと変えない)
 */
export function enhancerInput(a: Artwork, cat: ArtCatalog): string {
  const boxes = resolveBoxes(a, cat);
  const equipped = boxes.some((r) => r.box.equipment?.length);
  const objects = equipped ? boxes.filter((r) => r.box.kind === "object").map((r) => r.caption) : [];
  const bg = backgroundText(a, cat);
  const who = boxes
    .filter((r) => r.box.kind === "character")
    .map((r) => {
      const c = r.box.character?.id ? cat.characters[r.box.character.id] : undefined;
      const person = c ? personWord(c) : textPerson(r.box.character, a.style);
      const held = heldItems(r.box, cat).en;
      return `${person}${trimDot(r.box.action.en) ? ` ${trimDot(r.box.action.en)}` : ""}${held ? `, ${held.charAt(0).toLowerCase()}${trimDot(held).slice(1)}` : ""} (${placeOf(r.box.bbox).replace(/^placed /, "")})`;
    });
  return [
    trimDot(a.style) ? `${trimDot(drawStyle(a))}.` : "",
    trimDot(a.scene.en) ? `${trimDot(a.scene.en)}.` : "",
    bg ? `Background: ${bg}.` : "",
    who.length ? `People: ${who.join("; ")}.` : "",
    // 服や髪を書き足すと、枠に入れた登録の外見と食い違った(黒い靴下など)
    who.length ? "Describe the setting, lighting, mood and the poses, but do not describe the people's hair, faces or clothing (they are specified separately)." : "",
    isSpread(a) ? "The picture is a single panoramic view with unbroken scenery; the subjects are placed off-center, with open scenery between them." : "",
    objects.length ? `Objects: ${objects.join("; ")}.` : "",
    equipped ? `Keep the equipment${objects.length ? " and the objects" : ""} exactly as written here.` : "",
  ]
    .filter(Boolean)
    .join(" ");
}

/**
 * 作品のプロンプト。MOSS-Image は枠の位置を JSON レイアウトで渡し、ほかのモデルは位置を言葉で書く。
 * enhanced があれば、全体の説明をエンハンサーが書き直した文にする(枠はそのまま)
 */
export function artworkPrompt(a: Artwork, cat: ArtCatalog, engine: EngineDef, enhanced?: string): { prompt: string; boxes: ResolvedBox[]; texts: string[] } {
  const boxes = resolveBoxes(a, cat);
  const people = boxes.filter((r) => r.box.kind === "character").length;
  const texts = boxes.filter((r) => r.box.kind === "text");
  const bg = backgroundText(a, cat);
  const rules = [
    people ? `${people === 1 ? "One person" : `${people} people`} in the scene${people > 1 ? ", each one different as described" : ""}; no other people.` : "",
    texts.length ? `Only this text in the image: ${texts.map((t) => `"${(t.box.text ?? "").trim()}"`).join(", ")}.` : "No text, no letters, no signature.",
    "Not a character sheet: one scene, no panels, no multiple views.",
    isSpread(a) ? SPREAD_RULE : "",
    // 否定のプロンプトを使えないモデルでは、ここで一般向けと伝える
    !engine.negative && nsfwBlock(a, cat) ? SAFE_RULE : "",
  ];
  const summary = (
    enhanced?.trim()
      ? [enhanced.trim(), ...rules]
      : [
          trimDot(a.style) ? `${trimDot(drawStyle(a))}.` : "",
          `A single finished illustration${trimDot(a.scene.en) ? `: ${trimDot(a.scene.en)}` : ""}.`,
          bg ? `Background: ${bg}.` : "",
          ...rules,
        ]
  )
    .filter(Boolean)
    .join("\n");
  // 確かめに使う、JSON などにする前の文(drawBlock)
  const parts = [summary, ...boxes.flatMap((r) => [r.caption, r.box.kind === "text" ? (r.box.text ?? "") : ""])].filter((t) => t.trim());
  if (!boxes.length) return { prompt: summary, boxes, texts: parts };
  if (engine.id !== "moss") {
    // 枠を言葉で並べる(MiniMax-H3-Image などは JSON レイアウトを読まない)
    const lines = boxes.map((r) => (r.box.kind === "text" ? `Text "${(r.box.text ?? "").trim()}": ${r.caption}.` : `${r.caption}`));
    return { prompt: [summary, ...lines].join("\n"), boxes, texts: parts };
  }
  const [w, h] = engine.drawSize(...ART_SIZE[a.aspect]);
  const items = boxes.flatMap((r) => {
    const bbox = pixelBox(r.box.bbox, w, h);
    const lines = r.box.role === "title" ? titleLines(r.box.text ?? "") : [];
    if (lines.length > 1) {
      const [y0, x0, y1, x1] = r.box.bbox;
      const step = (y1 - y0) / lines.length;
      return lines.map((text, i) => ({
        label: "text",
        caption: `${r.caption}. Line ${i + 1} of ${lines.length} of one title, all lines in the same lettering.`,
        text,
        bbox: pixelBox([Math.round(y0 + i * step), x0, Math.round(y0 + (i + 0.92) * step), x1], w, h),
      }));
    }
    if (r.box.kind === "text") return { label: "text", caption: `${r.caption}.`, text: (r.box.text ?? "").trim(), bbox };
    return { label: r.box.kind, caption: r.box.kind === "object" ? `${r.caption}.` : r.caption, bbox };
  });
  return { prompt: JSON.stringify({ summary: { caption: summary }, items, bbox_coord_space: "abs_centralized", bbox_format: "yxyx" }), boxes, texts: parts };
}

/** 作品の否定のプロンプト。NSFW が OFF なら nsfw などを足し、ON なら既定の否定から nsfw を外す */
export const artworkNegative = (a: Artwork) =>
  [
    a.nsfw ? DEFAULT_NEGATIVE.replace(/^nsfw,\s*/, "") : `nsfw, nude, explicit, ${DEFAULT_NEGATIVE.replace(/^nsfw,\s*/, "")}`,
    a.boxes.some((b) => b.kind === "character") ? styleNegative(a.style) : "",
    "character sheet, reference sheet, multiple views, split screen, panels",
    isSpread(a) ? "vertical dividing line, center seam, diptych" : "",
    a.boxes.some((b) => b.kind === "text") ? "" : "text, letters",
  ]
    .filter(Boolean)
    .join(", ");

/** 作った画像の記録 */
export const artImage = (input: Omit<ArtImage, "id" | "file" | "createdAt">): ArtImage => {
  const id = newId();
  return { id, file: `sheets/${id}.png`, createdAt: new Date().toISOString(), ...input };
};
