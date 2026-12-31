import { beforeAll, describe, expect, it, vi } from "vitest";
import type { Appearance, ArtBox, Artwork, Character, Equipment, Outfit } from "../types";
import { APPEARANCE_KEYS } from "../types";
import type { ArtCatalog } from "./artwork";

// 読み込むときに window を見るモジュールがあるので、PC のアプリのつもりで用意する
vi.hoisted(() => vi.stubGlobal("window", { __TAURI_INTERNALS__: {} }));

let art: typeof import("./artwork");
let engines: typeof import("./comfy/engines").ENGINES;
let artworksWith: typeof import("./equipment").artworksWith;
beforeAll(async () => {
  art = await import("./artwork");
  engines = (await import("./comfy/engines")).ENGINES;
  artworksWith = (await import("./equipment")).artworksWith;
});

const t = (en: string) => ({ ja: en, en, from: en });
const look = (o: Partial<Record<keyof Appearance, string>>): Appearance => Object.fromEntries(APPEARANCE_KEYS.map((k) => [k, { ja: o[k] ?? "", en: o[k] ?? "" }])) as Appearance;
const hero = { id: "c1", profile: { name: "主人公", age: "25", gender: "女性" }, appearance: look({ hair: "short black hair", equipment: "a giant axe" }), sheet: {} } as unknown as Character;
const item = (id: string, name: string, en: string) => ({ id, name, description: { ja: name, en } }) as Equipment;
const catalog = (): ArtCatalog => ({
  characters: { c1: hero },
  outfits: { o1: { id: "o1", name: "鎧", outfit: { ja: "鎧", en: "steel armor" }, accessories: { ja: "", en: "" } } as Outfit },
  equipment: { bat: item("bat", "金属バット", "a silver bat,."), shield: item("shield", "木の盾+1", "a round wooden shield"), blank: item("blank", "白紙", " 。") },
  backgrounds: {},
});
const person = (o: Partial<ArtBox> = {}): ArtBox => ({ id: "b1", kind: "character", bbox: [100, 300, 950, 700], character: { id: "c1", name: "主人公" }, action: t("walking"), ...o });
const work = (...boxes: ArtBox[]): Artwork => ({ ...art.newArtwork(), scene: t("a town"), boxes });
const hold = (...ids: string[]) => ids.map((id) => ({ id, name: `${id}の前の名前` }));

describe("装備品を選んでいない作品", () => {
  it("外見に書いた装備品も、装備品の文も入らない", () => {
    const a = work(person());
    for (const e of Object.values(engines)) expect(art.artworkPrompt(a, catalog(), e).prompt).not.toMatch(/axe|equipment/i);
    expect(art.enhancerInput(a, catalog())).not.toMatch(/axe|equipment|weapon/i);
    expect(art.resolveBoxes(a, catalog())[0]).toMatchObject({ caption: expect.stringMatching(/^An? .*, walking, placed in the center of the image\. Hair: short black hair\.$/), name: "主人公" });
  });
});

describe("装備品を持たせた作品", () => {
  it("説明の末尾の句読点を落とし、いくつでもつなぐ", () => {
    expect(art.heldItems(person({ equipment: hold("bat") }), catalog()).en).toBe("Carrying this equipment: a silver bat.");
    const a = work(person({ equipment: hold("bat", "shield") }));
    for (const e of Object.values(engines)) expect(art.artworkPrompt(a, catalog(), e).prompt).toContain("Carrying this equipment: a silver bat; and a round wooden shield. Hair:");
  });

  it("3つ以上は、最後だけ and でつなぐ", () => {
    const c = catalog();
    c.equipment.pouch = item("pouch", "革袋", "a leather pouch");
    expect(art.heldItems(person({ equipment: hold("bat", "shield", "pouch") }), c).en).toBe("Carrying this equipment: a silver bat; a round wooden shield; and a leather pouch.");
  });

  it("配役には、いまの名前を区切って残す", () => {
    expect(art.resolveBoxes(work(person({ outfit: { id: "o1" }, equipment: hold("bat", "shield") })), catalog())[0].name).toBe("主人公(鎧)・装備「金属バット」「木の盾+1」");
  });

  it("エンハンサーに、装備品と物の枠を枠と同じ説明で渡す", () => {
    const chest: ArtBox = { id: "b2", kind: "object", bbox: [600, 50, 900, 300], action: t("a chest") };
    const text = art.enhancerInput(work(chest, person({ equipment: hold("bat") })), catalog());
    expect(text).toContain("walking, carrying this equipment: a silver bat (in the center of the image).");
    expect(text).toContain("Objects: a chest, placed at the bottom left corner of the image. Keep the equipment and the objects exactly");
    expect(art.enhancerInput(work(person({ equipment: hold("bat") })), catalog())).toMatch(/ Keep the equipment exactly as written here\.$/);
    // 装備品がなければ、物の枠があっても、渡す文はこれまでと同じ
    expect(art.enhancerInput(work(chest, person()), catalog())).toBe(art.enhancerInput(work(person()), catalog()));
  });

  it("複製にも引き継ぎ、元の作品とは別に直せる", () => {
    const a = work(person({ equipment: hold("bat") }));
    const c = art.copyArtwork(a);
    expect(c.boxes).toEqual(a.boxes);
    c.boxes[0].equipment!.pop();
    expect(a.boxes[0].equipment).toHaveLength(1);
  });

  it("選んでいる作品を探せる", () => {
    const a = work(person({ equipment: hold("bat") }));
    expect(artworksWith([a, work(person())], "bat")).toEqual([a]);
  });
});

describe("描く直前の確かめ", () => {
  const block = (a: Artwork, c = catalog()) => art.drawBlock(a, c, art.artworkPrompt(a, c, engines.moss).texts);

  it("問題がなければ描ける", () => expect(block(work(person({ outfit: { id: "o1" }, equipment: hold("bat") })))).toBeNull());

  it("消えた登録と説明のない装備品を、すべて挙げて止める", () => {
    const b = person({ character: { id: "gone" }, outfit: { id: "gone" }, equipment: hold("gone", "blank") });
    const why = block(work(person(), b))!;
    for (const x of ["2番目の枠(人物)", "選んだキャラクター", "選んだ衣装", "「goneの前の名前」が見つかりません", "「白紙」に英語の説明がありません"]) expect(why).toContain(x);
    expect(why).not.toContain("1番目の枠");
  });

  it("装備品の説明の性的な言葉も止め、いまの名前で場所を示す", () => {
    const c = catalog();
    c.characters.c1 = { ...hero, profile: { ...hero.profile, age: "16" } };
    c.equipment.bat = item("bat", "像", "a naked statue");
    expect(block(work(person({ equipment: hold("bat") })), c)).toContain("装備品「像」(naked)");
  });
});

describe("カラー口絵の見開き", () => {
  const spread = (...boxes: ArtBox[]): Artwork => ({ ...work(...boxes), purpose: "frontispiece", aspect: "spread" });

  it("1ページの口絵やほかの用途には、見開きの文を足さない", () => {
    const plain = work(person());
    for (const purpose of [undefined, "frontispiece", "illustration"] as const) {
      const a: Artwork = { ...plain, purpose, aspect: "landscape43" };
      expect(art.isSpread(a)).toBe(false);
      for (const e of Object.values(engines)) expect(art.artworkPrompt(a, catalog(), e).prompt).toBe(art.artworkPrompt({ ...plain, aspect: "landscape43" }, catalog(), e).prompt);
      expect(art.artworkPrompt(a, catalog(), engines.moss).prompt).not.toMatch(/panoramic|off-center/);
      expect(art.enhancerInput(a, catalog())).toBe(art.enhancerInput(plain, catalog()));
      expect(art.artworkNegative(a)).toBe(art.artworkNegative(plain));
    }
    expect(art.newBox("character").bbox).toEqual([250, 300, 1000, 700]);
  });

  it("見開きでは、中央を空けて続いた絵にするように頼む(エンハンサーを通しても残る)", () => {
    const a = spread(person());
    for (const e of Object.values(engines)) for (const enhanced of [undefined, "A rewritten scene."]) expect(art.artworkPrompt(a, catalog(), e, enhanced).prompt).toMatch(/A single panoramic view/);
    expect(art.enhancerInput(a, catalog())).toMatch(/a single panoramic view/);
    expect(art.artworkNegative(a)).toMatch(/dividing line/);
  });

  it("のどは中央の8%(2400 のうち 1104〜1296)で、かかる枠が分かる", () => {
    expect(art.GUTTER.map((x) => (x * 2400) / 1000)).toEqual([1104, 1296]);
    expect(art.onGutter(person({ bbox: [0, 100, 900, 460] }))).toBe(false);
    expect(art.onGutter(person({ bbox: [0, 100, 900, 461] }))).toBe(true);
    expect(art.onGutter(person({ bbox: [0, 539, 900, 900] }))).toBe(true);
    expect(art.onGutter(person({ bbox: [0, 540, 900, 900] }))).toBe(false);
    // のど全体をまたぐ枠
    expect(art.onGutter(person({ bbox: [0, 100, 900, 900] }))).toBe(true);
  });

  it("カラー口絵のほかは見開きとみなさず、読むときに既定の向きに直す", () => {
    const a = spread(person());
    expect(art.isSpread(a)).toBe(true);
    expect(art.fixSpread(a)).toBe(a);
    for (const purpose of ["illustration", undefined] as const) {
      const odd: Artwork = { ...a, purpose };
      expect(art.isSpread(odd)).toBe(false);
      expect(art.fixSpread(odd)).toEqual({ ...odd, aspect: "portrait23" });
    }
    const page: Artwork = { ...a, aspect: "landscape43" };
    expect(art.fixSpread(page)).toBe(page);
  });

  it("複製は見開きを引き継ぎ、画像は引き継がない", () => {
    const image = art.artImage({ seed: 1, engine: "moss", width: 2400, height: 1920, prompt: "", negative: "", cast: [], nsfw: false, spread: true });
    expect(art.copyArtwork({ ...spread(person()), images: [image] })).toMatchObject({ purpose: "frontispiece", aspect: "spread", images: [] });
  });

  it("足す枠は、のどをよけて右と左に置く", () => {
    const first = art.newBox("character", []);
    const second = art.newBox("character", [first]);
    expect(first.bbox[1]).toBeGreaterThan(500);
    expect(second.bbox[3]).toBeLessThan(500);
    for (const b of [first, second, art.newBox("text", []), art.newBox("object", [])]) expect(art.onGutter(b)).toBe(false);
  });

  it("販売用のモデルでは、約2MPで描いて 2400×1920 に拡大し、販売に使える判定のまま", async () => {
    const { comfyWorkflow } = await import("./comfy");
    const { COMMERCIAL_FILES, judgeWorkflow } = await import("./commercial");
    const { ART_SIZE } = await import("../types");
    const [width, height] = ART_SIZE.spread;
    const g = comfyWorkflow({ engine: "moss", ...COMMERCIAL_FILES, upscale: "RealESRGAN_x4plus_anime_6B.safetensors" }, { prompt: "x", width, height, seed: 1, references: [] });
    expect(g.latent.inputs).toMatchObject({ width: 1616, height: 1296 });
    expect(g.scale.inputs).toMatchObject({ width: 2400, height: 1920 });
    expect(judgeWorkflow(g)).toMatchObject({ ok: true, reasons: [] });
  });
});
