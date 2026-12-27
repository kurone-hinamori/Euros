import { useState } from "react";
import { APPROVED, markLibrary } from "../lib/commercial";

/** 販売に使えるかの印の説明と、前に作ったシートへの印付け */
export function CommercialSettings() {
  const [busy, setBusy] = useState(false);
  const [text, setText] = useState("");

  const run = async () => {
    setBusy(true);
    setText("調べています…");
    try {
      const r = await markLibrary((done, total) => setText(`調べています… ${done}/${total}人`));
      setText(`${r.characters}人のシート ${r.sheets}枚に印を付けました(販売に使えるもの ${r.ok}枚)。${r.failed.length ? `読めなかったキャラクター:${r.failed.join("、")}` : ""}`);
    } catch (e) {
      setText(`印を付けられませんでした:${e instanceof Error ? e.message : String(e)}`);
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="card">
      <h3>販売に使えるかの印</h3>
      <p className="muted" style={{ marginTop: 0 }}>
        画像を作るたびに、使ったモデルから「販売に使えるか」を判定して記録します。Notos は、使えると印の付いた画像だけを本に使います。画像を作る画面で「販売用に作る」を選ぶと、次のモデルだけで描きます。
      </p>
      <div className="mono small-text">{APPROVED.join(" / ")}</div>
      <p className="muted small-text">
        使ったモデルのライセンスだけを見た目安です。法律の専門家が確かめたものではありません。販売する所の決まりや、絵がほかの作品に似ていないかは、別に確かめてください。
      </p>
      <div className="row" style={{ marginBottom: 0 }}>
        <button disabled={busy} onClick={() => void run()}>
          前に作ったシートに印を付ける
        </button>
        {text && <span className="muted">{text}</span>}
      </div>
    </section>
  );
}
