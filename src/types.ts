// ---------------------------------------------------------------- キャラクター
// character.json の形。ほかのアプリ(Notos など)も読むので、形を変えるときは
// CHARACTER_SCHEMA_VERSION を上げ、docs/character-format.md も直す。
// 2 は使わない(v0.7.2 の開発中の版が、1 と同じ中身に 2 と書いたことがある)。次は 3 にする。

export const CHARACTER_SCHEMA_VERSION = 1;

/** プロフィール。Notos の CharacterSheet と同じ名前の項目は、同じ意味で使う */
export interface Profile {
  name: string;
  reading: string;
  age: string;
  gender: string;
  /** 種族(人間・エルフなど)。v0.6.0 で足した項目なので、前のファイルにはない(読むときに空で補う) */
  species: string;
  role: string;
  personality: string;
  speech: string;
  background: string;
  notes: string;
}

/** 外見の項目。修正指示では、変わる項目だけを書き換える */
export const APPEARANCE_KEYS = ["hair", "eyes", "face", "skin", "height", "body", "outfit", "accessories", "equipment", "other"] as const;
export type AppearanceKey = (typeof APPEARANCE_KEYS)[number];

export const APPEARANCE_LABEL: Record<AppearanceKey, string> = {
  hair: "髪",
  eyes: "目",
  face: "顔立ち",
  skin: "肌",
  height: "身長",
  body: "体型",
  outfit: "衣装",
  accessories: "小物",
  equipment: "装備品",
  other: "その他",
};

/** 1項目の説明。ja は人が読んで直す文、en は生成に使う文 */
export interface AppearanceField {
  ja: string;
  en: string;
}

/** 外見。equipment は v0.3.0 で足した項目なので、それより前のファイルにはない(読むときに空で補う) */
export type Appearance = Record<AppearanceKey, AppearanceField>;

/** 読み込んだ参照画像 */
export interface ReferenceImage {
  id: string;
  /** キャラクターのフォルダーの中の場所(refs/<id>.png など) */
  file: string;
  /** 元のファイル名 */
  label: string;
  /** 何を参考にするか */
  use: "all" | "face" | "outfit" | "equipment" | "style";
  addedAt: string;
}

/** 画像生成のモデル。中身は lib/comfy/engines.ts の ENGINES に登録する */
export type ImageEngine = "moss" | "minimax_h3";

/** 0〜1000 の [上, 左, 下, 右] */
export type Box1000 = [number, number, number, number];

/** 販売に使えるかの印(画像ごと)。使ったモデルのライセンスだけを見た目安。v0.8.0 で足した項目なので、前の画像にはない */
export interface Commercial {
  ok: boolean;
  /** 使えない理由(日本語)。ok なら空 */
  reasons: string[];
  /** 描くのに使ったモデルのファイル(拡大を含む) */
  models: string[];
  /** 判定の決まりの版 */
  rule: number;
  checkedAt: string;
}

/** 修正指示で変わった項目 */
export interface AppearanceChange {
  key: AppearanceKey;
  before: AppearanceField;
  after: AppearanceField;
}

/**
 * シートの版。1回の生成ごとに1つ増える。
 * 同じ画像を作り直したり、この版から分岐して直したりできるよう、生成に使ったものはすべて残す。
 */
export interface Revision {
  id: string;
  /** 元にした版(最初の版にはない) */
  parentId?: string;
  createdAt: string;
  /** create: 新規作成、instruction: 修正指示、redraw: 範囲の描き直し、manual: 説明を直接直した */
  kind: "create" | "instruction" | "redraw" | "manual";
  /** 修正指示の文(日本語) */
  instructionJa?: string;
  changes?: AppearanceChange[];
  /** この版の外見(版ごとに丸ごと残す) */
  appearance: Appearance;
  /** 生成に使ったプロンプトの全文 */
  prompt: string;
  negative: string;
  engine: ImageEngine;
  /** ComfyUI で使ったモデルのファイル */
  modelFiles: { unet: string; clip: string; vae: string; lora?: string };
  seed: number;
  width: number;
  height: number;
  /** fresh: 新しく描く、same_seed: 同じ seed で描き直す、reference: 元のシートを参照する、redraw: 範囲だけ描き直す */
  method: "fresh" | "same_seed" | "reference" | "redraw";
  /** 参照した画像(ReferenceImage の id。元のシートは "sheet:<版の id>") */
  references: string[];
  boxes?: Box1000[];
  /** ComfyUI に送ったワークフロー(API 形式) */
  workflow?: unknown;
  /** できた画像(sheets/<id>.png)。生成に失敗した版にはない */
  image?: string;
  /** シートの構成(SheetLayout)。ないのは v0.5 までの版で、1 として扱う */
  layout?: SheetLayout;
  /** シートに描かせたプロフィールの文字(構成 2 の版だけ。1行ずつ) */
  sheetText?: string[];
  /** 販売に使えるか */
  commercial?: Commercial;
  /** .euros から読み込んだ版(読み込むときに Rust が付ける)。記録を信用できないので、販売には使えない。v0.8.1 で足した */
  imported?: boolean;
}

export interface Character {
  schemaVersion: number;
  app: "Euros";
  id: string;
  createdAt: string;
  updatedAt: string;
  profile: Profile;
  /** 最初に入力した日本語の説明 */
  sourceJa: string;
  /** 全体の画風(英語) */
  style: string;
  /** いまの外見(採用中の版の外見から、さらに直したもの) */
  appearance: Appearance;
  references: ReferenceImage[];
  sheet: SheetOptions;
  revisions: Revision[];
  /** 採用中の版 */
  currentRevision?: string;
  /** 3D の目安(Boreas が読む)。v0.4.0 で足した項目なので、ないこともある */
  figure?: Figure;
  /** .euros から読み込んだキャラクター。v0.8.1 で足した項目なので、それより前に読み込んだものにはない */
  imported?: boolean;
}

// ---------------------------------------------------------------- 3D の目安
// Boreas が素体や形を作るための数値。どれも省略できる。読むときは lib/figure.ts の normalizeFigure で、おかしい値を捨てる。

/** 人物の体型(Boreas の素体の種類に対応する) */
export const BUILDS = ["slim", "standard", "sturdy"] as const;
export type Build = (typeof BUILDS)[number];
export const BUILD_LABEL: Record<Build, string> = { slim: "細身", standard: "標準", sturdy: "がっしり" };

/** 人ではない登場人物の形の種類 */
export const BODY_FORMS = ["sphere", "blob", "quadruped", "biped_monster", "object"] as const;
export type BodyForm = (typeof BODY_FORMS)[number];
export const BODY_FORM_LABEL: Record<BodyForm, string> = { sphere: "球", blob: "不定形", quadruped: "四足", biped_monster: "二足の怪物", object: "物" };

/** 人ではない登場人物の大きさ(m)。形の種類ごとに使う項目は BODY_SIZE_KEYS */
export interface BodySize {
  diameter?: number;
  width?: number;
  depth?: number;
  height?: number;
  length?: number;
}
export type BodySizeKey = keyof BodySize;
export const BODY_SIZE_KEYS: Record<BodyForm, BodySizeKey[]> = {
  sphere: ["diameter"],
  blob: ["width", "depth", "height"],
  quadruped: ["length", "height"],
  biped_monster: ["height", "width"],
  object: ["width", "depth", "height"],
};

export interface BodyShape {
  form: BodyForm;
  /** 単位は m */
  size: BodySize;
  /** 腕があるか(二足の怪物) */
  arms?: boolean;
  /** 尾があるか(四足・二足の怪物) */
  tail?: boolean;
}

export interface Figure {
  /** 人物の身長(cm) */
  heightCm?: number;
  /** 人物の体型 */
  build?: Build;
  /** 頭身 */
  heads?: number;
  /** バスト(トップ・アンダー)・ウエスト・ヒップ(cm)。シートのプロフィールに書く(女性のとき)。v0.6.0 で足した */
  bustTopCm?: number;
  bustUnderCm?: number;
  waistCm?: number;
  hipCm?: number;
  /** 人ではない登場人物の形と大きさ */
  body?: BodyShape;
}

// ---------------------------------------------------------------- 衣装
// 登録した衣装(outfits/<id>/outfit.json)。ほかのキャラクターに着せるときに、説明と見本の画像を使う。
// 形を変えるときは OUTFIT_SCHEMA_VERSION を上げ、docs/character-format.md も直す。

export const OUTFIT_SCHEMA_VERSION = 1;

export interface Outfit {
  schemaVersion: number;
  app: "Euros";
  id: string;
  createdAt: string;
  updatedAt: string;
  name: string;
  /** 服装(キャラクターの外見の outfit と同じ書き方) */
  outfit: AppearanceField;
  /** 小物(キャラクターの外見の accessories と同じ書き方)。服装だけの衣装では空 */
  accessories: AppearanceField;
  /** 見本の画像(refs/<id>.png など)。ないこともある */
  image?: string;
  /** 見本の画像を販売に使えるか */
  commercial?: Commercial;
  /** 登録元のキャラクターと版(キャラクターから登録したとき) */
  source?: { characterId: string; revisionId?: string };
}

// ---------------------------------------------------------------- 装備品
// 登録した装備品(equipment/<id>/equipment.json)。武器・盾・杖など、手に持つ物。
// キャラクターに持たせるときは、外見の equipment に説明を足すか入れ替え、見本の画像を参照画像として足す。
// 形を変えるときは EQUIPMENT_SCHEMA_VERSION を上げ、docs/character-format.md も直す。

export const EQUIPMENT_SCHEMA_VERSION = 1;

export const EQUIPMENT_CATEGORIES = ["weapon", "shield", "other"] as const;
export type EquipmentCategory = (typeof EQUIPMENT_CATEGORIES)[number];
export const EQUIPMENT_CATEGORY_LABEL: Record<EquipmentCategory, string> = { weapon: "武器", shield: "盾", other: "そのほか" };

/** 3D の目安の型 */
export const EQUIPMENT_FORMS = ["rod", "blade", "box", "cylinder", "plate", "sphere"] as const;
export type EquipmentForm = (typeof EQUIPMENT_FORMS)[number];
export const EQUIPMENT_FORM_LABEL: Record<EquipmentForm, string> = { rod: "棒", blade: "刃物", box: "箱", cylinder: "円柱", plate: "板", sphere: "球" };

/** 装備品の寸法(cm)。型ごとに使う項目は EQUIPMENT_SIZE_KEYS */
export interface EquipmentSize {
  length?: number;
  width?: number;
  thickness?: number;
  diameter?: number;
  tipDiameter?: number;
  gripLength?: number;
}
export type EquipmentSizeKey = keyof EquipmentSize;
export const EQUIPMENT_SIZE_KEYS: Record<EquipmentForm, EquipmentSizeKey[]> = {
  rod: ["length", "diameter", "tipDiameter"],
  blade: ["length", "width", "thickness", "gripLength"],
  box: ["length", "width", "thickness"],
  cylinder: ["length", "diameter"],
  plate: ["length", "width", "thickness"],
  sphere: ["diameter"],
};

export interface Equipment {
  schemaVersion: number;
  app: "Euros";
  id: string;
  createdAt: string;
  updatedAt: string;
  name: string;
  category: EquipmentCategory;
  /** 見た目の説明(キャラクターの外見の equipment と同じ書き方) */
  description: AppearanceField;
  /** 見本の画像(refs/<id>.png など)。ないこともある */
  image?: string;
  /** 見本の画像を販売に使えるか */
  commercial?: Commercial;
  /** 登録元のキャラクターと版(キャラクターから登録したとき) */
  source?: { characterId: string; revisionId?: string };
  /** 3D の目安の型(Boreas が読む)。v0.4.0 で足した項目なので、ないこともある */
  form?: EquipmentForm;
  /** 寸法(cm)。form とあわせて v0.4.0 で足した */
  size?: EquipmentSize;
}

/** 背景の場所の種類 */
export type BackgroundCategory = "outdoor" | "indoor" | "other";
export const BACKGROUND_CATEGORIES: BackgroundCategory[] = ["outdoor", "indoor", "other"];
export const BACKGROUND_CATEGORY_LABEL: Record<BackgroundCategory, string> = { outdoor: "屋外", indoor: "屋内", other: "その他" };

/** 背景の時間帯(any は決めない) */
export type TimeOfDay = "any" | "morning" | "day" | "evening" | "night";
export const TIMES_OF_DAY: TimeOfDay[] = ["any", "morning", "day", "evening", "night"];
export const TIME_OF_DAY_LABEL: Record<TimeOfDay, string> = { any: "決めない", morning: "朝", day: "昼", evening: "夕方", night: "夜" };

/** 背景の画像の向き */
/** 背景の向き。作品と同じ向きを選べる(portrait23 / portrait34 / landscape43 は v0.6.1 で足した) */
export type BackgroundAspect = "portrait23" | "portrait34" | "portrait" | "square" | "landscape43" | "landscape";
export const BACKGROUND_ASPECTS: BackgroundAspect[] = ["portrait23", "portrait34", "portrait", "square", "landscape43", "landscape"];
export const BACKGROUND_ASPECT_LABEL: Record<BackgroundAspect, string> = {
  portrait23: "縦長 2:3",
  portrait34: "縦長 3:4",
  portrait: "縦長 9:16",
  square: "正方形",
  landscape43: "横長 4:3",
  landscape: "横長 16:9",
};

export const BACKGROUND_SCHEMA_VERSION = 1;

/** 登録した背景(backgrounds/<id>/background.json)。v0.6.0 で足した */
export interface Background {
  schemaVersion: number;
  app: "Euros";
  id: string;
  createdAt: string;
  updatedAt: string;
  name: string;
  category: BackgroundCategory;
  timeOfDay: TimeOfDay;
  /** 場所の説明(ja は入力、en は生成に使う英語) */
  description: AppearanceField;
  /** 画像(refs/<id>.png など)。ないこともある */
  image?: string;
  /** 画像を販売に使えるか */
  commercial?: Commercial;
  /** 画像の向き(作ったときのもの) */
  /**
   * エンハンサー(MOSS-Image)で詳しくした場所の説明(英語)。from は元にした description.en。
   * description.en を直すと使わなくなる(作り直すまで)。v0.6.1 で足した
   */
  detail?: { en: string; from: string };
  aspect: BackgroundAspect;
  /** 元にした背景(「これを元に新しく登録」で作ったとき) */
  basedOn?: string;
}

// ---------------------------------------------------------------- 作品(v0.6.0 で足した)

/** 作品の画像の向きと大きさ */
export type ArtAspect = "portrait23" | "landscape" | "landscape43" | "portrait" | "portrait34" | "square" | "cover" | "spread";
/** 1ページの絵の向き(spread は、用途がカラー口絵のときだけ選べるので入れない) */
export const ART_ASPECTS: ArtAspect[] = ["portrait23", "portrait34", "portrait", "cover", "square", "landscape43", "landscape"];
export const ART_ASPECT_LABEL: Record<ArtAspect, string> = {
  portrait23: "縦長 2:3",
  landscape: "横長 16:9",
  landscape43: "横長 4:3",
  portrait: "縦長 9:16",
  portrait34: "縦長 3:4",
  square: "正方形",
  cover: "本の表紙 1:1.6",
  spread: "見開き 5:4",
};
export const ART_SIZE: Record<ArtAspect, [number, number]> = {
  portrait23: [1024, 1536],
  landscape: [2048, 1152],
  landscape43: [2048, 1536],
  portrait: [1152, 2048],
  portrait34: [1536, 2048],
  square: [1536, 1536],
  // Kindle(KDP)が表紙にすすめる大きさ
  cover: [1600, 2560],
  // カラー口絵の見開き。2ページ分を1枚の絵にする(Notos と決めた大きさ)
  spread: [2400, 1920],
};
/** 見開きの中央の、のど(本のとじ目)として空けておく幅の割合。目安で、Notos と決めた値 */
export const SPREAD_GUTTER = 0.08;

/** Notos の本での用途。ないときは本用ではない(Pixiv や X などに載せる絵) */
export type ArtPurpose = "cover" | "frontispiece" | "cast" | "map" | "chapter" | "illustration" | "promo" | "other";
export const ART_PURPOSES: ArtPurpose[] = ["cover", "frontispiece", "cast", "map", "chapter", "illustration", "promo", "other"];
export const ART_PURPOSE_LABEL: Record<ArtPurpose, string> = {
  cover: "表紙",
  frontispiece: "カラー口絵",
  cast: "登場人物紹介",
  map: "地図",
  chapter: "章扉",
  illustration: "挿絵",
  promo: "宣伝用",
  other: "その他(本用)",
};

/** Notos の物語(読むだけで、変えない) */
export interface NotosStory {
  id: string;
  title: string;
  author: string;
  updatedAt: string;
}

/** 文字の枠の役割。Notos が、物語の題名・著者名と違っていないかを確かめるのに使う */
export type ArtTextRole = "title" | "author";

/** 日本語で書き、英語に訳して使う文。from は en を訳したときの ja(日本語を直したかを見分ける) */
export interface ArtText {
  ja: string;
  en: string;
  from: string;
}

/** 登録したものを選ぶか、文章で書く(どちらもなければ、使わない) */
export interface ArtSource {
  /** 登録したもの(キャラクター・衣装・背景)の id */
  id?: string;
  /** 登録したものの名前(画面に出すため。選んだときのもの) */
  name?: string;
  /** 文章で書いたとき */
  text?: ArtText;
}

/** 作品の人物に持たせる、登録した装備品(name は選んだときの名前) */
export interface ArtEquipment {
  id: string;
  name: string;
}

/** 作品の中の枠。位置は 0〜1000 の [上, 左, 下, 右] */
export interface ArtBox {
  id: string;
  /** character: 人物、object: 物、text: 文字 */
  kind: "character" | "object" | "text";
  bbox: Box1000;
  /** 人物:登録したキャラクターか、文章で書いた人物 */
  character?: ArtSource & {
    /** 文章で書いた人物の年齢(登録したキャラクターは、プロフィールの年齢を使う) */
    age?: string;
  };
  /** 人物の衣装。ないときはキャラクターの衣装のまま */
  outfit?: ArtSource;
  /** 人物に持たせる、登録した装備品。ないときは何も持たせない(キャラクターの外見の装備品は使わない) */
  equipment?: ArtEquipment[];
  /** 人物:していること・ポーズ・表情、物:何を描くか、文字:文字の見た目 */
  action: ArtText;
  /** 文字の枠に描く文字 */
  text?: string;
  /** 文字の枠が、本の題名か著者名のとき。v0.9.0 で足した */
  role?: ArtTextRole;
}

/** 作品で作った画像 */
export interface ArtImage {
  id: string;
  /** sheets/<id>.png */
  file: string;
  createdAt: string;
  seed: number;
  engine: ImageEngine;
  width: number;
  height: number;
  prompt: string;
  negative: string;
  /** 描いたときの配役(枠の番号順に、人物の名前と、衣装・装備品の名前) */
  cast: string[];
  /** 描いたときの NSFW */
  nsfw: boolean;
  /** エンハンサーが書き直した全体の説明(使ったとき) */
  enhanced?: string;
  /** 販売に使えるか */
  commercial?: Commercial;
  /** 描くように頼んだ文字(絵の中に正しく描けたかは、分からない)。枠はあとで直せるので、画像ごとに残す。v0.9.0 で足した */
  texts?: { role: ArtTextRole | "other"; text: string }[];
  /** 見開き(2ページ分)として描いた画像。1ページの画像にはない。作品の向きはあとで変えられるので、画像ごとに残す */
  spread?: true;
  /** 見開きの中央の、のどとして空けておきたい幅の割合。目安で、描くモデルにはこの幅を伝えていない */
  spreadGutter?: number;
  /** 「髪で隠す」で一部を描き直した画像の、元の画像の id。ほかの項目は元の画像の値のまま */
  editedFrom?: string;
}

export const ARTWORK_SCHEMA_VERSION = 1;

/** 作品(artworks/<id>/artwork.json)。この背景で、このキャラが、この衣装で、こんなことをしている、を枠で組み立てる */
export interface Artwork {
  schemaVersion: number;
  app: "Euros";
  id: string;
  createdAt: string;
  updatedAt: string;
  /** 作品のタイトル */
  title: string;
  aspect: ArtAspect;
  /** NSFW。false なら一般向けにする(否定のプロンプトに nsfw などを足し、訳すときに表現を和らげる) */
  nsfw: boolean;
  /** MOSS-Image のエンハンサーで、場面の全体の説明を詳しくする */
  enhance: boolean;
  /** 画風(英語) */
  style: string;
  /** 場面の全体の説明 */
  scene: ArtText;
  /** 背景。登録した背景か、文章で書いた場所 */
  background: ArtSource & { timeOfDay: TimeOfDay };
  /** 枠(後ろほど手前に描く) */
  boxes: ArtBox[];
  /** 作った画像(新しい順) */
  images: ArtImage[];
  /** 元にした作品(「複製」で作ったとき) */
  basedOn?: string;
  /** Notos の本での用途。ないときは本用ではない。v0.9.0 で足した */
  purpose?: ArtPurpose;
  /** Notos の物語(title は選んだときの題名)。v0.9.0 で足した */
  notos?: { storyId: string; title: string };
}

/** 表情の1つ(ja は画面に出す名前、en は生成に使う説明) */
export interface Expression {
  ja: string;
  en: string;
}

/** シートの作り方 */
export interface SheetOptions {
  /** 表情一覧に並べる表情 */
  expressions: Expression[];
  /** 人ではない(ロボット・動物・物など)。人の姿にされないようにする */
  notHuman: boolean;
  /** 備考に拡大して描く、確かめたい細部(ja はシートに添える短い説明、en は描くもの)。v0.6.0 で足した */
  details?: SheetDetail[];
}

/** 備考に描く細部の1つ */
export interface SheetDetail {
  ja: string;
  en: string;
}

/**
 * シートの構成。
 * 1:左に正面・横・背面、右上に表情、右下に衣装・小物・装備品(v0.5 まで)
 * 2:左上に顔、左下にプロフィールの文字、右上に正面・横・背面、右下に表情と備考(v0.6.0 から)
 */
export type SheetLayout = 1 | 2;
export const SHEET_LAYOUT: SheetLayout = 2;

/** 一覧に出す分(Rust の summarize と同じ形) */
export interface CharacterSummary {
  id: string;
  name: string | null;
  reading: string | null;
  createdAt: string;
  updatedAt: string;
  revisionCount: number;
  sheet: string | null;
  /** .euros から読み込んだ */
  imported?: boolean;
}

// ---------------------------------------------------------------- 設定

export interface ImageFiles {
  unet?: string;
  clip?: string;
  vae?: string;
}

/** ComfyUI の KSampler の設定。空の項目はモデルの既定値を使う */
export interface SamplingParams {
  steps?: number;
  cfg?: number;
  sampler?: string;
  scheduler?: string;
}

/** text: 文章だけで描くとき、reference: 参照画像を使うとき(既定値が違うモデルがある) */
export type SamplingMode = "text" | "reference";

export interface Settings {
  /** 画像生成に使う ComfyUI の URL */
  comfyUrl: string;
  imageEngine: ImageEngine;
  /** モデルごとの ComfyUI のファイル(空なら自動で選ぶ) */
  imageFiles?: Partial<Record<ImageEngine, ImageFiles>>;
  /** モデルごとのステップ数・CFG など(空ならモデルの既定値) */
  sampling?: Partial<Record<ImageEngine, Partial<Record<SamplingMode, SamplingParams>>>>;
  /** 日本語からプロンプトを作る Ollama */
  ollamaUrl: string;
  model: string;
  temperature: number;
  numCtx: number;
  /** キャラクターの保存先。空なら %APPDATA%\Euros\library */
  libraryDir: string;
  /** 外出先のブラウザーから使えるようにする(Web 版。PC の画面だけで変えられる) */
  web?: boolean;
  /** Web 版が待ち受けるポート(この PC の中だけ) */
  webPort?: number;
  /** Web 版を使える Tailscale のアカウント(ログインしたときのメールアドレスなど) */
  webUser?: string;
  /** 「販売用に作る」で描くときだけ付ける(保存しない。lib/commercial.ts の commercialSettings) */
  commercialOnly?: boolean;
}

/** Web 版の既定のポート(Notos の 8720 と重ならないようにする) */
export const DEFAULT_WEB_PORT = 8721;

export const DEFAULT_SETTINGS: Settings = {
  comfyUrl: "http://127.0.0.1:8188",
  imageEngine: "moss",
  ollamaUrl: "http://127.0.0.1:11434",
  model: "",
  temperature: 0.4,
  numCtx: 8192,
  libraryDir: "",
};
