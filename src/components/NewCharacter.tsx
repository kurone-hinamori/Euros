import { useEffect, useMemo, useRef, useState } from "react";
import type { Appearance, Equipment, Figure, Outfit, Profile, Settings, SheetOptions } from "../types";
import { SHEET_LAYOUT } from "../types";
import { type Candidate, type PendingReference, comfyName, createCharacter, emptyProfile, randomSeed } from "../lib/character";
import { engineOf } from "../lib/comfy";
import { outfitReference, wearOutfit } from "../lib/outfits";
import { equipmentReference, joinEquipment } from "../lib/equipment";
import { structureCharacter, translateFields, translateSheetItems } from "../lib/prompts";
import { DEFAULT_SHEET, SHEET_SIZE, STYLE_PRESETS, profileLines, sheetNegative, sheetPrompt } from "../lib/sheet";
import { figureText, normalizeFigure } from "../lib/figure";
import { DEFAULT_COUNT, useImageJob } from "../lib/useImageJob";
import { useLeaveGuard } from "../lib/leaveGuard";
import { AppearanceEditor, type EnSource, sourceOf, staleKeys } from "./AppearanceEditor";
import { ProfileEditor } from "./ProfileEditor";
import { FigureEditor } from "./ShapeEditor";
import { OutfitPicker } from "./OutfitPicker";
import { EquipmentPicker } from "./EquipmentPicker";
import { ReferencePicker } from "./ReferencePicker";
import { SheetOptionsEditor } from "./SheetOptionsEditor";
import { SheetViewer } from "./SheetViewer";
import { CountSelect, JobStatus } from "./JobControls";
import { APPEARANCE_KEYS, APPEARANCE_LABEL } from "../types";
import { ImageSuggest, addToDraft, applyAdditions } from "./ImageSuggest";
import type { Addition } from "../lib/prompts";

const message = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** 新規作成:日本語の説明 → 外見の整理(Ollama) → シートの生成(ComfyUI) → 採用して保存 */
export function NewCharacter(props: { settings: Settings; onCreated: (id: string) => void }) {
  const { settings } = props;
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [refs, setRefs] = useState<PendingReference[]>([]);
  /** 着せる衣装と、その見本から足した参照画像 */
  const [wear, setWear] = useState<{ outfit: Outfit; refId?: string } | null>(null);
  /** 持たせる装備品と、その見本から足した参照画像 */
  const [carry, setCarry] = useState<{ item: Equipment; refId?: string }[]>([]);
  const [profile, setProfile] = useState<Profile | null>(null);
  const [appearance, setAppearance] = useState<Appearance | null>(null);
  const [from, setFrom] = useState<EnSource>({});
  const [style, setStyle] = useState(STYLE_PRESETS[0].en);
  const [sheet, setSheet] = useState<SheetOptions>(DEFAULT_SHEET);
  /** 身長とバスト・ウエスト・ヒップなど(シートのプロフィールの文字に書く) */
  const [figure, setFigure] = useState<Figure>({});
  /** NSFW が有効か(作品と同じ。OFF なら否定に nsfw などを足し、訳すときは和らげる) */
  const [nsfw, setNsfw] = useState(false);
  const [candidates, setCandidates] = useState<Candidate[]>([]);
  const [chosen, setChosen] = useState(0);
  /** 一度に作る枚数 */
  const [count, setCount] = useState(DEFAULT_COUNT);
  const [llm, setLlm] = useState<{ kind: "structure" | "translate" } | null>(null);
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  /** 「画像から補う」で読んでいる */
  const [reading, setReading] = useState(false);
  /** 「画像から補う」で足した語句。保存する候補の外見にも足す(候補は描いたときの外見を持っているため) */
  const [harvested, setHarvested] = useState<Addition[]>([]);
  const llmAbort = useRef<AbortController | null>(null);
  const job = useImageJob(settings);

  useEffect(() => () => llmAbort.current?.abort(), []);

  const busy = !!llm || job.running || saving || reading;
  useLeaveGuard(
    job.running
      ? "シートを生成しています。画面を離れると生成を中断します。"
      : llm
        ? "Ollama で処理しています。画面を離れると結果は残りません。"
        : candidates.length && !saving
          ? "保存していない候補があります。画面を離れると候補は消えます。"
          : null,
  );
  const engine = engineOf(settings.imageEngine);

  /** NSFW を切り替える。訳す決まりが変わるので、日本語のある項目は訳し直すことにする */
  const toggleNsfw = (v: boolean) => {
    setNsfw(v);
    if (appearance) setFrom(Object.fromEntries(APPEARANCE_KEYS.map((k) => [k, appearance[k].ja.trim() ? "" : (from[k] ?? "")])));
    // 表情と備考も、日本語のあるものは en を消して訳し直す(translateSheet は en が空の項目だけ訳す)
    setSheet((s) => ({
      ...s,
      expressions: s.expressions.map((e) => ({ ...e, en: e.ja.trim() ? "" : e.en })),
      details: (s.details ?? []).map((d) => ({ ...d, en: d.ja.trim() ? "" : d.en })),
    }));
  };

  const structure = async () => {
    setError("");
    const ctrl = new AbortController();
    llmAbort.current = ctrl;
    setLlm({ kind: "structure" });
    try {
      const out = await structureCharacter(settings, { name, description, references: refs.map((r) => r.label), nsfw }, ctrl.signal);
      setProfile({ ...emptyProfile(), ...out.profile });
      // 説明から整理し直したら、前の外見に足したものは使わない
      setHarvested([]);
      // 衣装を選んでいれば、整理した衣装・小物より優先する
      const worn = wear ? wearOutfit(out.appearance, wear.outfit).next : out.appearance;
      // 装備品を選んでいれば、整理した装備品より優先する
      const a = carry.length ? { ...worn, equipment: joinEquipment(carry.map((c) => c.item)) } : worn;
      setAppearance(a);
      setFrom(sourceOf(a));
      setSheet((s) => ({ ...s, notHuman: out.notHuman, details: out.details }));
      setFigure(out.figure ?? {});
    } catch (e) {
      if (!ctrl.signal.aborted) setError(`外見を整理できませんでした:${message(e)}`);
    } finally {
      setLlm(null);
    }
  };

  /** 日本語を直した項目の英語を作り直す。作り直した外見を返す */
  const translate = async (a: Appearance): Promise<Appearance | null> => {
    const keys = staleKeys(a, from);
    if (!keys.length) return a;
    const ctrl = new AbortController();
    llmAbort.current = ctrl;
    setLlm({ kind: "translate" });
    try {
      const en = await translateFields(settings, a, keys, ctrl.signal, nsfw);
      const next = { ...a };
      for (const k of keys) next[k] = { ...a[k], en: en[k] ?? a[k].en };
      setAppearance(next);
      setFrom(sourceOf(next));
      return next;
    } catch (e) {
      if (!ctrl.signal.aborted) setError(`英語に訳せませんでした:${message(e)}`);
      return null;
    } finally {
      setLlm(null);
    }
  };

  /** 登録した衣装を着せる(前に選んだ衣装の参照画像は外す) */
  const pickOutfit = async (o: Outfit) => {
    setError("");
    let ref: PendingReference | null = null;
    try {
      ref = await outfitReference(o);
    } catch (e) {
      setError(`衣装の画像を読めませんでした(説明だけを使います):${message(e)}`);
    }
    const rest = refs.filter((r) => r.id !== wear?.refId);
    setRefs(ref ? [...rest, ref] : rest);
    setWear({ outfit: o, refId: ref?.id });
    if (appearance) {
      const next = wearOutfit(appearance, o).next;
      setAppearance(next);
      setFrom({ ...from, outfit: next.outfit.ja, accessories: next.accessories.ja });
    }
  };

  /** 選んだ装備品を外見の装備品にする(装備品を選んでいなければ、いまの説明を残す) */
  const setCarried = (list: typeof carry) => {
    setCarry(list);
    if (!appearance) return;
    // 全部外したときは、選んだ装備品から作った説明だけを消す(直接書いた説明は残す)
    if (!list.length && appearance.equipment.ja !== joinEquipment(carry.map((c) => c.item)).ja) return;
    const equipment = joinEquipment(list.map((c) => c.item));
    setAppearance({ ...appearance, equipment });
    setFrom({ ...from, equipment: equipment.ja });
  };

  /** 登録した装備品を持たせる */
  const pickEquipment = async (e: Equipment) => {
    setError("");
    let ref: PendingReference | null = null;
    try {
      ref = await equipmentReference(e);
    } catch (err) {
      setError(`装備品の画像を読めませんでした(説明だけを使います):${message(err)}`);
    }
    if (ref) setRefs([...refs, ref]);
    setCarried([...carry, { item: e, refId: ref?.id }]);
  };

  const dropEquipment = (i: number) => {
    const c = carry[i];
    setRefs(refs.filter((r) => r.id !== c.refId));
    setCarried(carry.filter((_, j) => j !== i));
  };

  const takeOff = () => {
    setRefs(refs.filter((r) => r.id !== wear?.refId));
    setWear(null);
  };

  /** 英語の欄が空の表情と備考の細部を訳す(nsfw は訳すときの決まり。訳したシートの設定を返す) */
  const translateSheet = async (nsfw: boolean): Promise<SheetOptions | null> => {
    const items = { expressions: sheet.expressions, details: sheet.details ?? [] };
    if (![...items.expressions, ...items.details].some((x) => x.ja.trim() && !x.en.trim())) return sheet;
    const ctrl = new AbortController();
    llmAbort.current = ctrl;
    setLlm({ kind: "translate" });
    try {
      const out = await translateSheetItems(settings, items, ctrl.signal, nsfw);
      const next = { ...sheet, ...out };
      setSheet(next);
      return next;
    } catch (e) {
      if (!ctrl.signal.aborted) setError(`表情や備考を英語に訳せませんでした:${message(e)}`);
      return null;
    } finally {
      setLlm(null);
    }
  };

  const generate = async () => {
    if (!appearance || !profile) return;
    setError("");
    // 日本語を直したまま生成すると古い英語で描かれるので、先に訳す
    const a = await translate(appearance);
    if (!a) return;
    const sh = await translateSheet(nsfw);
    if (!sh) return;
    const text = profileLines(profile, normalizeFigure(figure), sh.notHuman);
    const [width, height] = SHEET_SIZE;
    // 1枚ずつ seed を変えて順に作り、できた順に候補に足す(最初の1枚を選んでおく)
    const start = candidates.length;
    await job.runMany(
      count,
      (models) => {
        const def = engineOf(models.engine);
        const used = def.canReference(models) ? refs : [];
        const prompt = sheetPrompt({ style, appearance: a, sheet: sh, references: used, layout: SHEET_LAYOUT, text }, def);
        const negative = def.negative ? sheetNegative(sh, SHEET_LAYOUT, nsfw) : "";
        const seed = randomSeed();
        return {
          prompt,
          negative: negative || undefined,
          width,
          height,
          seed,
          references: used.map((x) => ({ name: comfyName(x), bytes: x.bytes })),
          meta: { prompt, negative, seed, references: used.map((x) => x.id) },
        };
      },
      (r, i) => {
        const c: Candidate = {
          png: r.png,
          appearance: a,
          prompt: r.meta.prompt,
          negative: r.meta.negative,
          engine: r.models.engine,
          models: r.models,
          seed: r.meta.seed,
          width,
          height,
          references: r.meta.references,
          workflow: r.workflow,
          createdAt: new Date().toISOString(),
          layout: SHEET_LAYOUT,
          sheetText: text,
          nsfw,
        };
        setCandidates((list) => [...list, c]);
        if (i === 0) setChosen(start);
      },
    );
  };

  const save = async () => {
    const drawn = candidates[chosen];
    if (!drawn || !profile || !appearance) return;
    // 「画像から補う」で足したものは、描いたあとに足したので、候補の外見にも合わせる
    const c = { ...drawn, appearance: applyAdditions(drawn.appearance, harvested) };
    setSaving(true);
    setError("");
    try {
      // 保存前に、英語の欄が空の表情と備考を、候補を描いたときの NSFW の決まりで訳す(作品と同じ: 訳せないときは保存しない)
      const sh = await translateSheet(c.nsfw);
      if (!sh) {
        setSaving(false);
        return;
      }
      // 外見は、採用した候補を描いたときのものを保存する(シートと外見の説明を食い違わせない)
      const ch = await createCharacter({ profile, sourceJa: description, style, sheet: sh, references: refs, chosen: c, figure: normalizeFigure(figure), nsfw: c.nsfw });
      props.onCreated(ch.id);
    } catch (e) {
      setError(`保存できませんでした:${message(e)}`);
      setSaving(false);
    }
  };

  const urls = useMemo(() => candidates.map((c) => URL.createObjectURL(new Blob([c.png as BlobPart], { type: "image/png" }))), [candidates]);
  useEffect(() => () => urls.forEach((u) => URL.revokeObjectURL(u)), [urls]);

  const refWarning =
    engine.id === "moss" ? "MOSS-Image で参照画像を使うには Edit LoRA が必要です(設定の画面で確認できます)。ない場合、参照画像は使わずに描きます。" : undefined;
  const current = candidates[chosen];

  return (
    <div className="page">
      <header className="page-head">
        <h2>新規作成</h2>
      </header>

      <section className="card">
        <h3>説明</h3>
        <label className="field">
          <span>名前(空なら説明から考えます)</span>
          <input disabled={busy} value={name} onChange={(e) => setName(e.target.value)} />
        </label>
        <label className="field">
          <span>どんなキャラクターか(日本語で自由に)</span>
          <textarea
            rows={5}
            disabled={busy}
            placeholder="例)17歳の女子高生。黒髪のロングヘアで前髪ぱっつん。赤い瞳。紺色のセーラー服に赤いリボン。古い懐中時計を首から下げている。"
            value={description}
            onChange={(e) => setDescription(e.target.value)}
          />
        </label>
        <label className="check" style={{ marginBottom: 4 }}>
          <input type="checkbox" disabled={busy} checked={nsfw} onChange={(e) => toggleNsfw(e.target.checked)} />
          NSFW
        </label>
        <p className="muted small-text" style={{ marginTop: 0 }}>
          NSFW が OFF のときは、否定のプロンプトに nsfw, nude, explicit を足し、訳すときに表現を一般向けに和らげます。ON のときは足さず、文章のまま訳します。切り替えると、次に描くときに英語を訳し直します。
        </p>
        <div className="field">
          <span>参照画像(任意)</span>
          <ReferencePicker refs={refs} onChange={setRefs} disabled={busy} warning={refWarning} />
        </div>
        <div className="field">
          <span>登録した衣装(任意)</span>
          {wear && (
            <div className="row" style={{ marginBottom: 6 }}>
              <strong>{wear.outfit.name}</strong>
              <span className="muted small-text">{wear.refId ? "衣装と小物の説明を書き換え、見本の画像を参照します" : "衣装と小物の説明を書き換えます(見本の画像はありません)"}</span>
              <button className="small ghost" disabled={busy} onClick={takeOff}>
                外す
              </button>
            </div>
          )}
          <OutfitPicker label={wear ? "ほかの衣装にする" : "衣装を選ぶ"} disabled={busy} onPick={(o) => void pickOutfit(o)} />
        </div>
        <div className="field">
          <span>登録した装備品(任意)</span>
          {carry.map((c, i) => (
            <div key={c.item.id} className="row" style={{ marginBottom: 6 }}>
              <strong>{c.item.name}</strong>
              <span className="muted small-text">{c.refId ? "装備品の説明に入れ、見本の画像を参照します" : "装備品の説明に入れます(見本の画像はありません)"}</span>
              <button className="small ghost" disabled={busy} onClick={() => dropEquipment(i)}>
                外す
              </button>
            </div>
          ))}
          <EquipmentPicker label={carry.length ? "ほかの装備品も持たせる" : "装備品を選ぶ"} disabled={busy} exclude={carry.map((c) => c.item.id)} onPick={(e) => void pickEquipment(e)} />
        </div>
        <div className="row" style={{ marginBottom: 0 }}>
          <button className={appearance ? "" : "primary"} disabled={busy || !description.trim()} onClick={() => void structure()}>
            {appearance ? "説明から整理し直す" : "外見を整理する"}
          </button>
          {llm?.kind === "structure" && (
            <>
              <span className="muted">Ollama で整理しています…</span>
              <button className="small" onClick={() => llmAbort.current?.abort()}>
                中断
              </button>
            </>
          )}
          {!settings.model && <span className="error">設定の画面で Ollama のモデルを選んでください</span>}
        </div>
      </section>

      {appearance && profile && (
        <>
          <section className="card">
            <h3>外見</h3>
            {candidates.length > 0 && (
              <p className="muted small-text" style={{ marginTop: 0 }}>
                「画像から補う」は、下に表示している候補 {chosen + 1} を読み、その項目で説明に足りないものを挙げます。候補を選び直して項目ごとに使えば、それぞれの候補の良い所を集められます。足したものは、保存する候補の外見にも入ります。
              </p>
            )}
            <AppearanceEditor
              appearance={appearance}
              from={from}
              disabled={busy}
              translating={llm?.kind === "translate"}
              onChange={(a, f) => {
                setAppearance(a);
                setFrom(f);
              }}
              onTranslate={() => void translate(appearance)}
              extra={(k) =>
                k === "height" || !candidates.length ? null : (
                  <ImageSuggest
                    small
                    settings={settings}
                    imageUrl={urls[chosen]}
                    subject="character"
                    appearance={appearance}
                    nsfw={nsfw}
                    keys={[k]}
                    focus={k === "other" ? "" : APPEARANCE_LABEL[k]}
                    label="画像から補う"
                    disabled={busy}
                    onBusy={setReading}
                    onApply={(adds) => {
                      const d = addToDraft(appearance, from, adds);
                      setAppearance(d.appearance);
                      setFrom(d.from);
                      setHarvested((h) => [...h, ...adds]);
                    }}
                  />
                )
              }
            />
          </section>

          <section className="card">
            <h3>シートの設定</h3>
            <SheetOptionsEditor
              style={style}
              sheet={sheet}
              disabled={busy}
              onChange={(st, sh) => {
                setStyle(st);
                setSheet(sh);
              }}
            />
          </section>

          <section className="card">
            <h3>プロフィール</h3>
            <p className="muted small-text" style={{ marginTop: 0 }}>
              シートの左下に書く文字:{profileLines(profile, normalizeFigure(figure), sheet.notHuman).join(" / ") || "(なし)"}
            </p>
            <ProfileEditor profile={profile} onChange={setProfile} disabled={busy} />
            <details style={{ marginTop: 8 }} open>
              <summary>
                身長・スリーサイズ・3D の目安<span className="muted"> — {figureText(normalizeFigure(figure), sheet.notHuman) || "未設定"}</span>
              </summary>
              <div style={{ marginTop: 8 }}>
                <FigureEditor figure={figure} notHuman={sheet.notHuman} disabled={busy} onChange={setFigure} />
              </div>
            </details>
          </section>

          <section className="card">
            <h3>キャラクターシート</h3>
            <div className="row">
              {job.running ? (
                <button onClick={job.cancel}>中断</button>
              ) : (
                <button className={candidates.length ? "" : "primary"} disabled={busy} onClick={() => void generate()}>
                  {candidates.length ? "さらに作る" : "シートを生成"}
                </button>
              )}
              <CountSelect value={count} onChange={setCount} disabled={busy} />
              <span className="muted">
                {engine.label} · {SHEET_SIZE[0]}×{SHEET_SIZE[1]}
              </span>
              <JobStatus state={job.state} />
            </div>
            {candidates.length > 0 && (
              <>
                {candidates.length > 1 && (
                  <div className="candidates">
                    {urls.map((u, i) => (
                      <button key={u} className={`candidate${i === chosen ? " active" : ""}`} onClick={() => setChosen(i)}>
                        <img src={u} alt={`候補 ${i + 1}`} />
                      </button>
                    ))}
                  </div>
                )}
                <SheetViewer src={urls[chosen]} label={`候補 ${chosen + 1}`} />
                {current && (
                  <details className="prompt">
                    <summary>この候補のプロンプト(seed {current.seed})</summary>
                    <pre className="mono">{current.prompt}</pre>
                    {current.negative && <pre className="mono">否定:{current.negative}</pre>}
                  </details>
                )}
                <div className="row" style={{ marginTop: 12, marginBottom: 0 }}>
                  <button className="primary" disabled={busy} onClick={() => void save()}>
                    {saving ? "保存しています…" : candidates.length > 1 ? `候補 ${chosen + 1} を採用して保存` : "このシートで保存"}
                  </button>
                </div>
              </>
            )}
          </section>
        </>
      )}

      {error && <p className="error">{error}</p>}
    </div>
  );
}
