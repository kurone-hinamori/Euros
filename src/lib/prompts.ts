import type { Appearance, AppearanceField, AppearanceKey, Figure, Profile, Settings, SheetDetail } from "../types";
import { APPEARANCE_KEYS, APPEARANCE_LABEL } from "../types";
import { chatJson } from "./ollama";
import { normalizeFigure } from "./figure";
import { MAX_DETAILS } from "./sheet";

// Ollama に頼む処理。日本語の説明を、外見の項目(日本語と英語)とプロフィールに整理する。

/** 英語の書き方。画像生成のモデルがそのまま読める、具体的な語にする */
const EN_RULES = `en は画像生成に使う英語です。
- 見た目だけを、具体的な英語の語句で書く(色・長さ・形・素材・模様)。比喩や性格、物語は書かない。
- 色は "pale blue" "dark brown" のように明るさまで書く。長さは "shoulder-length" "waist-length" のように体の位置で書く。
- 身長は "short, about 150 cm, petite build" のように、cm と見た目の印象の両方で書く。
- 説明がない項目は、ほかの項目と合う無難なデザインを考えて埋める(空にしない)。ただし equipment と other は、説明になければ空にする(武器などを勝手に足さない)。
- 1項目は1〜3文か、カンマ区切りの語句。`;

const JA_RULES = `ja は人が読んで直す日本語です。en と同じ内容を、自然で短い日本語で書く。`;

const FIELD_GUIDE = APPEARANCE_KEYS.map((k) => `- ${k}(${APPEARANCE_LABEL[k]})`).join("\n");

const fieldSchema = { type: "object", properties: { ja: { type: "string" }, en: { type: "string" } }, required: ["ja", "en"] };
const appearanceSchema = {
  type: "object",
  properties: Object.fromEntries(APPEARANCE_KEYS.map((k) => [k, fieldSchema])),
  required: [...APPEARANCE_KEYS],
};

const PROFILE_KEYS = ["name", "reading", "age", "gender", "species", "role", "personality", "speech", "background"] as const;

const FIGURE_KEYS = ["heightCm", "bustTopCm", "bustUnderCm", "waistCm", "hipCm"] as const;

export interface Structured {
  profile: Omit<Profile, "notes">;
  appearance: Appearance;
  /** 人ではない(ロボット・動物・物など) */
  notHuman: boolean;
  /** 身長とバスト・ウエスト・ヒップ(シートのプロフィールの文字に書く) */
  figure?: Figure;
  /** 備考に拡大して描く細部 */
  details: SheetDetail[];
}

/** 日本語の説明を、プロフィールと外見の項目に整理する */
export async function structureCharacter(s: Settings, input: { description: string; name: string; references: string[] }, signal?: AbortSignal): Promise<Structured> {
  const system = `あなたはキャラクターデザイナーです。日本語で書かれたキャラクターの説明を読み、キャラクターシートを描くための設定に整理します。

出力は JSON です。
- profile:name(名前)、reading(読み仮名、ひらがな)、age(年齢。「16」のように数字だけか、「不明」「数百歳」など)、gender(性別。「女」「男」のように短く)、species(種族。「人間」「エルフ」など短く)、role(立場・職業)、personality(性格)、speech(口調・一人称)、background(経歴)。説明にないものは、説明に合う短い案を書く。名前が指定されていればそのまま使う。指定がなければ、説明に合う名前を考える(「未指定」などにしない)。
- figure:数値(cm)。heightCm は身長(説明になければ年齢や体格に合う値)。女性なら bustTopCm(バストのトップ)、bustUnderCm(アンダー)、waistCm、hipCm も、説明や体型に合う値を入れる。女性でなければ、この4つは 0。人ではないときは、すべて 0。
- appearance:外見の項目。それぞれ ja と en を持つ。
${FIELD_GUIDE}
  outfit は服装の全体(上着・下・靴まで。鎧やマントもここ)、accessories は身に着けている小物(髪飾り・眼鏡・鞄など)、equipment は手に持つ装備品(剣・杖・弓・盾・銃・道具など。複数なら全部)。equipment には物の見た目だけを書き、どちらの手に持つかなどの持ち方は書かない(シートでは装備品を単体で描くため)。
- notHuman:人ではない(ロボット・動物・物など)なら true。人の姿をした人外(獣耳の人やアンドロイドなど)は false。
- details:シートの備考に拡大して描く、絵を描く人が確かめたい細部を 2〜${MAX_DETAILS} 個(髪飾り、校章、服の模様やラインの入り方、靴、武器の柄など、全身の絵では小さくて分かりにくい所)。ja は絵に添える短い日本語(10文字程度。かぎかっこは付けない)、en は描くものの英語("close-up of ..." の形で、色・形・模様を具体的に)。

${EN_RULES}
${JA_RULES}`;
  const refs = input.references.length ? `\n\n参照画像が ${input.references.length} 枚あります(${input.references.join("、")})。画像は見えないので、説明文だけから整理してください。` : "";
  const user = `${input.name.trim() ? `名前:${input.name.trim()}\n` : ""}説明:\n${input.description.trim()}${refs}`;
  const out = await chatJson<Structured>(s, {
    messages: [
      { role: "system", content: system },
      { role: "user", content: user },
    ],
    schema: {
      type: "object",
      properties: {
        profile: { type: "object", properties: Object.fromEntries(PROFILE_KEYS.map((k) => [k, { type: "string" }])), required: [...PROFILE_KEYS] },
        appearance: appearanceSchema,
        notHuman: { type: "boolean" },
        figure: { type: "object", properties: Object.fromEntries(FIGURE_KEYS.map((k) => [k, { type: "number" }])), required: [...FIGURE_KEYS] },
        details: { type: "array", items: { type: "object", properties: { ja: { type: "string" }, en: { type: "string" } }, required: ["ja", "en"] } },
      },
      required: ["profile", "appearance", "notHuman", "figure", "details"],
    },
    signal,
  });
  return {
    profile: Object.fromEntries(PROFILE_KEYS.map((k) => [k, String(out.profile?.[k] ?? "").trim()])) as Structured["profile"],
    appearance: cleanAppearance(out.appearance),
    notHuman: !!out.notHuman,
    // 0 やおかしい値は normalizeFigure が落とす
    figure: normalizeFigure(out.figure),
    details: (Array.isArray(out.details) ? out.details : [])
      .map((d) => ({ ja: String(d?.ja ?? "").trim().replace(/^[「『]|[」』]$/g, ""), en: String(d?.en ?? "").trim() }))
      .filter((d) => d.ja && d.en)
      .slice(0, MAX_DETAILS),
  };
}

/** 英語の欄が空の表情や備考の細部に、日本語から英語を付ける(描くときに抜け落ちないように) */
export async function translateSheetItems(
  s: Settings,
  items: { expressions: { ja: string; en: string }[]; details: SheetDetail[] },
  signal?: AbortSignal,
): Promise<{ expressions: { ja: string; en: string }[]; details: SheetDetail[] }> {
  const need = [
    ...items.expressions.map((e, i) => ({ kind: "expression" as const, i, ja: e.ja.trim() })).filter((x, j) => x.ja && !items.expressions[j].en.trim()),
    ...items.details.map((d, i) => ({ kind: "detail" as const, i, ja: d.ja.trim() })).filter((x, j) => x.ja && !items.details[j].en.trim()),
  ];
  if (!need.length) return items;
  const out = await chatJson<{ en: string[] }>(s, {
    messages: [
      {
        role: "system",
        content: `キャラクターシートに描く項目の日本語を、画像生成に使う短い英語にします。出力は JSON で、en は入力と同じ順の英語の配列です。
- expression(表情)は、顔の表情が分かる英語の語句にする(例:「ドヤ顔」→ "smug proud face, confident grin")。
- detail(備考に拡大して描く細部)は、"close-up of ..." の形にする。`,
      },
      { role: "user", content: need.map((x, n) => `${n + 1}. ${x.kind}: ${x.ja}`).join("\n") },
    ],
    schema: { type: "object", properties: { en: { type: "array", items: { type: "string" } } }, required: ["en"] },
    signal,
  });
  const expressions = items.expressions.map((e) => ({ ...e }));
  const details = items.details.map((d) => ({ ...d }));
  need.forEach((x, n) => {
    const en = String(out.en?.[n] ?? "").trim();
    if (!en) return;
    if (x.kind === "expression") expressions[x.i].en = en;
    else details[x.i].en = en;
  });
  return { expressions, details };
}

function cleanAppearance(a: Partial<Record<AppearanceKey, Partial<AppearanceField>>> | undefined): Appearance {
  return Object.fromEntries(APPEARANCE_KEYS.map((k) => [k, { ja: String(a?.[k]?.ja ?? "").trim(), en: String(a?.[k]?.en ?? "").trim() }])) as Appearance;
}

/** 直した日本語から英語を作り直す(keys の項目だけ) */
export async function translateFields(s: Settings, appearance: Appearance, keys: AppearanceKey[], signal?: AbortSignal): Promise<Partial<Record<AppearanceKey, string>>> {
  if (!keys.length) return {};
  const context = APPEARANCE_KEYS.filter((k) => !keys.includes(k) && appearance[k].en)
    .map((k) => `- ${k}: ${appearance[k].en}`)
    .join("\n");
  const target = keys.map((k) => `- ${k}(${APPEARANCE_LABEL[k]}):${appearance[k].ja}`).join("\n");
  const out = await chatJson<Record<string, string>>(s, {
    messages: [
      {
        role: "system",
        content: `キャラクターの外見の日本語を、画像生成に使う英語にします。出力は JSON で、項目名をキーにした英語の文字列です。\n${EN_RULES}`,
      },
      { role: "user", content: `${context ? `ほかの項目(参考。訳さない):\n${context}\n\n` : ""}英語にする項目:\n${target}` },
    ],
    schema: { type: "object", properties: Object.fromEntries(keys.map((k) => [k, { type: "string" }])), required: keys },
    signal,
  });
  return Object.fromEntries(keys.map((k) => [k, String(out[k] ?? "").trim()]));
}

export interface InstructionResult {
  /** 変わる項目と、変えた後の説明 */
  changes: Partial<Record<AppearanceKey, AppearanceField>>;
  /** 変える所を、描き直しのプロンプトに入れる短い英語(「前髪を眉の下まで伸ばす」など) */
  summaryEn: string;
  /** 外見では直せない指示だったときの説明(日本語) */
  note: string;
}

/**
 * 日本語の修正指示(「前髪をもう少し長く」など)を、外見の項目の書き換えにする。
 * 指示に関係する項目だけを変え、ほかの項目はそのまま残す。
 */
export async function applyInstruction(s: Settings, appearance: Appearance, instruction: string, signal?: AbortSignal): Promise<InstructionResult> {
  const current = APPEARANCE_KEYS.map((k) => `- ${k}(${APPEARANCE_LABEL[k]})\n  ja: ${appearance[k].ja || "(なし)"}\n  en: ${appearance[k].en || "(なし)"}`).join("\n");
  const out = await chatJson<{ changes: { key: string; ja: string; en: string }[]; summaryEn: string; note: string }>(s, {
    messages: [
      {
        role: "system",
        content: `あなたはキャラクターデザイナーです。キャラクターシートの修正指示を受けて、外見の設定を書き換えます。

- 指示に関係する項目だけを changes に入れる。関係しない項目は入れない(書き換えない)。
- changes の ja と en は、その項目の書き換えた後の全文。指示にない部分(前髪を直すなら後ろ髪や色)は、元の説明のまま残す。
- 「もう少し」「少し」は控えめに、「かなり」「もっと」ははっきり変える。変えた結果が分かる具体的な語にする(「長め」ではなく "bangs reaching the eyebrows" のように)。
- summaryEn は、何をどう変えるかを短い英語で(例:"make the bangs longer, reaching just below the eyebrows")。描き直しのときに画像生成のモデルへ伝える。
- 外見の設定では直せない指示(ポーズ、構図、画風、表情の種類など)なら、changes は空にして、note に日本語で理由を書く。直せるなら note は空。

${EN_RULES}
${JA_RULES}`,
      },
      { role: "user", content: `いまの外見:\n${current}\n\n修正指示:${instruction.trim()}` },
    ],
    schema: {
      type: "object",
      properties: {
        changes: {
          type: "array",
          items: { type: "object", properties: { key: { type: "string", enum: [...APPEARANCE_KEYS] }, ja: { type: "string" }, en: { type: "string" } }, required: ["key", "ja", "en"] },
        },
        summaryEn: { type: "string" },
        note: { type: "string" },
      },
      required: ["changes", "summaryEn", "note"],
    },
    signal,
  });
  const changes: InstructionResult["changes"] = {};
  for (const c of out.changes ?? []) {
    const key = c.key as AppearanceKey;
    if (!APPEARANCE_KEYS.includes(key)) continue;
    const next = { ja: String(c.ja ?? "").trim(), en: String(c.en ?? "").trim() };
    if (next.ja !== appearance[key].ja || next.en !== appearance[key].en) changes[key] = next;
  }
  return { changes, summaryEn: String(out.summaryEn ?? "").trim(), note: String(out.note ?? "").trim() };
}
