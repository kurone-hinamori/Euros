import { useEffect, useRef, useState } from "react";
import type { Appearance, AppearanceKey, Settings } from "../types";
import { APPEARANCE_LABEL } from "../types";
import type { EnSource } from "./AppearanceEditor";
import {
  type Addition,
  type ImageSubject,
  appendDetail,
  findMissingDetails,
} from "../lib/prompts";

const message = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** モデルに見せる画像の長い辺。これより大きい画像は縮める(送る量を減らし、読む時間を短くする) */
const MAX_SIDE = 1536;

/** 画面に出している画像を、モデルに見せる JPEG(base64)にする */
async function visionImage(url: string): Promise<string> {
  const blob = await (await fetch(url)).blob();
  const bmp = await createImageBitmap(blob);
  const scale = Math.min(1, MAX_SIDE / Math.max(bmp.width, bmp.height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(bmp.width * scale);
  canvas.height = Math.round(bmp.height * scale);
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("画像を読み込めませんでした");
  // 透明な所(衣装の見本など)は白にする
  ctx.fillStyle = "#fff";
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.drawImage(bmp, 0, 0, canvas.width, canvas.height);
  bmp.close();
  return canvas.toDataURL("image/jpeg", 0.92).replace(/^data:[^,]*,/, "");
}

/** 足す語句を、項目ごとにまとめて外見に足す。もう書いてある語句は足さない(同じものを2回足さない) */
export function applyAdditions(a: Appearance, adds: Addition[]): Appearance {
  const next = { ...a };
  for (const add of adds) {
    if (next[add.key].en.toLowerCase().includes(add.en.toLowerCase())) continue;
    next[add.key] = appendDetail(next[add.key], add);
  }
  return next;
}

/**
 * 編集中の外見に足す。英語が日本語と合っていた項目は、足したあとも合っているとみなす
 * (日本語を直して英語がまだ古い項目は、古いままにして訳し直してもらう)
 */
export function addToDraft(
  a: Appearance,
  from: EnSource,
  adds: Addition[],
): { appearance: Appearance; from: EnSource } {
  const next = applyAdditions(a, adds);
  const f = { ...from };
  for (const add of adds)
    if ((from[add.key] ?? "") === a[add.key].ja) f[add.key] = next[add.key].ja;
  return { appearance: next, from: f };
}

/**
 * 「画像から説明を補う」。画像を Ollama に見せて、いまの説明に足りないデザインを挙げてもらい、選んだものを説明に足す。
 * 気に入った画像が出たときに使うと、あとで説明だけから描く作品でも、その画像に近いものが出やすくなる
 */
export function ImageSuggest(props: {
  settings: Settings;
  /** 読ませる画像(表示中の画像の URL)。ないときはボタンを押せない */
  imageUrl: string | undefined;
  subject: ImageSubject;
  appearance: Appearance;
  keys: readonly AppearanceKey[];
  disabled?: boolean;
  /** 選んだ語句を足す */
  onApply: (adds: Addition[]) => void | Promise<void>;
  /** 読んでいる間(ほかの操作を止めたいとき) */
  onBusy?: (busy: boolean) => void;
  small?: boolean;
  /** 見る所を決めておく(外見の項目ごとのボタンなど)。決めたときは、見る所の欄を出さない */
  focus?: string;
  /** ボタンの文字 */
  label?: string;
  /** NSFW が ON なら、性的な表現はそのままで補う(訳すときと同じ決まり) */
  nsfw?: boolean;
}) {
  const [busy, setBusy] = useState(false);
  const [found, setFound] = useState<Addition[] | null>(null);
  const [checked, setChecked] = useState<boolean[]>([]);
  const [error, setError] = useState("");
  /** 見る所。画像を変えても残す(同じ所をほかの候補でも見られるように) */
  const [typed, setFocus] = useState("");
  const focus = props.focus ?? typed;
  /** いま出している一覧を、どこを見て挙げたか */
  const [foundFocus, setFoundFocus] = useState("");
  const ctrl = useRef<AbortController | null>(null);

  useEffect(() => () => ctrl.current?.abort(), []);
  // 画像を変えたら、前の画像から挙げたものは捨てる
  useEffect(() => {
    ctrl.current?.abort();
    setFound(null);
    setError("");
  }, [props.imageUrl]);

  const setRunning = (v: boolean) => {
    setBusy(v);
    props.onBusy?.(v);
  };

  const run = async () => {
    if (!props.imageUrl) return;
    const c = new AbortController();
    ctrl.current = c;
    setError("");
    setFound(null);
    setRunning(true);
    try {
      const image = await visionImage(props.imageUrl);
      const adds = await findMissingDetails(
        props.settings,
        {
          image,
          subject: props.subject,
          appearance: props.appearance,
          keys: props.keys,
          focus,
          nsfw: props.nsfw,
        },
        c.signal,
      );
      if (c.signal.aborted) return;
      setFoundFocus(focus.trim());
      setFound(adds);
      setChecked(adds.map(() => true));
    } catch (e) {
      if (!c.signal.aborted) setError(`画像を読めませんでした:${message(e)}`);
    } finally {
      if (ctrl.current === c) ctrl.current = null;
      setRunning(false);
    }
  };

  const apply = async () => {
    const adds = (found ?? []).filter((_, i) => checked[i]);
    if (adds.length) await props.onApply(adds);
    setFound(null);
  };

  const cls = props.small ? "small" : "";
  return (
    <div className="image-suggest">
      <div className="row" style={{ margin: 0 }}>
        {busy ? (
          <>
            <button className={cls} onClick={() => ctrl.current?.abort()}>
              中断
            </button>
            <span className="muted small-text">
              画像を読んで、説明に足りない所を探しています…
            </span>
          </>
        ) : (
          <button
            className={cls}
            disabled={props.disabled || !props.imageUrl}
            onClick={() => void run()}
            title="表示している画像を Ollama のモデルに見せて、いまの説明に書かれていないデザインを挙げてもらいます。選んだものを説明に足すと、作品などで説明から描いたときに、この画像に近いものが出やすくなります"
          >
            {props.label ?? "画像から説明を補う"}
          </button>
        )}
        {props.focus === undefined && (
        <input
          className="suggest-focus"
          disabled={busy || props.disabled}
          placeholder="見る所(例:袖、襟)。空なら全体"
          title="ここに書いた所だけを細かく読んで、足りない説明を挙げます。候補の画像を選び直しても残るので、画像ごとに見る所を変えて、良い所だけを集められます"
          value={typed}
          onChange={(e) => setFocus(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.nativeEvent.isComposing && !busy && !props.disabled && props.imageUrl) void run();
          }}
        />
        )}
      </div>
      {error && <p className="error">{error}</p>}
      {found && (
        <div className="suggest-list">
          {found.length === 0 ? (
            <p className="muted small-text" style={{ margin: 0 }}>
              {foundFocus ? `「${foundFocus}」について、` : ""}説明に足りない所は見つかりませんでした。
            </p>
          ) : (
            <>
              <p className="muted small-text" style={{ margin: "0 0 6px" }}>
                {foundFocus ? `「${foundFocus}」について、` : ""}画像にあって説明にないもの。足すものを選んでください。
              </p>
              {found.map((a, i) => (
                <label key={i} className="suggest-item">
                  <input
                    type="checkbox"
                    checked={!!checked[i]}
                    onChange={(e) =>
                      setChecked(
                        checked.map((v, j) => (j === i ? e.target.checked : v)),
                      )
                    }
                  />
                  <span className="tag">{APPEARANCE_LABEL[a.key]}</span>
                  <span>
                    {a.ja}
                    <span className="en-text">{a.en}</span>
                  </span>
                </label>
              ))}
            </>
          )}
          <div className="row" style={{ margin: "8px 0 0" }}>
            {found.length > 0 && (
              <button
                className={`${cls} primary`}
                disabled={!checked.some(Boolean)}
                onClick={() => void apply()}
              >
                選んだものを説明に足す
              </button>
            )}
            <button className={cls} onClick={() => setFound(null)}>
              {found.length ? "やめる" : "閉じる"}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
