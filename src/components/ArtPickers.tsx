import { useEffect, useState, type ReactNode } from "react";
import type { Background, CharacterSummary, Outfit } from "../types";
import { listBackgrounds, listCharacters, listOutfits, type Kind } from "../lib/storage";
import { useFileUrl } from "../lib/useFileUrl";

/** ライブラリの画像の小さな見本 */
export function LibThumb(props: { id: string; file?: string | null; kind: Kind; empty?: string }) {
  const url = useFileUrl(props.id, props.file ?? undefined, props.kind);
  return <div className="thumb">{url ? <img src={url} alt="" /> : <span>{props.empty ?? "画像なし"}</span>}</div>;
}

/** 登録したものから1つ選ぶ。開いたときに一覧を読む */
function Picker<T extends { id: string }>(props: {
  label: string;
  disabled?: boolean;
  load: () => Promise<T[]>;
  empty: string;
  name: (x: T) => string;
  thumb: (x: T) => ReactNode;
  onPick: (x: T) => void;
}) {
  const [open, setOpen] = useState(false);
  const [list, setList] = useState<T[] | null>(null);
  const [error, setError] = useState("");

  useEffect(() => {
    if (!open) return;
    setError("");
    props
      .load()
      .then(setList)
      .catch((e) => {
        setList([]);
        setError(`読めませんでした:${String(e)}`);
      });
    // 開いたときだけ読む
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  return (
    <div>
      <button className="small" disabled={props.disabled} onClick={() => setOpen(!open)}>
        {open ? "閉じる" : props.label}
      </button>
      {open && (
        <div style={{ marginTop: 8 }}>
          {error && <p className="error">{error}</p>}
          {list?.length === 0 && !error && <p className="muted small-text">{props.empty}</p>}
          {!!list?.length && (
            <div className="grid small-grid">
              {list.map((x) => (
                <button
                  key={x.id}
                  className="tile"
                  disabled={props.disabled}
                  onClick={() => {
                    setOpen(false);
                    props.onPick(x);
                  }}
                >
                  {props.thumb(x)}
                  <div className="meta">
                    <div className="name">{props.name(x)}</div>
                  </div>
                </button>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}

export const CharacterPicker = (p: { label: string; disabled?: boolean; onPick: (c: CharacterSummary) => void }) => (
  <Picker
    {...p}
    load={listCharacters}
    empty="まだキャラクターを作っていません。"
    name={(c) => c.name || "名前なし"}
    thumb={(c) => <LibThumb id={c.id} file={c.sheet} kind="characters" empty="シートなし" />}
  />
);

export const ArtOutfitPicker = (p: { label: string; disabled?: boolean; onPick: (o: Outfit) => void }) => (
  <Picker {...p} load={listOutfits} empty="まだ衣装を登録していません。" name={(o) => o.name} thumb={(o) => <LibThumb id={o.id} file={o.image} kind="outfits" />} />
);

export const BackgroundPicker = (p: { label: string; disabled?: boolean; onPick: (b: Background) => void }) => (
  <Picker {...p} load={listBackgrounds} empty="まだ背景を登録していません。左の「背景」の画面で登録できます。" name={(b) => b.name} thumb={(b) => <LibThumb id={b.id} file={b.image} kind="backgrounds" />} />
);
