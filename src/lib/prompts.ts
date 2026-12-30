import type { Appearance, AppearanceField, AppearanceKey, Figure, Profile, Settings, SheetDetail } from "../types";
import { APPEARANCE_KEYS, APPEARANCE_LABEL, BODY_FORMS } from "../types";
import { chat, chatJson } from "./ollama";
import { normalizeFigure } from "./figure";
import { MAX_DETAILS } from "./sheet";

// Ollama に頼む処理。日本語の説明を、外見の項目(日本語と英語)とプロフィールに整理する。

/**
 * 体の大きさの基準。日本語の「普通」「控えめ」は日本人の感覚で書かれるが、言葉のモデルも画像のモデルも
 * 標準がもっと大きく、165cm が「標準的な身長」に、「そこそこの胸」がかなり大きく描かれた
 */
const SIZE_RULES = `体の大きさは、日本人の成人の平均を基準にする(平均の身長は女性 158cm、男性 171cm)。
- 身長の印象は、平均との差で決める。差が 3cm 以内なら平均的、4〜9cm なら少し高い/少し低い、10cm 以上なら高い/低い。例:女性の 165cm は「平均より少し高い」、148cm は「低い」。
- 胸の大きさは、説明にあるときだけ body に書く。画像のモデルは大きめに描くので、英語は日本語の印象より控えめな言葉にする:小さい・控えめ → "small, nearly flat chest"、普通・そこそこ → "modest small bust"、大きめ → "medium bust"、大きい → "full bust"、とても大きい → "large bust"。
- 脚の長さ・胴の長さ・腰とへその高さは、説明にあれば、見て分かる比率で必ず body に書く。例:腰が高い・脚が長い → "very long legs making up well over half of the total height, short compact torso, high hips and high navel"、胴が長い → "long torso, shorter legs, low hips and low navel"。「○○人のような体型」とあれば、人種の名前ではなく、説明にある比率と肉付きの言葉に直す。
- 肩の形と幅は、説明にあれば必ず body に書く。例:なで肩・肩幅が狭い → "narrow sloping shoulders, slender neck"、肩幅が広い → "broad shoulders"。
- 体の太さも同じ基準で、普通は "slim average build"、がっしり・ぽっちゃりは説明にあるときだけ書く。`;

/** 英語の書き方。画像生成のモデルがそのまま読める、具体的な語にする */
const EN_RULES = `en は画像生成に使う英語です。
- 見た目だけを、具体的な英語の語句で書く(色・長さ・形・素材・模様)。比喩や性格、物語は書かない。
- 色は "pale blue" "dark brown" のように明るさまで書く。長さは "shoulder-length" "waist-length" のように体の位置で書く。
- 身長は "about 150 cm, short adult stature" のように、cm と見た目の印象の両方で書く。大人なら "petite" "small build" "tiny" は使わない(子供の体つきに描かれる)。
${SIZE_RULES}
- 説明がない項目は、ほかの項目と合う無難なデザインを考えて埋める(空にしない)。ただし equipment と other は、説明になければ空にする(武器などを勝手に足さない)。
- 1項目は1〜3文か、カンマ区切りの語句。ただし outfit は長くてよい。日本語に書いてある物(襟・袖・エプロン・靴・靴下など)は、1つも省かずに全部書く。
- outfit と accessories は、服や小物の作り(形・丈・開きの位置と大きさ・布・飾り)だけを書く。着る人の体つき(胸の大きさや谷間、腰の細さなど)は、日本語にあっても英語に入れず、布の形に言い換える("an opening at the chest" など)。入れると、だれが着てもその体つきに描かれる。
- outfit は、服全体の形(スカートやズボンの種類・広がり・丈)を最初の文に書く。「○○と△△の融合」「○○風」は、"fusion of a cheongsam and a maid outfit" のように服の名前を並べない(画像のモデルが名前の服の典型の形で描き、あとに書いたスカートの形を無視する)。日本語に書いてあるスカートの形を優先し、名前の服からは襟や刺繍などの細部だけを借りる。例:Aラインのロングスカートのチャイナ風メイド服 → "A black maid dress with Chinese-style details: a fitted bodice and a full, flared ankle-length A-line skirt with no slits"。スリットは、日本語に書いてあるときだけ書き、なければロングスカートに "with no slits" と書く。
- エプロン・コート・マントのように上に重ねる物があれば、最初の文で触れ、すぐ次の文で形と範囲を書く(あとに短く書くと描かれない)。例:"A black Chinese-style maid dress with a black waist apron worn on top. The apron is the outermost layer: a separate wide panel with a red embroidered border, tied at the waist, covering the front of the skirt down to the knees. Under the apron, a fitted bodice and a long ankle-length A-line skirt with deep side slits, ..."。
- 靴と靴下は outfit の最後の文に "A pair of glossy black strap pumps with black ankle socks." のように1文で短く書く(省くと足元が切れたり人物が二重になったりし、長く書くと足が増える)。`;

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
- figure:数値(cm)。heightCm は身長(説明になければ、日本人の平均を基準に、年齢や体格に合う値)。女性なら bustTopCm(バストのトップ)、bustUnderCm(アンダー)、waistCm、hipCm も、説明や体型に合う値を入れる。女性でなければ、この4つは 0。人ではないときは、すべて 0。
- appearance:外見の項目。それぞれ ja と en を持つ。
${FIELD_GUIDE}
  outfit は服装の全体(上着・下・靴まで。鎧やマントもここ)、accessories は身に着けている小物(髪飾り・眼鏡・鞄など)、equipment は手に持つ装備品(剣・杖・弓・盾・銃・道具など。複数なら全部)。equipment には物の見た目だけを書き、どちらの手に持つかなどの持ち方は書かない(シートでは装備品を単体で描くため)。
- notHuman:人ではない(ロボット・動物・物など)なら true。人の姿をした人外(獣耳の人やアンドロイドなど)は false。
- bodyForm:人ではないときの、全身の形。シートの枠の形を決めるのに使う。sphere(ほぼ球で、手足がない)、blob(スライムのような不定形)、quadruped(四足の動物や怪物)、biped_monster(二本足で立つ怪物やロボット)、object(機械・道具など、手足のない球ではない物)から選ぶ。人なら none。
- details:シートの備考に拡大して描く、絵を描く人が確かめたい細部を 2〜${MAX_DETAILS} 個(髪飾り、校章、服の模様やラインの入り方、靴、武器の柄など、全身の絵では小さくて分かりにくい所)。ja は絵に添える短い日本語(10文字程度。かぎかっこは付けない)、en は描くものの英語("close-up of ..." の形で、色・形・模様を具体的に)。

${EN_RULES}
${JA_RULES}`;
  const refs = input.references.length ? `\n\n参照画像が ${input.references.length} 枚あります(${input.references.join("、")})。画像は見えないので、説明文だけから整理してください。` : "";
  const user = `${input.name.trim() ? `名前:${input.name.trim()}\n` : ""}説明:\n${input.description.trim()}${refs}`;
  const out = await chatJson<Structured & { bodyForm?: string }>(s, {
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
        bodyForm: { type: "string", enum: ["none", ...BODY_FORMS] },
        figure: { type: "object", properties: Object.fromEntries(FIGURE_KEYS.map((k) => [k, { type: "number" }])), required: [...FIGURE_KEYS] },
        details: { type: "array", items: { type: "object", properties: { ja: { type: "string" }, en: { type: "string" } }, required: ["ja", "en"] } },
      },
      required: ["profile", "appearance", "notHuman", "bodyForm", "figure", "details"],
    },
    signal,
  });
  return {
    profile: Object.fromEntries(PROFILE_KEYS.map((k) => [k, String(out.profile?.[k] ?? "").trim()])) as Structured["profile"],
    appearance: cleanAppearance(out.appearance),
    notHuman: !!out.notHuman,
    // 0 やおかしい値は normalizeFigure が落とす
    figure: normalizeFigure({ ...out.figure, ...(out.notHuman ? { body: { form: out.bodyForm, size: {} } } : {}) }),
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

/** 画像から補う説明の1つ。key の項目の終わりに足す */
export interface Addition {
  key: AppearanceKey;
  ja: string;
  en: string;
}

/** 何の画像か。読み方と、足してよい項目が変わる */
export type ImageSubject = "character" | "outfit" | "equipment";

const SUBJECT_TEXT: Record<ImageSubject, string> = {
  character: `画像はキャラクターシートです。同じ人物を正面・横・後ろなどから描き、表情の顔や細部の拡大、プロフィールの文字が並ぶことがあります。
人物そのもののデザインだけを書いてください。表情の違い、ポーズ、シートの並べ方、背景、文字、絵の描き方(線や塗り)は書かない。身長や年齢のように、絵から決められない数値も書かない。`,
  outfit: `画像は衣装の見本です。透明人間が着ているように、人を描かずに服と小物だけを正面・横・後ろから描いたものが多いです。
服と身に着ける小物のデザインだけを書いてください。着る人の体つき(胸や腰のふくらみなど)は書かない。人がいないこと、並べ方、背景は書かない。`,
  equipment: `画像は装備品(武器・盾・杖・道具など)の見本です。
物のデザインだけを書いてください。置き方、並べ方、背景、持ち方は書かない。`,
};

const LOOK_AT: Record<ImageSubject, string> = {
  character: "髪(色・長さ・前髪・横の髪・後ろ髪・結び方)、目、顔立ち、肌、体型、服(上・下・靴・靴下まで、襟・袖・裾・ボタン・模様・素材)、小物、手に持つ物",
  outfit: "服(上・下・靴・靴下まで、襟・袖・裾・ボタン・ポケット・模様・素材・縫い目)、身に着ける小物",
  equipment: "全体の形、長さの割合、刃や先の形、柄・握り・鍔、飾り、模様、色、素材",
};

/** 人物の外見の、項目ごとの範囲。似た項目(目と顔立ち、体型と肌)の内容が混ざらないように伝える */
const FIELD_SCOPE: Record<AppearanceKey, string> = {
  hair: "髪の色・長さ・髪型・前髪・結び方",
  eyes: "目と、その周り(瞳の色・形・ハイライト・まつ毛・まぶた・二重・眉)",
  face: "目と眉を除く顔(輪郭・あご・頬・鼻・口・唇・耳・ほくろ・そばかす・ひげ)",
  skin: "肌そのもの(肌の色・明るさ・つや・質感・赤み・日焼け・しみ・傷・あざ・模様・タトゥー)。体の形や太さは入らない",
  height: "身長",
  body: "体の形(体格・肉付き・肩・胴・腰の位置・手足の長さと太さ)、しっぽや翼",
  outfit: "服・靴・靴下",
  accessories: "身に着ける小物(髪留め・眼鏡・首飾り・鞄など)",
  equipment: "手に持つ武器や道具",
  other: "ほかのどの項目にも入らない特徴",
};

/**
 * 画像を見て、いまの説明に足りないデザインを挙げる。
 * 気に入った画像に近いものを、あとで説明だけから描けるようにするため。いまの説明は書き換えず、足す語句だけを返す。
 * 1回で「見比べて足りない所」を聞くと何も挙げないことが多かったので、まず画像を細かく書き出してもらい、それと説明を文字で見比べる
 */
export async function findMissingDetails(
  s: Settings,
  input: { image: string; subject: ImageSubject; appearance: Appearance; keys: readonly AppearanceKey[]; focus?: string },
  signal?: AbortSignal,
): Promise<Addition[]> {
  const keys = input.keys;
  /** 見る所(「袖」など)。空なら全体を見る */
  const focus = input.focus?.trim() ?? "";
  const person = input.subject === "character";
  /** 1つの項目だけを補うときの、その項目の範囲 */
  const scope = person && keys.length === 1 ? FIELD_SCOPE[keys[0]] : "";
  // 人物では、頼んでいない項目にも分けられるようにしておき、あとで外す。
  // 頼んだ項目しか選べないと、目の特徴が「顔立ち」に、体型が「肌」に入った
  const choices: readonly AppearanceKey[] = person ? APPEARANCE_KEYS : keys;
  const seen = await chat(s, {
    messages: [
      {
        role: "system",
        content: `あなたはキャラクターデザイナーです。画像のデザインを、同じものを描き直せるくらい細かく、日本語の箇条書きで書き出します。
${SUBJECT_TEXT[input.subject]}
- 見る所:${LOOK_AT[input.subject]}。
- 形・長さ・色の明るさ・模様・飾り・素材・付いている位置・左右の違いを具体的に書く。
- はっきり見えるものだけを書く。小さくて分からない所は推測しない。${focus ? `\n- 今回は「${focus}」だけを書き出す。ほかの所は書かない。その代わり「${focus}」は、形・付き方・縁や飾り・左右の違いまで、ふだんより細かく書く。` : ""}${scope ? `\n- 書き出してよいのは、次の範囲だけ:${scope}。範囲の外のものは書かない。範囲の中に特徴が少なければ、少ないままでよい。` : ""}`,
      },
      { role: "user", content: focus ? `この画像の「${focus}」のデザインを書き出してください。` : "この画像のデザインを書き出してください。", images: [input.image] },
    ],
    temperature: 0.2,
    signal,
  });
  const current = keys.map((k) => `- ${k}(${APPEARANCE_LABEL[k]})\n  ja: ${input.appearance[k].ja || "(なし)"}\n  en: ${input.appearance[k].en || "(なし)"}`).join("\n");
  const out = await chatJson<{ additions: { key: string; ja: string; en: string }[] }>(s, {
    messages: [
      {
        role: "system",
        content: `あなたはキャラクターデザイナーです。絵から書き出したデザインと、いまの説明を見比べ、書き出したデザインにあって説明にないものを挙げます。
この説明だけから、あとで同じデザインの絵を描き直せるようにするためです。

- 説明が大まかにしか書いていない所(「ポニーテール」だけで結ぶ位置がない、「Tシャツ」だけで襟の形がない、など)も、書き出したデザインに細かい点があれば挙げる。
- 説明にもう同じことが書いてあるものは挙げない。言い方を変えただけのものも挙げない。説明と食い違うものも挙げない。
- 絵を描き直すときに違いが出やすい所を優先する。1つの語句には1つのことだけを書く。多くても 10 個。${scope ? `\n- 今回挙げてよいのは、次の範囲のものだけ:${scope}。ほかに見つからなければ、additions は空にする。` : ""}${focus ? `\n- 今回は「${focus}」に関するものだけを挙げる。ほかの所のものは、説明になくても挙げない。` : ""}
- key はその語句が入る項目。${person ? `内容に合うものを、次の範囲から正しく選ぶ:\n${choices.map((k) => `  - ${k}:${FIELD_SCOPE[k]}`).join("\n")}\n- ` : `(${keys.join(", ")})。`}項目の説明に続けて読める語句にする(元の説明は書き直さない)。

出力は JSON の additions です。それぞれ key、ja、en を持ちます。
- en は画像生成に使う英語の語句(例:"a small silver star-shaped clip on the left side of the bangs")。色は明るさまで、長さや位置は体の部分で書く。
- ja は en と同じ内容の短い日本語(例:「前髪の左に小さな銀の星の髪留め」)。`,
      },
      { role: "user", content: `いまの説明:\n${current}\n\n絵から書き出したデザイン:\n${seen}` },
    ],
    schema: {
      type: "object",
      properties: {
        additions: {
          type: "array",
          items: { type: "object", properties: { key: { type: "string", enum: [...choices] }, ja: { type: "string" }, en: { type: "string" } }, required: ["key", "ja", "en"] },
        },
      },
      required: ["additions"],
    },
    signal,
  });
  return (Array.isArray(out.additions) ? out.additions : [])
    .map((a) => ({ key: a.key as AppearanceKey, ja: String(a.ja ?? "").trim().replace(/^[「『]|[」』。]$/g, ""), en: String(a.en ?? "").trim().replace(/[.\s]+$/, "") }))
    .filter((a) => keys.includes(a.key) && a.ja && a.en)
    .slice(0, 10);
}

/** 項目の説明の終わりに語句を足す */
export function appendDetail(field: AppearanceField, add: { ja: string; en: string }): AppearanceField {
  const ja = field.ja.trim();
  const en = field.en.trim().replace(/[,\s]+$/, "");
  return {
    ja: !ja ? add.ja : /[。!?]$/.test(ja) ? `${ja}${add.ja}。` : `${ja}、${add.ja}`,
    en: !en ? add.en : /[.!?]$/.test(en) ? `${en} ${add.en.charAt(0).toUpperCase()}${add.en.slice(1)}.` : `${en}, ${add.en}`,
  };
}
