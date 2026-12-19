import type { SheetOptions } from "../types";
import { MAX_DETAILS, STYLE_PRESETS } from "../lib/sheet";

/** 画風と、シートに並べる表情 */
export function SheetOptionsEditor(props: { style: string; sheet: SheetOptions; onChange: (style: string, sheet: SheetOptions) => void; disabled?: boolean }) {
  const { style, sheet } = props;
  const preset = STYLE_PRESETS.find((p) => p.en === style);
  const setExp = (i: number, field: "ja" | "en", v: string) =>
    props.onChange(style, { ...sheet, expressions: sheet.expressions.map((e, j) => (j === i ? { ...e, [field]: v } : e)) });
  const details = sheet.details ?? [];
  const setDetails = (next: typeof details) => props.onChange(style, { ...sheet, details: next });
  return (
    <div>
      <label className="field">
        <span>画風</span>
        <select disabled={props.disabled} value={preset?.en ?? ""} onChange={(e) => e.target.value && props.onChange(e.target.value, sheet)}>
          {!preset && <option value="">自由に書く</option>}
          {STYLE_PRESETS.map((p) => (
            <option key={p.en} value={p.en}>
              {p.label}
            </option>
          ))}
        </select>
        <textarea className="en" rows={2} disabled={props.disabled} value={style} onChange={(e) => props.onChange(e.target.value, sheet)} />
      </label>
      <div className="field">
        <span>表情一覧(最大9つ。左が画面に出す名前、右が生成に使う英語。英語が空なら、描く前に日本語から訳します)</span>
        {sheet.expressions.map((e, i) => (
          <div key={i} className="exp-row">
            <input disabled={props.disabled} value={e.ja} onChange={(ev) => setExp(i, "ja", ev.target.value)} />
            <input className="en" disabled={props.disabled} value={e.en} onChange={(ev) => setExp(i, "en", ev.target.value)} />
            <button className="small ghost" disabled={props.disabled} onClick={() => props.onChange(style, { ...sheet, expressions: sheet.expressions.filter((_, j) => j !== i) })}>
              外す
            </button>
          </div>
        ))}
        <div>
          <button
            className="small"
            disabled={props.disabled || sheet.expressions.length >= 9}
            onClick={() => props.onChange(style, { ...sheet, expressions: [...sheet.expressions, { ja: "", en: "" }] })}
          >
            表情を足す
          </button>
        </div>
      </div>
      <div className="field">
        <span>備考に拡大して描く細部(最大{MAX_DETAILS}つ。左がシートに添える短い説明、右が描くものの英語。英語が空なら、描く前に日本語から訳します)</span>
        {details.map((d, i) => (
          <div key={i} className="exp-row">
            <input disabled={props.disabled} placeholder="例)スカーフの結び目" value={d.ja} onChange={(ev) => setDetails(details.map((x, j) => (j === i ? { ...x, ja: ev.target.value } : x)))} />
            <input className="en" disabled={props.disabled} value={d.en} onChange={(ev) => setDetails(details.map((x, j) => (j === i ? { ...x, en: ev.target.value } : x)))} />
            <button className="small ghost" disabled={props.disabled} onClick={() => setDetails(details.filter((_, j) => j !== i))}>
              外す
            </button>
          </div>
        ))}
        <div>
          <button className="small" disabled={props.disabled || details.length >= MAX_DETAILS} onClick={() => setDetails([...details, { ja: "", en: "" }])}>
            細部を足す
          </button>
        </div>
      </div>
      <label className="check">
        <input type="checkbox" disabled={props.disabled} checked={sheet.notHuman} onChange={(e) => props.onChange(style, { ...sheet, notHuman: e.target.checked })} />
        人ではない(ロボット・動物・物など)
      </label>
    </div>
  );
}
