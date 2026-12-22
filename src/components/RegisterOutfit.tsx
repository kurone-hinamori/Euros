import { useEffect, useState } from "react";
import type { Box1000, Character, Revision, Settings } from "../types";
import { OUTFIT_KEYS, createOutfit, cropImage, outfitNameOf } from "../lib/outfits";
import { translateFields } from "../lib/prompts";
import { sheetRegions } from "../lib/sheet";
import { loadFile } from "../lib/storage";

const message = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** 見本の画像にする、シートの区画。構成 2 のシートには衣装だけの絵がないので、正面の立ち姿から切り出す */
function cropsOf(layout: Revision["layout"]): { key: string; label: string; box?: Box1000 }[] {
  const region = (label: string) => sheetRegions(layout).find((r) => r.label === label)!.box;
  return [
    ...(layout === 2 ? [] : [{ key: "detail", label: "衣装・小物の区画(人が着ていない絵)", box: region("衣装・小物") }]),
    { key: "front", label: "正面の立ち姿", box: region("正面") },
    { key: "none", label: "画像なし(説明だけ)" },
  ];
}

/** キャラクターのシートから、衣装を登録する */
export function RegisterOutfit(props: { ch: Character; rev: Revision; settings: Settings; onDone: (name: string) => void; onClose: () => void }) {
  const { ch, rev } = props;
  const [name, setName] = useState(outfitNameOf(ch));
  const crops = cropsOf(rev.layout);
  const [crop, setCrop] = useState(crops[0].key);
  const [png, setPng] = useState<Uint8Array | null>(null);
  const [url, setUrl] = useState<string>();
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  /** NSFW はキャラクターのものを引き継ぐ(衣装の説明を訳すときや、見本の画像の否定に使う) */
  const [nsfw, setNsfw] = useState(!!ch.nsfw);
  const box = crops.find((c) => c.key === crop)?.box;
  const a = rev.appearance;

  // 選んだ区画を切り出して見せる
  useEffect(() => {
    setPng(null);
    setUrl(undefined);
    if (!box || !rev.image) return;
    let alive = true;
    let made: string | undefined;
    loadFile(ch.id, rev.image)
      .then((bytes) => cropImage(bytes, box))
      .then((out) => {
        if (!alive) return;
        made = URL.createObjectURL(new Blob([out as BlobPart], { type: "image/png" }));
        setPng(out);
        setUrl(made);
      })
      .catch((e) => alive && setError(`シートを読めませんでした:${message(e)}`));
    return () => {
      alive = false;
      if (made) URL.revokeObjectURL(made);
    };
  }, [ch.id, rev.image, box]);

  const save = async () => {
    setSaving(true);
    setError("");
    try {
      let outfit = a.outfit;
      let accessories = a.accessories;
      // NSFW を切り替えたなら、衣装と小物の説明を新しい決まりで訳し直す(作品と同じ: 訳す決まりが変わったら訳し直す)。
      // 日本語のない項目は渡さない(toggleNsfw と同じ絞り方。空欄を LLM が補って訳すのを防ぐ)
      const keys = OUTFIT_KEYS.filter((k) => a[k].ja.trim());
      if (nsfw !== !!ch.nsfw && keys.length) {
        const en = await translateFields(props.settings, a, keys, undefined, nsfw);
        outfit = { ...outfit, en: en.outfit ?? outfit.en };
        accessories = { ...accessories, en: en.accessories ?? accessories.en };
      }
      const o = await createOutfit({
        name,
        outfit,
        accessories,
        image: png ? { bytes: png, ext: "png" } : undefined,
        source: { characterId: ch.id, revisionId: rev.id },
        nsfw,
      });
      props.onDone(o.name);
    } catch (e) {
      setError(`登録できませんでした:${message(e)}`);
      setSaving(false);
    }
  };

  return (
    <section className="card">
      <h3>衣装を登録</h3>
      <p className="muted small-text" style={{ marginTop: 0 }}>
        この版の衣装と小物の説明と、シートの一部を見本の画像にして登録します。ほかのキャラクターを作るときや編集するときに着せられます。
      </p>
      <div className="outfit-edit">
        <div className="outfit-image">{url ? <img src={url} alt="見本" /> : <div className="noimage">{box ? "切り出しています…" : "画像なし"}</div>}</div>
        <div style={{ flex: 1, minWidth: 0 }}>
          <label className="field">
            <span>名前</span>
            <input disabled={saving} value={name} onChange={(e) => setName(e.target.value)} />
          </label>
          <label className="check">
            <input type="checkbox" disabled={saving} checked={nsfw} onChange={(e) => setNsfw(e.target.checked)} />
            NSFW
          </label>
          <p className="muted small-text" style={{ marginTop: 0 }}>
            キャラクターの NSFW を引き継いでいます。切り替えて登録すると、衣装と小物の説明を新しい決まりで訳し直します。見本の画像を作り直すときの否定のプロンプトにも使います。
          </p>
          <div className="field">
            <span>見本の画像</span>
            {crops.map((c) => (
              <label key={c.key} className="check">
                <input type="radio" name="crop" disabled={saving} checked={crop === c.key} onChange={() => setCrop(c.key)} />
                {c.label}
              </label>
            ))}
          </div>
          <table className="kv">
            <tbody>
              <tr>
                <th>衣装</th>
                <td>{a.outfit.ja || <span className="muted">(なし)</span>}</td>
              </tr>
              <tr>
                <th>小物</th>
                <td>{a.accessories.ja || <span className="muted">(なし)</span>}</td>
              </tr>
            </tbody>
          </table>
          <p className="muted small-text">説明は、登録したあと左の「衣装」の画面で直せます。</p>
        </div>
      </div>
      <div className="row" style={{ marginBottom: 0 }}>
        <button className="primary" disabled={saving || (!!box && !png)} onClick={() => void save()}>
          {saving ? "登録しています…" : "登録する"}
        </button>
        <button disabled={saving} onClick={props.onClose}>
          やめる
        </button>
      </div>
      {error && <p className="error">{error}</p>}
    </section>
  );
}
