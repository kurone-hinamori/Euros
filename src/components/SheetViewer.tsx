import { useState } from "react";
import { ImageZoom } from "./ImageZoom";

/**
 * 画像を枠に収めて表示する(スクロールしない)。
 * 押すと画面いっぱいに大きく表示し、倍率の指定・ドラッグでの移動・ミニマップが使える(Freyja と同じ)
 */
export function SheetViewer({ src, label = "画像" }: { src?: string; label?: string }) {
  const [open, setOpen] = useState(false);
  if (!src) return null;
  return (
    <>
      <div className="viewer" title="クリックで大きく表示">
        <img src={src} alt={label} onClick={() => setOpen(true)} />
      </div>
      {open && <ImageZoom items={[{ url: src, label }]} index={0} onIndex={() => undefined} onClose={() => setOpen(false)} />}
    </>
  );
}
