# Euros キャラクター形式 v1

Euros が保存するキャラクターの形です。Notos など、ほかのアプリがキャラクターを読むときは、この文書に従います。

- 形を変えるときは `schemaVersion` を上げ、この文書も直します(型の定義は `src/types.ts`)。
- 項目を足すだけなら `schemaVersion` は上げません。読む側は、知らない項目を無視してください。
- 読む側は、`schemaVersion` が知っている版より大きいキャラクターを読まないか、読めた項目だけを使ってください。
- キャラクターの `schemaVersion` の `2` は使いません。Euros 0.7.2 の開発中の版が、`1` と同じ中身のファイルに `2` と書いたことがあるためです。`2` は `1` と同じように読んでください(Euros は、次に保存するときに `1` に直します)。次に形を変えるときは `3` にします。

## 保存先(ライブラリ)

```
<ライブラリ>/
  characters/
    <キャラクターの id>/
      character.json
      sheets/<版の id>.png      … 版ごとのキャラクターシート
      refs/<参照画像の id>.<拡張子>  … 読み込んだ参照画像(png / jpg / jpeg / webp)
  outfits/
    <衣装の id>/
      outfit.json               … 登録した衣装(下の「衣装」を参照)
      refs/<画像の id>.<拡張子>  … 衣装の見本の画像(Euros 0.6 から、作った画像は透明人間が着た正面・横・背面の三面図)
  equipment/
    <装備品の id>/
      equipment.json            … 登録した装備品(下の「装備品」を参照)
      refs/<画像の id>.<拡張子>  … 装備品の見本の画像
  backgrounds/
    <背景の id>/
      background.json           … 登録した背景(下の「背景」を参照)
      refs/<画像の id>.<拡張子>  … 背景の画像
  artworks/
    <作品の id>/
      artwork.json              … 作品の構成と、作った画像の記録(下の「作品」を参照)
      sheets/<画像の id>.png     … 作った画像
  .trash/                       … 削除したキャラクター・衣装・装備品・背景・作品(読む側は無視する)
```

ライブラリの場所:

1. `%APPDATA%\io.github.kurone-hinamori.euros\settings.json` の `libraryDir` が空でなければ、そのフォルダー
2. それ以外は `%APPDATA%\Euros\library`

ほかのアプリは、ライブラリを **読むだけ** にしてください。Euros は `character.json` を一時ファイルに書いてから置き換えるので、読んでいる途中で中身が半端になることはありません。`.tmp` で終わるファイルは無視してください。

## .euros ファイル(受け渡し用)

1人のキャラクターを1つにまとめた zip です。中身はキャラクターのフォルダーと同じです。

```
character.json
sheets/<版の id>.png
refs/<参照画像の id>.<拡張子>
```

- Euros の詳細の画面の「書き出す」で作り、一覧の画面の「読み込む」で取り込みます。
- 同じ id のキャラクターがあるときは、置き換えるか、別のキャラクター(新しい id)として取り込むかを選びます。
- 上の3種類以外のファイルは読み込みません。

## character.json

文字コードは UTF-8 です。日時は ISO 8601(`2026-11-21T09:30:00.000Z`)です。

| 項目 | 型 | 説明 |
|---|---|---|
| `schemaVersion` | number | いまは `1` |
| `app` | `"Euros"` | 作ったアプリ |
| `id` | string | キャラクターの id(英数字・`-`・`_`、64文字まで)。フォルダー名と同じ |
| `createdAt` / `updatedAt` | string | 作った日時と、最後に保存した日時 |
| `profile` | Profile | 名前や性格など(下の表) |
| `sourceJa` | string | 最初に入力した日本語の説明 |
| `style` | string | 画風(英語) |
| `appearance` | Appearance | いまの外見 |
| `references` | ReferenceImage[] | 読み込んだ参照画像 |
| `sheet` | SheetOptions | シートの作り方(表情など) |
| `revisions` | Revision[] | シートの版(古い順) |
| `currentRevision` | string? | 採用中の版の id |
| `imported` | boolean | `.euros` から読み込んだキャラクターなら `true`。Euros 0.8.1 から。省略できます |
| `figure` | Figure? | 3D の目安(身長・体型、人ではない登場人物の形と大きさ)。Euros 0.4 から。ないこともある |

### いまのシートの画像

`revisions` から `id` が `currentRevision` の版を探し、その `image`(例:`sheets/r1a2b3.png`)を読みます。`currentRevision` がないときや、版に `image` がないときは、シートはありません。

シートは 2304×1536 の PNG です。描き方は版の `layout` で分かります(区画の位置は目安で、決まってはいません)。

- `layout` が `2`(Euros 0.6 から):左上にノーマル顔のアップ、左下にプロフィールの文字か表(版の `sheetText`)、右上に正面・横(左向き)・背面の全身、その下に表情一覧。備考(確かめたい細部の拡大図と短い説明)があれば右端に縦に並びます(v0.7.1 までは右下)。衣装・小物・装備品だけの絵はありません。
- `layout` がない、または `1`(Euros 0.5 まで):左半分に正面・横・背面の全身、右上に表情一覧、右下に衣装・小物・装備品の詳細。文字はありません。

### Profile

Notos の CharacterSheet と同じ名前の項目は、同じ意味です。どれも文字列で、空のこともあります。

| 項目 | 説明 |
|---|---|
| `name` / `reading` | 名前と読み |
| `age` / `gender` / `role` | 年齢・性別・立場 |
| `species` | 種族(例:`人間`)。Euros 0.6 で足しました。前のファイルにはありません |
| `personality` / `speech` | 性格・話し方 |
| `background` / `notes` | 経歴・メモ |

### Appearance

次の10項目を持ちます。各項目は `{ "ja": 日本語の説明, "en": 生成に使う英語 }` です。

`hair`(髪)、`eyes`(目)、`face`(顔立ち)、`skin`(肌)、`height`(身長)、`body`(体型)、`outfit`(衣装)、`accessories`(小物)、`equipment`(装備品)、`other`(その他)

- `outfit` は服装の全体(鎧やマントも含む)、`accessories` は身に着ける小物(髪飾り・眼鏡・鞄など)、`equipment` は手に持つ物(剣・杖・弓・盾・道具など)です。
- `equipment` は Euros 0.3 で足した項目です。0.2 までに作ったキャラクター(`appearance` と各版の `appearance`)にはないので、読む側はないときは空として扱ってください。0.2 までは、武器は `accessories` に入っています。

ほかのアプリで画像を作るときは `en` を、人に見せるときは `ja` を使ってください。

### ReferenceImage

| 項目 | 説明 |
|---|---|
| `id` | 参照画像の id |
| `file` | `refs/<id>.<拡張子>` |
| `label` | 元のファイル名 |
| `use` | `all`(全体)/ `face`(顔)/ `outfit`(衣装)/ `equipment`(装備品。0.3 から)/ `style`(画風) |
| `addedAt` | 読み込んだ日時 |

### SheetOptions

| 項目 | 説明 |
|---|---|
| `expressions` | 表情一覧に並べる表情。`{ "ja": 名前, "en": 生成に使う説明 }` の配列 |
| `notHuman` | 人ではないキャラクター(ロボット・動物・物など) |
| `details` | 備考に拡大して描く細部。`{ "ja": シートに添える短い説明, "en": 描くもの }` の配列(4つまで)。Euros 0.6 で足しました。省略できます |

### Figure(3D の目安)

Boreas などが、3D の素体や形の目安を作るための数値です。Euros 0.4 で足しました。`figure` そのものも、中の項目も、すべて省略できます。Euros 0.6 からは、身長とバスト・ウエスト・ヒップ(女性のとき)をシートのプロフィールの文字にも書きます。

- 数はすべて、0 より大きい有限の数です。単位は項目ごとに決まっています(人物の身長は cm、人ではない登場人物の大きさは m)。
- 文章の説明(`appearance.height` / `appearance.body`)はそのまま残ります。数がないときは、文章から推定してください。
- 読む側は、知らない `form` や欠けた項目を「ない」として扱ってください。Euros は読むときと保存するときに、範囲の外の数や、その `form` で使わない項目を捨てます。

人物(`sheet.notHuman` が `false`)で使う項目:

| 項目 | 型 | 説明 |
|---|---|---|
| `heightCm` | number? | 身長(cm、1000 まで) |
| `build` | string? | 体型。`slim`(細身)/ `standard`(標準)/ `sturdy`(がっしり) |
| `heads` | number? | 頭身(1〜12。例 `6.5`) |
| `bustTopCm` / `bustUnderCm` | number? | バストのトップ・アンダー(cm、500 まで)。Euros 0.6 で足しました |
| `waistCm` / `hipCm` | number? | ウエスト・ヒップ(cm、500 まで)。Euros 0.6 で足しました |

人ではない登場人物(`sheet.notHuman` が `true`)で使う項目:

| 項目 | 型 | 説明 |
|---|---|---|
| `body.form` | string | 形の種類(下の表) |
| `body.size` | object | 大きさ(m、1000 まで)。`form` ごとに使う項目が決まっている(下の表)。値のない項目は省く |
| `body.arms` | boolean? | 腕があるか(`biped_monster` だけ。ないときは、あるとして扱う) |
| `body.tail` | boolean? | 尾があるか(`quadruped` と `biped_monster` だけ。ないときは、ないとして扱う) |

| `form` | 形 | `size` の項目 |
|---|---|---|
| `sphere` | 球 | `diameter`(直径) |
| `blob` | 不定形(柔らかい塊) | `width`(左右)・`depth`(前後)・`height`(高さ) |
| `quadruped` | 四足 | `length`(体長。鼻先から尻まで)・`height`(体高。地面から肩まで) |
| `biped_monster` | 二足の怪物 | `height`(身長)・`width`(体の幅) |
| `object` | 物(機械・動かない物) | `width`・`depth`・`height`(全体が収まる箱の大きさ) |

```json
"figure": { "heightCm": 150, "build": "slim", "heads": 6.5 }
```

```json
"figure": { "body": { "form": "sphere", "size": { "diameter": 0.4 } } }
```

```json
"figure": { "body": { "form": "blob", "size": { "width": 1.8, "depth": 1.8, "height": 1.2 } } }
```

`figure` はキャラクターに1つだけで、版(`revisions`)ごとには残りません。

### Revision

1回の生成ごとに1つ増えます。同じ画像を作り直せるよう、生成に使ったものをすべて残します。

| 項目 | 説明 |
|---|---|
| `id` | 版の id |
| `parentId` | 元にした版(最初の版にはない) |
| `createdAt` | 作った日時 |
| `kind` | `create`(新規作成)/ `instruction`(修正指示)/ `redraw`(範囲の描き直し)/ `manual`(説明を直接直した) |
| `instructionJa` | 修正指示の文(複数のときは `／` でつなぐ) |
| `changes` | 変わった項目。`{ key, before, after }` の配列(before と after は Appearance の1項目) |
| `appearance` | この版の外見(丸ごと) |
| `prompt` / `negative` | 生成に使ったプロンプトの全文 |
| `engine` | `moss`(MOSS-Image)/ `minimax_h3`(MiniMax-H3-Image)。今後増えます |
| `modelFiles` | ComfyUI で使ったファイル(`unet` / `clip` / `vae` / `lora`) |
| `seed` / `width` / `height` | seed と仕上がりの大きさ |
| `method` | `fresh`(新しく描く)/ `same_seed`(同じ seed)/ `reference`(元のシートを参照)/ `redraw`(範囲だけ) |
| `references` | 参照した画像の id。元のシートは `sheet:<版の id>` |
| `boxes` | 描き直した範囲。0〜1000 の `[上, 左, 下, 右]` の配列 |
| `workflow` | ComfyUI に送ったワークフロー(API 形式) |
| `layout` | シートの構成。`2`(顔のアップ・プロフィールの文字・備考がある)。ないのは Euros 0.5 までの版で、`1` として扱います |
| `sheetText` | `layout` が `2` の版で、シートに描かせたプロフィールの文字(1行ずつの配列) |
| `image` | できた画像(`sheets/<id>.png`)。失敗した版にはない |
| `commercial` | `image` を販売に使えるかの印。「販売に使えるかの印」の Commercial。Euros 0.8 から。ないこともある |
| `imported` | `.euros` から読み込んだ版なら `true`。Euros 0.8.1 から。ないときは、読み込みの記録がない |

## 販売に使えるかの印(commercial)

Euros 0.8 から、作った画像ごとに、描くのに使ったモデルを調べて「販売に使えるか」を記録します。**読む側は、`commercial` があり、`commercial.ok` が `true` の画像だけを販売に使ってください。** 項目がない画像(前に作った画像など)は、使えないものとして扱います。

| 項目 | 説明 |
|---|---|
| `ok` | 販売に使えるなら `true` |
| `reasons` | 使えない理由(日本語の文の配列)。`ok` が `true` なら空 |
| `models` | 描くのに使ったモデルのファイル名(拡散モデル・テキストエンコーダー・VAE・LoRA・拡大)。記録がないときは空 |
| `rule` | 判定の決まりの版(いまは `2`)。確かめたモデルの一覧や条件を変えたら上げる |
| `checkedAt` | 判定した日時 |

置き場所と、印が表す画像:

| ファイル | 項目 | 表す画像 |
|---|---|---|
| `character.json` | `revisions[].commercial` | その版の `image` |
| `outfit.json` / `equipment.json` / `background.json` | `commercial` | `image` |
| `artwork.json` | `images[].commercial` | その画像の `file` |

次をすべて満たすときだけ `true` にします(`rule` が `2` のとき。`1` には、最初の条件がありません)。

- `.euros` から読み込んだ版ではない
- 使ったモデルのファイル名が、すべて次のどれかである:`moss_image_sft_int8_convrot.safetensors`・`qwen3.5_9b_w4a8_gptq.safetensors`・`flux2-vae_small.safetensors`(Comfy-Org/MOSS-Image の配布物、Apache-2.0)・`RealESRGAN_x4plus_anime_6B.safetensors`(BSD-3-Clause)。LoRA は、どれも認めない
- 参照画像を使っていない
- 前の版の画像を元に描いた版(`method` が `reference` か `redraw`)では、元の版も条件を満たす。`fresh` と `same_seed` は前の版の画像を使わないので、たどらない
- 衣装・装備品・背景の画像は、Euros で作ったものか、条件を満たすシートから切り出したものである(ファイルから読み込んだ画像は使えない)

作品は、キャラクター・衣装・装備品・背景の説明(文章)だけを使って描き、登録した画像は使いません。そのため、登録した画像の印とは関係なく判定します。「髪で隠す」で直した画像は、元の画像も条件を満たすときだけ `true` にします。

判定は、使ったモデルのライセンスだけを見た目安です。法律の専門家の確認ではありません。ファイルの中身ではなく名前で見分けます。絵がほかの作品に似ていないか、販売する所の決まりに合うかは見ていません。`.euros` を読み込むときは、中身を書き換えられるので、ファイルに書かれた印を捨て、すべての版に `imported: true` を付けます。その版は、いつも販売に使えません(読み込んだあとに Euros で描いた版は、ふつうに判定します)。Euros 0.8.0 で読み込んだものには、この記録がなく、ファイルの印が残っています。

```json
"commercial": {
  "ok": false,
  "reasons": ["販売に使えると確かめていないモデルを使っています:mossImage_sft_int8_turbo.safetensors"],
  "models": ["mossImage_sft_int8_turbo.safetensors", "qwen3.5_9b_w4a8_gptq.safetensors", "flux2-vae_small.safetensors"],
  "rule": 2,
  "checkedAt": "2026-12-27T03:59:16.839Z"
}
```

## 例

```json
{
  "schemaVersion": 1,
  "app": "Euros",
  "id": "3f9c1a7b2e4d4c8a9b10",
  "createdAt": "2026-11-21T09:30:00.000Z",
  "updatedAt": "2026-11-21T09:45:12.000Z",
  "profile": { "name": "時任しずく", "reading": "ときとう しずく", "age": "17", "gender": "女性", "species": "人間", "role": "高校生", "personality": "物静かだが芯が強い", "speech": "", "background": "", "notes": "" },
  "sourceJa": "17歳の女子高生。黒髪のロングヘアで前髪ぱっつん。…",
  "style": "Japanese anime style, clean thin line art, flat cel shading, soft natural colors",
  "appearance": {
    "hair": { "ja": "黒髪のロングヘア。前髪ぱっつん。", "en": "long straight black hair, blunt bangs" },
    "eyes": { "ja": "赤い瞳", "en": "red eyes" }
  },
  "references": [],
  "sheet": { "expressions": [{ "ja": "通常", "en": "neutral" }], "notHuman": false },
  "revisions": [
    { "id": "r1", "createdAt": "2026-11-21T09:30:00.000Z", "kind": "create", "appearance": {}, "prompt": "…", "negative": "…", "engine": "moss",
      "modelFiles": { "unet": "moss_image_sft_int8_convrot.safetensors", "clip": "qwen3.5_9b_w4a8_gptq.safetensors", "vae": "flux2-vae_small.safetensors" },
      "seed": 7, "width": 2304, "height": 1536, "method": "fresh", "references": [], "image": "sheets/r1.png" }
  ],
  "currentRevision": "r1"
}
```

(例では `appearance` の項目を一部省いています。実際のファイルには9項目すべてがあります。)

## 衣装(outfit.json)

Euros 0.2 から、衣装を登録して、ほかのキャラクターに着せられます。衣装は `outfits/<id>/outfit.json` に置きます。形の版は `schemaVersion`(いまは 1)で、キャラクターの版とは別に数えます。

| 項目 | 内容 |
| --- | --- |
| `schemaVersion` | 衣装の形の版(1) |
| `app` | いつも `"Euros"` |
| `id` | 衣装の id(英数字・`-`・`_`、64文字まで) |
| `createdAt` / `updatedAt` | 作った日時・直した日時(ISO 8601) |
| `name` | 衣装の名前(「星見学園の制服」など) |
| `outfit` | 服装。Appearance の `outfit` と同じ `{ ja, en }` |
| `accessories` | 小物。Appearance の `accessories` と同じ `{ ja, en }`。服装だけの衣装では空の文字列 |
| `image` | 見本の画像(`refs/<id>.png` など)。ないこともある |
| `commercial` | `image` を販売に使えるかの印(「販売に使えるかの印」)。Euros 0.8 から。ないこともある |
| `source` | キャラクターから登録したときの `{ characterId, revisionId }`。ないこともある |

着せたキャラクターには、衣装の id は残りません。キャラクターの `appearance` の `outfit`・`accessories` が書き換わります。衣装の説明がないときだけ、見本の画像をキャラクターの `refs/` に写して、`use` が `"outfit"`、`label` が `衣装:<名前>` の参照画像にします(Euros 0.7.5 までは、説明があっても足していました)。衣装をあとで直したり消したりしても、着せたキャラクターは変わりません。

```json
{
  "schemaVersion": 1,
  "app": "Euros",
  "id": "8d2c1e0f4b7a49c3a1e2",
  "createdAt": "2026-11-21T09:00:00.000Z",
  "updatedAt": "2026-11-21T09:00:00.000Z",
  "name": "しずくの衣装",
  "outfit": { "ja": "紺色のセーラー服に赤いリボン、黒いローファー", "en": "navy blue sailor school uniform with a red ribbon, black loafers" },
  "accessories": { "ja": "首から下げた古い懐中時計", "en": "an old brass pocket watch hanging from the neck" },
  "image": "refs/5f1a9b2c7d3e4f60a8b1.png",
  "source": { "characterId": "a1b2c3d4e5f6a7b8c9d0", "revisionId": "r1" }
}
```

## 装備品(equipment.json)

Euros 0.3 から、武器・盾・杖など手に持つ物を登録して、キャラクターに持たせられます。装備品は `equipment/<id>/equipment.json` に置きます。形の版は `schemaVersion`(いまは 1)で、キャラクターや衣装の版とは別に数えます。

| 項目 | 内容 |
| --- | --- |
| `schemaVersion` | 装備品の形の版(1) |
| `app` | `"Euros"` |
| `id` | 装備品の id(英数字・`-`・`_`、64文字まで) |
| `createdAt` / `updatedAt` | 作った日時と直した日時(ISO 8601) |
| `name` | 装備品の名前(「鉄の剣」など) |
| `category` | `weapon`(武器)/ `shield`(盾)/ `other`(そのほか) |
| `description` | 見た目の説明。Appearance の `equipment` と同じ `{ ja, en }`(持ち方は書かない) |
| `image` | 見本の画像(`refs/<id>.png` など)。ないこともある |
| `commercial` | `image` を販売に使えるかの印(「販売に使えるかの印」)。Euros 0.8 から。ないこともある |
| `source` | キャラクターのシートから登録したときの、元のキャラクターと版(`{ characterId, revisionId }`)。ないこともある |
| `form` | 3D の目安の型(下の表)。Euros 0.4 から。ないこともある |
| `size` | 寸法(cm、10000 まで)。`form` ごとに使う項目が決まっている(下の表)。値のない項目は省く。`form` がないときは `size` もない |

`form` と `size` は、Boreas などが 3D の形の目安を作るための数です(バット = 先が太い棒、剣 = 刃 + 柄 など)。見た目は `description` と `image` で決めます。`category`(武器・盾など)とは別に選びます。読む側は、知らない `form` や欠けた項目を「ない」として扱ってください。Euros は読むときと保存するときに、範囲の外の数や、その `form` で使わない項目を捨てます。

| `form` | 型 | 例 | `size` の項目 |
|---|---|---|---|
| `rod` | 棒 | バット・杖・槍 | `length`(全長)・`diameter`(握りの太さ)・`tipDiameter`(先の太さ。ないときは `diameter` と同じ) |
| `blade` | 刃物(刃 + 柄) | 剣・刀・ナイフ | `length`(柄を含む全長)・`width`(刃の幅)・`thickness`(刃の厚さ)・`gripLength`(柄の長さ) |
| `box` | 箱 | 鞄・本・箱 | `length`(長い辺)・`width`・`thickness` |
| `cylinder` | 円柱 | 瓶・筒・懐中電灯 | `length`・`diameter` |
| `plate` | 板 | 盾・板 | `length`(長い辺)・`width`・`thickness` |
| `sphere` | 球 | 玉・ボール・水晶玉 | `diameter` |

持たせたキャラクターには、装備品の id は残りません。キャラクターの `appearance.equipment` に説明が足されるか(複数なら日本語は「、」、英語は「; 」でつなぐ)、入れ替わります。装備品の説明がないときだけ、見本の画像をキャラクターの `refs/` に写して、`use` が `"equipment"`、`label` が `装備品:<名前>` の参照画像にします(Euros 0.7.5 までは、説明があっても足していました)。持ち替えるたびに新しい版ができるので、成長による装備品の移り変わりは `revisions` に残ります。

```json
{
  "schemaVersion": 1,
  "app": "Euros",
  "id": "9c0d1e2f3a4b5c6d7e8f",
  "createdAt": "2026-11-23T10:00:00.000Z",
  "updatedAt": "2026-11-23T10:00:00.000Z",
  "name": "鉄の剣",
  "category": "weapon",
  "description": { "ja": "刃の広い鉄の片手剣。柄に革を巻いている", "en": "a sturdy one-handed iron sword with a broad steel-gray blade and a leather-wrapped grip" },
  "image": "refs/0a1b2c3d4e5f60718293.png",
  "form": "blade",
  "size": { "length": 90, "width": 5, "thickness": 0.6, "gripLength": 20 }
}
```

棒の例(金属バット):

```json
"form": "rod",
"size": { "length": 84, "diameter": 2.5, "tipDiameter": 6.5 }
```

## 背景(background.json)

Euros 0.6 から、人のいない場所の絵(教室・森・酒場など)を登録して使い回せます。背景は `backgrounds/<id>/background.json` に置きます。形の版は `schemaVersion`(いまは 1)で、ほかの形とは別に数えます。

| 項目 | 説明 |
|---|---|
| `schemaVersion` / `app` / `id` / `createdAt` / `updatedAt` | キャラクターと同じ |
| `name` | 名前 |
| `category` | `outdoor`(屋外)/ `indoor`(屋内)/ `other`(その他) |
| `timeOfDay` | `any`(決めない)/ `morning`(朝)/ `day`(昼)/ `evening`(夕方)/ `night`(夜) |
| `description` | 場所の説明 `{ ja, en }`。`en` は生成に使う英語で、人物は書かない |
| `image` | 画像(`refs/<画像の id>.png` など)。ないこともある |
| `commercial` | `image` を販売に使えるかの印(「販売に使えるかの印」)。Euros 0.8 から。ないこともある |
| `aspect` | 画像の向き。`portrait23`(縦長 2:3、1024×1536)/ `portrait34`(縦長 3:4、1536×2048)/ `portrait`(縦長 9:16、1152×2048)/ `square`(正方形、1536×1536)/ `landscape43`(横長 4:3、2048×1536)/ `landscape`(横長 16:9、2048×1152)。作品と同じ向きを選べる(2:3・3:4・4:3 は 0.6.1 から) |
| `detail` | エンハンサー(MOSS-Image)で詳しくした場所の説明。`{ "en": 英語, "from": 元にした description.en }`。`from` が今の `description.en` と同じときだけ、背景の画像と作品で `description.en` の代わりに使う。省略できます(0.6.1 から) |
| `basedOn` | 元にした背景の id(「これを元に新しく登録」で作ったとき)。省略できます |

```json
{
  "schemaVersion": 1,
  "app": "Euros",
  "id": "1a2b3c4d5e6f70819203",
  "createdAt": "2026-12-20T10:00:00.000Z",
  "updatedAt": "2026-12-20T10:00:00.000Z",
  "name": "放課後の教室",
  "category": "indoor",
  "timeOfDay": "evening",
  "aspect": "landscape",
  "description": { "ja": "夕日が差し込む放課後の教室。窓際の机、黒板、揺れるカーテン", "en": "An empty high school classroom after school, golden sunset light through large windows, white curtains, wooden desks in rows, a green chalkboard" },
  "image": "refs/4d5e6f708192a3b4c5d6.png"
}
```

## 作品(artwork.json)

Euros 0.6 から、登録したキャラクター・衣装・背景を組み合わせて、Pixiv や X に載せる絵を描けます。作品は `artworks/<id>/artwork.json` に置きます。形の版は `schemaVersion`(いまは 1)です。

| 項目 | 説明 |
|---|---|
| `schemaVersion` / `app` / `id` / `createdAt` / `updatedAt` | キャラクターと同じ |
| `title` | 作品のタイトル |
| `aspect` | 画像の向き。`portrait23`(1024×1536。新しく作るときの既定)/ `landscape`(2048×1152)/ `landscape43`(2048×1536)/ `portrait`(1152×2048)/ `portrait34`(1536×2048)/ `square`(1536×1536)/ `cover`(本の表紙。1600×2560。Euros 0.9 から)/ `spread`(カラー口絵の見開き。2400×1920。`purpose` が `frontispiece` のときだけ。Euros 0.10.1 の次の版から) |
| `nsfw` | NSFW。false なら一般向けにする(否定のプロンプトに nsfw, nude, explicit を足し、訳すときに表現を和らげる)。人物が全員、18歳以上と分かるときだけ true にできる |
| `enhance` | MOSS-Image のエンハンサーで、場面・背景の説明を詳しくする |
| `style` | 画風(英語) |
| `scene` | 場面の全体の説明。ArtText |
| `background` | 背景。`id`(登録した背景)か `text`(文章の場所。ArtText)。`timeOfDay` は背景と同じ値で、`any` なら登録した背景の時間帯のまま |
| `boxes` | 枠の配列(後ろほど手前に描く)。下の ArtBox |
| `images` | 作った画像の記録(新しい順)。下の ArtImage |
| `basedOn` | 複製の元にした作品の id。省略できます |
| `purpose` | Notos の本での用途。`cover`(表紙)/ `frontispiece`(カラー口絵)/ `cast`(登場人物紹介)/ `map`(地図)/ `chapter`(章扉)/ `illustration`(挿絵)/ `promo`(宣伝用)/ `other`(そのほかの本用)。ないときは本用ではない。Euros 0.9 から |
| `notos` | Notos の物語。`{ storyId, title }`(`title` は選んだときの題名)。省略できます。Euros 0.9 から |

ArtText は `{ "ja": 日本語, "en": 生成に使う英語, "from": en を訳したときの ja }` です。

ArtBox:

| 項目 | 説明 |
|---|---|
| `id` | 枠の id |
| `kind` | `character`(人物)/ `object`(物)/ `text`(文字) |
| `bbox` | 位置。0〜1000 の `[上, 左, 下, 右]` |
| `character` | 人物の枠:`id`(登録したキャラクター)と `name`(選んだときの名前)か、`text`(文章の人物。ArtText)と `age`(その人物の年齢。省略できます) |
| `outfit` | 人物の枠の衣装:`id`(登録した衣装)と `name` か、`text`(ArtText)。ないときはキャラクターの衣装のまま |
| `equipment` | 人物の枠で持たせる装備品。`{ id, name }`(登録した装備品の id と、選んだときの名前)の配列。ないときは何も持たせない。Euros 0.9.7 の次の版から |
| `action` | ArtText。人物はしていること・ポーズ・表情、物は描く物、文字は文字の見た目 |
| `text` | 文字の枠に描く文字 |
| `role` | 文字の枠の役割。`title`(本の題名)/ `author`(著者名)。ないときは、ほかの文字。Euros 0.9 から |

ArtImage:

| 項目 | 説明 |
|---|---|
| `id` / `file` | 画像の id と、ファイル(`sheets/<id>.png`) |
| `createdAt` / `seed` / `engine` / `width` / `height` | 作った日時・seed・モデル・大きさ |
| `prompt` / `negative` | 使ったプロンプトの全文 |
| `cast` | 描いたときの配役(人物の枠の順に「名前(衣装の名前)」。装備品を持たせたときは、後ろに「・装備「名前」「名前」」) |
| `nsfw` | 描いたときの NSFW |
| `enhanced` | エンハンサーが書き直した全体の説明(使ったときだけ) |
| `commercial` | この画像を販売に使えるかの印(「販売に使えるかの印」)。Euros 0.8 から。ないこともある |
| `texts` | 描くように頼んだ文字。`{ role, text }` の配列で、`role` は `title` / `author` / `other`。文字の枠がなければ空の配列。Euros 0.9 から。前の画像にはない |
| `spread` | 見開き(2ページ分を1枚にした絵)として描いた画像なら `true`。ないか `false` なら1ページ。Euros 0.10.1 の次の版から |
| `spreadGutter` | 見開きの中央の、のど(本のとじ目)として空けておきたい幅の、画像の幅に対する割合(`0.08`)。Euros の配置の画面で、枠がかかっていないかを知らせるのに使う幅で、描くモデルには伝えていない。`spread` が `true` の画像だけに付く。目安の値で、ないこともある |
| `editedFrom` | 「髪で隠す」で一部を描き直した画像だけに付く、元の画像の `id`。元の画像は、あとで削除されることがある。`id`・`file`・`createdAt`・`commercial` のほかは、元の画像の値のまま。Euros 0.11.0 の次の版から |

### Notos の本で使うとき

- `purpose` があり、`images[].commercial.ok` が `true` の画像だけを使ってください。用途はあとから変えられるので、大きさは画像ごとの `width` / `height` を見てください。
- カラー口絵が見開きかは、`images[].spread` で見分けてください。1ページの口絵も横長にできるので、縦横の比では見分けられません。作品の `aspect` も、描いたあとに変えられるので使わないでください。`purpose` は、見開きでも `frontispiece` のままです。
- 見開きは、左右をつないだ1枚の絵(横5:縦4)です。右開きの本なので、右半分が先に読むページです。描くモデルには、景色を続けて主役を中央から外すようにだけ頼み、`spreadGutter` の幅は伝えません(伝えると、中央に縦の継ぎ目が描かれやすかったためです)。枠がこの幅にかかっていれば、Euros の画面で知らせますが、そのままでも描けます。中央に顔や文字がないかは、人の目で確かめる必要があります。本に入れるには、見開きに対応した版の Notos が必要です(v0.14.1 までは未対応で、縦長の画面で左側が切れるおそれがあります)。
- 題名や著者名が物語と合っているかは、`boxes` ではなく `images[].texts` で確かめてください。`boxes` は、描いたあとに変えられます。題名を行に分けるための改行が入ることがあるので、空白と改行を除いて比べてください。
- `texts` は、描くように頼んだ文字です。絵の中の文字は間違うことがあるので、人の目で確かめる必要があります。
- Euros は、Notos の `%APPDATA%\io.github.kurone-hinamori.notos\stories\<id>.json` から `id`・`title`・`author`・`updatedAt` だけを読みます。一覧に出すのは、カクヨム連載(`format` が `kakuyomu`)だけです。物語の `author` が空なら、Notos の設定(`stories` の1つ上の `settings.json`) の `author` を使います。どちらも書き換えません。

キャラクターは、描くときの `appearance`(英語)を枠の説明に入れて描きます(外見の `equipment` は入れません。場面に合わない武器まで描かれるためです)。持たせるのは、枠の `equipment` で選んだ装備品だけで、その `description.en` を枠の説明に入れます(エンハンサーにも、同じ説明を渡します。見本の画像と寸法は使いません)。作品にはキャラクター・衣装・装備品の id だけが残るので、あとでキャラクターや装備品を直すと、次に描く絵から変わります。
