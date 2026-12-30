import type { Box1000 } from "../types";

/** 枠の端に絵がかかっている割合がこれ以上なら、はみ出しとみなす(崩れた絵は 0.54 以上、大きなローブや杖でも 0.24 以下だった) */
export const OVERFLOW = 0.5;
/** 枠の左右の端で見る幅(px)。枠線のすぐ内側は、にじみがあるので見ない */
const EDGE = [4, 10];
/** これより暗ければ絵とみなす(0〜255。モデルが描く薄い線は数えない) */
const INK = 170;

/**
 * 立ち姿が枠からはみ出しているか。枠の左端か右端で、絵が縦のどれくらいにかかっているか(0〜1)の最大を返す。
 * 位置を伝えてもモデルが守らず、体が枠の端で切れたり、隣の立ち姿が入ったりすることがあるので、描いた後に確かめる
 */
export async function sheetOverflow(png: Uint8Array, boxes: Box1000[]): Promise<number> {
  const bmp = await createImageBitmap(new Blob([png as BlobPart], { type: "image/png" }));
  try {
    const canvas = document.createElement("canvas");
    canvas.width = bmp.width;
    canvas.height = bmp.height;
    const ctx = canvas.getContext("2d", { willReadFrequently: true })!;
    ctx.drawImage(bmp, 0, 0);
    const [w, h] = [bmp.width, bmp.height];
    let worst = 0;
    for (const [y0, x0, y1, x1] of boxes) {
      const [top, bottom] = [Math.round((y0 * h) / 1000), Math.round((y1 * h) / 1000)];
      const [left, right] = [Math.round((x0 * w) / 1000), Math.round((x1 * w) / 1000)];
      const width = EDGE[1] - EDGE[0];
      for (const x of [left + EDGE[0], right - EDGE[1]]) {
        const d = ctx.getImageData(x, top, width, bottom - top).data;
        let rows = 0;
        for (let r = 0; r < bottom - top; r++) {
          for (let c = 0; c < width; c++) {
            const i = (r * width + c) * 4;
            if (d[i] * 0.299 + d[i + 1] * 0.587 + d[i + 2] * 0.114 < INK) {
              rows++;
              break;
            }
          }
        }
        worst = Math.max(worst, rows / (bottom - top));
      }
    }
    return worst;
  } finally {
    bmp.close();
  }
}
