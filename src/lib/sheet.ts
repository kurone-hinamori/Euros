import type { Appearance, AppearanceKey, BodyShape, Box1000, Expression, Figure, Profile, ReferenceImage, Revision, SheetDetail, SheetLayout, SheetOptions } from "../types";
import { APPEARANCE_KEYS, SHEET_LAYOUT } from "../types";
import { DEFAULT_NEGATIVE, type EngineDef, engineOf } from "./comfy";

// キャラクターシートのプロンプト。
// 構成 2(v0.6.0 から):左上にノーマル顔のアップ、左下にプロフィールの文字、右上に正面・横・背面の全身、右下に表情と備考(細部の拡大図)。
// 構成 1(v0.5 まで):左に正面・横・背面、右上に表情一覧、右下に衣装・小物・装備品。前の版を直すときだけ使う。

/**
 * 側面図の向き。体の左側を見せて、前が画像の左に来るようにそろえる。
 * 「facing right」だけでは左右が決まらなかったので、顔とつま先の向きも書く
 */
const SIDE_VIEW = "side view in strict profile facing left (nose, chest and toes point toward the left edge of the image)";

/** シートの仕上がりの大きさ(3:2) */
export const SHEET_SIZE: [number, number] = [2304, 1536];

export const DEFAULT_EXPRESSIONS: Expression[] = [
  { ja: "ノーマル", en: "neutral" },
  { ja: "笑顔", en: "happy smile" },
  { ja: "泣き顔", en: "crying with tears" },
  { ja: "軽蔑する顔", en: "contemptuous look, looking down with disdain" },
  { ja: "ドヤ顔", en: "smug proud face, confident grin" },
  { ja: "困り顔", en: "troubled face, worried eyebrows" },
];

/** 備考に描ける細部の数 */
export const MAX_DETAILS = 4;

export const DEFAULT_SHEET: SheetOptions = { expressions: DEFAULT_EXPRESSIONS, notHuman: false, details: [] };

/**
 * ライトノベル風。「日本のアニメのイラスト」とだけ書くと、鼻筋や唇を描き込んだ写実寄りの顔になりやすかったので、目・鼻・口の描き方まで書く。
 * 「light novel」とは書かない。表紙のように、同じ人物が後ろに大きく重なったり、勝手な文字が入ったりしやすくなる(40枚中4枚。書かなければ、ほかの画風と同じ1枚)
 */
const LN_BASE = "Modern Japanese anime illustration";
const LN_FACE = "large expressive eyes, tiny simplified nose and small mouth";
const LN_PAINT = "delicate thin line art, glossy hair highlights, soft cel shading, bright clean colors";

/** 画風。先頭が、各画面で新しく作るときの既定 */
export const STYLE_PRESETS: { label: string; en: string }[] = [
  { label: "ライトノベル風", en: `${LN_BASE}, ${LN_FACE}, ${LN_PAINT}` },
  { label: "アニメ(柔らかい塗り)", en: "Japanese anime illustration style, clean line art, soft gradient shading, gentle lighting" },
  { label: "アニメ(セル塗り)", en: "Japanese anime style, clean thin line art, flat cel shading, soft natural colors" },
  { label: "セミリアル", en: "semi-realistic digital painting, detailed rendering, soft studio lighting" },
  { label: "デフォルメ", en: "cute chibi style with big head and small body, simple clean line art, flat colors" },
];

export const isLightNovel = (style: string) => style.includes(LN_FACE) || /light novel/i.test(style);

/** 顔の描き方(大きな目、小さな鼻)を除いた画風 */
export const styleWithoutFace = (style: string) => style.replace(`${LN_FACE}, `, "");

/** 人を描かない画像の画風。顔や髪の描き方が入っていると、人が描かれることがある */
export const styleForThings = (style: string) => styleWithoutFace(style).replace("glossy hair highlights, ", "");

/** 画風に合わせて避けるもの(人を描く画像だけ) */
export const styleNegative = (style: string) =>
  isLightNovel(style) ? "western cartoon, american comic style, western animation, realistic, semi-realistic, 3d, thick lips, detailed nose" : "";

const EN_LABEL: Record<AppearanceKey, string> = {
  hair: "Hair",
  eyes: "Eyes",
  face: "Face",
  skin: "Skin",
  height: "Height",
  body: "Body",
  outfit: "Outfit",
  accessories: "Accessories",
  equipment: "Equipment",
  other: "Other",
};

const trimDot = (t: string) => t.trim().replace(/[.。]+$/, "");

/** 外見の説明(英語)。空の項目は除く */
export const appearanceText = (a: Appearance) =>
  APPEARANCE_KEYS.filter((k) => a[k].en.trim())
    .map((k) => `${EN_LABEL[k]}: ${trimDot(a[k].en)}.`)
    .join(" ");

/** 「none」「no hair」のように、ないと書いてある項目か */
const isNone = (en: string) => /^(?:none|nothing|n\/a|not applicable|no [a-z]+)$/i.test(trimDot(en));
/** 人ではないキャラクターの外見。ない項目を「Hair: none」と書くと、かえって髪や服が描かれたので除く */
const withoutNone = (a: Appearance): Appearance => Object.fromEntries(APPEARANCE_KEYS.map((k) => [k, isNone(a[k].en) ? { ...a[k], en: "" } : a[k]])) as Appearance;

/** 構成 1 の区画(0〜1000 の [上, 左, 下, 右]) */
const VIEWS: { box: Box1000; en: string }[] = [
  { box: [30, 10, 970, 200], en: "full-body front view, standing straight, arms relaxed" },
  { box: [30, 205, 970, 395], en: `full-body ${SIDE_VIEW}, standing straight` },
  { box: [30, 400, 970, 590], en: "full-body back view, standing straight" },
];
const EXPRESSION_AREA: Box1000 = [30, 615, 540, 990];
const DETAIL_AREA: Box1000 = [570, 615, 970, 990];

/** 衣装・小物・装備品の区画に描くものの種類 */
export type DetailKey = "outfit" | "accessories" | "equipment";

/**
 * 衣装・小物・装備品の区画に描くもの。
 * 「衣装の部分の拡大図」とまとめて頼むと、服を切り取った布の断片のような絵になりやすかったので、
 * 人が着ていない衣装の全体と、単体の小物・装備品に分けて頼む。
 * 衣装は左、小物と装備品は右に縦に並べる(剣や杖は横長の枠に横向きで描ける)
 */
export function detailParts(
  a: Partial<Pick<Appearance, DetailKey>>,
  notHuman: boolean,
  area: Box1000 = DETAIL_AREA,
): { key: DetailKey; box: Box1000; caption: string; summary: string }[] {
  const text = (k: DetailKey) => trimDot(a[k]?.en ?? "");
  const outfit = text("outfit");
  const parts = {
    outfit: {
      caption: notHuman
        ? `The character's worn items on their own, without the character, each drawn whole and uncropped: ${outfit}.`
        : `The complete outfit on its own, laid out flat with no person wearing it, every garment drawn whole and uncropped: ${outfit}.`,
      summary: `the complete outfit laid out flat without a person (${outfit})`,
    },
    accessories: {
      caption: `The accessories drawn as whole standalone objects, uncropped, nobody holding them: ${text("accessories")}.`,
      summary: `the accessories as whole standalone objects (${text("accessories")})`,
    },
    equipment: {
      caption: `The handheld equipment drawn as whole standalone objects lying flat, uncropped, nobody holding them: ${text("equipment")}.`,
      summary: `the handheld equipment as whole standalone objects (${text("equipment")})`,
    },
  };
  const [y0, x0, y1, x1] = area;
  const side = (["accessories", "equipment"] as const).filter((k) => text(k));
  const left: DetailKey[] = outfit ? ["outfit"] : [];
  // 右の列の物を、縦に分けて並べる
  const stack = (keys: readonly DetailKey[], bx0: number, bx1: number) => {
    const h = (y1 - y0) / keys.length;
    return keys.map((k, i) => ({ key: k, box: [Math.round(y0 + i * h + (i ? 5 : 0)), bx0, Math.round(y0 + (i + 1) * h - (i < keys.length - 1 ? 5 : 0)), bx1] as Box1000, ...parts[k] }));
  };
  if (!left.length) return stack(side, x0, x1);
  if (!side.length) return [{ key: "outfit", box: area, ...parts.outfit }];
  const split = Math.round(x0 + (x1 - x0) * (side.length > 1 ? 0.52 : 0.58));
  return [{ key: "outfit", box: [y0, x0, y1, split - 5] as Box1000, ...parts.outfit }, ...stack(side, split + 5, x1)];
}

/** 構成 2 の区画 */
const L2 = {
  face: [20, 10, 540, 290] as Box1000,
  text: [570, 10, 980, 290] as Box1000,
  views: [
    { box: [20, 310, 600, 533] as Box1000, en: "full-body front view, standing straight, arms relaxed" },
    { box: [20, 540, 600, 763] as Box1000, en: `full-body ${SIDE_VIEW}, standing straight` },
    { box: [20, 770, 600, 990] as Box1000, en: "full-body back view, standing straight" },
  ],
  /** 表情と備考を合わせた区画(備考がなければ表情だけで使う) */
  bottom: [620, 310, 980, 990] as Box1000,
  /** 備考があるときの表情の右端と備考の左端 */
  split: 760,
};

/** 範囲を選ぶときの区画(シートの構成ごと) */
const REGIONS: Record<SheetLayout, { label: string; box: Box1000 }[]> = {
  1: [
    { label: "正面", box: [0, 0, 1000, 202] },
    { label: "横", box: [0, 198, 1000, 398] },
    { label: "背面", box: [0, 394, 1000, 600] },
    { label: "表情一覧", box: [0, 600, 555, 1000] },
    { label: "衣装・小物", box: [555, 600, 1000, 1000] },
  ],
  2: [
    { label: "顔", box: [0, 0, 555, 300] },
    { label: "プロフィール", box: [555, 0, 1000, 300] },
    { label: "正面", box: [0, 300, 610, 537] },
    { label: "横", box: [0, 537, 610, 767] },
    { label: "背面", box: [0, 767, 610, 1000] },
    { label: "表情一覧", box: [610, 300, 1000, 767] },
    { label: "備考", box: [610, 767, 1000, 1000] },
  ],
};

type LayoutItem = { label: string; caption: string; bbox: number[] };

/** 使わない枠に付ける説明 */
const BLANK_AREA = "Empty blank white area. Nothing is drawn here.";
/** 備考の細部の枠か(使わない枠は数えない) */
const isDetailItem = (x: LayoutItem) => x.label === "object" && x.caption !== BLANK_AREA;

/**
 * その版のシートの区画。構成 2 でも備考の有無と表情の数で位置が変わる(layout2Boxes)ので、
 * 描いたときのプロンプトに残る枠の位置から求める。参照や範囲で直した版は、元にした版と同じ並びになる
 */
export function sheetRegions(rev: Revision, revisions: Revision[]): { label: string; box: Box1000 }[] {
  if ((rev.layout ?? 1) === 1) return REGIONS[1];
  let src: Revision | undefined = rev;
  for (let i = 0; src && (src.method === "reference" || src.method === "redraw") && i < revisions.length; i++) {
    const parent: string | undefined = src.parentId;
    src = revisions.find((r) => r.id === parent);
  }
  if (!src || src.engine !== "moss" || !src.prompt.startsWith("{")) return REGIONS[2];
  try {
    const items = (JSON.parse(src.prompt) as { items: LayoutItem[] }).items;
    const [w, h] = engineOf("moss").drawSize(...SHEET_SIZE);
    // 枠より少し広くとる(枠からはみ出して描くことがあるため)
    const PAD = 8;
    const box = ([y0, x0, y1, x1]: number[]): Box1000 => [
      Math.max(0, Math.round(((y0 + h / 2) * 1000) / h) - PAD),
      Math.max(0, Math.round(((x0 + w / 2) * 1000) / w) - PAD),
      Math.min(1000, Math.round(((y1 + h / 2) * 1000) / h) + PAD),
      Math.min(1000, Math.round(((x1 + w / 2) * 1000) / w) + PAD),
    ];
    const [face, front, side, back, ...exp] = items.filter((x) => x.label === "character").map((x) => box(x.bbox));
    // 形に合わせて小さくした三面図の枠(shapedView)は、マスの全体を選べるように、顔の枠と同じ高さから広げる
    for (const v of [front, side, back]) {
      if (exp.length && v[0] > face[0] + 20) [v[0], v[2]] = [face[0], v[0] + v[2] - face[0]];
      const [half, cx] = [(side[3] - side[1]) / 2, (v[1] + v[3]) / 2];
      if (v[3] - v[1] < half * 2) [v[1], v[3]] = [Math.round(cx - half), Math.round(cx + half)];
    }
    const text = items.find((x) => x.label === "text");
    // v0.7.1 までのシート(立ち姿の枠が広い)は、決まった位置
    if (!exp.length || front[3] - front[1] > 200) return REGIONS[2];
    const notes = items.filter(isDetailItem).map((x) => box(x.bbox));
    return [
      { label: "顔", box: face },
      ...(text ? [{ label: "プロフィール", box: box(text.bbox) }] : []),
      { label: "正面", box: front },
      { label: "横", box: side },
      { label: "背面", box: back },
      { label: "表情一覧", box: [exp[0][0], exp[0][1], exp[exp.length - 1][2], Math.max(...exp.map((b) => b[3]))] },
      ...(notes.length ? [{ label: "備考", box: [notes[0][0], notes[0][1], notes[notes.length - 1][2], notes[0][3]] as Box1000 }] : []),
    ];
  } catch {
    return REGIONS[2];
  }
}

// ---------------------------------------------------------------- プロフィールの文字(構成 2)

const isFemale = (gender: string) => /女|female|woman|girl/i.test(gender);
const cm = (v: number | undefined) => (v === undefined ? "" : `${v}cm`);

/**
 * シートの左下に描かせるプロフィールの文字(1行ずつ)。空の項目は書かない。
 * バスト・ウエスト・ヒップは女性のときだけ書く
 */
export function profileLines(p: Pick<Profile, "name" | "reading" | "age" | "gender" | "species">, figure: Figure | undefined, notHuman: boolean): string[] {
  const t = (v: string) => v.trim();
  const age = t(p.age);
  const lines = [
    t(p.name) && `名前：${t(p.name)}${t(p.reading) ? `（${t(p.reading)}）` : ""}`,
    age && `年齢：${age}${/^\d+$/.test(age) ? "歳" : ""}`,
    t(p.gender) && `性別：${t(p.gender)}`,
    t(p.species) && `種族：${t(p.species)}`,
    !notHuman && figure?.heightCm !== undefined && `身長：${cm(figure.heightCm)}`,
  ];
  if (!notHuman && figure && isFemale(p.gender)) {
    const bust =
      figure.bustTopCm !== undefined && figure.bustUnderCm !== undefined
        ? `トップ${cm(figure.bustTopCm)}/アンダー${cm(figure.bustUnderCm)}`
        : cm(figure.bustTopCm ?? figure.bustUnderCm);
    lines.push(bust && `バスト：${bust}`, figure.waistCm !== undefined && `ウエスト：${cm(figure.waistCm)}`, figure.hipCm !== undefined && `ヒップ：${cm(figure.hipCm)}`);
  }
  return lines.filter((l): l is string => !!l);
}

/** 表情の区画の列の数(3列に並べる) */
const gridCols = (n: number) => Math.min(3, Math.max(1, n));

/** 表情の区画の場所の英語(「top row, left」など)。並べ方は expressionBoxes と同じ */
function gridPlace(i: number, n: number): string {
  const cols = gridCols(n);
  const rows = Math.ceil(n / cols);
  const r = Math.floor(i / cols);
  const c = i % cols;
  const row = rows === 1 ? "" : rows === 2 ? ["top row", "bottom row"][r] : r === 0 ? "top row" : r === rows - 1 ? "bottom row" : rows === 3 ? "middle row" : `row ${r + 1}`;
  const col = cols === 1 ? "" : cols === 2 ? ["left", "right"][c] : ["left", "middle", "right"][c];
  return [row, col].filter(Boolean).join(", ");
}

/**
 * 表情の並び。並べた語だけを伝えると、どの顔がどの表情か分からず、隣の表情と混ざった。
 * 段ごとに、左から順に書く
 */
function expressionLayout(exps: string[]): string {
  const cols = gridCols(exps.length);
  const rows = Math.ceil(exps.length / cols);
  if (rows === 1) return `from left to right: ${exps.join("; ")}`;
  return Array.from({ length: rows }, (_, r) => {
    const name = gridPlace(r * cols, exps.length).split(",")[0];
    return `${name} from left to right: ${exps.slice(r * cols, (r + 1) * cols).join("; ")}`;
  }).join(". ");
}

/** 下絵に先に取っておく表情の枠の数。備考は MAX_DETAILS */
const EXP_SLOTS = 9;

/** 表情の並び(3列の枠に、左上から順に入れるとき) */
const slotLayout = (exps: string[]): string =>
  ["top row", "middle row", "bottom row"]
    .map((name, r) => [name, exps.slice(r * 3, (r + 1) * 3)] as const)
    .filter(([, row]) => row.length)
    .map(([name, row]) => `${name} from left to right: ${row.join("; ")}`)
    .join(". ");

/** 編集で表情を変えたときに伝える英語(変わった顔の場所と、前後の表情) */
export function expressionChanges(before: Expression[], after: Expression[]): string[] {
  const b = before.map((e) => trimDot(e.en));
  const a = after.map((e) => trimDot(e.en));
  if (JSON.stringify(a) === JSON.stringify(b)) return [];
  // 数が変わったら、並び全体を伝える
  if (a.length !== b.length) return [`the face grid now has ${a.length} close-ups, ${expressionLayout(a)}`];
  return a.flatMap((e, i) =>
    e === b[i] ? [] : [`the face close-up in the ${gridPlace(i, a.length)} of the face grid: change its expression from "${b[i]}" to "${e}", and keep the other faces as they are`],
  );
}

/** 顔の枠の、高さに対する幅の上限(画素の比) */
const FACE_RATIO = 1.25;

/**
 * 表情の区画を3列に並べる。
 * 横に長い枠を渡すと、1つの枠に同じ顔を2〜3つ並べて埋めた(9個の表情が18個になった)ので、
 * 枠の幅を高さに合わせて狭め、区画の中央に置く
 */
function expressionBoxes(n: number, area: Box1000 = EXPRESSION_AREA): Box1000[] {
  const cols = gridCols(n);
  const rows = Math.ceil(n / cols);
  const [y0, x0, y1, x1] = area;
  const w = (x1 - x0) / cols;
  const h = (y1 - y0) / rows;
  return Array.from({ length: n }, (_, i) => {
    const r = Math.floor(i / cols);
    const c = i % cols;
    const fw = Math.min(w - 8, ((h - 8) * FACE_RATIO * SHEET_SIZE[1]) / SHEET_SIZE[0]);
    const cx = x0 + (c + 0.5) * w;
    return [Math.round(y0 + r * h + 4), Math.round(cx - fw / 2), Math.round(y0 + (r + 1) * h - 4), Math.round(cx + fw / 2)] as Box1000;
  });
}

/** 0〜1000 の [上, 左, 下, 右] を、画像の中心を原点にした画素に直す(ComfyUI の MOSS-Image Layout Prompt と同じ) */
function pixelBox([y0, x0, y1, x1]: Box1000, width: number, height: number): number[] {
  const at = (v: number, size: number, round: (n: number) => number) => round(Math.round(((v * size) / 1000) * 1e9) / 1e9) - Math.floor(size / 2);
  return [at(y0, height, Math.floor), at(x0, width, Math.floor), at(y1, height, Math.ceil), at(x1, width, Math.ceil)];
}

const USE_EN: Record<ReferenceImage["use"], string> = {
  all: "shows this character. Keep the same face, hairstyle, outfit and colors",
  face: "is a reference for the face and hairstyle only",
  outfit: "is a reference for the outfit and accessories only (it may show the clothes on an invisible body; draw them worn by this character)",
  equipment: "is a reference for the handheld equipment only (weapon, shield or tool). Copy the item's shape, colors and details, not the person or background",
  style: "is a reference for the art style only (line art and coloring). Do not copy its character or content",
};

/**
 * 参照画像の説明。MiniMax-H3-Image は <Picture n>、MOSS-Image は順番で伝える。
 * base があれば、1枚目はいまのシート(これを元に、変わる所だけ描き直す)
 */
function referenceLead(refs: Pick<ReferenceImage, "use">[], engine: EngineDef, base?: SheetInput["base"]): string {
  const total = refs.length + (base ? 1 : 0);
  if (!total) return "";
  const name = (i: number) => (engine.id === "minimax_h3" ? `<Picture ${i + 1}>` : total === 1 ? "The reference image" : `Reference image ${i + 1}`);
  const offset = base ? 1 : 0;
  const lines: string[] = [];
  if (base) {
    const changes = base.changes.map(trimDot).filter(Boolean);
    lines.push(
      `${name(0)} is the current version of this character design sheet. Redraw the same sheet: keep its layout, poses, art style, colors and every other detail exactly the same${
        changes.length ? `, and change only the following: ${changes.join("; ")}.` : "."
      }`,
    );
  }
  refs.forEach((r, i) => lines.push(`${name(i + offset)} ${USE_EN[r.use]}.`));
  if (refs.length) lines.push(`Do not copy the layout or background of the ${base ? "other " : ""}reference images.`);
  return lines.join(" ");
}

export interface SheetInput {
  style: string;
  appearance: Appearance;
  sheet: SheetOptions;
  /** シートの構成(省略はいまの構成)。前の構成の版を参照して直すときは、その版の構成にする */
  layout?: SheetLayout;
  /** 衣装の説明がないとき、体型を確かめる競技ウェアを着せてよいか(bodyWearOk) */
  bodyWear?: boolean;
  /** 大人だと伝える文(adultText)。空なら書かない */
  adult?: string;
  /** 人ではないキャラクターの形(構成 2 の立ち姿の枠の形を決める) */
  body?: BodyShape;
  /** 構成 2 で左下に描かせるプロフィールの文字(profileLines) */
  text?: string[];
  /** 線と表の下絵(sheetFrame)の上に描くか */
  frame?: boolean;
  /** 生成に使う参照画像(順番は ComfyUI に送る順。base があればその後ろ) */
  references: Pick<ReferenceImage, "use">[];
  /** いまのシートを1枚目に参照して直す。changes は変える所(英語)、keys は変わる外見の項目 */
  base?: { changes: string[]; keys?: AppearanceKey[] };
}

/** MOSS-Image でいまのシートを直すときの指示(公式テンプレートの書き方:Change only … Keep … unchanged.)。構成 1 */
function mossEditPrompt1(input: SheetInput): string {
  const changes = (input.base?.changes ?? []).map(trimDot).filter(Boolean);
  const n = input.references.length;
  const exps = input.sheet.expressions.map((e) => trimDot(e.en)).filter(Boolean);
  // 区画を伝えないと、表情がそろったり、衣装・小物の区画が全身の絵に置き換わったりした
  const layout = [
    "the three full-body views on the left (front, side, back)",
    exps.length ? `the grid of ${exps.length} face close-ups at the top right, each with its own expression (${expressionLayout(exps)})` : "",
    `the ${input.appearance.equipment.en.trim() ? "outfit, accessories and equipment" : "outfit and accessories"} drawn on their own without the character at the bottom right`,
  ].filter(Boolean);
  const name = (i: number) => `Reference image ${i + 1}`;
  return [
    // 1枚目はいつもいまのシート(ほかの参照画像がなくても伝える)
    `${name(0)} is the current character design sheet.`,
    changes.length
      ? `Change only the following on this character design sheet: ${changes.join("; ")}.`
      : "Redraw this character design sheet cleanly.",
    // 変える項目を「そのまま」にも書くと、指示が食い違って変わらなかった
    `Keep everything else exactly the same: ${[
      "the character",
      "face",
      "colors",
      ...(["outfit", "accessories", "equipment"] as const).filter((k) => !input.base?.keys?.includes(k)),
      "poses",
      "art style",
      "white background",
    ].join(", ")} and the layout of the sheet.`,
    `The sheet has ${layout.join("; ")}. Keep each section as it is.`,
    ...input.references.map((r, i) => `${name(i + 1)} ${USE_EN[r.use]}.`),
    n ? "Do not copy the layout or background of the other reference images." : "",
  ]
    .filter(Boolean)
    .join(" ");
}

/** シートのプロンプトの全文 */
export function sheetPrompt(input: SheetInput, engine: EngineDef): string {
  return (input.layout ?? SHEET_LAYOUT) === 1 ? sheetPrompt1(input, engine) : sheetPrompt2(input, engine);
}

/** 構成 1 のシートのプロンプト */
function sheetPrompt1(input: SheetInput, engine: EngineDef): string {
  const { appearance: a, sheet } = input;
  const exps = sheet.expressions.filter((e) => e.en.trim());
  const who = sheet.notHuman ? "one and the same non-human character (not a human, draw it exactly as described, no people, no hands holding it)" : "one and the same character";
  const parts = detailParts(a, sheet.notHuman);
  const frame = [
    `Character design reference sheet on a plain white background, showing ${who}.`,
    `Left half: three full-body standing poses side by side at the same scale and height — front view, ${input.base ? "side view" : SIDE_VIEW}, back view.`,
    exps.length
      ? `Top right: a grid of ${exps.length} head-and-shoulders close-ups of the same face, each with a different expression, ${expressionLayout(exps.map((e) => trimDot(e.en)))}.`
      : "",
    parts.length ? `Bottom right, without the character: ${parts.map((p) => p.summary).join(", and ")}.` : "",
  ]
    .filter(Boolean)
    .join(" ");
  // MOSS-Image の Edit LoRA は、変える所だけの短い指示で学習している。シート全体を書くと、
  // 文から描き直してしまい、参照したシートより色が薄くなった
  if (engine.id === "moss" && input.base) return mossEditPrompt1(input);
  const summary = [
    referenceLead(input.references, engine, input.base),
    trimDot(input.style) ? `${trimDot(input.sheet.notHuman ? styleWithoutFace(input.style) : input.style)}.` : "",
    frame,
    `Character: ${appearanceText(a)}`,
    "Consistent design, colors and proportions in every view. Clean separation between sections with white space. No text, no labels, no captions, no borders.",
  ]
    .filter(Boolean)
    .join("\n");

  // 区画の位置を JSON レイアウトで伝えられるのは MOSS-Image だけ(参照するときは Edit 用の入力なので使わない)
  if (engine.id !== "moss" || input.references.length || input.base) return summary;
  const [w, h] = engine.drawSize(...SHEET_SIZE);
  const item = (box: Box1000, caption: string, label = "character") => ({ label, caption, bbox: pixelBox(box, w, h) });
  const items = [
    ...VIEWS.map((v) => item(v.box, `The character, ${v.en}.`)),
    ...expressionBoxes(exps.length).map((box, i) => item(box, `Head-and-shoulders close-up of the same character with this expression only: ${trimDot(exps[i].en)}.`)),
    ...parts.map((p) => item(p.box, `${p.caption} No people.`, "object")),
  ];
  return JSON.stringify({ summary: { caption: summary }, items, bbox_coord_space: "abs_centralized", bbox_format: "yxyx" });
}

/** 肩が狭いと書いてある体型か */
export const isNarrowShouldered = (body: Appearance["body"]): boolean =>
  /\b(?:narrow|slim|slender|sloping|sloped|delicate)(?:,? (?!and\b|waist|hips)[\w-]+)? shoulders\b|\bshoulders?(?: width)? (?:is |are |with )?(?:a )?narrow/i.test(body.en) ||
  /なで肩|撫で肩|肩幅[^、。\n]{0,3}(?:狭|細|せま)|(?:狭|細|せま)い肩|(?:華奢|きゃしゃ)な肩/.test(body.ja);

/** 肩の狭さを伝える英語。「narrow」だけでは伝わりにくいので、頭と比べて書く */
const NARROW_SHOULDERS = "narrow sloping shoulders only slightly wider than the head, slender neck, thin upper arms";
/** 肩の狭い人物の枠の、高さに対する幅(画素の比)。立ち姿は 0.2 まで狭めると、横向きが2人に増えた */
const NARROW_FACE = 0.75;
const NARROW_VIEW = 0.27;

/** 枠の中心をそのままに、幅を高さの ratio 倍(画素の比)まで狭める */
function narrowBox([y0, x0, y1, x1]: Box1000, ratio: number): Box1000 {
  const w = Math.min(x1 - x0, ((y1 - y0) * ratio * SHEET_SIZE[1]) / SHEET_SIZE[0]);
  const cx = (x0 + x1) / 2;
  return [y0, Math.round(cx - w / 2), y1, Math.round(cx + w / 2)];
}

/** 構成 2 の備考に描く細部(en のあるものだけ) */
const usedDetails = (sheet: SheetOptions): SheetDetail[] => (sheet.details ?? []).filter((d) => d.en.trim()).slice(0, MAX_DETAILS);

/** 構成 2 の右下の区画:表情と備考の枠 */
function bottomBoxes(nExp: number, nDetail: number): { exp: Box1000[]; detail: Box1000[] } {
  const [y0, x0, y1, x1] = L2.bottom;
  const expArea: Box1000 = nDetail ? [y0, x0, y1, L2.split] : L2.bottom;
  const h = (y1 - y0) / Math.max(1, nDetail);
  const detail = Array.from({ length: nDetail }, (_, i) => [Math.round(y0 + i * h + (i ? 4 : 0)), L2.split + 15, Math.round(y0 + (i + 1) * h - (i < nDetail - 1 ? 4 : 0)), x1] as Box1000);
  return { exp: expressionBoxes(nExp, expArea), detail };
}

/** 構成 2 の区画の説明(全体の文と、MOSS で直すときの文で使う) */
function layout2Text(input: SheetInput): { lines: string[]; exps: string[]; details: SheetDetail[] } {
  const exps = input.sheet.expressions.map((e) => trimDot(e.en)).filter(Boolean);
  const details = usedDetails(input.sheet);
  const text = (input.text ?? []).filter((l) => l.trim());
  // 下絵に、表情と備考の枠をいつも同じ数だけ取ってあるか
  const slots = !!input.frame && exps.length > 0;
  // 人ではないキャラクターに「頭と肩」「立ち姿」と書くと、球の下に体や手足が描き足された
  const thing = input.sheet.notHuman;
  const portrait = thing ? "close-up" : "head-and-shoulders close-up";
  const below = thing ? "Below the three views" : "Below the standing figures";
  const face = thing ? "character" : "face";
  const lines = [
    `Top left: a large ${thing ? "close-up" : "head-and-shoulders portrait"} of the character with a neutral expression, facing the viewer.`,
    text.length && input.frame ? "Bottom left: a small ruled two-column profile table in Japanese, already filled in. Thin gray lines separate the sections." : "",
    text.length && !input.frame ? `Bottom left: a profile text block in clean black Japanese text on white, left-aligned, one item per line, written exactly as follows:\n${text.join("\n")}` : "",
    // いまのシートを参照して直すときは、そのシートの向きのまま描かせる
    `${details.length || slots ? "Top center" : "Top right"}: ${thing ? "the whole character drawn exactly three times" : "exactly three full-body standing figures"}, one per view, side by side at the same scale and height — ${input.frame ? (thing ? THING_VIEWS : FRAMED_VIEWS) : `front view, ${input.base ? "side view" : thing ? THING_SIDE : SIDE_VIEW}, back view`}.${thing ? ` It keeps exactly the body shape described below, with nothing added to it.${input.body?.form === "quadruped" ? ` ${ON_ALL_FOURS}` : ""}` : ""}`,
    slots && exps.length < EXP_SLOTS
      ? `${below}: a three-by-three grid of boxes. The first ${exps.length} hold one ${portrait} of the same ${face} each, with a different expression, ${slotLayout(exps)}. The other boxes are empty blank white, nothing is drawn there.`
      : exps.length
      ? `${details.length || slots ? below : "Bottom right"}: a grid of exactly ${exps.length} ${portrait}s of the same ${face}, each with a different expression, ${expressionLayout(exps)}.`
      : "",
    slots && details.length && details.length < MAX_DETAILS
      ? `Far right column: a column of ${MAX_DETAILS} boxes. The top ${details.length} hold close-up detail drawings of parts to check, from top to bottom: ${details.map((d) => trimDot(d.en)).join("; ")}. The boxes below are empty blank white, nothing is drawn there.`
      : details.length
      ? `Far right column: close-up detail drawings of parts to check, stacked from top to bottom${input.frame ? "" : ", each with a short Japanese caption written below it"}: ${details.map((d) => `${trimDot(d.en)}${input.frame ? "" : ` (caption: ${d.ja.trim()})`}`).join("; ")}.`
      : "",
    slots && !details.length ? `Far right column: a column of ${MAX_DETAILS} empty blank white boxes, nothing is drawn there.` : "",
  ];
  return { lines: lines.filter(Boolean), exps, details };
}

/** MOSS-Image でいまのシートを直すときの指示。構成 2 */
function mossEditPrompt2(input: SheetInput): string {
  const changes = (input.base?.changes ?? []).map(trimDot).filter(Boolean);
  const n = input.references.length;
  const { exps, details } = layout2Text(input);
  const layout = [
    "the large neutral face portrait at the top left",
    "the profile text block at the bottom left (keep its text exactly unless told to rewrite it)",
    "the three full-body views at the top right (front, side, back)",
    exps.length ? `the grid of ${exps.length} face close-ups at the bottom right, each with its own expression (${expressionLayout(exps)})` : "",
    details.length ? "the captioned detail close-ups at the far right" : "",
  ].filter(Boolean);
  const name = (i: number) => `Reference image ${i + 1}`;
  return [
    `${name(0)} is the current character design sheet.`,
    changes.length ? `Change only the following on this character design sheet: ${changes.join("; ")}.` : "Redraw this character design sheet cleanly.",
    `Keep everything else exactly the same: ${[
      "the character",
      "face",
      "colors",
      ...(["outfit", "accessories", "equipment"] as const).filter((k) => !input.base?.keys?.includes(k)),
      "poses",
      "art style",
      "white background",
    ].join(", ")} and the layout of the sheet.`,
    `The sheet has ${layout.join("; ")}. Keep each section as it is.`,
    ...input.references.map((r, i) => `${name(i + 1)} ${USE_EN[r.use]}.`),
    n ? "Do not copy the layout or background of the other reference images." : "",
  ]
    .filter(Boolean)
    .join(" ");
}

/**
 * 構成 2 の区画の位置。備考がないと、横に長い枠や枠の間の空きを同じ顔・同じ立ち姿で埋めた
 * (9個の表情が18個に、立ち姿が3人から6人になった)。
 * そこで、顔の枠の幅に合わせて立ち姿と表情を詰め、空いた分は左上の顔を大きくする
 */
export function layout2Boxes(nExp: number, nDetail: number): { face: Box1000; text: Box1000; views: Box1000[]; exp: Box1000[]; detail: Box1000[] } {
  if (!nExp) return { face: L2.face, text: L2.text, views: L2.views.map((v) => v.box), ...bottomBoxes(nExp, nDetail) };
  const rows = Math.ceil(nExp / gridCols(nExp));
  const y1 = L2.bottom[2];
  // 備考は右端に、上から下まで縦に並べる
  const x1 = nDetail ? L2.split : L2.bottom[3];
  // 3段のときは、表情の枠を高くとる
  const y0 = rows > 2 ? 530 : L2.bottom[0];
  const cell = Math.min(150, (((y1 - y0) / rows) * FACE_RATIO * SHEET_SIZE[1]) / SHEET_SIZE[0]);
  const x0 = Math.round(x1 - cell * 3);
  const left = Math.min(430, x0 - (nDetail ? 20 : 40));
  const [top, bottom] = [20, y1];
  const dh = (bottom - top) / Math.max(1, nDetail);
  return {
    face: nDetail ? [20, 10, 540, left] : [20, 10, 580, left],
    text: [nDetail ? 570 : 610, 10, 980, left],
    views: L2.views.map((_, i) => [20, Math.round(x0 + i * cell), y0 - 20, Math.round(x0 + (i + 1) * cell)] as Box1000),
    exp: expressionBoxes(nExp, [y0, x0, y1, x1]),
    detail: Array.from({ length: nDetail }, (_, i) => [Math.round(top + i * dh + (i ? 4 : 0)), L2.split + 15, Math.round(top + (i + 1) * dh - (i < nDetail - 1 ? 4 : 0)), L2.bottom[3]] as Box1000),
  };
}

/** シートの下絵。位置はすべて 0〜1000 */
export interface SheetFrame {
  /** 区切り線(始点と終点の [x, y]) */
  lines: [number, number, number, number][];
  /** 枠で囲むマス(立ち姿・表情・備考の細部)と、上の帯に書くタイトル */
  cells: { box: Box1000; title: string }[];
  /** 使わないマス。枠だけ描く */
  blanks: Box1000[];
  /** プロフィールの表 */
  table: { box: Box1000; rows: [string, string][] };
  /** 絵を描かせる範囲。ここ以外は下絵のまま残る */
  boxes: Box1000[];
}

/** マスのタイトルの帯の高さ */
export const FRAME_TITLE_H = 27;
/** 備考の細部のマスの高さの上限。縦に長いと、同じ物が2つ描かれた(余った所は下絵の白のまま残る) */
const DETAIL_H = 320;
/** 顔の枠の幅(高さとの比)の上限。横に空きがあると、そこに立ち姿が1人増えた */
const FACE_CELL = 0.95;
const VIEW_TITLES = ["正面", "側面", "背面"];
/**
 * 立ち姿の3人の並び(下絵の上に描くとき)。順番に名前を挙げるだけでは、正面の枠に側面を描いたり、
 * 正面と側面が入れ替わったりしたので、左・中・右のどれがどの向きかを書く
 */
const FRAMED_VIEWS =
  "the LEFT figure is the front view (face and body toward the viewer, both eyes visible), the MIDDLE figure is the side view in strict profile, the RIGHT figure is the back view";
/** 立ち姿の枠ごとの向き(下絵の上に描くとき)。頭身や体型の説明の後、最後に書く。先に書くと、広がった服の人物の正面が横向きになった */
const FRAMED_VIEW = [
  "The character standing, seen straight from the front, facing the viewer: symmetrical front view with both eyes visible. Full body.",
  "The character standing, seen from the side: strict profile facing left. Full body.",
  "The character standing, seen from behind: back view. Full body.",
];

/**
 * 立ち姿の枠ごとに書く、体型の文がない人物(18歳未満や、年齢の分からない人物)の文。位置と向きだけだと、
 * 立ち姿が枠からずれて描かれることが、体型の文がある人物より多かった
 */
const FRAMED_ONE = "Exactly one person in this area, standing in its center, the whole body from the top of the head to the shoes, with white space on both sides.";

/** 人ではないキャラクターの三面図の向き。鼻やつま先、立っていることは書かない */
const THING_SIDE = "side view in strict profile facing left";
const THING_VIEWS = `the LEFT one is the front view (face toward the viewer), the MIDDLE one is the ${THING_SIDE}, the RIGHT one is the back view`;
const THING_VIEW = ["seen straight from the front, facing the viewer", "seen from the side: strict profile facing left", "seen from behind: back view"];

/** 四足の立ち方。書かないと、二本足で立つ獣人になることがあった */
const ON_ALL_FOURS = "A four-legged animal standing on all four legs with a horizontal back, never upright on two legs.";

/** 人ではないキャラクターの、全身の横の長さ(高さとの比)。二足と、形が決まっていないときは undefined(縦長の枠のまま) */
function bodyRatio(body: BodyShape | undefined): number | undefined {
  if (!body || body.form === "biped_monster") return undefined;
  const { width, depth, length, height } = body.size;
  const wide = body.form === "quadruped" ? length : Math.max(width ?? 0, depth ?? 0);
  const ratio = body.form !== "sphere" && wide && height ? wide / height : body.form === "quadruped" ? 1.4 : 1;
  return Math.min(2.5, Math.max(0.4, ratio));
}

/**
 * 三面図の枠を、キャラクターの形に合わせる(枠の中央に、線から少し離して置く)。
 * 縦長の枠のままだと、「手足はない」と書いても、枠を埋めるように球の下に体と足が描かれた
 */
function shapedView([y0, x0, y1, x1]: Box1000, view: number, body: BodyShape | undefined): Box1000 {
  const ratio = bodyRatio(body);
  if (!ratio) return [y0, x0, y1, x1];
  const px = SHEET_SIZE[0] / SHEET_SIZE[1];
  const height = Math.min(y1 - y0, ((x1 - x0) * 0.94 * px) / ratio);
  // 四足は、正面と背面では横に短い
  const width = ((height * ratio) / px) * (body?.form === "quadruped" && view !== 1 ? Math.min(1, 0.8 / ratio) : 1);
  const [cy, cx] = [(y0 + y1) / 2, (x0 + x1) / 2];
  return [Math.round(cy - height / 2), Math.round(cx - width / 2), Math.round(cy + height / 2), Math.round(cx + width / 2)];
}

/** 形に合わせた三面図の、上下に少し余分に描かせる幅(耳や影が切れないように) */
const VIEW_MARGIN = 15;

/** タイトルの帯を除いた、絵を描く所 */
const underTitle = ([y0, x0, y1, x1]: Box1000): Box1000 => [y0 + FRAME_TITLE_H, x0, y1, x1];

/**
 * 下絵の上に描くときの区画(表情が1つ以上あるとき)。cells は枠、ほかはプロンプトで伝える絵の位置。
 * 立ち姿の枠は区画の幅いっぱいにとる(長い髪や広がった裾が切れないように)。
 * 表情9つと備考4つの枠を、使わなくてもいつも取っておく。枠の数で配置が変わると、「販売用に作る」のモデルが枠を無視して描き、
 * 頭が切れたり、正面の枠に側面が入ったりする配置があった。使わない枠は、線だけ描き、空白だと位置も伝える(blanks)。
 */
function frameLayout(nExp: number, given: number) {
  const b = layout2Boxes(Math.max(EXP_SLOTS, nExp), MAX_DETAILS);
  const vx = Math.round((b.face[3] + b.views[0][1]) / 2);
  const right = b.detail[0][1] - 8;
  const move = (dx: number) => ([y0, x0, y1, x1]: Box1000): Box1000 => [y0, x0 + dx, y1, x1 + dx];
  const faceCell = narrowBox([b.views[0][0] - 4, 14, b.face[2], vx - 10], FACE_CELL);
  const step = (right - vx - 8) / 3;
  const viewCells = b.views.map(([y0, , y1], i): Box1000 => [y0 - 4, Math.round(vx + 8 + i * step), y1, Math.round(vx + (i + 1) * step)]);
  const expCells = b.exp.map(move(Math.round((vx + right - b.views[0][1] - b.views[b.views.length - 1][3]) / 2)));
  const h = Math.min(DETAIL_H, ...b.detail.map((d) => d[2] - d[0]));
  const detailCells = b.detail.map(([, x0, , x1], i): Box1000 => [16 + i * (h + 8), x0, 16 + i * (h + 8) + h, x1]);
  // 横に長い枠を伝えると同じ顔が並ぶので、絵の位置は顔の比までにする
  const faces = expCells.map((e) => narrowBox(underTitle(e), FACE_RATIO));
  const details = detailCells.map(underTitle);
  return {
    vx,
    right,
    cells: { face: faceCell, views: viewCells, exp: expCells.slice(0, nExp), detail: detailCells.slice(0, given), blank: [...expCells.slice(nExp), ...detailCells.slice(given)] },
    face: underTitle(faceCell),
    text: b.text,
    views: viewCells.map((v): Box1000 => {
      const [y0, x0, y1, x1] = underTitle(v);
      const half = Math.min(75, (x1 - x0) / 2 - 3);
      return [y0 + 4, Math.round((x0 + x1) / 2 - half), y1 - 4, Math.round((x0 + x1) / 2 + half)];
    }),
    exp: faces.slice(0, nExp),
    detail: details.slice(0, given),
    blankFaces: faces.slice(nExp),
    blankDetails: details.slice(given),
  };
}

/**
 * シートの下絵(区切り線・プロフィールの表・枠とタイトル・空白)。絵の区画の中だけを描かせる。
 * 区画の間が空いていると、そこに立ち姿が1人増えることがあった。言葉で「線で区切る」「何も描かない」と伝えても、
 * 線が出たり出なかったりし、余計な人も描かれたので、描けない所を先に決めておく
 */
export function sheetFrame(sheet: SheetOptions, text: string[], body?: BodyShape): SheetFrame {
  const exps = sheet.expressions.filter((e) => trimDot(e.en));
  const details = usedDetails(sheet);
  const b = frameLayout(exps.length, details.length);
  const faceY = Math.round((b.face[2] + b.text[0]) / 2);
  const viewsY = Math.round((b.cells.views[0][2] + b.cells.exp[0][0]) / 2);
  const lines: SheetFrame["lines"] = [
    [b.vx, 4, b.vx, 996],
    [4, faceY, b.vx, faceY],
    [b.vx, viewsY, b.right, viewsY],
    [b.right, 4, b.right, 996],
  ];
  const rows = text.filter((l) => l.trim()).map((l): [string, string] => {
    const i = l.indexOf("：");
    return i < 0 ? ["", l] : [l.slice(0, i), l.slice(i + 1)];
  });
  const cells = [
    { box: b.cells.face, title: "顔" },
    ...b.cells.views.map((box, i) => ({ box, title: VIEW_TITLES[i] })),
    ...b.cells.exp.map((box, i) => ({ box, title: exps[i].ja.trim() })),
    ...b.cells.detail.map((box, i) => ({ box, title: details[i].ja.trim() })),
  ];
  return {
    lines,
    cells,
    blanks: b.cells.blank,
    table: { box: [faceY + 14, 14, 982, b.vx - 10], rows },
    boxes: cells.map(({ box }, i): Box1000 => {
      const [y0, x0, y1, x1] = underTitle(box);
      const all: Box1000 = [y0 + 2, x0 + 2, y1 - 2, x1 - 2];
      // 形に合わせて小さくした三面図の、上下の余りには描かせない(四足では、余りに顔が描き足された)
      if (!sheet.notHuman || i < 1 || i > 3 || !bodyRatio(body)) return all;
      const [t, , b2] = shapedView(b.views[i - 1], i - 1, body);
      return [Math.max(all[0], t - VIEW_MARGIN), all[1], Math.min(all[2], b2 + VIEW_MARGIN), all[3]];
    }),
  };
}

/** 範囲がマスの縦や横のこの割合より広くかかっていれば、マスいっぱいに広げる(区画のボタンは、マスより少しずれている) */
const SNAP = 0.8;
/** マスの一部だけを描き直すときに、枠線から空ける幅(境目をぼかすので、枠線まで薄くなる) */
const REDRAW_INSET = 8;

/**
 * 下絵の上に描いたシートの一部を描き直すとき、範囲を枠の内側にそろえる(枠線とタイトルを消さないように)。
 * 下絵のないシート、表情や細部の数を変えたとき、表のように枠の外を選んだときは undefined(選んだ範囲をそのまま描き直す)。
 * sharp は、境目をぼかさずに重ねてよいか(どの範囲もマスいっぱいのとき)
 */
export function framedRedraw(rev: Revision, revisions: Revision[], sheet: SheetOptions, boxes: Box1000[], body?: BodyShape): { boxes: Box1000[]; sharp: boolean } | undefined {
  let src: Revision | undefined = rev;
  for (let i = 0; src?.method === "redraw" && i < revisions.length; i++) {
    const parent: string | undefined = src.parentId;
    src = revisions.find((r) => r.id === parent);
  }
  const nExp = sheet.expressions.filter((e) => trimDot(e.en)).length;
  if (!src || !nExp || src.layout !== 2 || src.engine !== "moss" || !src.prompt.startsWith("{")) return undefined;
  // 描いたときの表情と細部の位置が、下絵の位置と同じか
  const nDetail = usedDetails(sheet).length;
  const [w, h] = engineOf("moss").drawSize(...SHEET_SIZE);
  try {
    const items = (JSON.parse(src.prompt) as { items: LayoutItem[] }).items;
    const drawn = JSON.stringify([...items.filter((x) => x.label === "character").slice(4), ...items.filter(isDetailItem)].map((x) => x.bbox));
    const at = frameLayout(nExp, nDetail);
    // 前の配置の下絵(v0.9.6 まで)のシートも、ここで外れる
    if (drawn !== JSON.stringify([...at.exp, ...at.detail].map((b) => pixelBox(b, w, h)))) return undefined;
  } catch {
    return undefined;
  }
  const cells = sheetFrame(sheet, [], body).boxes;
  const out: { box: Box1000; full: boolean }[] = [];
  for (const [y0, x0, y1, x1] of boxes) {
    const before = out.length;
    for (const [cy0, cx0, cy1, cx1] of cells) {
      const [dy, dx] = [Math.min(y1, cy1) - Math.max(y0, cy0), Math.min(x1, cx1) - Math.max(x0, cx0)];
      // 隣のマスに少しかかっただけなら、描き直さない
      if (dy < 12 || dx < 12) continue;
      const [tall, wide] = [dy >= (cy1 - cy0) * SNAP, dx >= (cx1 - cx0) * SNAP];
      out.push({ box: [tall ? cy0 : Math.max(y0, cy0), wide ? cx0 : Math.max(x0, cx0), tall ? cy1 : Math.min(y1, cy1), wide ? cx1 : Math.min(x1, cx1)], full: tall && wide });
    }
    if (out.length === before) return undefined;
  }
  const sharp = out.every((o) => o.full);
  if (sharp) return { boxes: out.map((o) => o.box), sharp };
  const inner = cells.map(([y0, x0, y1, x1]): Box1000 => [y0 + REDRAW_INSET, x0 + REDRAW_INSET, y1 - REDRAW_INSET, x1 - REDRAW_INSET]);
  return {
    boxes: out.map(({ box: [y0, x0, y1, x1] }): Box1000 => {
      const [a, b, c, d] = inner.find(([cy0, cx0, cy1, cx1]) => y0 < cy1 && y1 > cy0 && x0 < cx1 && x1 > cx0) ?? [0, 0, 1000, 1000];
      return [Math.max(y0, a), Math.max(x0, b), Math.min(y1, c), Math.min(x1, d)];
    }),
    sharp,
  };
}

/** 衣装の説明がないときに着せる服(書かないと、裸で描かれた) */
const PLAIN_CLOTHES = { ja: "", en: "plain light gray short-sleeved T-shirt and plain knee-length shorts, fully clothed in every view" };

/**
 * 衣装の説明がない大人に着せる、体型を確かめるための競技ウェア(へそと腰の位置、脚の長さが分かる)。
 * 18歳以上とはっきり分かる人物だけに使い、ほかは PLAIN_CLOTHES を着せる
 */
const bodyWear = (man: boolean) => ({
  ja: "",
  en: `plain matte gray track-and-field competition wear, opaque and undecorated, for checking the build: ${man ? "" : "a fitted athletic crop top that fully covers the chest, "}fitted athletic shorts reaching mid-thigh with the waistband just below the navel, ${man ? "bare torso" : "bare midriff"} with the navel visible, barefoot. Neutral technical anatomy reference, not sensual`,
});

/** 下絵の上に描けるか。枠の位置を伝えられる MOSS-Image で、参照画像を使わずに新しく描くときだけ */
export const canFrame = (engine: EngineDef, input: Pick<SheetInput, "references" | "base" | "layout">): boolean =>
  engine.id === "moss" && !input.references.length && !input.base && (input.layout ?? SHEET_LAYOUT) === 2;

/** 構成 2 のシートのプロンプト */
function sheetPrompt2(given: SheetInput, engine: EngineDef): string {
  const input = given.frame && !canFrame(engine, given) ? { ...given, frame: false } : given;
  const { sheet } = input;
  const a = sheet.notHuman ? withoutNone(input.appearance) : input.appearance.outfit.en.trim() ? input.appearance : { ...input.appearance, outfit: input.bodyWear ? bodyWear(/\bman\b/.test(input.adult ?? "")) : PLAIN_CLOTHES };
  if (engine.id === "moss" && input.base) return mossEditPrompt2(input);
  const who = sheet.notHuman ? "one and the same non-human character (not a human, draw it exactly as described, no people, no hands holding it)" : "one and the same character";
  const { lines, exps, details } = layout2Text(input);
  const summary = [
    referenceLead(input.references, engine, input.base),
    trimDot(input.style) ? `${trimDot(input.sheet.notHuman ? styleForThings(input.style) : input.style)}.` : "",
    `Character design reference sheet on a plain white background, showing ${who}, divided into clearly separated sections.`,
    ...lines,
    `Character: ${input.adult ? `${input.adult}. ` : ""}${appearanceText(a)}`,
    "Consistent design, colors and proportions in every view. Clean separation between sections with white space. No borders, no other text than described.",
  ]
    .filter(Boolean)
    .join("\n");

  // 区画の位置を JSON レイアウトで伝えられるのは MOSS-Image だけ(参照するときは Edit 用の入力なので使わない)
  if (engine.id !== "moss" || input.references.length || input.base) return summary;
  const [w, h] = engine.drawSize(...SHEET_SIZE);
  const item = (box: Box1000, caption: string, label = "character") => ({ label, caption, bbox: pixelBox(box, w, h) });
  const framed = input.frame ? frameLayout(exps.length, details.length) : undefined;
  const boxes = framed ?? layout2Boxes(exps.length, details.length);
  // 背の低い大人は、立ち姿の枠ごとにも頭身を書く(全体の文だけでは、高い頭身に描かれやすかった)
  const figure = input.adult?.match(/a (?:petite|compact) adult figure[^,]*, about [\d.]+ heads tall, a small head/)?.[0];
  const standing = figure ? `the character, ${figure}` : "the character";
  // 大人の体型は、立ち姿の枠ごとにも書く(全体の文だけでは、脚の長さや腰の高さがモデルの標準に寄った)
  // 肩幅は言葉ではほとんど変わらず、枠の幅いっぱいに描かれた。肩の狭い人物は、枠も狭める
  const narrow = !sheet.notHuman && isNarrowShouldered(a.body);
  const shoulders = narrow ? ` Build: ${NARROW_SHOULDERS}.` : "";
  const build = `${input.adult && trimDot(a.body.en) ? ` Body proportions of this figure: ${trimDot(a.body.en)}.` : ""}${shoulders}`;
  const lead = `${figure ? `The figure is ${figure}. ` : ""}${build.trim()}`.trim() || (sheet.notHuman ? "" : FRAMED_ONE);
  const text = (input.text ?? []).filter((l) => l.trim());
  const items = [
    item(narrow ? narrowBox(boxes.face, NARROW_FACE) : boxes.face, sheet.notHuman ? "Large close-up of the character with a neutral expression, facing the viewer." : `Large head-and-shoulders portrait of the character with a neutral expression, facing the viewer.${shoulders}`),
    // 文字の枠。「」で囲むと、かぎかっこまで描かれた
    ...(text.length && input.frame ? [item(sheetFrame(sheet, text).table.box, "Ruled two-column profile table in Japanese, already filled in.", "text")] : []),
    ...(text.length && !input.frame ? [item(boxes.text, `Black Japanese text on white, left-aligned, one item per line, exactly: ${text.join(" / ")}`, "text")] : []),
    ...L2.views.map((v, i) => sheet.notHuman ? item(shapedView(boxes.views[i], i, input.body), `The whole character, ${THING_VIEW[i]}. Only the body shape described, nothing added to it.${input.body?.form === "quadruped" ? ` ${ON_ALL_FOURS}` : ""}`) : item(narrow ? narrowBox(boxes.views[i], NARROW_VIEW) : boxes.views[i], input.frame ? `${lead} ${FRAMED_VIEW[i]}`.replace(/ +/g, " ").trim() : `One single figure of ${standing}, ${v.en}.${build}`)),
    ...boxes.exp.map((box, i) => item(box, sheet.notHuman
        ? `One single close-up of the same character${trimDot(a.face.en) ? `, with the same face (${trimDot(a.face.en)})` : ""} in the same materials and colors as the large close-up at the top left; only the expression changes: ${exps[i]}.`
        : `One single head-and-shoulders close-up of the same character with this expression only: ${exps[i]}.`)),
    ...(framed?.blankFaces ?? []).map((box) => item(box, BLANK_AREA, "object")),
    ...boxes.detail.map((box, i) => input.frame ? item(box, `${trimDot(details[i].en)}. No text.`, "object") : item(box, `${trimDot(details[i].en)}, with the short Japanese caption ${details[i].ja.trim()} written below it.`, "object")),
    ...(framed?.blankDetails ?? []).map((box) => item(box, BLANK_AREA, "object")),
  ];
  return JSON.stringify({ summary: { caption: summary }, items, bbox_coord_space: "abs_centralized", bbox_format: "yxyx" });
}

/** 編集で備考の細部を変えたときに伝える英語 */
export function detailChanges(before: SheetDetail[] | undefined, after: SheetDetail[] | undefined): string[] {
  const norm = (l: SheetDetail[] | undefined) => (l ?? []).filter((d) => d.en.trim()).map((d) => `${trimDot(d.en)} (caption: ${d.ja.trim()})`);
  const b = norm(before);
  const a = norm(after);
  if (JSON.stringify(a) === JSON.stringify(b)) return [];
  return [a.length ? `the captioned detail close-ups now show, from top to bottom: ${a.join("; ")}` : "remove the detail close-ups"];
}

/** 編集でプロフィールの文字を変えたときに伝える英語 */
export function textChanges(before: string[] | undefined, after: string[] | undefined): string[] {
  const a = (after ?? []).filter((l) => l.trim());
  if (JSON.stringify(a) === JSON.stringify((before ?? []).filter((l) => l.trim()))) return [];
  return [`rewrite the profile text block at the bottom left to exactly these lines: ${a.join(" / ")}`];
}

/** シートの否定のプロンプト。構成 2 は文字を描かせるので、文字を消す語は入れない */
export function sheetNegative(sheet: SheetOptions, layout: SheetLayout = SHEET_LAYOUT, adult = "", style = ""): string {
  return [DEFAULT_NEGATIVE, sheet.notHuman ? "" : styleNegative(style), adult ? "child, childlike face, childlike body, toddler" : "", layout === 1 ? "text, letters, labels, captions" : "", sheet.notHuman ? "person, human, girl, boy, hands, holding" : ""].filter(Boolean).join(", ");
}

// ---------------------------------------------------------------- 衣装だけの画像

/** 衣装の見本の画像の仕上がりの大きさ(シートと同じ 3:2。正面・横・背面を横に並べる) */
export const OUTFIT_IMAGE_SIZE: [number, number] = [2304, 1536];

/** 衣装の三面図の区画 */
const OUTFIT_SIDE = "side view in strict profile facing left (the front of the clothes and the toes of the shoes point toward the left edge of the image)";
const OUTFIT_VIEWS: { box: Box1000; en: string }[] = [
  { box: [30, 20, 970, 330], en: "front view" },
  { box: [30, 345, 970, 655], en: OUTFIT_SIDE },
  { box: [30, 670, 970, 980], en: "back view" },
];

/** 透明人間が着ている描き方。肌の見える所は白い背景にする(書かないと、肌色の足が描かれることがあった) */
const INVISIBLE_WEARER =
  "worn by an invisible person (ghost mannequin style): the clothes keep the 3D shape of a standing body, hollow inside, with no visible head, face, neck, arms, hands, legs or skin; empty openings at the collar, sleeves and hems. Wherever skin would show there is only empty white background, not skin; shoes and socks stand on their own in the shape of invisible feet";

/**
 * 衣装の説明から、衣装の見本の画像を描くプロンプト。
 * 透明人間が着ている形で、正面・横・背面の三面図にする(身に着ける小物も、着けた位置に描く)
 */
export function outfitImagePrompt(o: Pick<Appearance, "outfit" | "accessories">, style: string, engine: EngineDef): string {
  const outfit = trimDot(o.outfit.en);
  const acc = trimDot(o.accessories.en);
  const summary = [
    trimDot(style) ? `${trimDot(styleForThings(style))}.` : "",
    `Costume design reference sheet on a plain white background: one outfit shown three times side by side at the same scale — front view, ${OUTFIT_SIDE}, back view — ${INVISIBLE_WEARER}.`,
    outfit ? `Outfit: ${outfit}.` : "",
    acc ? `Worn accessories, drawn in place where they are worn on the invisible body: ${acc}.` : "",
    "The whole outfit from collar to shoes in every view, uncropped, with the same design and colors in all three views. No person, no body, no skin, no mannequin stand, no text, no labels, no borders.",
  ]
    .filter(Boolean)
    .join("\n");
  // 区画の位置を JSON レイアウトで伝えられるのは MOSS-Image だけ
  if (engine.id !== "moss") return summary;
  const [w, h] = engine.drawSize(...OUTFIT_IMAGE_SIZE);
  const items = OUTFIT_VIEWS.map((v) => ({ label: "object", caption: `The outfit, ${v.en}, ${INVISIBLE_WEARER}. No person.`, bbox: pixelBox(v.box, w, h) }));
  return JSON.stringify({ summary: { caption: summary }, items, bbox_coord_space: "abs_centralized", bbox_format: "yxyx" });
}

/** 衣装の見本の画像の否定のプロンプト */
export const outfitImageNegative = () =>
  [DEFAULT_NEGATIVE, "person, human, girl, boy, face, head, skin, hands, arms, legs, thighs, knees, bare legs, mannequin stand, text, letters, labels"].join(", ");

// ---------------------------------------------------------------- 装備品だけの画像

/** 装備品の見本の画像の仕上がりの大きさ(4:3) */
export const EQUIPMENT_IMAGE_SIZE: [number, number] = [1536, 1152];

/**
 * 装備品の説明から、装備品の見本の画像(誰も持っていない装備品を、白地に置いた絵)を描くプロンプト。
 * similar なら1枚目の参照画像を前の装備品として見せ、形や意匠を引き継いだ新しい装備品にする(銅の剣から鉄の剣など)
 */
export function equipmentImagePrompt(description: string, style: string, engine: EngineDef, similar = false): string {
  const item = trimDot(description);
  const lead = similar
    ? `${engine.id === "minimax_h3" ? "<Picture 1>" : "The reference image"} shows an earlier version of this item. Keep its overall silhouette, proportions and design motifs, but draw the new item described below with its own materials and colors.`
    : "";
  // MOSS-Image でも JSON レイアウトは使わない。大きな枠を1つ渡すと、同じ剣を横に何本も並べて埋めた
  return [
    lead,
    trimDot(style) ? `${trimDot(styleForThings(style))}.` : "",
    `Item design reference on a plain white background showing only the following handheld equipment, nobody holding it: ${item}.`,
    "Draw each described item exactly once (one sword means a single sword, not a row of copies). Front view, drawn whole and uncropped, large and centered with white space around it. No person, no hands, no body, no text, no labels, no borders.",
  ]
    .filter(Boolean)
    .join("\n");
}

/** 装備品の見本の画像の否定のプロンプト */
export const equipmentImageNegative = () => [DEFAULT_NEGATIVE, "person, human, girl, boy, body, face, hands, holding, text, letters, labels"].join(", ");
