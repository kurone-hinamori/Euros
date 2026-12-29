import { useEffect, useRef, useState } from "react";
import { ImageZoom } from "./ImageZoom";

/** 大きく表示したまま ← → で切り替えられる1枚。url がないものは、見るときに load で読む */
export interface ZoomItem {
  key: string;
  label: string;
  url?: string;
  /** 使い終わったら解放する URL を作る */
  load?: () => Promise<string>;
  /** この画像を見たまま閉じたとき(一覧でこの画像を選ぶ) */
  onPick: () => void;
}

/** 並べて見られる画像と、いま表示している画像 */
export interface ZoomGroup {
  items: ZoomItem[];
  active: string;
}

/**
 * 大きく表示しているあいだの切り替え。
 * 切り替えても元の画面の選択は変えず、閉じたときに見ていた画像を選ぶ(元の画面が切り替わって、表示が閉じてしまわないように)
 */
function ZoomLayer(props: { src?: string; label: string; group?: ZoomGroup; onClose: () => void }) {
  const { group } = props;
  /** 開いたときに見ていた画像(後から元の画面の表示が変わっても動かさない) */
  const [opened] = useState({ key: group?.active, src: props.src, label: props.label });
  const [key, setKey] = useState(opened.key);
  /** 見るときに読んだ画像。空文字は読めなかったもの */
  const [loaded, setLoaded] = useState<Record<string, string>>({});
  const made = useRef<string[]>([]);
  const alive = useRef(true);
  /** 続けて押したとき、最後に押した画像だけを出す */
  const turn = useRef(0);

  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
      made.current.forEach((u) => URL.revokeObjectURL(u));
      made.current = [];
    };
  }, []);

  const items = group?.items ?? [];
  const index = items.findIndex((x) => x.key === key);
  // 並びにない画像は、その1枚だけを見せる
  if (index < 0) {
    return <ImageZoom items={[{ url: opened.src ?? "", label: opened.label }]} index={0} onIndex={() => undefined} onClose={props.onClose} />;
  }

  const go = async (i: number) => {
    const next = items[i];
    const mine = ++turn.current;
    // 読み終わるまでは、いまの画像を見せておく
    if (!next.url && next.load && !loaded[next.key]) {
      let url = "";
      try {
        url = await next.load();
      } catch {
        // 読めなかったことは、画像の下に出す
      }
      if (!alive.current) {
        if (url) URL.revokeObjectURL(url);
        return;
      }
      if (url) made.current.push(url);
      setLoaded((m) => ({ ...m, [next.key]: url }));
    }
    if (mine === turn.current) setKey(next.key);
  };

  const close = () => {
    if (key !== opened.key) items[index].onPick();
    props.onClose();
  };

  return (
    <ImageZoom
      items={items.map((x) => ({
        url: x.url ?? loaded[x.key] ?? (x.key === opened.key ? opened.src : undefined) ?? "",
        label: x.label,
        note: loaded[x.key] === "" ? "画像を読み込めませんでした。" : undefined,
      }))}
      index={index}
      onIndex={(i) => void go(i)}
      onClose={close}
    />
  );
}

/**
 * 画像を枠に収めて表示する(スクロールしない)。
 * 押すと画面いっぱいに大きく表示し、倍率の指定・ドラッグでの移動・ミニマップが使える(Freyja と同じ)。
 * group を渡すと、大きく表示したまま前後の画像に切り替えられる
 */
export function SheetViewer({ src, label = "画像", group }: { src?: string; label?: string; group?: ZoomGroup }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      {src && (
        <div className="viewer" title="クリックで大きく表示">
          <img src={src} alt={label} onClick={() => setOpen(true)} />
        </div>
      )}
      {open && <ZoomLayer src={src} label={label} group={group} onClose={() => setOpen(false)} />}
    </>
  );
}

/** 押すと大きく表示する画像(衣装・装備品・背景の見本など) */
export function ZoomImg({ src, alt, group }: { src: string; alt: string; group?: ZoomGroup }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <img src={src} alt={alt} title="クリックで大きく表示" style={{ cursor: "zoom-in" }} onClick={() => setOpen(true)} />
      {open && <ZoomLayer src={src} label={alt} group={group} onClose={() => setOpen(false)} />}
    </>
  );
}
