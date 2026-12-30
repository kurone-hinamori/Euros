import type { BodyShape, Box1000, SheetOptions } from "../types";
import type { ImageRequest } from "./comfy";
import { FRAME_TITLE_H, SHEET_SIZE, sheetFrame } from "./sheet";

const LINE = "#9aa0a6";
const FONT = '"Yu Gothic UI", "Yu Gothic", "Hiragino Sans", Meiryo, "Noto Sans JP", sans-serif';

/** 幅に収まるまで文字を小さくして書く(縦は中央) */
function fitText(ctx: CanvasRenderingContext2D, text: string, x: number, y: number, width: number, size: number) {
  let px = size;
  do ctx.font = `600 ${px}px ${FONT}`;
  while (ctx.measureText(text).width > width && --px > 12);
  ctx.fillText(text, x, y, width);
}

/** 表の内容を書く。長くて文字が小さくなるときは、2行に分ける(読みがあれば、その前で) */
function cellText(ctx: CanvasRenderingContext2D, text: string, x: number, y: number, width: number, size: number) {
  ctx.font = `600 ${Math.round(size * 0.7)}px ${FONT}`;
  if (ctx.measureText(text).width <= width) return fitText(ctx, text, x, y, width, size);
  const at = text.indexOf("（");
  const cut = at > 0 ? at : Math.ceil(text.length / 2);
  fitText(ctx, text.slice(0, cut), x, y - size * 0.42, width, Math.round(size * 0.72));
  fitText(ctx, text.slice(cut), x, y + size * 0.42, width, Math.round(size * 0.72));
}

/**
 * シートの下絵(区切り線・プロフィールの表・空白)を PNG で作り、その上に描かせる依頼にする。
 * fit は立ち姿の枠で、描いた後にはみ出しを確かめるのに使う。
 * 表情がないシートは、下絵の上に描くと立ち姿の足元が切れたので、下絵を使わない(undefined)
 */
export async function sheetFrameRequest(sheet: SheetOptions, text: string[], body?: BodyShape): Promise<(NonNullable<ImageRequest["redraw"]> & { fit: Box1000[] }) | undefined> {
  if (!sheet.expressions.some((e) => e.en.trim())) return undefined;
  const f = sheetFrame(sheet, text, body);
  const [w, h] = SHEET_SIZE;
  const X = (v: number) => Math.round((v * w) / 1000);
  const Y = (v: number) => Math.round((v * h) / 1000);
  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext("2d")!;
  ctx.fillStyle = "#fff";
  ctx.fillRect(0, 0, w, h);
  ctx.strokeStyle = LINE;
  ctx.textBaseline = "middle";
  ctx.lineWidth = 3;
  ctx.strokeRect(X(4), Y(4), X(996) - X(4), Y(996) - Y(4));
  for (const [x0, y0, x1, y1] of f.lines) {
    ctx.beginPath();
    ctx.moveTo(X(x0), Y(y0));
    ctx.lineTo(X(x1), Y(y1));
    ctx.stroke();
  }
  ctx.lineWidth = 2;
  ctx.textAlign = "center";
  for (const { box, title } of [...f.cells, ...f.blanks.map((box) => ({ box, title: "" }))]) {
    const [x, y, cw, ch] = [X(box[1]), Y(box[0]), X(box[3]) - X(box[1]), Y(box[2]) - Y(box[0])];
    const th = Y(box[0] + FRAME_TITLE_H) - y;
    ctx.fillStyle = "#eef1f4";
    ctx.fillRect(x, y, cw, th);
    ctx.strokeRect(x, y, cw, th);
    ctx.strokeRect(x, y, cw, ch);
    ctx.fillStyle = "#111";
    fitText(ctx, title, x + cw / 2, y + th / 2 + 1, cw - 16, 26);
  }

  const [y0, x0, y1, x1] = f.table.box;
  const rowH = Math.min(72, Math.floor((Y(y1) - Y(y0)) / Math.max(1, f.table.rows.length)));
  const labelW = Math.round((X(x1) - X(x0)) * 0.24);
  const pad = 18;
  f.table.rows.forEach(([label, value], i) => {
    const top = Y(y0) + i * rowH;
    ctx.fillStyle = "#eef1f4";
    ctx.fillRect(X(x0), top, labelW, rowH);
    ctx.strokeRect(X(x0), top, labelW, rowH);
    ctx.strokeRect(X(x0) + labelW, top, X(x1) - X(x0) - labelW, rowH);
    ctx.fillStyle = "#111";
    ctx.textAlign = "left";
    const size = Math.round(rowH * 0.52);
    fitText(ctx, label, X(x0) + pad, top + rowH / 2, labelW - pad * 2, size);
    cellText(ctx, value, X(x0) + labelW + pad, top + rowH / 2, X(x1) - X(x0) - labelW - pad * 2, size);
  });
  const blob = await new Promise<Blob | null>((ok) => canvas.toBlob(ok, "image/png"));
  if (!blob) throw new Error("シートの下絵を作れませんでした");
  const bytes = new Uint8Array(await blob.arrayBuffer());
  // ComfyUI では同じ名前が上書きされるので、中身で名前を変える(同時に作るほかのシートの下絵と混ざらない)
  let hash = 0x811c9dc5;
  for (const b of bytes) hash = Math.imul(hash ^ b, 0x01000193) >>> 0;
  return { name: `frame-${hash.toString(16)}-${bytes.length}.png`, bytes, boxes: f.boxes, sharp: true, fit: f.boxes.slice(1, 4) };
}
