import { useEffect, useMemo, useRef, useState } from "react";
import type { Appearance, AppearanceKey, Box1000, Character, Equipment, Figure, Outfit, Profile, ReferenceImage, Revision, Settings, SheetLayout, SheetOptions } from "../types";
import { APPEARANCE_KEYS, APPEARANCE_LABEL, SHEET_LAYOUT } from "../types";
import { type Candidate, type PendingReference, addRevision, randomSeed, storeReferences } from "../lib/character";
import { engineOf } from "../lib/comfy";
import { outfitReference, wearOutfit, wearSummaryEn } from "../lib/outfits";
import { type EditStep, liveSummaries, supersededRefs, usableSavedRefs } from "../lib/editSteps";
import { type EquipMode, equip, equipSummaryEn, equipmentReference } from "../lib/equipment";
import { applyInstruction, translateFields, translateSheetItems } from "../lib/prompts";
import { adultText, bodyWearOk } from "../lib/artwork";
import { canFrame, detailChanges, expressionChanges, framedRedraw, profileLines, sheetNegative, sheetPrompt, sheetRegions, textChanges } from "../lib/sheet";
import { sheetFrameRequest } from "../lib/sheetFrame";
import { figureText, normalizeFigure } from "../lib/figure";
import { loadCharacter, loadFile, saveCharacter } from "../lib/storage";
import { useFileUrl } from "../lib/useFileUrl";
import { DEFAULT_COUNT, useImageJob } from "../lib/useImageJob";
import { useLeaveGuard } from "../lib/leaveGuard";
import { AppearanceEditor, type EnSource, sourceOf, staleKeys } from "./AppearanceEditor";
import { OutfitPicker } from "./OutfitPicker";
import { EquipmentPicker } from "./EquipmentPicker";
import { ProfileEditor } from "./ProfileEditor";
import { ReferencePicker, USE_LABEL } from "./ReferencePicker";
import { RegionSelector } from "./RegionSelector";
import { SheetOptionsEditor } from "./SheetOptionsEditor";
import { SheetViewer } from "./SheetViewer";
import { FigureEditor } from "./ShapeEditor";
import { CommercialMark, CommercialToggle, useDrawSettings } from "./CommercialMark";
import { judgeRevision } from "../lib/commercial";
import { CountSelect, JobStatus } from "./JobControls";
import { ImageSuggest, addToDraft, applyAdditions } from "./ImageSuggest";
import type { Addition } from "../lib/prompts";

const message = (e: unknown) => (e instanceof Error ? e.message : String(e));

type Method = Revision["method"];
/** hair は「髪で隠す」。保存する版では redraw(範囲の描き直し)になる */
type Choice = Method | "hair";

const METHODS: { key: Choice; label: string; desc: string }[] = [
  { key: "fresh", label: "新しく描く", desc: "直した説明で、別の seed から描き直します。" },
  { key: "reference", label: "いまのシートを参照して直す", desc: "いまのシートを見せて、変わる所だけを描き直します。全体の雰囲気を保ちやすい方法です。" },
  { key: "redraw", label: "範囲だけ描き直す", desc: "選んだ範囲だけを描き直し、範囲の外はいまのシートのまま残します。" },
  { key: "hair", label: "髪で隠す", desc: "獣人に出た人間の耳など、囲んだ小さい所だけを髪で描き直します。ほかの所は変わりません。MOSS-Image だけで使えます。" },
  { key: "same_seed", label: "同じ seed で描き直す", desc: "直した説明で、同じ seed から描き直します。構図は近くなりますが、細部は変わります。" },
];

/** このセッションで反映した修正指示(取り消せるよう、変える前の値を持つ) */
interface Applied extends EditStep {
  ja: string;
  before: Partial<Record<AppearanceKey, Appearance[AppearanceKey]>>;
  after: Partial<Record<AppearanceKey, Appearance[AppearanceKey]>>;
}

/** 生成した候補と、その描き方 */
interface EditCandidate {
  c: Candidate;
  method: Method;
  boxes?: Box1000[];
  instructionJa: string;
  /** 「髪で隠す」で描いた */
  hair?: boolean;
}

/** 編集:修正指示や外見の直接編集から、シートを描き直して新しい版にする */
export function EditCharacter(props: { id: string; settings: Settings; onDone: (id: string) => void; onCancel: () => void }) {
  const settings = useDrawSettings(props.settings);
  const [ch, setCh] = useState<Character | null>(null);
  const [appearance, setAppearance] = useState<Appearance | null>(null);
  const [from, setFrom] = useState<EnSource>({});
  const [profile, setProfile] = useState<Profile | null>(null);
  const [style, setStyle] = useState("");
  const [sheet, setSheet] = useState<SheetOptions | null>(null);
  const [figure, setFigure] = useState<Figure>({});
  const [refs, setRefs] = useState<ReferenceImage[]>([]);
  const [newRefs, setNewRefs] = useState<PendingReference[]>([]);
  const [useRefs, setUseRefs] = useState(false);
  const [instruction, setInstruction] = useState("");
  const [applied, setApplied] = useState<Applied[]>([]);
  const [note, setNote] = useState("");
  /** 登録した装備品を、いまの装備品に足すか、持ち替えるか */
  const [equipMode, setEquipMode] = useState<EquipMode>("replace");
  const [method, setMethod] = useState<Choice>("fresh");
  const [boxes, setBoxes] = useState<Box1000[]>([]);
  const [hairBoxes, setHairBoxes] = useState<Box1000[]>([]);
  const [candidates, setCandidates] = useState<EditCandidate[]>([]);
  const [chosen, setChosen] = useState(-1);
  /** 一度に作る枚数 */
  const [count, setCount] = useState(DEFAULT_COUNT);
  const [llm, setLlm] = useState<"instruction" | "translate" | null>(null);
  const [saving, setSaving] = useState(false);
  /** 「画像から補う」で読んでいる */
  const [reading, setReading] = useState(false);
  /**
   * 「画像から補う」で足した語句。採用する候補の外見にも足す
   * (候補は描いたときの外見を持っているので、あとから足した分を採用のときに合わせる)
   */
  const [harvested, setHarvested] = useState<Addition[]>([]);
  const [savedMsg, setSavedMsg] = useState("");
  const [error, setError] = useState("");
  const llmAbort = useRef<AbortController | null>(null);
  const job = useImageJob(settings);

  useEffect(() => () => llmAbort.current?.abort(), []);

  useEffect(() => {
    loadCharacter(props.id)
      .then((c) => {
        setCh(c);
        setAppearance(structuredClone(c.appearance));
        setFrom(sourceOf(c.appearance));
        setProfile(c.profile);
        setStyle(c.style);
        setSheet(c.sheet);
        setFigure(c.figure ?? {});
        setRefs(c.references);
      })
      .catch((e) => setError(`読み込めませんでした:${message(e)}`));
  }, [props.id]);

  const base = ch?.revisions.find((r) => r.id === ch.currentRevision) ?? ch?.revisions[ch.revisions.length - 1];
  // 前に着た衣装の見本は、取り消したときに戻せるよう残しておき、描くときと保存するときは使わない
  const superseded = supersededRefs(applied);
  const liveRefs = newRefs.filter((r) => !superseded.has(r.id));
  const baseUrl = useFileUrl(props.id, base?.image);
  const urls = useMemo(() => candidates.map((x) => URL.createObjectURL(new Blob([x.c.png as BlobPart], { type: "image/png" }))), [candidates]);
  useEffect(() => () => urls.forEach((u) => URL.revokeObjectURL(u)), [urls]);

  useLeaveGuard(
    job.running
      ? "シートを生成しています。画面を離れると生成を中断します。"
      : llm
        ? "Ollama で処理しています。画面を離れると結果は残りません。"
        : candidates.length && !saving
          ? "保存していない候補があります。画面を離れると候補は消えます。"
          : null,
  );

  if (error && !ch) {
    return (
      <div className="page">
        <button className="ghost" onClick={props.onCancel}>
          ← 戻る
        </button>
        <p className="error">{error}</p>
      </div>
    );
  }
  if (!ch || !appearance || !profile || !sheet || !base) return null;

  const busy = !!llm || job.running || saving || reading;
  const engine = engineOf(settings.imageEngine);
  /** いまのシートの構成(v0.5 までの版は 1) */
  const baseLayout: SheetLayout = base.layout ?? 1;
  const changedFromBase = APPEARANCE_KEYS.filter((k) => appearance[k].ja !== base.appearance[k].ja || appearance[k].en !== base.appearance[k].en);
  const current = chosen >= 0 ? candidates[chosen] : undefined;
  /** 大きく表示したまま、いまのシートと候補を切り替える */
  const zoomGroup = {
    items: [
      ...(baseUrl ? [{ key: "-1", label: "いまのキャラクターシート", url: baseUrl, onPick: () => setChosen(-1) }] : []),
      ...urls.map((url, i) => ({ key: String(i), label: `候補 ${i + 1}`, url, onPick: () => setChosen(i) })),
    ],
    active: String(current ? chosen : -1),
  };

  const runLlm = async <T,>(kind: "instruction" | "translate", f: (signal: AbortSignal) => Promise<T>): Promise<T | null> => {
    setError("");
    const ctrl = new AbortController();
    llmAbort.current = ctrl;
    setLlm(kind);
    try {
      return await f(ctrl.signal);
    } catch (e) {
      if (!ctrl.signal.aborted) setError(`Ollama で処理できませんでした:${message(e)}`);
      return null;
    } finally {
      setLlm(null);
    }
  };

  /** 修正指示を外見に反映する(英語もここで作るので、訳し直しはいらない) */
  const apply = async () => {
    const text = instruction.trim();
    if (!text) return;
    setNote("");
    const r = await runLlm("instruction", (signal) => applyInstruction(settings, appearance, text, signal));
    if (!r) return;
    const keys = Object.keys(r.changes) as AppearanceKey[];
    if (!keys.length) {
      setNote(r.note || "外見の設定では直す所が見つかりませんでした。指示を具体的にしてみてください。");
      return;
    }
    const next = { ...appearance };
    const before: Applied["before"] = {};
    for (const k of keys) {
      before[k] = appearance[k];
      next[k] = r.changes[k]!;
    }
    setAppearance(next);
    setFrom({ ...from, ...Object.fromEntries(keys.map((k) => [k, next[k].ja])) });
    setApplied([...applied, { ja: text, summaryEn: r.summaryEn, before, after: r.changes }]);
    setInstruction("");
    if (r.note) setNote(r.note);
  };

  /** 登録した衣装に着替える。修正指示の1つとして扱い、説明を書き換える(説明がない衣装だけ、見本の画像を参照画像に足す) */
  const wear = async (o: Outfit) => {
    setError("");
    setNote("");
    const { next, keys } = wearOutfit(appearance, o);
    if (!keys.length) {
      setNote(`いまの衣装と小物は、すでに「${o.name}」と同じです。`);
      return;
    }
    let ref: PendingReference | null = null;
    try {
      ref = await outfitReference(o);
    } catch (e) {
      setNote(`衣装の画像を読めなかったので、説明だけで着替えます:${message(e)}`);
    }
    const before: Applied["before"] = {};
    const after: Applied["after"] = {};
    for (const k of keys) {
      before[k] = appearance[k];
      after[k] = next[k];
    }
    setAppearance(next);
    setFrom({ ...from, ...Object.fromEntries(keys.map((k) => [k, next[k].ja])) });
    setApplied([...applied, { ja: `衣装「${o.name}」に着替える`, summaryEn: wearSummaryEn(o, keys), before, after, kind: "wear", refId: ref?.id }]);
    if (ref) setNewRefs([...newRefs, ref]);
  };

  /** 登録した装備品を持たせる。修正指示の1つとして扱い、説明を書き換える(説明がない装備品だけ、見本の画像を参照画像に足す) */
  const equipItem = async (e: Equipment) => {
    setError("");
    setNote("");
    const mode: EquipMode = appearance.equipment.ja.trim() ? equipMode : "add";
    const { next, changed } = equip(appearance, e, mode);
    if (!changed) {
      setNote(`「${e.name}」は、すでに装備品に入っています。`);
      return;
    }
    let ref: PendingReference | null = null;
    try {
      ref = await equipmentReference(e);
    } catch (err) {
      setNote(`装備品の画像を読めなかったので、説明だけで持たせます:${message(err)}`);
    }
    setAppearance(next);
    setFrom({ ...from, equipment: next.equipment.ja });
    setApplied([
      ...applied,
      {
        ja: mode === "replace" ? `装備品を「${e.name}」に持ち替える` : `装備品に「${e.name}」を足す`,
        summaryEn: equipSummaryEn(e, mode),
        before: { equipment: appearance.equipment },
        after: { equipment: next.equipment },
        kind: mode === "replace" ? "equip_replace" : "equip_add",
        refId: ref?.id,
      },
    ]);
    if (ref) setNewRefs([...newRefs, ref]);
  };

  /** 反映した指示を取り消す(後から直した項目は、そのままにする) */
  const undo = (i: number) => {
    const a = applied[i];
    const next = { ...appearance };
    for (const [k, v] of Object.entries(a.before) as [AppearanceKey, Appearance[AppearanceKey]][]) {
      if (next[k].ja === a.after[k]?.ja) next[k] = v;
    }
    setAppearance(next);
    setFrom({ ...from, ...Object.fromEntries(Object.keys(a.before).map((k) => [k, next[k as AppearanceKey].ja])) });
    setApplied(applied.filter((_, j) => j !== i));
    if (a.refId) setNewRefs(newRefs.filter((r) => r.id !== a.refId));
  };

  const translate = async (a: Appearance): Promise<Appearance | null> => {
    const keys = staleKeys(a, from);
    if (!keys.length) return a;
    const en = await runLlm("translate", (signal) => translateFields(settings, a, keys, signal));
    if (!en) return null;
    const next = { ...a };
    for (const k of keys) next[k] = { ...a[k], en: en[k] ?? a[k].en };
    setAppearance(next);
    setFrom(sourceOf(next));
    return next;
  };

  /** 英語の欄が空の表情と備考の細部を訳す(訳したシートの設定を返す) */
  const translateSheet = async (): Promise<SheetOptions | null> => {
    const items = { expressions: sheet.expressions, details: sheet.details ?? [] };
    if (![...items.expressions, ...items.details].some((x) => x.ja.trim() && !x.en.trim())) return sheet;
    const out = await runLlm("translate", (signal) => translateSheetItems(settings, items, signal));
    if (!out) return null;
    const next = { ...sheet, ...out };
    setSheet(next);
    return next;
  };

  /** 髪で隠す。外見の説明は使わず、いまのシートの囲んだ所だけを描き直す */
  const hide = async () => {
    setError("");
    if (!hairBoxes.length) {
      setError("髪で隠す所を囲んでください。");
      return;
    }
    if (!base.image) return;
    let png: Uint8Array;
    try {
      png = await loadFile(ch.id, base.image);
    } catch (e) {
      setError(`いまのシートを読めませんでした:${message(e)}`);
      return;
    }
    const start = candidates.length;
    await job.runSpec<{ seed: number; prompt: string; negative: string }>(() => ({ items: [], hair: { source: { png }, boxes: hairBoxes, style: ch.style, count } }), {
      result: (r, i) => {
        const c: Candidate = {
          png: r.png,
          appearance: base.appearance,
          ...r.meta,
          engine: r.models.engine,
          models: r.models,
          width: base.width,
          height: base.height,
          references: [],
          workflow: r.workflow,
          createdAt: new Date().toISOString(),
          layout: baseLayout,
          ...(base.sheetText ? { sheetText: base.sheetText } : {}),
        };
        setCandidates((list) => [...list, { c, method: "redraw", boxes: hairBoxes, instructionJa: "", hair: true }]);
        if (i === 0) setChosen(start);
      },
    });
  };

  const generate = async () => {
    if (method === "hair") return hide();
    setError("");
    if (method === "redraw" && !boxes.length) {
      setError("描き直す範囲を選んでください。");
      return;
    }
    const a = await translate(appearance);
    if (!a || !base.image) return;
    const sh = await translateSheet();
    if (!sh) return;
    const text = profileLines(profile, normalizeFigure(figure), sh.notHuman);
    let baseBytes: Uint8Array;
    let savedRefBytes: { r: ReferenceImage; bytes: Uint8Array }[] = [];
    try {
      baseBytes = await loadFile(ch.id, base.image);
      if (useRefs) savedRefBytes = await Promise.all(usableSavedRefs(refs, applied).map(async (r) => ({ r, bytes: await loadFile(ch.id, r.file) })));
    } catch (e) {
      setError(`いまのシートを読めませんでした:${message(e)}`);
      return;
    }
    const [width, height] = [base.width, base.height];
    const frame = await sheetFrameRequest(sh, text, normalizeFigure(figure)?.body).catch(() => undefined);
    const changesEn = [
      ...liveSummaries(applied),
      // 指示ではなく直接直した項目も伝える
      ...changedFromBase.filter((k) => !applied.some((x) => k in x.after)).map((k) => `${k}: ${a[k].en}`),
      // 画風と表情を変えたときも伝える(MOSS-Image で直すときは、変える所しか伝えないため)
      ...(style.trim() !== ch.style.trim() ? [`art style: ${style}`] : []),
      ...expressionChanges(ch.sheet.expressions.filter((e) => e.en.trim()), sh.expressions.filter((e) => e.en.trim())),
      // 構成 2 の版を直すときは、備考の細部とプロフィールの文字の変化も伝える
      ...(baseLayout === 2 ? [...detailChanges(ch.sheet.details, sh.details), ...textChanges(base.sheetText, text)] : []),
    ];
    const instructionJa = applied.map((x) => x.ja).join("／");
    // 1枚ずつ seed を変えて順に作り、できた順に候補に足す(最初の1枚を選んでおく)
    const start = candidates.length;
    await job.runMany(count, (models, i) => {
      const def = engineOf(models.engine);
      const canRef = def.canReference(models);
      // 参照できないモデルでは、同じ seed で描き直す
      const used: Method = method === "reference" && !canRef ? "same_seed" : method;
      // 同じ seed では何枚作っても同じ画像になるので、1枚だけ作る
      if (used === "same_seed" && i > 0) return null;
      const seed = used === "same_seed" ? base.seed : randomSeed();
      const extra =
        canRef && used !== "redraw"
          ? [...savedRefBytes.map((x) => ({ id: x.r.id, use: x.r.use, name: x.r.file.split("/").pop()!, bytes: x.bytes })), ...liveRefs.map((x) => ({ id: x.id, use: x.use, name: `${x.id}.${x.ext}`, bytes: x.bytes }))]
          : [];
      const withBase = used === "reference";
      // いまのシートを元にする描き方は、そのシートの構成のまま。描き直すときは、いまの構成にする
      const layout: SheetLayout = used === "reference" || used === "redraw" ? baseLayout : SHEET_LAYOUT;
      const adult = layout === 2 ? adultText(profile, normalizeFigure(figure), sh.notHuman, style, a.height, a.body) : "";
      const useFrame = !!frame && !withBase && used !== "redraw" && canFrame(def, { references: extra, layout });
      // 下絵の上に描いたシートの一部を描き直すときは、枠の内側だけを、下絵の上に描くときの指示で描く
      const inFrame = used === "redraw" && canFrame(def, { references: extra, layout }) ? framedRedraw(base, ch.revisions, sh, boxes, normalizeFigure(figure)?.body) : undefined;
      const prompt = sheetPrompt({ frame: useFrame || !!inFrame, style, appearance: a, sheet: sh, references: extra, layout, text, adult, body: normalizeFigure(figure)?.body, bodyWear: bodyWearOk(adult, profile, a, style, sh), base: withBase ? { changes: changesEn, keys: changedFromBase } : undefined }, def);
      const negative = def.negative ? sheetNegative(sh, layout, adult, style) : "";
      const refIds = [...(withBase ? [`sheet:${base.id}`] : []), ...extra.map((x) => x.id)];
      const baseImage = { name: `${ch.id}-${base.id}.png`, bytes: baseBytes };
      return {
        prompt,
        negative: negative || undefined,
        width,
        height,
        seed,
        references: [...(withBase ? [baseImage] : []), ...extra.map((x) => ({ name: x.name, bytes: x.bytes }))],
        redraw: used === "redraw" ? { ...baseImage, boxes, ...inFrame } : useFrame ? frame : undefined,
        // 同じ seed で描き直すときは、seed を変えられないので確かめない
        fit: useFrame && used === "fresh" ? frame?.fit : undefined,
        meta: { used, prompt, negative, seed, refIds, layout },
      };
    }, (r, i) => {
      const { used, prompt, negative, seed, refIds, layout } = r.meta;
      const c: Candidate = {
        png: r.png,
        appearance: a,
        prompt,
        negative,
        engine: r.models.engine,
        models: r.models,
        seed,
        width,
        height,
        references: refIds,
        workflow: r.workflow,
        createdAt: new Date().toISOString(),
        layout,
        ...(layout === 2 ? { sheetText: text } : {}),
      };
      const m: Method = used;
      setCandidates((list) => [...list, { c, method: m, boxes: m === "redraw" ? boxes : undefined, instructionJa }]);
      if (i === 0) setChosen(start);
    });
  };

  /** プロフィール・画風・表情・参照画像を保存する(シートは変えない) */
  const saveInfo = async (): Promise<Character | null> => {
    setSaving(true);
    setError("");
    try {
      const stored = await storeReferences(ch.id, liveRefs);
      const { figure: _old, ...rest } = ch;
      const fig = normalizeFigure(figure);
      const next: Character = { ...rest, updatedAt: new Date().toISOString(), profile, style, sheet, references: [...refs, ...stored], ...(fig ? { figure: fig } : {}) };
      await saveCharacter(next);
      setCh(next);
      setRefs(next.references);
      setNewRefs([]);
      return next;
    } catch (e) {
      setError(`保存できませんでした:${message(e)}`);
      return null;
    } finally {
      setSaving(false);
    }
  };

  /** 候補を新しい版として採用して保存する */
  const adopt = async () => {
    if (!current) return;
    const info = await saveInfo();
    if (!info) return;
    setSaving(true);
    try {
      const c = { ...current.c, appearance: applyAdditions(current.c.appearance, harvested) };
      const changes = APPEARANCE_KEYS.filter((k) => c.appearance[k].ja !== base.appearance[k].ja || c.appearance[k].en !== base.appearance[k].en).map((k) => ({
        key: k,
        before: base.appearance[k],
        after: c.appearance[k],
      }));
      await addRevision(info, c, {
        kind: current.method === "redraw" ? "redraw" : current.instructionJa ? "instruction" : "manual",
        parentId: base.id,
        instructionJa: current.instructionJa || undefined,
        changes,
        method: current.method,
        boxes: current.boxes,
      });
      props.onDone(ch.id);
    } catch (e) {
      setError(`保存できませんでした:${message(e)}`);
      setSaving(false);
    }
  };

  return (
    <div className="page">
      <header className="page-head">
        <button className="ghost" onClick={props.onCancel} disabled={saving}>
          ← 詳細
        </button>
        <h2>{profile.name || "(名前なし)"} の編集</h2>
      </header>

      <section className="card">
        <h3>修正指示</h3>
        <div className="row">
          <input
            style={{ flex: 1, minWidth: 260 }}
            disabled={busy}
            placeholder="例)前髪をもう少し長く / 肌の色をもう少し明るく / 身長をもう少し低く"
            value={instruction}
            onChange={(e) => setInstruction(e.target.value)}
            onKeyDown={(e) => e.key === "Enter" && !e.nativeEvent.isComposing && void apply()}
          />
          <button className="primary" disabled={busy || !instruction.trim()} onClick={() => void apply()}>
            反映する
          </button>
          {llm === "instruction" && (
            <>
              <span className="muted">Ollama で考えています…</span>
              <button className="small" onClick={() => llmAbort.current?.abort()}>
                中断
              </button>
            </>
          )}
        </div>
        <div style={{ marginBottom: 8 }}>
          <OutfitPicker label="登録した衣装に着替える" disabled={busy} onPick={(o) => void wear(o)} />
        </div>
        <div style={{ marginBottom: 8 }}>
          {appearance.equipment.ja.trim() && (
            <div className="row" style={{ marginBottom: 4 }}>
              <span className="small-text">いまの装備品:{appearance.equipment.ja}</span>
              <label className="check">
                <input type="radio" name="equip-mode" disabled={busy} checked={equipMode === "replace"} onChange={() => setEquipMode("replace")} />
                持ち替える
              </label>
              <label className="check">
                <input type="radio" name="equip-mode" disabled={busy} checked={equipMode === "add"} onChange={() => setEquipMode("add")} />
                足す
              </label>
            </div>
          )}
          <EquipmentPicker
            label={appearance.equipment.ja.trim() ? (equipMode === "replace" ? "登録した装備品に持ち替える" : "登録した装備品を足す") : "登録した装備品を持たせる"}
            disabled={busy}
            onPick={(e) => void equipItem(e)}
          />
        </div>
        {note && <p className="muted" style={{ marginTop: 0 }}>{note}</p>}
        {applied.length > 0 && (
          <div className="applied">
            {applied.map((a, i) => (
              <div key={i} className="applied-item">
                <div className="row" style={{ marginBottom: 4 }}>
                  <strong>「{a.ja}」</strong>
                  <button className="small ghost" disabled={busy} onClick={() => undo(i)}>
                    取り消す
                  </button>
                </div>
                <table className="diff">
                  <tbody>
                    {(Object.keys(a.after) as AppearanceKey[]).map((k) => (
                      <tr key={k}>
                        <th>{APPEARANCE_LABEL[k]}</th>
                        <td>{a.before[k]?.ja}</td>
                        <td>→</td>
                        <td>{a.after[k]?.ja}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ))}
          </div>
        )}
        <p className="muted small-text" style={{ margin: "8px 0 0" }}>
          指示はいくつでも重ねられます。反映した内容は下の「外見」でも直せます。
          {changedFromBase.length > 0 && ` いまのシートから変わる項目:${changedFromBase.map((k) => APPEARANCE_LABEL[k]).join("、")}`}
        </p>
      </section>

      <section className="card">
        <h3>描き直し</h3>
        <div className="methods">
          {METHODS.map((m) => (
            <label key={m.key} className={`method${method === m.key ? " active" : ""}`}>
              <input type="radio" name="method" disabled={busy} checked={method === m.key} onChange={() => setMethod(m.key)} />
              <span>
                <strong>{m.label}</strong>
                <span className="muted small-text">{m.desc}</span>
              </span>
            </label>
          ))}
        </div>
        {method === "reference" && engine.id === "moss" && (
          <p className="muted small-text">MOSS-Image では Edit LoRA が必要です。ない場合は「同じ seed で描き直す」になり、1枚だけ作ります。</p>
        )}
        {method === "same_seed" && <p className="muted small-text">同じ seed では何枚作っても同じ画像になるので、1枚だけ作ります。</p>}
        {baseLayout === 1 && (
          <p className="notice small-text">
            この版は前の構成(左に立ち姿、右上に表情、右下に衣装)のシートです。「いまのシートを参照して直す」と「範囲だけ描き直す」は前の構成のまま描きます。新しい構成(顔のアップ・プロフィールの文字・備考)にするには、「同じ seed で描き直す」か「新しく描く」を選んでください。
          </p>
        )}

        {method === "redraw" ? (
          <RegionSelector src={baseUrl} regions={sheetRegions(base, ch.revisions)} boxes={boxes} onChange={setBoxes} disabled={busy} />
        ) : method === "hair" ? (
          <>
            <RegionSelector
              src={baseUrl}
              regions={[]}
              boxes={hairBoxes}
              onChange={setHairBoxes}
              disabled={busy}
              small
              hint="隠したい耳を、首の出ている所まで縦長に囲みます。頭の上の獣の耳と顔は入れないでください:"
            />
            {changedFromBase.length > 0 && <p className="notice small-text">「髪で隠す」には、直した外見の説明は使いません。この候補を保存すると、外見はいまのシートのものになります。</p>}
          </>
        ) : (
          <SheetViewer src={current ? urls[chosen] : baseUrl} label={current ? `候補 ${chosen + 1}` : "いまのキャラクターシート"} group={zoomGroup} />
        )}

        <div className="row" style={{ marginTop: 12 }}>
          {job.running ? (
            <button onClick={job.cancel}>中断</button>
          ) : (
            <button className="primary" disabled={busy} onClick={() => void generate()}>
              {candidates.length ? "さらに作る" : "描き直す"}
            </button>
          )}
          <CountSelect value={method === "same_seed" ? 1 : count} onChange={setCount} disabled={busy || method === "same_seed"} />
          <span className="muted">
            {engine.label} · 版 {ch.revisions.indexOf(base) + 1} から
          </span>
          <JobStatus state={job.state} />
        </div>
        <CommercialToggle
          disabled={busy}
          note={
            method === "reference"
              ? "「いまのシートを参照して直す」は使えないので、「同じ seed で描き直す」になり、1枚だけ作ります。"
              : (method === "redraw" || method === "hair") && !judgeRevision(base, ch.revisions).ok
                ? "いまのシートが販売に使えないので、一部だけ描き直した画像も販売には使えません。「新しく描く」を選んでください。"
                : undefined
          }
        />

        {candidates.length > 0 && (
          <>
            <div className="candidates">
              <button className={`candidate${chosen < 0 ? " active" : ""}`} onClick={() => setChosen(-1)} title="いまのシート">
                {baseUrl && <img src={baseUrl} alt="いまのシート" />}
              </button>
              {urls.map((u, i) => (
                <button key={u} className={`candidate${i === chosen ? " active" : ""}`} onClick={() => setChosen(i)}>
                  <img src={u} alt={`候補 ${i + 1}`} />
                </button>
              ))}
            </div>
            {(method === "redraw" || method === "hair") && current && <SheetViewer src={urls[chosen]} label={`候補 ${chosen + 1}`} group={zoomGroup} />}
            {current && <CommercialMark mark={judgeRevision({ ...current.c, method: current.method, parentId: base.id }, ch.revisions)} />}
            {current && (
              <details className="prompt">
                <summary>
                  候補 {chosen + 1} のプロンプト({METHODS.find((m) => m.key === (current.hair ? "hair" : current.method))?.label} · seed {current.c.seed})
                </summary>
                <pre className="mono">{current.c.prompt}</pre>
              </details>
            )}
            <div className="row" style={{ marginTop: 12, marginBottom: 0 }}>
              <button className="primary" disabled={busy || !current} onClick={() => void adopt()}>
                {saving ? "保存しています…" : current ? `候補 ${chosen + 1} を新しい版として保存` : "候補を選んでください"}
              </button>
            </div>
          </>
        )}
      </section>

      <details className="card">
        <summary>
          <h3 style={{ display: "inline" }}>外見</h3>
          <span className="muted"> — 説明を直接直す</span>
        </summary>
        <div style={{ marginTop: 12 }}>
          <p className="muted small-text" style={{ marginTop: 0 }}>
            「画像から補う」は、上に表示している{current ? `候補 ${chosen + 1}` : "いまのキャラクターシート"}を読み、その項目で説明に足りないものを挙げます。候補を選び直して項目ごとに使えば、それぞれの候補の良い所を集められます。足したものは、採用する候補の外見にも入ります。
          </p>
          <AppearanceEditor
            appearance={appearance}
            from={from}
            disabled={busy}
            translating={llm === "translate"}
            onChange={(a, f) => {
              setAppearance(a);
              setFrom(f);
            }}
            onTranslate={() => void translate(appearance)}
            extra={(k) =>
              k === "height" ? null : (
                <ImageSuggest
                  small
                  settings={settings}
                  imageUrl={current ? urls[chosen] : baseUrl}
                  subject="character"
                  appearance={appearance}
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
        </div>
      </details>

      <details className="card">
        <summary>
          <h3 style={{ display: "inline" }}>シートの設定</h3>
        </summary>
        <div style={{ marginTop: 12 }}>
          <SheetOptionsEditor
            style={style}
            sheet={sheet}
            disabled={busy}
            onChange={(st, sh) => {
              setStyle(st);
              setSheet(sh);
            }}
          />
        </div>
      </details>

      <details className="card">
        <summary>
          <h3 style={{ display: "inline" }}>身長・スリーサイズ・3D の目安</h3>
          <span className="muted"> — {figureText(normalizeFigure(figure), sheet.notHuman) || "未設定"}</span>
        </summary>
        <div style={{ marginTop: 12 }}>
          <FigureEditor figure={figure} notHuman={sheet.notHuman} disabled={busy} onChange={setFigure} />
        </div>
      </details>

      <details className="card">
        <summary>
          <h3 style={{ display: "inline" }}>参照画像</h3>
          <span className="muted"> — {refs.length + liveRefs.length} 枚</span>
        </summary>
        <div style={{ marginTop: 12 }}>
          {refs.length > 0 && (
            <div className="refs" style={{ marginBottom: 10 }}>
              {refs.map((r) => (
                <SavedRef
                  key={r.id}
                  characterId={ch.id}
                  r={r}
                  disabled={busy}
                  onChange={(n) => setRefs(refs.map((x) => (x.id === r.id ? n : x)))}
                  onRemove={() => setRefs(refs.filter((x) => x.id !== r.id))}
                />
              ))}
            </div>
          )}
          <ReferencePicker refs={liveRefs} onChange={(n) => setNewRefs([...newRefs.filter((r) => superseded.has(r.id)), ...n])} disabled={busy} />
          <label className="check" style={{ marginTop: 8 }}>
            <input type="checkbox" checked={useRefs} disabled={busy} onChange={(e) => setUseRefs(e.target.checked)} />
            描き直すときに、登録済みの参照画像も使う(新しく足した画像はいつも使います)
          </label>
        </div>
      </details>

      <details className="card">
        <summary>
          <h3 style={{ display: "inline" }}>プロフィール</h3>
          <span className="muted"> — シートの文字:{profileLines(profile, normalizeFigure(figure), sheet.notHuman).join(" / ") || "なし"}</span>
        </summary>
        <div style={{ marginTop: 12 }}>
          <ProfileEditor profile={profile} onChange={setProfile} disabled={busy} />
        </div>
      </details>

      <div className="row">
        <button disabled={busy} onClick={() => void saveInfo().then((c) => c && setSavedMsg("保存しました"))}>
          プロフィール・設定・参照画像を保存
        </button>
        <span className="muted small-text">{savedMsg || "シートは変えずに保存します。外見の変更は、描き直して新しい版にしたときに保存されます。"}</span>
      </div>

      {error && <p className="error">{error}</p>}
    </div>
  );
}

function SavedRef(props: { characterId: string; r: ReferenceImage; disabled: boolean; onChange: (r: ReferenceImage) => void; onRemove: () => void }) {
  const url = useFileUrl(props.characterId, props.r.file);
  return (
    <div className="ref">
      {url ? <img src={url} alt={props.r.label} /> : <div className="noimage" />}
      <div className="ref-meta">
        <div className="ref-name" title={props.r.label}>
          {props.r.label}
        </div>
        <select disabled={props.disabled} value={props.r.use} onChange={(e) => props.onChange({ ...props.r, use: e.target.value as ReferenceImage["use"] })}>
          {Object.entries(USE_LABEL).map(([k, v]) => (
            <option key={k} value={k}>
              {v}
            </option>
          ))}
        </select>
        <button className="small ghost" disabled={props.disabled} onClick={props.onRemove}>
          外す(ファイルは残します)
        </button>
      </div>
    </div>
  );
}
