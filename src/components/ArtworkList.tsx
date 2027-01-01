import { useEffect, useMemo, useRef, useState } from "react";
import { save as saveDialog } from "@tauri-apps/plugin-dialog";
import { ask, download, isWeb } from "../lib/platform";
import type { ArtImage, ArtPurpose, Artwork, Box1000, NotosStory, Settings, TimeOfDay } from "../types";
import { ART_ASPECTS, ART_ASPECT_LABEL, ART_PURPOSES, ART_PURPOSE_LABEL, ART_SIZE, TIMES_OF_DAY, TIME_OF_DAY_LABEL } from "../types";
import { randomSeed } from "../lib/character";
import { engineOf } from "../lib/comfy";
import { type ArtCatalog, boxProblems, copyArtwork, emptyText, enhancerInput, fitCoverTexts, fitHeights, fixSpread, isSpread, limitNsfw, loadCatalog, needsTranslation, newArtwork, nsfwBlock, resolveBoxes, retranslateAll, sameTitle, translateArtwork } from "../lib/artwork";
import { STYLE_PRESETS } from "../lib/sheet";
import { deleteArtwork, deleteFile, exportImage, fileUrl, listArtworks, listCharacters, listEquipment, listStories, loadFile, saveArtwork } from "../lib/storage";
import { useFileUrl } from "../lib/useFileUrl";
import { DEFAULT_COUNT, useImageJob } from "../lib/useImageJob";
import { confirmLeave, useLeaveGuard } from "../lib/leaveGuard";
import { CommercialMark, CommercialToggle, useDrawSettings } from "./CommercialMark";
import { CountSelect, JobStatus } from "./JobControls";
import { RegionSelector } from "./RegionSelector";
import { ArtLayoutEditor, BiText, type LibNames, boxLabel } from "./ArtLayoutEditor";
import { BackgroundPicker, LibThumb } from "./ArtPickers";
import { SheetViewer } from "./SheetViewer";

const message = (e: unknown) => (e instanceof Error ? e.message : String(e));

const namesOf = (list: { id: string; name?: string | null }[]): LibNames => Object.fromEntries(list.flatMap((x) => (x.name ? [[x.id, x.name]] : [])));

/** 作品の一覧。選んだ作品を開いて、構成を直したり画像を作ったりする */
export function ArtworkList(props: { settings: Settings }) {
  const [list, setList] = useState<Artwork[] | null>(null);
  const [error, setError] = useState("");
  /** 開いている作品 */
  const [open, setOpen] = useState<Artwork | null>(null);

  /** キャラクターと装備品の、いまの名前(読めなければ、選んだときの名前を見せる) */
  const [names, setNames] = useState<LibNames>({});

  const reload = () => {
    void Promise.all([listCharacters().catch(() => []), listEquipment().catch(() => [])]).then((l) => setNames(namesOf(l.flat())));
    return listArtworks()
      .then((l) => setList(l.map(fixSpread)))
      .catch((e) => {
        setList([]);
        setError(`作品を読めませんでした:${String(e)}`);
      });
  };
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
                <div className="sub">{[a.purpose && ART_PURPOSE_LABEL[a.purpose], a.notos?.title, ART_ASPECT_LABEL[a.aspect], ...a.boxes.filter((b) => b.kind === "character").map((b) => boxLabel(b, names)), `${a.images.length}枚`].filter(Boolean).join(" · ")}</div>
              </div>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

/** 作った画像の見本 */
function ResultThumb(props: { art: Artwork; img: ArtImage; active: boolean; /** まとめて選ぶとき:選んでいるか */ picked?: boolean; onClick: () => void }) {
  const url = useFileUrl(props.art.id, props.img.file, "artworks");
  return (
    <button className={`candidate${props.active ? " active" : ""}`} aria-pressed={props.picked} onClick={props.onClick} title={props.img.cast.join("、")}>
      {props.picked !== undefined && <span className={`pick-mark${props.picked ? " on" : ""}`}>{props.picked ? "✓" : ""}</span>}
      {props.img.spread && <span className="spread-mark">見開き</span>}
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
  /** catalog を読んだときの usedIds(選び直した直後の、まだ読んでいない間を見分ける) */
  const [catalogFor, setCatalogFor] = useState("");
  const [catalogError, setCatalogError] = useState("");
  /** 読み直すたびに増やす */
  const [catalogTry, setCatalogTry] = useState(0);
  /** まとめて削除するために選んでいる画像の id(null は選んでいないとき) */
  const [picked, setPicked] = useState<string[] | null>(null);
  /** 「髪で隠す」で囲んだ所(開いていないときは null) */
  const [hairBoxes, setHairBoxes] = useState<Box1000[] | null>(null);
  // 囲んだ所は画像ごとに違うので、別の画像を選んだら閉じる
  useEffect(() => setHairBoxes(null), [shown]);
  /** 本に使う作品では、「販売用に作る」をほかの画面と分けて、開くたびに ON から始める(付け忘れると、本に使えない) */
  const [bookSale, setBookSale] = useState(true);
  const job = useImageJob(useDrawSettings(settings, art.purpose ? bookSale : undefined));
  /** Notos の物語(読み終えるまでは null) */
  const [stories, setStories] = useState<NotosStory[] | null>(null);
  const [storyError, setStoryError] = useState("");
  const latest = useRef(art);
  latest.current = art;
  const savedRef = useRef(saved);
  savedRef.current = saved;

  const { boxes, aspect } = art;
  const [width, height] = ART_SIZE[aspect];
  const bgUrl = useFileUrl(art.background.id ?? "", art.background.id ? catalog?.backgrounds[art.background.id]?.image : undefined, "backgrounds");
  const shownImg = art.images.find((i) => i.id === shown);
  const shownUrl = useFileUrl(art.id, shownImg?.file, "artworks");

  /** 登録したものを読めなかった。古い内容で確かめ続けないように消す */
  const failCatalog = (e: unknown) => {
    setCatalog(null);
    setCatalogError(`登録したキャラクター・衣装・装備品・背景を読めませんでした:${message(e)}`);
  };

  /** 描く・保存する前に読む。読めなければ、古い内容を消してエラーにする */
  const readCatalog = (a: Artwork) =>
    loadCatalog(a).catch((e: unknown) => {
      failCatalog(e);
      throw new Error("登録したものを読めませんでした。「配置」の「読み直す」を試してください。");
    });

  // 選んだキャラクター・衣装・装備品・背景を読む(枠の問題と、下絵の背景のため)
  const usedIds = JSON.stringify([art.background.id, ...boxes.map((b) => [b.character?.id, b.outfit?.id, b.equipment?.map((x) => x.id)])]);
  useEffect(() => {
    let live = true;
    loadCatalog(art)
      .then((c) => {
        if (!live) return;
        setCatalog(c);
        setCatalogFor(usedIds);
        setCatalogError("");
      })
      .catch((e) => {
        if (!live) return;
        failCatalog(e);
      });
    return () => {
      live = false;
    };
    // 使うものが変わったときだけ読み直す
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [usedIds, catalogTry]);

  const problems = useMemo(() => (catalog ? Object.fromEntries(resolveBoxes(art, catalog).filter((r) => r.problem).map((r) => [r.box.id, r.problem!])) : {}), [art, catalog]);

  const names = useMemo(
    () => (catalog ? namesOf([...Object.values(catalog.characters).map((c) => ({ id: c.id, name: c.profile.name })), ...[catalog.outfits, catalog.equipment, catalog.backgrounds].flatMap((x) => Object.values<{ id: string; name: string }>(x))]) : {}),
    [catalog],
  );

  /** NSFW を使えない理由。読み終えるまでは undefined */
  const nsfwLimit = useMemo(() => (catalog && catalogFor === usedIds ? nsfwBlock(art, catalog) : undefined), [art, catalog, catalogFor, usedIds]);

  const dirty = JSON.stringify(art) !== saved;
  useLeaveGuard(busy === "generate" ? "画像を作っています。画面を離れると中断します。" : dirty && busy !== "save" ? "保存していない作品の変更があります。画面を離れると変更は消えます。" : null);

  const set = (patch: Partial<Artwork>) => setArt((a) => ({ ...a, ...patch }));

  const forBook = !!art.purpose;
  useEffect(() => {
    if (!forBook) return;
    listStories()
      .then((l) => {
        setStories(l);
        setStoryError("");
      })
      .catch((e) => setStoryError(`Notos の物語を読めませんでした:${message(e)}`));
  }, [forBook]);
  const story = stories?.find((s) => s.id === art.notos?.storyId);

  /** 見開きにする前の向き(1ページに戻したときに使う) */
  const pageAspect = useRef<Artwork["aspect"]>("portrait23");
  const spread = isSpread(art);
  const setSpread = (on: boolean) => {
    if (on && aspect !== "spread") pageAspect.current = aspect;
    set({ aspect: on ? "spread" : pageAspect.current });
  };

  const setPurpose = (purpose: ArtPurpose | undefined) =>
    setArt((a) => ({
      ...a,
      purpose,
      // 見開きは、カラー口絵だけ
      ...(purpose !== "frontispiece" && a.aspect === "spread" ? { aspect: pageAspect.current } : {}),
      // 表紙は、選んだときに本の大きさにする(あとで変えられる)
      ...(purpose === "cover" ? { aspect: "cover" as const, ...(story ? { boxes: fitCoverTexts(a.boxes, story) } : {}) } : {}),
    }));

  const setStory = (id: string) => {
    const s = stories?.find((x) => x.id === id);
    setArt((a) => ({
      ...a,
      notos: s ? { storyId: s.id, title: s.title } : undefined,
      ...(s && a.purpose === "cover" ? { boxes: fitCoverTexts(a.boxes, s) } : {}),
    }));
  };

  /** 表紙の題名・著者名の枠が、いまの物語と違う(枠がないときも) */
  const coverTextsOff = art.purpose === "cover" && !!story && (["title", "author"] as const).some((r) => story[r].trim() && !boxes.some((b) => b.role === r && sameTitle(b.text ?? "", story[r])));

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
    setBusy("translate");
    let failed = "";
    try {
      // NSFW を使えない人物がいれば、訳す前に OFF にする(キャラクターの年齢は、いまの登録で確かめる)
      const limited = art.nsfw ? limitNsfw(art, await readCatalog(art)) : art;
      if (limited !== art) setArt(limited);
      if (!needsTranslation(limited)) return limited;
      failed = "英語に訳せませんでした:";
      const next = await translateArtwork(settings, limited);
      setArt(next);
      return next;
    } catch (e) {
      setError(`${failed}${message(e)}`);
      return null;
    } finally {
      setBusy(null);
    }
  };

  /** できた画像を、画面の作品に足して見せる(保存は PC の Euros が済ませている) */
  const addImage = (id: string, img: ArtImage | undefined, show = true) => {
    if (!img || latest.current.id !== id) return;
    // 描いている間に構成を直していても、画像だけを足す
    const keepDirty = JSON.stringify(latest.current) !== savedRef.current;
    const next = { ...latest.current, images: [img, ...latest.current.images] };
    setArt(next);
    if (keepDirty) {
      const before = JSON.parse(savedRef.current) as Artwork;
      setSaved(JSON.stringify({ ...before, images: [img, ...before.images] }));
    } else setSaved(JSON.stringify(next));
    if (show) setShown(img.id);
  };

  /** 見ている画像の、囲んだ所だけを髪で描き直す(元の画像は残す) */
  const hide = async () => {
    if (!shownImg || !hairBoxes?.length) return;
    setError("");
    setNote("");
    setBusy("generate");
    // 描いている間は、進み具合の出ているこの欄を閉じないよう、終わってから最初の1枚を見せる
    let first: ArtImage | undefined;
    try {
      await job.runSpec(() => ({ items: [], hair: { source: { artworkId: art.id, imageId: shownImg.id }, boxes: hairBoxes, style: art.style, count } }), {
        result: (r) => {
          first ??= r.image;
          addImage(art.id, r.image, false);
        },
      });
      if (first && latest.current.id === art.id) setShown(first.id);
    } catch (e) {
      setError(message(e));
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
      const cat = await readCatalog(a0);
      setCatalog(cat);
      setCatalogFor(usedIds);
      setCatalogError("");
      const bad = boxProblems(a0, cat);
      if (bad) {
        setError(bad);
        return;
      }
      if (!a0.scene.en.trim() && !a0.boxes.length) {
        setError("場面の説明を書くか、枠を置いてください。");
        return;
      }
      // 構成を先に保存する(描いた画像と構成を食い違わせない)
      const a = await store(a0);
      // 描いて保存するのは PC の Euros(ブラウザーから頼んだときも、閉じても続く)。できた画像を、ここに足して見せる
      await job.runSpec(
        (models) => {
          // エンハンサーは、押すごとに1回だけ通す(同じ文で何枚か描いて選ぶ)
          const moss = models.engine === "moss";
          if (a.enhance && !moss) setNote(`${engineOf(models.engine).label} にはエンハンサーがないので、書いた説明のまま描きます。`);
          return {
            items: [],
            enhance: a.enhance && moss ? { input: enhancerInput(a, cat), seed: randomSeed(), status: "エンハンサーで全体の説明を詳しくしています" } : undefined,
            artwork: { artwork: a, catalog: cat, count, width, height },
          };
        },
        {
          result: (r) => addImage(a.id, r.image),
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

  const removeImages = async (imgs: ArtImage[]) => {
    if (!imgs.length) return;
    const ok = await ask(`${imgs.length === 1 ? "この画像" : `選んだ${imgs.length}枚の画像`}を削除しますか?\n画像のファイルも消します。元に戻せません。`, { title: "削除", kind: "warning" });
    if (!ok) return;
    const ids = new Set(imgs.map((i) => i.id));
    const without = (a: Artwork): Artwork => ({ ...a, images: a.images.filter((i) => !ids.has(i.id)) });
    try {
      // 保存していない構成の変更は、ここでは保存しない
      const stored = without(JSON.parse(saved) as Artwork);
      await saveArtwork(stored);
      for (const img of imgs) await deleteFile(art.id, img.file, "artworks").catch(() => undefined);
      setArt(without);
      setSaved(JSON.stringify(stored));
      if (shown && ids.has(shown)) setShown(art.images.find((i) => !ids.has(i.id))?.id);
      setPicked(null);
    } catch (e) {
      setError(`削除できませんでした:${message(e)}`);
    }
  };

  const exportShown = async () => {
    if (!shownImg) return;
    const name = `${(art.title || "作品").replace(/[\\/:*?"<>|]/g, "_")}-${shownImg.seed}.png`;
    if (isWeb) {
      // ブラウザーでは、この端末にダウンロードする
      try {
        download(name, await loadFile(art.id, shownImg.file, "artworks"), "image/png");
      } catch (e) {
        setError(`ダウンロードできませんでした:${message(e)}`);
      }
      return;
    }
    const path = await saveDialog({ filters: [{ name: "PNG", extensions: ["png"] }], defaultPath: name });
    if (!path) return;
    try {
      await exportImage(art.id, shownImg.file, "artworks", path);
      setNote("書き出しました");
    } catch (e) {
      setError(`書き出せませんでした:${message(e)}`);
    }
  };

  const [fitNote, setFitNote] = useState("");
  const fitBoxes = () => {
    if (!catalog) return;
    const r = fitHeights(art, catalog);
    if (!r) {
      setFitNote("身長の分かる人物が2人以上いるときに使えます(文章の人物は「170cm」のように書きます)。");
      return;
    }
    set({ boxes: r.boxes });
    setFitNote(`${r.heights.join("、")} に合わせました。${r.unknown ? `身長の分からない${r.unknown}人の枠は変えていません。` : ""}`);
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
            <select disabled={locked || spread} value={aspect} onChange={(e) => set({ aspect: e.target.value as Artwork["aspect"] })}>
              {(spread ? [aspect] : ART_ASPECTS).map((x) => (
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

        <div className="shape-row">
          <label className="field">
            <span>用途</span>
            <select disabled={locked} value={art.purpose ?? ""} onChange={(e) => setPurpose((e.target.value || undefined) as ArtPurpose | undefined)}>
              <option value="">本用ではない</option>
              {ART_PURPOSES.map((p) => (
                <option key={p} value={p}>
                  {ART_PURPOSE_LABEL[p]}
                </option>
              ))}
            </select>
          </label>
          {art.purpose === "frontispiece" && (
            <label className="field">
              <span>ページ</span>
              <select disabled={locked} value={spread ? "spread" : "single"} onChange={(e) => setSpread(e.target.value === "spread")}>
                <option value="single">1ページ</option>
                <option value="spread">見開き({ART_SIZE.spread.join("×")})</option>
              </select>
            </label>
          )}
          {art.purpose && (
            <label className="field" style={{ flex: "1 1 240px", minWidth: 0 }}>
              <span>物語(Notos)</span>
              <select disabled={locked || !stories} value={art.notos?.storyId ?? ""} onChange={(e) => setStory(e.target.value)}>
                <option value="">決めない</option>
                {art.notos && !story && <option value={art.notos.storyId}>{art.notos.title || "題名なし"}</option>}
                {stories?.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.title || "題名なし"}
                  </option>
                ))}
              </select>
            </label>
          )}
        </div>
        {storyError && <p className="error">{storyError}</p>}
        {art.purpose && stories && !storyError && (
          <p className="muted small-text" style={{ marginTop: -4 }}>
            {!stories.length ? "Notos のカクヨム連載が見つかりません。" : art.notos && !story ? "この物語は、Notos のカクヨム連載に見つかりません(削除された可能性があります)。" : ""}
            「販売に使えます」の印が付いた画像だけを、Notos で本に使えます。
          </p>
        )}
        {art.purpose === "cover" && story && (
          <div className="row" style={{ marginBottom: 8 }}>
            {coverTextsOff && (
              <button className="small" disabled={locked} onClick={() => setArt((a) => ({ ...a, boxes: fitCoverTexts(a.boxes, story) }))}>
                題名と著者名の枠を物語に合わせる
              </button>
            )}
            <span className="muted small-text">
              {!story.author.trim() && !boxes.some((b) => b.role === "author") && "著者名が Notos の物語にも設定にもないので、著者名の枠は置いていません。Notos で書くと、ここで入れられます。"}
              題名と著者名は、絵の中に描きます。文字が間違うことがあるので、できた絵を目で確かめてください。
            </span>
          </div>
        )}

        <div className="field">
          <span>背景</span>
          <div className="row" style={{ margin: "2px 0 6px" }}>
            {bgMode === "registered" && <strong className="small-text">{(bg.id && names[bg.id]) || (bg.name ?? "選んだ背景")}</strong>}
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
              // 使えない作品でも、OFF にはできる(ON にはできない)
              disabled={locked || (!art.nsfw && nsfwLimit !== null)}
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
        {nsfwLimit && (
          <p className="small-text" style={{ marginTop: -6 }}>
            {art.nsfw ? "NSFW は使えないので、描くときに OFF にします" : "NSFW は OFF です(この作品では ON にできません)"}:{nsfwLimit}。
          </p>
        )}
        <p className="muted small-text" style={{ marginTop: -6 }}>
          NSFW は、描く人物が全員、18歳以上と分かるときだけ使えます(登録したキャラクターはプロフィール、文章の人物は枠の年齢の欄を見ます)。それ以外では、いつも OFF として描きます。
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
        {catalogError && (
          <div className="row">
            <span className="error">{catalogError}</span>
            <button className="small" disabled={locked} onClick={() => setCatalogTry((n) => n + 1)}>
              読み直す
            </button>
          </div>
        )}
        {boxes.filter((b) => b.kind === "character").length > 1 && (
          <div className="row">
            <button disabled={locked || !catalog || catalogFor !== usedIds} onClick={fitBoxes} title="人物の枠の高さを身長の比に合わせ、足元をそろえます">
              身長に合わせて枠をそろえる
            </button>
            <span className="muted small-text">{fitNote || "背丈は枠の高さで決まります。全身が入る枠にしてから押してください。"}</span>
          </div>
        )}
        <ArtLayoutEditor boxes={boxes} width={width} height={height} backdrop={bgUrl} problems={problems} names={names} disabled={locked} spread={spread} onChange={(b) => set({ boxes: b })} />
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
        <CommercialToggle disabled={locked} own={art.purpose ? { value: bookSale, onChange: setBookSale } : undefined} note={art.purpose ? "本に使う作品なので、開いたときは ON です。" : undefined} />
        <JobStatus state={job.state} />
        {error && <p className="error">{error}</p>}
        <p className="muted small-text">
          描く前に構成を保存します。キャラクターは、登録した外見の説明(英語)で描きます。描くたびに seed を変えるので、何枚か作って選んでください。
        </p>

        {art.images.length > 0 && (
          <>
            <div className="row">
              {picked === null ? (
                <button className="small" disabled={locked} onClick={() => setPicked([])}>
                  まとめて選ぶ
                </button>
              ) : (
                <>
                  <button className="small primary" disabled={locked || !picked.length} onClick={() => void removeImages(art.images.filter((i) => picked.includes(i.id)))}>
                    選んだ{picked.length}枚を削除
                  </button>
                  <button className="small" disabled={locked} onClick={() => setPicked(picked.length === art.images.length ? [] : art.images.map((i) => i.id))}>
                    {picked.length === art.images.length ? "すべて外す" : "すべて選ぶ"}
                  </button>
                  <button className="small ghost" onClick={() => setPicked(null)}>
                    やめる
                  </button>
                </>
              )}
            </div>
            <div className="row candidates" style={{ flexWrap: "wrap" }}>
              {art.images.map((img) => (
                <ResultThumb key={img.id} art={art} img={img} active={img.id === shown} picked={picked ? picked.includes(img.id) : undefined} onClick={() => {
                    setShown(img.id);
                    if (picked) setPicked(picked.includes(img.id) ? picked.filter((x) => x !== img.id) : [...picked, img.id]);
                  }} />
              ))}
            </div>
            {shownImg && (
              <div>
                <SheetViewer
                  src={shownUrl}
                  label={art.title || "作品"}
                  group={{
                    items: art.images.map((i) => ({ key: i.id, label: art.title || "作品", load: () => fileUrl(art.id, i.file, "artworks"), onPick: () => setShown(i.id) })),
                    active: shownImg.id,
                  }}
                />
                <CommercialMark mark={shownImg.commercial} />
                <div className="row">
                  <span className="muted small-text grow">
                    {[shownImg.spread && `見開き ${shownImg.width}×${shownImg.height}`, shownImg.cast.join("、"), shownImg.nsfw && "NSFW", shownImg.enhanced && "エンハンサーあり", shownImg.editedFrom && "髪で隠した画像", `seed ${shownImg.seed}`, engineOf(shownImg.engine).label, new Date(shownImg.createdAt).toLocaleString()].filter(Boolean).join(" · ")}
                  </span>
                  <button className="small" disabled={locked} onClick={() => setHairBoxes(hairBoxes ? null : [])} title="獣人に出た人間の耳など、囲んだ小さい所だけを髪で描き直します">
                    {hairBoxes ? "「髪で隠す」をやめる" : "髪で隠す"}
                  </button>
                  <button className="small" onClick={() => void exportShown()}>
                    {isWeb ? "画像をダウンロード" : "画像を書き出す"}
                  </button>
                  <button className="small ghost" disabled={locked} onClick={() => void removeImages([shownImg])}>
                    この画像を削除
                  </button>
                </div>
                {hairBoxes && (
                  <div style={{ margin: "8px 0 12px" }}>
                    <RegionSelector
                      src={shownUrl}
                      regions={[]}
                      boxes={hairBoxes}
                      onChange={setHairBoxes}
                      disabled={locked}
                      small
                      hint="隠したい耳を、首の出ている所まで縦長に囲みます。頭の上の獣の耳と顔は入れないでください:"
                    />
                    <div className="row" style={{ marginTop: 8 }}>
                      {busy === "generate" ? (
                        <button onClick={job.cancel}>中断</button>
                      ) : (
                        <button className="primary" disabled={locked || !hairBoxes.length} onClick={() => void hide()}>
                          囲んだ所を髪で描き直す
                        </button>
                      )}
                      <CountSelect value={count} onChange={setCount} disabled={locked} />
                      <JobStatus state={job.state} />
                    </div>
                    <p className="muted small-text">元の画像は残し、直した画像を新しく足します。髪の境目が不自然になることもあるので、何枚か作って選んでください。MOSS-Image だけで使えます。</p>
                  </div>
                )}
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
