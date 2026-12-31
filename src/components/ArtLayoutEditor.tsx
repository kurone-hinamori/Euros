import { useRef, useState } from "react";
import type { ArtBox, ArtEquipment, ArtSource, ArtText, Box1000 } from "../types";
import { GUTTER, emptyText, newBox, onGutter, staleText } from "../lib/artwork";
import { ArtOutfitPicker, CharacterPicker } from "./ArtPickers";
import { EquipmentPicker } from "./EquipmentPicker";

const KIND_LABEL: Record<ArtBox["kind"], string> = { character: "人物", object: "物", text: "文字" };

/** 登録したものの、いまの名前(id から引く)。選んだあとに名前を変えても、いまの名前を見せる。id は種類によらず重ならない乱数(newId)なので、種類で分けない */
export type LibNames = Record<string, string>;

/** 枠の短い名前(下絵と一覧に出す)。装備品は [ ] に入れる */
export function boxLabel(b: ArtBox, names: LibNames = {}): string {
  if (b.kind === "text") return `文字:${(b.text ?? "").replace(/\n/g, " ").slice(0, 12) || "(空)"}`;
  if (b.kind === "object") return `物:${b.action.ja.slice(0, 12) || "(説明なし)"}`;
  const who = b.character?.id ? (names[b.character.id] ?? b.character.name ?? "キャラクター") : b.character?.text?.ja.slice(0, 10) || "(人物なし)";
  const held = b.equipment?.length ? `[${b.equipment.map((x) => names[x.id] ?? x.name).join("、")}]` : "";
  return `${who}${held}${b.action.ja ? `:${b.action.ja.slice(0, 10)}` : ""}`;
}

/** 日本語と、生成に使う英語を並べて書く */
export function BiText(props: { label: string; value: ArtText; rows?: number; placeholder?: string; disabled?: boolean; onChange: (t: ArtText) => void }) {
  const t = props.value;
  const stale = staleText(t);
  return (
    <div>
      <div className="art-bilingual">
        <label className="field">
          <span>{props.label}</span>
          <textarea rows={props.rows ?? 2} placeholder={props.placeholder} value={t.ja} disabled={props.disabled} onChange={(e) => props.onChange({ ...t, ja: e.target.value })} />
        </label>
        <label className="field">
          <span>英語(生成に使います)</span>
          <textarea
            rows={props.rows ?? 2}
            className={`en${stale ? " art-stale" : ""}`}
            value={t.en}
            disabled={props.disabled}
            onChange={(e) => props.onChange({ ...t, en: e.target.value, from: t.ja })}
          />
        </label>
      </div>
      {stale && <span className="muted small-text">日本語を直しました。生成のときに英語へ訳し直します。</span>}
    </div>
  );
}

/** 登録したものを選ぶか、文章で書くか */
function SourceField<T extends ArtSource>(props: {
  label: string;
  value: T | undefined;
  names?: LibNames;
  /** 「使わない」を選べるときの言葉(衣装の「キャラクターの衣装のまま」など) */
  noneLabel?: string;
  textLabel: string;
  placeholder: string;
  picker: (onPick: (id: string, name: string) => void) => React.ReactNode;
  disabled?: boolean;
  /** 文章で書くときに、文の上に置く欄 */
  textExtra?: React.ReactNode;
  onChange: (v: T | ArtSource | undefined) => void;
}) {
  const v = props.value;
  const mode = v?.id ? "registered" : v?.text ? "text" : "none";
  return (
    <div className="field">
      <span>{props.label}</span>
      <div className="row" style={{ margin: "2px 0 6px" }}>
        {mode === "registered" && <strong className="small-text">{(v?.id && props.names?.[v.id]) || (v?.name ?? "選んだもの")}</strong>}
        {mode === "none" && <span className="muted small-text">{props.noneLabel ?? "選んでいません"}</span>}
        {props.picker((id, name) => props.onChange({ id, name }))}
        {mode !== "text" && (
          <button className="small" disabled={props.disabled} onClick={() => props.onChange({ text: emptyText() })}>
            文章で書く
          </button>
        )}
        {mode !== "none" && (
          <button className="small ghost" disabled={props.disabled} onClick={() => props.onChange(props.noneLabel ? undefined : {})}>
            {props.noneLabel ? "外す" : "選び直す"}
          </button>
        )}
      </div>
      {mode === "text" && props.textExtra}
      {mode === "text" && <BiText label={props.textLabel} placeholder={props.placeholder} value={v!.text!} disabled={props.disabled} onChange={(t) => props.onChange({ ...v!, text: t })} />}
    </div>
  );
}

/** 人物に持たせる、登録した装備品(いくつでも選べる) */
function EquipmentField(props: { value: ArtEquipment[] | undefined; names?: LibNames; disabled?: boolean; onChange: (v: ArtEquipment[] | undefined) => void }) {
  const list = props.value ?? [];
  return (
    <div className="field">
      <span>装備品</span>
      <div className="row" style={{ margin: "2px 0 6px" }}>
        {!list.length && <span className="muted small-text">持たせない</span>}
        {list.map((x) => {
          const rest = list.filter((y) => y.id !== x.id);
          const name = props.names?.[x.id] ?? x.name;
          return (
            <span key={x.id}>
              <strong className="small-text">{name}</strong>{" "}
              <button className="small ghost" disabled={props.disabled} aria-label={`${name}を外す`} onClick={() => props.onChange(rest.length ? rest : undefined)}>
                外す
              </button>
            </span>
          );
        })}
        <EquipmentPicker
          label={list.length ? "ほかの装備品も持たせる" : "登録した装備品を持たせる"}
          disabled={props.disabled}
          exclude={list.map((x) => x.id)}
          onPick={(e) => props.onChange([...list, { id: e.id, name: e.name }])}
        />
      </div>
      {!!list.length && <span className="muted small-text">登録した説明を使って描きます(見本の画像は使いません)。下の「していること・ポーズ・表情」には、物の名前を重ねずに「両手で構えている」「背負っている」のように持ち方だけを書いてください。</span>}
    </div>
  );
}

const MIN = 40;
const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

/**
 * 絵の中に人物・物・文字の枠を置く(Freyja の MOSS-Image のページと同じ操作)。
 * 枠はドラッグで動かし、右下の角で大きさを変える。後ろの枠ほど手前に描かれる。
 */
export function ArtLayoutEditor(props: {
  boxes: ArtBox[];
  width: number;
  height: number;
  /** 下絵にする画像の URL(登録した背景) */
  backdrop?: string;
  /** 枠ごとの問題(キャラクターを選んでいない、など) */
  problems?: Record<string, string>;
  /** 登録したものの、いまの名前 */
  names?: LibNames;
  disabled?: boolean;
  /** 見開き。中央の、のどを見せて、かかっている枠を知らせる */
  spread?: boolean;
  onChange: (boxes: ArtBox[]) => void;
}) {
  const { boxes, onChange } = props;
  const [selected, setSelected] = useState("");
  const [draft, setDraft] = useState<{ id: string; bbox: Box1000 } | null>(null);
  const drag = useRef<{ id: string; mode: "move" | "resize"; x: number; y: number; bbox: Box1000; w: number; h: number } | null>(null);
  const canvas = useRef<HTMLDivElement>(null);
  const sel = boxes.find((b) => b.id === selected);

  const update = (id: string, m: (b: ArtBox) => ArtBox) => onChange(boxes.map((b) => (b.id === id ? m(b) : b)));
  const add = (kind: ArtBox["kind"]) => {
    const b = newBox(kind, props.spread ? boxes : undefined);
    onChange([...boxes, b]);
    setSelected(b.id);
  };
  const order = (id: string, d: number) => {
    const i = boxes.findIndex((b) => b.id === id);
    const j = i + d;
    if (i < 0 || j < 0 || j >= boxes.length) return;
    const list = [...boxes];
    [list[i], list[j]] = [list[j], list[i]];
    onChange(list);
  };

  const start = (b: ArtBox, mode: "move" | "resize") => (e: React.PointerEvent) => {
    if (props.disabled) return;
    e.stopPropagation();
    e.preventDefault();
    const rect = canvas.current!.getBoundingClientRect();
    try {
      canvas.current!.setPointerCapture(e.pointerId);
    } catch {
      // 捕まえられなくても、枠の上で動かす分には困らない
    }
    drag.current = { id: b.id, mode, x: e.clientX, y: e.clientY, bbox: b.bbox, w: rect.width, h: rect.height };
    setSelected(b.id);
  };

  const move = (e: React.PointerEvent) => {
    const d = drag.current;
    if (!d) return;
    const dy = Math.round(((e.clientY - d.y) / d.h) * 1000);
    const dx = Math.round(((e.clientX - d.x) / d.w) * 1000);
    const [y0, x0, y1, x1] = d.bbox;
    let next: Box1000;
    if (d.mode === "move") {
      const my = clamp(dy, -y0, 1000 - y1);
      const mx = clamp(dx, -x0, 1000 - x1);
      next = [y0 + my, x0 + mx, y1 + my, x1 + mx];
    } else {
      next = [y0, x0, clamp(y1 + dy, y0 + MIN, 1000), clamp(x1 + dx, x0 + MIN, 1000)];
    }
    setDraft({ id: d.id, bbox: next });
  };

  const end = () => {
    const d = drag.current;
    drag.current = null;
    if (d && draft?.id === d.id) update(d.id, (b) => ({ ...b, bbox: draft.bbox }));
    setDraft(null);
  };

  const shown = (b: ArtBox) => (draft?.id === b.id ? draft.bbox : b.bbox);
  const crossing = props.spread ? boxes.flatMap((b, i) => (onGutter({ bbox: shown(b) }) ? [i + 1] : [])) : [];
  const wide = props.width >= props.height;

  const layout = (
    <div
      ref={canvas}
      className="art-canvas"
      style={{ aspectRatio: `${props.width} / ${props.height}`, width: wide ? 520 : 340 }}
      onPointerMove={move}
      onPointerUp={end}
      onPointerCancel={end}
      onPointerDown={() => setSelected("")}
    >
      {props.backdrop && <img className="art-canvas-backdrop" src={props.backdrop} alt="" draggable={false} />}
      {props.spread && <div className="art-gutter" style={{ left: `${GUTTER[0] / 10}%`, width: `${(GUTTER[1] - GUTTER[0]) / 10}%` }} />}
      {boxes.map((b, i) => {
        const [y0, x0, y1, x1] = shown(b);
        return (
          <div
            key={b.id}
            className={`art-box art-box-${b.kind}${b.id === selected ? " selected" : ""}${props.problems?.[b.id] ? " art-box-problem" : ""}`}
            style={{ top: `${y0 / 10}%`, left: `${x0 / 10}%`, height: `${(y1 - y0) / 10}%`, width: `${(x1 - x0) / 10}%` }}
            onPointerDown={start(b, "move")}
            title={props.problems?.[b.id] ?? boxLabel(b, props.names)}
          >
            <span className="art-box-label">
              {i + 1} {boxLabel(b, props.names)}
            </span>
            <span className="art-box-handle" onPointerDown={start(b, "resize")} />
          </div>
        );
      })}
    </div>
  );

  return (
    <div className="art-layout">
      {props.spread ? (
        <div className="art-spread">
          {/* 枠の名前と重ならないように、絵の外に出す */}
          <div className="art-pages">
            <span>左のページ</span>
            <span>右のページ(先に読む)</span>
          </div>
          {layout}
        </div>
      ) : (
        layout
      )}

      <div className="art-layout-side">
        <div className="row">
          <button className="small" disabled={props.disabled} onClick={() => add("character")}>
            ＋ 人物の枠
          </button>
          <button className="small" disabled={props.disabled} onClick={() => add("object")}>
            ＋ 物の枠
          </button>
          <button className="small" disabled={props.disabled} onClick={() => add("text")}>
            ＋ 文字の枠
          </button>
        </div>
        <p className="muted small-text">
          人物は実線、物は破線、文字は点線の枠です。枠を押して中身を決め、ドラッグで動かし、右下の角で大きさを変えます。人物の枠は、描きたい体の範囲(全身なら頭から足まで)に合わせてください。番号の大きい枠ほど手前に描かれます。
        </p>
        {props.spread && (
          <p className="muted small-text">
            見開きは、2ページ分を1枚の絵として描きます。中央の帯は「のど」(本のとじ目)で、見えにくくなるため、顔・手・文字・大事な物を置かないでください。背景は続けて描きます。
            {!boxes.length && "枠がないと、大事な物がのどにかかりやすくなります。人物や物の枠を、左右に置いてください。"}
          </p>
        )}
        {crossing.length > 0 && <p className="small-text art-gutter-note">{crossing.join("・")}番の枠が、のどにかかっています。左か右に寄せてください(このままでも描けます)。</p>}
        {!boxes.length && <p className="muted small-text">枠がなければ、場面と背景の説明だけで描きます。</p>}

        {sel && (
          <div className="art-box-detail">
            <div className="row">
              <strong className="grow">
                {boxes.indexOf(sel) + 1} {KIND_LABEL[sel.kind]}の枠
              </strong>
              <button className="small" disabled={props.disabled || boxes.indexOf(sel) === 0} onClick={() => order(sel.id, -1)}>
                奥へ
              </button>
              <button className="small" disabled={props.disabled || boxes.indexOf(sel) === boxes.length - 1} onClick={() => order(sel.id, 1)}>
                手前へ
              </button>
              <button
                className="small"
                disabled={props.disabled}
                onClick={() => {
                  onChange(boxes.filter((b) => b.id !== sel.id));
                  setSelected("");
                }}
              >
                削除
              </button>
            </div>
            {props.problems?.[sel.id] && <p className="error small-text">{props.problems[sel.id]}</p>}

            {sel.kind === "character" && (
              <>
                <SourceField
                  label="キャラクター"
                  value={sel.character}
                  names={props.names}
                  textLabel="人物の外見(日本語)"
                  placeholder="例)白髪の老人の魔法使い。長いひげ"
                  disabled={props.disabled}
                  picker={(pick) => <CharacterPicker label="登録したキャラクターから選ぶ" disabled={props.disabled} onPick={(c) => pick(c.id, c.name || "名前なし")} />}
                  textExtra={
                    <label className="field">
                      <span>年齢</span>
                      <input
                        style={{ width: 120 }}
                        placeholder="例)25"
                        value={sel.character?.age ?? ""}
                        disabled={props.disabled}
                        onChange={(e) => update(sel.id, (b) => ({ ...b, character: { ...b.character, age: e.target.value } }))}
                      />
                    </label>
                  }
                  onChange={(v) => update(sel.id, (b) => ({ ...b, character: v ?? {} }))}
                />
                <SourceField
                  label="衣装"
                  value={sel.outfit}
                  names={props.names}
                  noneLabel="キャラクターの衣装のまま"
                  textLabel="衣装(日本語)"
                  placeholder="例)白いワンピースと麦わら帽子"
                  disabled={props.disabled}
                  picker={(pick) => <ArtOutfitPicker label="登録した衣装に着替える" disabled={props.disabled} onPick={(o) => pick(o.id, o.name)} />}
                  onChange={(v) => update(sel.id, (b) => ({ ...b, outfit: v }))}
                />
                <EquipmentField key={sel.id} value={sel.equipment} names={props.names} disabled={props.disabled} onChange={(v) => update(sel.id, (b) => ({ ...b, equipment: v }))} />
              </>
            )}
            {sel.kind === "text" && (
              <label className="field">
                <span>描く文字(改行すると、その位置で行を分けます)</span>
                <textarea rows={2} value={sel.text ?? ""} disabled={props.disabled} onChange={(e) => update(sel.id, (b) => ({ ...b, text: e.target.value }))} />
              </label>
            )}
            <BiText
              label={sel.kind === "character" ? "していること・ポーズ・表情(日本語)" : sel.kind === "object" ? "何を描くか(日本語)" : "文字の見た目(日本語)"}
              placeholder={sel.kind === "character" ? "例)窓際の席に座って、本を読んでいる。うつむき加減" : sel.kind === "object" ? "例)机の上の湯気の立つマグカップ" : ""}
              rows={3}
              value={sel.action}
              disabled={props.disabled}
              onChange={(t) => update(sel.id, (b) => ({ ...b, action: t }))}
            />
          </div>
        )}
      </div>
    </div>
  );
}
