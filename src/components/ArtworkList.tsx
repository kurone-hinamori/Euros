import { useEffect, useMemo, useRef, useState } from "react";
import { ask, save as saveDialog } from "@tauri-apps/plugin-dialog";
import type { ArtImage, Artwork, Settings, TimeOfDay } from "../types";
import { ART_ASPECTS, ART_ASPECT_LABEL, ART_SIZE, TIMES_OF_DAY, TIME_OF_DAY_LABEL } from "../types";
import { randomSeed } from "../lib/character";
import { engineOf, enhancePrompt } from "../lib/comfy";
import { type ArtCatalog, artImage, artworkNegative, artworkPrompt, copyArtwork, emptyText, enhancerInput, loadCatalog, needsTranslation, newArtwork, resolveBoxes, retranslateAll, translateArtwork } from "../lib/artwork";
import { STYLE_PRESETS } from "../lib/sheet";
import { deleteArtwork, deleteFile, exportImage, listArtworks, saveArtwork, saveFile } from "../lib/storage";
import { useFileUrl } from "../lib/useFileUrl";
import { DEFAULT_COUNT, useImageJob } from "../lib/useImageJob";
import { confirmLeave, useLeaveGuard } from "../lib/leaveGuard";
import { CountSelect, JobStatus } from "./JobControls";
import { ArtLayoutEditor, BiText, boxLabel } from "./ArtLayoutEditor";
import { BackgroundPicker, LibThumb } from "./ArtPickers";
import { SheetViewer } from "./SheetViewer";

const message = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** 作品の一覧。選んだ作品を開いて、構成を直したり画像を作ったりする */
export function ArtworkList(props: { settings: Settings }) {
  const [list, setList] = useState<Artwork[] | null>(null);
  const [error, setError] = useState("");
  /** 開いている作品 */
  const [open, setOpen] = useState<Artwork | null>(null);

  const reload = () =>
    listArtworks()
      .then(setList)
      .catch((e) => {
        setList([]);
        setError(`作品を読めませんでした:${String(e)}`);
      });
  useEffect(() => {
    void reload();
  }, [props.settings.libraryDir]);

  if (open)
    return (
      <ArtworkEditor
        key={open.id}
        settings={props.settings}
        initial={open}
        onClose={() => {
          setOpen(null);
          void reload();
        }}
        onOpen={(a) => setOpen(a)}
      />
    );

  return (
    <div className="page">
      <header className="page-head">
        <h2>作品</h2>
        <div className="grow" />
        <button className="primary" onClick={() => setOpen(newArtwork())}>
          新しく作る
        </button>
      </header>
      <p className="muted small-text" style={{ marginTop: 0 }}>
        「この背景で、このキャラが、この衣装で、こんなことをしている」を、枠を置いて組み立てて描きます。構成は保存されるので、同じ場面で別のキャラクターや別の衣装にして描き直せます。
      </p>
      {error && <p className="error">{error}</p>}
      {list === null ? null : list.length === 0 ? (
        <div className="empty">
          <div>まだ作品がありません。「新しく作る」で始めます。</div>
        </div>
      ) : (
        <div className="grid">
          {list.map((a) => (
            <button key={a.id} className="tile" onClick={() => setOpen(a)}>
              <LibThumb id={a.id} file={a.images[0]?.file} kind="artworks" empty="まだ描いていません" />
              <div className="meta">
                <div className="name">{a.title || "タイトルなし"}</div>
                <div className="sub">{[ART_ASPECT_LABEL[a.aspect], ...a.boxes.filter((b) => b.kind === "character").map(boxLabel), `${a.images.length}枚`].join(" · ")}</div>
              </div>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

/** 作った画像の見本 */
function ResultThumb(props: { art: Artwork; img: ArtImage; active: boolean; onClick: () => void }) {
  const url = useFileUrl(props.art.id, props.img.file, "artworks");
  return (
    <button className={`candidate${props.active ? " active" : ""}`} onClick={props.onClick} title={props.img.cast.join("、")}>
      {url ? <img src={url} alt="" /> : <span className="muted small-text">読み込み中</span>}
    </button>
  );
}

/** 1つの作品の構成を直し、画像を作る */
function ArtworkEditor(props: { settings: Settings; initial: Artwork; onClose: () => void; onOpen: (a: Artwork) => void }) {
  const { settings } = props;
  const [art, setArt] = useState<Artwork>(props.initial);
  /** 保存した形(変えたかを見分ける) */
  const [saved, setSaved] = useState(() => JSON.stringify(props.initial));
  const [isNew, setIsNew] = useState(!props.initial.images.length && props.initial.updatedAt === props.initial.createdAt);
  const [busy, setBusy] = useState<"translate" | "generate" | "save" | null>(null);
  const [error, setError] = useState("");
  const [note, setNote] = useState("");
  const [count, setCount] = useState(DEFAULT_COUNT);
  const [shown, setShown] = useState<string | undefined>(props.initial.images[0]?.id);
  const [catalog, setCatalog] = useState<ArtCatalog | null>(null);
  const job = useImageJob(settings);
  const latest = useRef(art);
  latest.current = art;
  const savedRef = useRef(saved);
  savedRef.current = saved;

  const { boxes, aspect } = art;
  const [width, height] = ART_SIZE[aspect];
  const bgUrl = useFileUrl(art.background.id ?? "", art.background.id ? catalog?.backgrounds[art.background.id]?.image : undefined, "backgrounds");
  const shownImg = art.images.find((i) => i.id === shown);
  const shownUrl = useFileUrl(art.id, shownImg?.file, "artworks");

  // 選んだキャラクター・衣装・背景を読む(枠の問題と、下絵の背景のため)
  const usedIds = JSON.stringify([art.background.id, ...boxes.map((b) => [b.character?.id, b.outfit?.id])]);
  useEffect(() => {
    let live = true;
    loadCatalog(art)
      .then((c) => live && setCatalog(c))
      .catch(() => undefined);
    return () => {
      live = false;
    };
    // 使うものが変わったときだけ読み直す
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [usedIds]);

  const problems = useMemo(() => (catalog ? Object.fromEntries(resolveBoxes(art, catalog).filter((r) => r.problem).map((r) => [r.box.id, r.problem!])) : {}), [art, catalog]);

  const dirty = JSON.stringify(art) !== saved;
  useLeaveGuard(busy === "generate" ? "画像を作っています。画面を離れると中断します。" : dirty && busy !== "save" ? "保存していない作品の変更があります。画面を離れると変更は消えます。" : null);

  const set = (patch: Partial<Artwork>) => setArt((a) => ({ ...a, ...patch }));

  /** 保存する(保存した作品を返す) */
  const store = async (a: Artwork): Promise<Artwork> => {
    const next = { ...a, title: a.title.trim() || "タイトルなし", updatedAt: new Date().toISOString() };
    await saveArtwork(next);
    setArt(next);
    setSaved(JSON.stringify(next));
    setIsNew(false);
    return next;
  };

  const translate = async (): Promise<Artwork | null> => {
    if (!needsTranslation(art)) return art;
    setBusy("translate");
    try {
      const next = await translateArtwork(settings, art);
      setArt(next);
      return next;
    } catch (e) {
      setError(`英語に訳せませんでした:${message(e)}`);
      return null;
    } finally {
      setBusy(null);
    }
  };

  const generate = async () => {
    setError("");
    setNote("");
    const a0 = await translate();
    if (!a0) return;
    setBusy("generate");
    try {
      const cat = await loadCatalog(a0);
      setCatalog(cat);
      const bad = resolveBoxes(a0, cat).find((r) => r.problem);
      if (bad) {
        setError(`${boxLabel(bad.box)}:${bad.problem}`);
        return;
      }
      if (!a0.scene.en.trim() && !a0.boxes.length) {
        setError("場面の説明を書くか、枠を置いてください。");
        return;
      }
      // 構成を先に保存する(描いた画像と構成を食い違わせない)
      let a = await store(a0);
      let prompt = "";
      let negative = "";
      let seed = 0;
      let cast: string[] = [];
      /** エンハンサーが書き直した全体の説明(MOSS-Image で、エンハンサーを使うとき) */
      let enhanced = "";
      await job.runMany(
        count,
        (models) => {
          const def = engineOf(models.engine);
          const out = artworkPrompt(a, cat, def, enhanced || undefined);
          prompt = out.prompt;
          cast = out.boxes.filter((r) => r.box.kind === "character").map((r) => r.name);
          negative = def.negative ? artworkNegative(a) : "";
          seed = randomSeed();
          return { prompt, negative: negative || undefined, width, height, seed, references: [] };
        },
        async (r) => {
          const img = artImage({ seed, engine: r.models.engine, width, height, prompt, negative, cast, nsfw: a.nsfw, ...(enhanced ? { enhanced } : {}) });
          try {
            await saveFile(a.id, img.file, r.png, "artworks");
            // 描いている間に構成を直していても、画像だけを足して保存する
            a = { ...latest.current, images: [img, ...latest.current.images] };
            const keepDirty = JSON.stringify(latest.current) !== savedRef.current;
            await saveArtwork({ ...a, updatedAt: new Date().toISOString() });
            setArt(a);
            if (!keepDirty) setSaved(JSON.stringify(a));
            setShown(img.id);
          } catch (e) {
            setError(`画像を保存できませんでした:${message(e)}`);
          }
        },
        // エンハンサーは、押すごとに1回だけ通す(同じ文で何枚か描いて選ぶ)
        async (models, signal, status, progress) => {
          if (!a.enhance) return;
          if (models.engine !== "moss") {
            setNote(`${engineOf(models.engine).label} にはエンハンサーがないので、書いた説明のまま描きます。`);
            return;
          }
          status("エンハンサーで全体の説明を詳しくしています");
          enhanced = await enhancePrompt(settings, models, enhancerInput(a, cat), randomSeed(), signal, progress);
        },
      );
    } catch (e) {
      setError(message(e));
    } finally {
      setBusy(null);
    }
  };

  const saveNow = async () => {
    setError("");
    const a = await translate();
    if (!a) return;
    setBusy("save");
    try {
      await store(a);
      setNote("保存しました");
    } catch (e) {
      setError(`保存できませんでした:${message(e)}`);
    } finally {
      setBusy(null);
    }
  };

  const remove = async () => {
    const ok = await ask(`作品「${art.title || "タイトルなし"}」を削除しますか?\n作った画像ごと、保存先の .trash フォルダーに移します(そこから戻せます)。`, { title: "削除", kind: "warning" });
    if (!ok) return;
    try {
      if (!isNew) await deleteArtwork(art.id);
      props.onClose();
    } catch (e) {
      setError(`削除できませんでした:${message(e)}`);
    }
  };

  const removeImage = async (img: ArtImage) => {
    const ok = await ask("この画像を削除しますか?\n画像のファイルも消します。", { title: "削除", kind: "warning" });
    if (!ok) return;
    try {
      const next = { ...art, images: art.images.filter((i) => i.id !== img.id) };
      await saveArtwork(next);
      await deleteFile(art.id, img.file, "artworks").catch(() => undefined);
      setArt(next);
      if (!dirty) setSaved(JSON.stringify(next));
      setShown(next.images[0]?.id);
    } catch (e) {
      setError(`削除できませんでした:${message(e)}`);
    }
  };

  const exportShown = async () => {
    if (!shownImg) return;
    const path = await saveDialog({ filters: [{ name: "PNG", extensions: ["png"] }], defaultPath: `${(art.title || "作品").replace(/[\\/:*?"<>|]/g, "_")}-${shownImg.seed}.png` });
    if (!path) return;
    try {
      await exportImage(art.id, shownImg.file, "artworks", path);
      setNote("書き出しました");
    } catch (e) {
      setError(`書き出せませんでした:${message(e)}`);
    }
  };

  const duplicate = async () => {
    if (dirty && !(await ask("保存していない変更は、複製に引き継ぎます(元の作品は保存したときのままです)。続けますか?", { title: "複製" }))) return;
    props.onOpen(copyArtwork(art));
  };

  const locked = !!busy;
  const bg = art.background;
  const bgMode = bg.id ? "registered" : bg.text ? "text" : "none";

  return (
    <div className="page">
      <header className="page-head">
        <button className="ghost" disabled={busy === "generate"} onClick={() => void confirmLeave().then((ok) => ok && props.onClose())}>
          ← 一覧へ
        </button>
        <h2 className="grow">{art.title.trim() || (isNew ? "新しい作品" : "タイトルなし")}</h2>
        {!isNew && (
          <button disabled={locked} onClick={() => void duplicate()} title="同じ構成で、別のキャラクターや衣装の作品を作ります">
            複製して別の作品に
          </button>
        )}
        <button disabled={locked} onClick={() => void remove()}>
          削除
        </button>
      </header>

      <section className="card">
        <div className="shape-row">
          <label className="field" style={{ flex: "1 1 240px" }}>
            <span>タイトル</span>
            <input disabled={locked} placeholder="例)放課後の読書" value={art.title} onChange={(e) => set({ title: e.target.value })} />
          </label>
          <label className="field">
            <span>向き</span>
            <select disabled={locked} value={aspect} onChange={(e) => set({ aspect: e.target.value as Artwork["aspect"] })}>
              {ART_ASPECTS.map((x) => (
                <option key={x} value={x}>
                  {ART_ASPECT_LABEL[x]}({ART_SIZE[x].join("×")})
                </option>
              ))}
            </select>
          </label>
          <label className="field">
            <span>画風</span>
            <select disabled={locked} value={art.style} onChange={(e) => set({ style: e.target.value })}>
              {!STYLE_PRESETS.some((p) => p.en === art.style) && <option value={art.style}>{art.style}</option>}
              {STYLE_PRESETS.map((p) => (
                <option key={p.en} value={p.en}>
                  {p.label}
                </option>
              ))}
            </select>
          </label>
        </div>

        <div className="field">
          <span>背景</span>
          <div className="row" style={{ margin: "2px 0 6px" }}>
            {bgMode === "registered" && <strong className="small-text">{bg.name ?? "選んだ背景"}</strong>}
            {bgMode === "none" && <span className="muted small-text">決めていません(場面の説明から描きます)</span>}
            <BackgroundPicker
              label="登録した背景から選ぶ"
              disabled={locked}
              onPick={(b) => set({ background: { id: b.id, name: b.name, timeOfDay: bg.timeOfDay } })}
            />
            {bgMode !== "text" && (
              <button className="small" disabled={locked} onClick={() => set({ background: { text: emptyText(), timeOfDay: bg.timeOfDay } })}>
                文章で書く
              </button>
            )}
            {bgMode !== "none" && (
              <button className="small ghost" disabled={locked} onClick={() => set({ background: { timeOfDay: bg.timeOfDay } })}>
                外す
              </button>
            )}
            <label className="small-text">
              時間帯{" "}
              <select disabled={locked} value={bg.timeOfDay} onChange={(e) => set({ background: { ...bg, timeOfDay: e.target.value as TimeOfDay } })}>
                {TIMES_OF_DAY.map((t) => (
                  <option key={t} value={t}>
                    {t === "any" ? (bgMode === "registered" ? "背景のまま" : "決めない") : TIME_OF_DAY_LABEL[t]}
                  </option>
                ))}
              </select>
            </label>
          </div>
          {bgMode === "text" && (
            <BiText label="場所(日本語)" placeholder="例)桜並木の続く川沿いの遊歩道" value={bg.text!} disabled={locked} onChange={(t) => set({ background: { ...bg, text: t } })} />
          )}
          {bgMode === "registered" && <p className="muted small-text">登録した背景の説明を使って描きます(画像そのものを貼り込むのではなく、同じ場所を描き直します)。</p>}
        </div>

        <div className="row" style={{ margin: "4px 0 10px" }}>
          <label className="check">
            <input
              type="checkbox"
              disabled={locked}
              checked={art.nsfw}
              onChange={(e) => setArt((x) => retranslateAll({ ...x, nsfw: e.target.checked }))}
            />
            NSFW
          </label>
          <label className="check">
            <input type="checkbox" disabled={locked} checked={art.enhance} onChange={(e) => set({ enhance: e.target.checked })} />
            エンハンサーで全体の説明を詳しくする(MOSS-Image のみ)
          </label>
        </div>
        <p className="muted small-text" style={{ marginTop: -6 }}>
          NSFW が OFF のときは、否定のプロンプトに nsfw, nude, explicit を足し、訳すときに表現を一般向けに和らげます。ON のときは足さず、文章のまま訳します。切り替えると、次に描くときに英語を訳し直します。
          エンハンサーは、MOSS-Image のテキストエンコーダーが場面・背景の説明を詳しい英語に書き直します(枠の中身はそのまま渡します)。描くたびに1回通すので、少し時間がかかります。
        </p>
        <BiText
          label="場面(日本語)"
          placeholder="例)夕暮れの教室で、ひとり静かに本を読んでいる"
          value={art.scene}
          disabled={locked}
          onChange={(t) => set({ scene: t })}
        />
      </section>

      <section className="card">
        <h3>配置</h3>
        <ArtLayoutEditor boxes={boxes} width={width} height={height} backdrop={bgUrl} problems={problems} disabled={locked} onChange={(b) => set({ boxes: b })} />
      </section>

      <section className="card">
        <h3>画像</h3>
        <div className="row">
          {busy === "generate" ? (
            <button onClick={job.cancel}>中断</button>
          ) : (
            <button className="primary" disabled={locked} onClick={() => void generate()}>
              {busy === "translate" ? "英語に訳しています…" : "この構成で描く"}
            </button>
          )}
          <CountSelect value={count} onChange={setCount} disabled={locked} />
          <button disabled={locked || !dirty} onClick={() => void saveNow()}>
            {busy === "save" ? "保存しています…" : "構成を保存"}
          </button>
          {note && <span className="muted small-text">{note}</span>}
        </div>
        <JobStatus state={job.state} />
        {error && <p className="error">{error}</p>}
        <p className="muted small-text">
          描く前に構成を保存します。キャラクターは、登録した外見の説明(英語)で描きます。描くたびに seed を変えるので、何枚か作って選んでください。
        </p>

        {art.images.length > 0 && (
          <>
            <div className="row candidates" style={{ flexWrap: "wrap" }}>
              {art.images.map((img) => (
                <ResultThumb key={img.id} art={art} img={img} active={img.id === shown} onClick={() => setShown(img.id)} />
              ))}
            </div>
            {shownImg && (
              <div>
                <SheetViewer src={shownUrl} label={art.title || "作品"} />
                <div className="row">
                  <span className="muted small-text grow">
                    {[shownImg.cast.join("、"), shownImg.nsfw && "NSFW", shownImg.enhanced && "エンハンサーあり", `seed ${shownImg.seed}`, engineOf(shownImg.engine).label, new Date(shownImg.createdAt).toLocaleString()].filter(Boolean).join(" · ")}
                  </span>
                  <button className="small" onClick={() => void exportShown()}>
                    画像を書き出す
                  </button>
                  <button className="small ghost" disabled={locked} onClick={() => void removeImage(shownImg)}>
                    この画像を削除
                  </button>
                </div>
                <details>
                  <summary className="muted small-text">使ったプロンプト</summary>
                  <pre className="box" style={{ whiteSpace: "pre-wrap" }}>
                    {(() => {
                      try {
                        return JSON.stringify(JSON.parse(shownImg.prompt), null, 2);
                      } catch {
                        return shownImg.prompt;
                      }
                    })()}
                  </pre>
                </details>
              </div>
            )}
          </>
        )}
      </section>
    </div>
  );
}
