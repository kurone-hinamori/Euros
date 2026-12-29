import { useEffect, useRef, useState } from "react";
import { ask } from "../lib/platform";
import type { Background, BackgroundAspect, BackgroundCategory, Settings, TimeOfDay } from "../types";
import { BACKGROUND_ASPECTS, BACKGROUND_ASPECT_LABEL, BACKGROUND_CATEGORIES, BACKGROUND_CATEGORY_LABEL, TIMES_OF_DAY, TIME_OF_DAY_LABEL } from "../types";
import { randomSeed, readReference } from "../lib/character";
import { engineOf } from "../lib/comfy";
import { BACKGROUND_SIZE, backgroundEnhancerInput, cleanDetail, backgroundNegative, backgroundPrompt, createBackground, setBackgroundImage, translateBackground } from "../lib/background";
import { STYLE_PRESETS } from "../lib/sheet";
import { deleteBackground, listBackgrounds, loadFile, saveBackground } from "../lib/storage";
import { useFileUrl } from "../lib/useFileUrl";
import { DEFAULT_COUNT, useImageJob } from "../lib/useImageJob";
import { confirmLeave, useLeaveGuard } from "../lib/leaveGuard";
import { CommercialMark, CommercialToggle, useDrawSettings } from "./CommercialMark";
import { markOfImage } from "../lib/commercial";
import { CountSelect, JobStatus, MadeStrip, madeGroup, useMadeImages } from "./JobControls";
import { ZoomImg } from "./SheetViewer";

const message = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** 背景の画像 */
function BackgroundThumb({ b }: { b: Background }) {
  const url = useFileUrl(b.id, b.image, "backgrounds");
  return <div className="thumb">{url ? <img src={url} alt="" /> : <span>画像なし</span>}</div>;
}

const subText = (b: Background) =>
  [BACKGROUND_CATEGORY_LABEL[b.category], b.timeOfDay !== "any" && TIME_OF_DAY_LABEL[b.timeOfDay], BACKGROUND_ASPECT_LABEL[b.aspect], b.description.ja].filter(Boolean).join(" · ");

/** 背景の一覧。選んだ背景を直したり、新しく登録したりする */
export function BackgroundList(props: { settings: Settings }) {
  const [list, setList] = useState<Background[] | null>(null);
  const [error, setError] = useState("");
  /** 直している背景(null は新しく登録する) */
  const [editing, setEditing] = useState<Background | null | undefined>();
  /** 新しく登録するときに元にする背景(「これを元に新しく登録」から) */
  const [basedOn, setBasedOn] = useState<Background | undefined>();

  const reload = () =>
    listBackgrounds()
      .then(setList)
      .catch((e) => {
        setList([]);
        setError(`背景を読めませんでした:${String(e)}`);
      });
  useEffect(() => {
    void reload();
  }, [props.settings.libraryDir]);

  return (
    <div className="page">
      <header className="page-head">
        <h2>背景</h2>
        <div className="grow" />
        <button
          className="primary"
          disabled={editing !== undefined}
          onClick={() => {
            setBasedOn(undefined);
            setEditing(null);
          }}
        >
          新しく登録
        </button>
      </header>
      <p className="muted small-text" style={{ marginTop: 0 }}>
        教室・森・酒場など、人のいない場所の絵を日本語の説明から作って登録し、使い回します。「これを元に新しく登録」で、同じ場所の夕方や夜の絵も作れます(画像を参照できるモデルのとき)。
      </p>
      {error && <p className="error">{error}</p>}

      {editing !== undefined && (
        <BackgroundEditor
          key={editing?.id ?? `new-${basedOn?.id ?? ""}`}
          settings={props.settings}
          item={editing}
          basedOn={basedOn}
          onClose={() => setEditing(undefined)}
          onSaved={() => {
            setEditing(undefined);
            void reload();
          }}
          onDerive={(b) => {
            setBasedOn(b);
            setEditing(null);
          }}
        />
      )}

      {list === null ? null : list.length === 0 ? (
        editing === undefined && (
          <div className="empty">
            <div>まだ背景を登録していません。「新しく登録」で、日本語の説明から背景の画像を作れます。</div>
          </div>
        )
      ) : (
        <div className="grid">
          {list.map((b) => (
            <button key={b.id} className="tile" disabled={editing !== undefined} onClick={() => setEditing(b)}>
              <BackgroundThumb b={b} />
              <div className="meta">
                <div className="name">{b.name}</div>
                <div className="sub">{subText(b)}</div>
              </div>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

/** 1つの背景を直す(item が null なら新しく登録する) */
function BackgroundEditor(props: {
  settings: Settings;
  item: Background | null;
  /** 新しく登録するとき、元にする背景 */
  basedOn?: Background;
  onClose: () => void;
  onSaved: () => void;
  /** この背景を元に、新しい背景を作る */
  onDerive: (b: Background) => void;
}) {
  const o = props.item;
  const src = o ?? props.basedOn;
  const [name, setName] = useState(o?.name ?? (props.basedOn ? `${props.basedOn.name}(別の版)` : ""));
  const [category, setCategory] = useState<BackgroundCategory>(src?.category ?? "outdoor");
  const [timeOfDay, setTimeOfDay] = useState<TimeOfDay>(src?.timeOfDay ?? "any");
  const [aspect, setAspect] = useState<BackgroundAspect>(src?.aspect ?? "landscape");
  const [ja, setJa] = useState(src?.description.ja ?? "");
  const [en, setEn] = useState(src?.description.en ?? "");
  /** en を訳したときの日本語(日本語を直したら訳し直す) */
  const [enFrom, setEnFrom] = useState(src?.description.ja ?? "");
  /** エンハンサーで詳しくした説明と、元にした英語 */
  const [detail, setDetail] = useState(src?.detail?.en ?? "");
  const [detailFrom, setDetailFrom] = useState(src?.detail?.from ?? "");
  /** 入れ替えた画像(null は外した、undefined は変えていない) */
  const [image, setImage] = useState<{ bytes: Uint8Array; ext: string; url: string } | null | undefined>();
  const [busy, setBusy] = useState<"translate" | "enhance" | "generate" | "save" | null>(null);
  const [error, setError] = useState("");
  const [note, setNote] = useState("");
  const [style, setStyle] = useState(STYLE_PRESETS[0].en);
  /** 元にした背景の画像を参照して描く */
  const [useBase, setUseBase] = useState(!!props.basedOn?.image);
  const drawSettings = useDrawSettings(props.settings);
  const job = useImageJob(drawSettings);
  /** 最後に ComfyUI でしたこと(進み具合やエラーを、押したボタンの近くに出す) */
  const [jobKind, setJobKind] = useState<"enhance" | "generate">("generate");
  const [count, setCount] = useState(DEFAULT_COUNT);
  const { made, add: addMade } = useMadeImages();
  const input = useRef<HTMLInputElement>(null);
  const savedUrl = useFileUrl(o?.id ?? "", o?.image, "backgrounds");
  const shownUrl = image === undefined ? savedUrl : image?.url;

  useEffect(
    () => () => {
      if (image?.url) URL.revokeObjectURL(image.url);
    },
    [image],
  );

  const stale = ja.trim() !== enFrom.trim() || (!!ja.trim() && !en.trim());
  /** 詳しい説明が、いまの英語から作ったものか(違えば使わない) */
  const detailOk = !!detail.trim() && !stale && detailFrom.trim() === en.trim();
  const detailValue = () => (detail.trim() ? { en: detail.trim(), from: detailFrom } : undefined);
  const dirty =
    image !== undefined ||
    name !== (o?.name ?? name) ||
    category !== (o?.category ?? category) ||
    timeOfDay !== (o?.timeOfDay ?? timeOfDay) ||
    aspect !== (o?.aspect ?? aspect) ||
    ja !== (o?.description.ja ?? "") ||
    en !== (o?.description.en ?? "") ||
    detail !== (o?.detail?.en ?? "") ||
    (!o && !!ja.trim());
  useLeaveGuard(busy === "generate" ? "画像を作っています。画面を離れると中断します。" : dirty && busy !== "save" ? "保存していない背景の変更があります。画面を離れると変更は消えます。" : null);

  const pngImage = (bytes: Uint8Array, ext: string, type = "image/png") => ({ bytes, ext, url: URL.createObjectURL(new Blob([bytes as BlobPart], { type })) });

  const pickFile = async (files: FileList | null) => {
    const f = files?.[0];
    if (!f) return;
    try {
      const r = await readReference(f);
      setImage(pngImage(r.bytes, r.ext, f.type || "image/png"));
    } catch (e) {
      setError(message(e));
    }
  };

  /** 日本語を直していれば英語にする(英語を返す。失敗したら null) */
  const translate = async (force = false): Promise<string | null> => {
    if (!ja.trim()) {
      setError("場所の説明を書いてください。");
      return null;
    }
    if (!force && !stale) return en;
    setBusy("translate");
    setError("");
    try {
      const out = await translateBackground(props.settings, ja);
      if (!out) throw new Error("英語が空でした");
      setEn(out);
      setEnFrom(ja);
      return out;
    } catch (e) {
      setError(`英語に訳せませんでした:${message(e)}`);
      return null;
    } finally {
      setBusy(null);
    }
  };

  /** エンハンサー(MOSS-Image)で場所の説明を詳しくする */
  const enhance = async () => {
    setError("");
    setNote("");
    const text = await translate();
    if (!text) return;
    setBusy("enhance");
    setJobKind("enhance");
    try {
      await job.runMany(0, () => null, () => undefined, {
        enhance: (models) => {
          if (models.engine !== "moss") throw new Error(`エンハンサーは MOSS-Image だけで使えます(いまは ${engineOf(models.engine).label})`);
          return { input: backgroundEnhancerInput(text, category), seed: randomSeed(), status: "エンハンサーで場所の説明を詳しくしています" };
        },
        onEnhanced: (out) => {
          setDetail(cleanDetail(out));
          setDetailFrom(text);
        },
      });
    } finally {
      setBusy(null);
    }
  };

  /** 説明から、人のいない背景の画像を作る */
  const generate = async () => {
    setError("");
    setNote("");
    const text = await translate();
    if (!text) return;
    // 選んだだけでまだ保存していない画像も、比べられるよう一覧に残す
    if (image) addMade(image.bytes, image.ext);
    setBusy("generate");
    setJobKind("generate");
    try {
      const base = useBase ? props.basedOn : undefined;
      let ref: Uint8Array | null = null;
      if (base?.image) {
        try {
          ref = await loadFile(base.id, base.image, "backgrounds");
        } catch (e) {
          setNote(`「${base.name}」の画像を読めなかったので、説明だけで作ります:${message(e)}`);
        }
      }
      const [width, height] = BACKGROUND_SIZE[aspect];
      await job.runMany(
        count,
        (models, i) => {
          const def = engineOf(models.engine);
          const withRef = !!ref && def.canReference(models);
          if (ref && !withRef && i === 0) setNote(`${def.label} では画像を参照できないので、「${base?.name}」を元にせず説明だけで作ります。`);
          return {
            prompt: backgroundPrompt({ description: detailOk ? detail.trim() : text, category, timeOfDay, style }, def, withRef),
            negative: def.negative ? backgroundNegative() : undefined,
            width,
            height,
            seed: randomSeed(),
            references: withRef ? [{ name: `background-${base!.id}.${base!.image!.split(".").pop()}`, bytes: ref! }] : [],
          };
        },
        (r, i) => {
          addMade(r.png);
          if (i === 0) setImage(pngImage(r.png, "png"));
        },
      );
    } finally {
      setBusy(null);
    }
  };

  const save = async () => {
    setError("");
    const text = await translate();
    if (!text) return;
    setBusy("save");
    try {
      const description = { ja: ja.trim(), en: text };
      if (!o) {
        await createBackground({ name, category, timeOfDay, aspect, description, detail: detailValue(), image: image ?? undefined, basedOn: props.basedOn?.id });
      } else {
        let next: Background = { ...o, name: name.trim() || o.name, category, timeOfDay, aspect, description, detail: detailValue(), updatedAt: new Date().toISOString() };
        if (!next.detail) delete next.detail;
        // 前の画像のファイルは残す
        if (image !== undefined) next = await setBackgroundImage(next, image);
        await saveBackground(next);
      }
      props.onSaved();
    } catch (e) {
      setError(`保存できませんでした:${message(e)}`);
      setBusy(null);
    }
  };

  const remove = async () => {
    if (!o) return;
    const ok = await ask(`背景「${o.name}」を削除しますか?\n保存先の .trash フォルダーに移します(そこから戻せます)。`, { title: "削除", kind: "warning" });
    if (!ok) return;
    try {
      await deleteBackground(o.id);
      props.onSaved();
    } catch (e) {
      setError(`削除できませんでした:${message(e)}`);
    }
  };

  /** 作った画像の並び(一覧と、大きく表示したときの切り替えで使う) */
  const strip = { made, active: image?.bytes, original: { url: savedUrl, active: image === undefined, onPick: () => setImage(undefined) }, onPick: (b: Uint8Array, ext: string) => setImage(pngImage(b, ext)) };

  return (
    <section className="card">
      <h3>{o ? `「${o.name}」を直す` : props.basedOn ? `「${props.basedOn.name}」を元に新しく登録` : "背景を新しく登録"}</h3>
      <div className="outfit-edit">
        <div
          className="outfit-image background-image"
          onDragOver={(e) => e.preventDefault()}
          onDrop={(e) => {
            e.preventDefault();
            void pickFile(e.dataTransfer.files);
          }}
        >
          {shownUrl ? <ZoomImg src={shownUrl} alt={name.trim() || "背景"} group={madeGroup(strip)} /> : <div className="noimage">画像をここにドロップ</div>}
          {shownUrl && <CommercialMark mark={image ? markOfImage(image.bytes) : o?.commercial} />}
          <MadeStrip {...strip} />
          <div className="row" style={{ margin: "8px 0 0" }}>
            <button className="small" disabled={!!busy} onClick={() => input.current?.click()}>
              画像を選ぶ
            </button>
            {shownUrl && (
              <button className="small ghost" disabled={!!busy} onClick={() => setImage(null)}>
                画像を外す
              </button>
            )}
          </div>
          <input ref={input} type="file" accept="image/png,image/jpeg,image/webp" hidden onChange={(e) => void pickFile(e.target.files).then(() => (e.target.value = ""))} />
          <div className="field" style={{ margin: "8px 0 0" }}>
            <span>説明から画像を作る</span>
            <select disabled={!!busy} value={style} onChange={(e) => setStyle(e.target.value)}>
              {STYLE_PRESETS.map((p) => (
                <option key={p.en} value={p.en}>
                  {p.label}
                </option>
              ))}
            </select>
            {props.basedOn?.image && (
              <label className="check" style={{ marginTop: 6 }}>
                <input type="checkbox" disabled={!!busy} checked={useBase} onChange={(e) => setUseBase(e.target.checked)} />
                「{props.basedOn.name}」の画像を元に、同じ場所として描く
              </label>
            )}
            <div className="row" style={{ margin: "6px 0 0" }}>
              {busy === "generate" ? (
                <button className="big" onClick={job.cancel}>
                  中断
                </button>
              ) : (
                <button className="primary big" disabled={!!busy} onClick={() => void generate()}>
                  {shownUrl ? "作り直す" : "画像を作る"}
                </button>
              )}
              <CountSelect value={count} onChange={setCount} disabled={!!busy} />
            </div>
            <CommercialToggle disabled={!!busy} />
            {jobKind === "generate" && <JobStatus state={job.state} small />}
          </div>
        </div>
        <div style={{ flex: 1, minWidth: 0 }}>
          <label className="field">
            <span>名前</span>
            <input disabled={!!busy} placeholder="例)放課後の教室" value={name} onChange={(e) => setName(e.target.value)} />
          </label>
          <div className="shape-row">
            <label className="field">
              <span>場所</span>
              <select disabled={!!busy} value={category} onChange={(e) => setCategory(e.target.value as BackgroundCategory)}>
                {BACKGROUND_CATEGORIES.map((c) => (
                  <option key={c} value={c}>
                    {BACKGROUND_CATEGORY_LABEL[c]}
                  </option>
                ))}
              </select>
            </label>
            <label className="field">
              <span>時間帯</span>
              <select disabled={!!busy} value={timeOfDay} onChange={(e) => setTimeOfDay(e.target.value as TimeOfDay)}>
                {TIMES_OF_DAY.map((t) => (
                  <option key={t} value={t}>
                    {TIME_OF_DAY_LABEL[t]}
                  </option>
                ))}
              </select>
            </label>
            <label className="field">
              <span>向き</span>
              <select disabled={!!busy} value={aspect} onChange={(e) => setAspect(e.target.value as BackgroundAspect)}>
                {BACKGROUND_ASPECTS.map((a) => (
                  <option key={a} value={a}>
                    {BACKGROUND_ASPECT_LABEL[a]}({BACKGROUND_SIZE[a].join("×")})
                  </option>
                ))}
              </select>
            </label>
          </div>
          <label className="field">
            <span>場所の説明(日本語)</span>
            <textarea
              rows={4}
              disabled={!!busy}
              placeholder="例)夕日が差し込む放課後の教室。窓際の机、黒板、揺れるカーテン。"
              value={ja}
              onChange={(e) => setJa(e.target.value)}
            />
          </label>
          <label className="field">
            <span>
              生成に使う英語{stale && ja.trim() && <span className="muted">(日本語を直したので、作るときに訳し直します)</span>}
            </span>
            <textarea
              rows={4}
              className="en"
              disabled={!!busy}
              value={en}
              onChange={(e) => {
                setEn(e.target.value);
                setEnFrom(ja);
              }}
            />
          </label>
          <div className="row">
            <button className="small" disabled={!!busy || !ja.trim()} onClick={() => void translate(true)}>
              {busy === "translate" ? "英語に訳しています…" : "英語に訳す"}
            </button>
          </div>
          <label className="field">
            <span>
              詳しい説明(エンハンサー)
              {detail.trim() && !detailOk && <span className="muted">(英語を直したので、いまは使いません。作り直すか、外してください)</span>}
            </span>
            <textarea
              rows={5}
              className="en"
              disabled={!!busy}
              placeholder="「エンハンサーで詳しくする」を押すと、MOSS-Image が場所の作りを詳しい英語に書き直します。"
              value={detail}
              onChange={(e) => {
                setDetail(e.target.value);
                if (!stale) setDetailFrom(en);
              }}
            />
          </label>
          <div className="row">
            <button className="small" disabled={!!busy || !ja.trim()} onClick={() => void enhance()}>
              {busy === "enhance" ? "詳しくしています…" : detail.trim() ? "エンハンサーで作り直す" : "エンハンサーで詳しくする"}
            </button>
            {detail.trim() && (
              <button className="small ghost" disabled={!!busy} onClick={() => setDetail("")}>
                外す
              </button>
            )}
          </div>
          {jobKind === "enhance" && <JobStatus state={job.state} small />}
          <p className="muted small-text">
            人のいない場所だけを描きます。説明に人物を書いても、英語には入れません。
            詳しい説明があれば、背景の画像と、この背景を使う作品の両方で、英語の代わりに使います(どの作品でも同じ場所に見えやすくなります)。時間帯・光・画風は書かせず、描くときに足します。
          </p>
          {note && <p className="muted small-text">{note}</p>}
        </div>
      </div>
      <div className="row" style={{ marginBottom: 0 }}>
        <button className="primary" disabled={!!busy} onClick={() => void save()}>
          {busy === "save" ? "保存しています…" : busy === "translate" ? "英語に訳しています…" : busy === "generate" ? "画像を作っています…" : o ? "保存" : "登録する"}
        </button>
        <button disabled={busy === "save" || busy === "generate"} onClick={() => void confirmLeave().then((ok) => ok && props.onClose())}>
          やめる
        </button>
        <div style={{ flex: 1 }} />
        {o && (
          <>
            <button disabled={!!busy || dirty} title={dirty ? "保存してから使えます" : undefined} onClick={() => props.onDerive(o)}>
              これを元に新しく登録
            </button>
            <button disabled={!!busy} onClick={() => void remove()}>
              削除
            </button>
          </>
        )}
      </div>
      {error && <p className="error">{error}</p>}
    </section>
  );
}
