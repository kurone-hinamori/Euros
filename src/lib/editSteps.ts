import type { AppearanceKey, ReferenceImage } from "../types";

/** 編集の画面で反映した修正指示のうち、参照画像と指示文を選ぶのに使う所 */
export interface EditStep {
  summaryEn: string;
  after: Partial<Record<AppearanceKey, unknown>>;
  /** 着替え、装備品の持ち替え、装備品の追加。ふつうの修正指示なら省略 */
  kind?: "wear" | "equip_replace" | "equip_add";
  /** この指示で足した参照画像 */
  refId?: string;
}

const lastIndex = (steps: EditStep[], kind: EditStep["kind"]) => steps.map((s) => s.kind).lastIndexOf(kind);

/**
 * あとの着替えや持ち替えで要らなくなった見本の画像の id。
 * 前の衣装の見本を残すと、何着もの衣装が混ざって絵が崩れ、GPU のメモリも足りなくなる
 */
export function supersededRefs(steps: EditStep[]): Set<string> {
  const wear = lastIndex(steps, "wear");
  const replace = lastIndex(steps, "equip_replace");
  const old = steps.filter((s, i) => (s.kind === "wear" && i < wear) || ((s.kind === "equip_replace" || s.kind === "equip_add") && i < replace));
  return new Set(old.flatMap((s) => (s.refId ? [s.refId] : [])));
}

/** 描き直しに伝える指示文。変えた項目がどれも、あとの着替えや持ち替えで上書きされた指示は除く */
export function liveSummaries(steps: EditStep[]): string[] {
  return steps
    .filter((s, i) => {
      const keys = Object.keys(s.after);
      const later = steps.slice(i + 1).filter((x) => x.kind === "wear" || x.kind === "equip_replace");
      return !keys.length || !keys.every((k) => later.some((x) => k in x.after));
    })
    .map((s) => s.summaryEn)
    .filter(Boolean);
}

/** 着替えや装備品で自動で足した見本(ユーザーが自分で足した画像と区別する) */
const isSample = (r: Pick<ReferenceImage, "label" | "use">) => r.use === "outfit" && r.label.startsWith("衣装:");

/**
 * 登録済みの参照画像のうち、描き直しに使うもの。
 * 着替えるときは前の衣装の画像を、持ち替えるときは前の装備品の画像を使わない。
 * 着替えないときも、着替えの見本は最後に着たものだけにする
 */
export function usableSavedRefs<T extends Pick<ReferenceImage, "id" | "label" | "use">>(refs: T[], steps: EditStep[]): T[] {
  const wear = lastIndex(steps, "wear") >= 0;
  const replace = lastIndex(steps, "equip_replace") >= 0;
  const lastSample = refs.filter(isSample).at(-1)?.id;
  return refs.filter((r) => {
    if (r.use === "outfit") return !wear && (!isSample(r) || r.id === lastSample);
    if (r.use === "equipment") return !replace;
    return true;
  });
}
