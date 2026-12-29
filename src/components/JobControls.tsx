import type { ZoomGroup } from "./SheetViewer";
import { useCallback, useEffect, useRef, useState } from "react";
import { type JobState, MAX_COUNT, madeText } from "../lib/useImageJob";

/** 一度に作る枚数のプルダウン(1〜10枚) */
export function CountSelect(props: { value: number; onChange: (n: number) => void; disabled?: boolean; small?: boolean }) {
  return (
    <select className={`count-select${props.small ? " small" : ""}`} title="一度に作る枚数" disabled={props.disabled} value={props.value} onChange={(e) => props.onChange(Number(e.target.value))}>
      {Array.from({ length: MAX_COUNT }, (_, i) => i + 1).map((n) => (
        <option key={n} value={n}>
          {n}枚
        </option>
      ))}
    </select>
  );
}

/** 生成の進み具合・中断・エラーの表示 */
export function JobStatus(props: { state: JobState; small?: boolean }) {
  const s = props.state;
  const size = props.small ? " small-text" : "";
  if (s.kind === "running") return <span className={`muted${size}`}>{s.text}</span>;
  if (s.kind === "cancelled") return <span className={`muted${size}`}>中断しました{madeText(s.made)}</span>;
  if (s.kind === "error")
    return (
      <span className={`error${size}`}>
        {s.message}
        {madeText(s.made)}
      </span>
    );
  return null;
}

export interface MadeImage {
  bytes: Uint8Array;
  ext: string;
  url: string;
}

/** この画面で作った画像(見本を選び直せるよう残す。画面を離れたら URL を片付ける) */
export function useMadeImages() {
  const [made, setMade] = useState<MadeImage[]>([]);
  const all = useRef<MadeImage[]>([]);
  useEffect(() => () => all.current.forEach((m) => URL.revokeObjectURL(m.url)), []);
  const add = useCallback((bytes: Uint8Array, ext = "png") => {
    if (all.current.some((m) => m.bytes === bytes)) return;
    const m = { bytes, ext, url: URL.createObjectURL(new Blob([bytes as BlobPart], { type: ext === "png" ? "image/png" : ext === "webp" ? "image/webp" : "image/jpeg" })) };
    all.current.push(m);
    setMade((list) => [...list, m]);
  }, []);
  return { made, add };
}

type MadeStripProps = Parameters<typeof MadeStrip>[0];

/** 作った画像の一覧と同じ並びを、大きく表示したまま切り替えられるようにする */
export function madeGroup({ made, active, original, onPick }: MadeStripProps): ZoomGroup {
  const items = made.map((m, i) => ({ key: m.url, label: `候補 ${i + 1}`, url: m.url, onPick: () => onPick(m.bytes, m.ext) }));
  const withOriginal = original?.url && made.length;
  return {
    items: withOriginal ? [{ key: "original", label: "元の画像", url: original.url!, onPick: original.onPick }, ...items] : items,
    active: original?.active ? "original" : (made.find((m) => m.bytes === active)?.url ?? ""),
  };
}

/** 作った画像の一覧。押した画像を見本にする。保存してある元の画像も先頭に並べ、比べて戻せるようにする */
export function MadeStrip(props: {
  made: MadeImage[];
  active?: Uint8Array;
  onPick: (bytes: Uint8Array, ext: string) => void;
  /** 保存してある元の画像 */
  original?: { url?: string; active: boolean; onPick: () => void };
}) {
  const original = props.original?.url && props.made.length ? props.original : undefined;
  if (props.made.length + (original ? 1 : 0) < 2) return null;
  return (
    <div className="candidates">
      {original && (
        <button className={`candidate${original.active ? " active" : ""}`} title="保存してある元の画像" onClick={original.onPick}>
          <img src={original.url} alt="元の画像" />
          <span className="candidate-label">元の画像</span>
        </button>
      )}
      {props.made.map((m, i) => (
        <button key={m.url} className={`candidate${m.bytes === props.active ? " active" : ""}`} title={`候補 ${i + 1}`} onClick={() => props.onPick(m.bytes, m.ext)}>
          <img src={m.url} alt={`候補 ${i + 1}`} />
        </button>
      ))}
    </div>
  );
}
