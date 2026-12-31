import { beforeEach, expect, it, vi } from "vitest";
import type { ArtImage, Artwork } from "../types";
import type { JobEvent } from "./jobs";

// 読み込むときに window を見るモジュールがあるので、PC のアプリのつもりで用意する
vi.hoisted(() => vi.stubGlobal("window", { __TAURI_INTERNALS__: {} }));

const store = vi.hoisted(() => ({ artworks: [] as unknown[] }));
vi.mock("./storage", async (original) => ({
  ...(await original<typeof import("./storage")>()),
  listArtworks: async () => store.artworks,
  saveArtwork: async (a: unknown) => void (store.artworks = [a]),
  saveFile: async () => undefined,
}));
// ComfyUI には送らず、送るはずのワークフローだけを返す
vi.mock("./comfy", async (original) => {
  const real = await original<typeof import("./comfy")>();
  return { ...real, generateImage: async (_s: unknown, m: Parameters<typeof real.comfyWorkflow>[0], r: Parameters<typeof real.comfyWorkflow>[1]) => ({ png: new Uint8Array(), workflow: real.comfyWorkflow(m, r), promptId: "p" }) };
});

beforeEach(() => void (store.artworks = []));

async function draw(patch: Partial<Artwork>): Promise<ArtImage> {
  const { runJob } = await import("./jobs");
  const { newArtwork } = await import("./artwork");
  const { COMMERCIAL_FILES } = await import("./commercial");
  const { ART_SIZE, DEFAULT_SETTINGS } = await import("../types");
  const artwork: Artwork = { ...newArtwork(), scene: { ja: "町", en: "a town", from: "町" }, ...patch };
  store.artworks = [artwork];
  const [width, height] = ART_SIZE[artwork.aspect];
  const events: JobEvent[] = [];
  const settings = { ...DEFAULT_SETTINGS, comfyUrl: "http://comfy.invalid:1", ollamaUrl: "http://ollama.invalid:1" };
  await runJob(settings, { models: { engine: "moss", ...COMMERCIAL_FILES }, commercial: true, items: [], artwork: { artwork, catalog: { characters: {}, outfits: {}, equipment: {}, backgrounds: {} }, count: 1, width, height } }, new AbortController().signal, (e) => events.push(e));
  expect(events.at(-1)).toMatchObject({ t: "end", kind: "done", made: 1 });
  return (store.artworks[0] as Artwork).images[0];
}

it("見開きで描いた画像にだけ、見開きの印とのどの幅を付けて保存する", async () => {
  expect(await draw({ purpose: "frontispiece", aspect: "spread" })).toMatchObject({ width: 2400, height: 1920, spread: true, spreadGutter: 0.08, commercial: { ok: true } });
  for (const patch of [{ purpose: "frontispiece", aspect: "landscape43" }, { purpose: "frontispiece", aspect: "portrait23" }, { purpose: "illustration", aspect: "spread" }, {}] as Partial<Artwork>[]) {
    const image = await draw(patch);
    expect(image).not.toHaveProperty("spread");
    expect(image).not.toHaveProperty("spreadGutter");
  }
});
