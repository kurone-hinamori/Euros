import { useMemo, useSyncExternalStore } from "react";
import type { Commercial, Settings } from "../types";
import { commercialSettings } from "../lib/commercial";

const KEY = "euros.commercial";
const listeners = new Set<() => void>();
let on = (() => {
  try {
    return localStorage.getItem(KEY) === "1";
  } catch {
    return false;
  }
})();

function setOn(v: boolean) {
  on = v;
  try {
    localStorage.setItem(KEY, v ? "1" : "0");
  } catch {
    // 覚えられなくても、この画面では使える
  }
  listeners.forEach((f) => f());
}

const subscribe = (f: () => void) => {
  listeners.add(f);
  return () => void listeners.delete(f);
};

const useOn = () => useSyncExternalStore(subscribe, () => on);

/** 画像を作るときに使う設定。「販売用に作る」なら、確かめたモデルに固定したもの(選択はどの画面でも同じで、次に開いたときも残る)。own があれば、共通の選択ではなくそちらを使う */
export function useDrawSettings(settings: Settings, own?: boolean): Settings {
  const shared = useOn();
  const v = own ?? shared;
  return useMemo(() => (v ? commercialSettings(settings) : settings), [v, settings]);
}

/** 「販売用に作る」のチェック。note は、その画面だけの注意。own があれば、共通の選択ではなくその画面だけの選択にする */
export function CommercialToggle(props: { disabled?: boolean; note?: string; own?: { value: boolean; onChange: (v: boolean) => void } }) {
  const shared = useOn();
  const v = props.own?.value ?? shared;
  return (
    <div style={{ margin: "6px 0" }}>
      <label className="check" title="ライセンスを確かめたモデルだけで描きます。Notos の本などに使う画像は、これを付けて作ってください">
        <input type="checkbox" disabled={props.disabled} checked={v} onChange={(e) => (props.own?.onChange ?? setOn)(e.target.checked)} />
        販売用に作る
      </label>
      {v && <div className="muted small-text">MOSS-Image の通常の版で描きます(ターボより時間がかかります)。参照画像は使いません。{props.note}</div>}
    </div>
  );
}

/** 画像の印と、使えない理由 */
export function CommercialMark(props: { mark?: Commercial }) {
  const m = props.mark;
  const title = "使ったモデルのライセンスだけを見た目安です。法律の専門家が確かめたものではなく、絵がほかの作品に似ていないかなどは見ていません";
  if (!m) return <div className="muted small-text">販売:印がありません(使ったモデルの記録がないので、販売には使えないものとして扱います)</div>;
  return (
    <div className="small-text" title={title}>
      {m.ok ? <strong>✓ 販売に使えます</strong> : <span className="muted">販売には使えません:{m.reasons.join("、")}</span>}
    </div>
  );
}
