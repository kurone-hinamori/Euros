import type { JobEvent, JobSpec } from "../lib/jobs";

/**
 * 外出先のブラウザーと、PC の Euros の画面とのやり取り(WebSocket。PC の Euros の Web サーバーが受け渡す)。
 * 画像の生成は PC の画面が行い、ブラウザーは頼むことと、進み具合・結果を受け取ることだけをする。
 * 通信が切れても、つなぎ直したときに続きから受け取る。
 */
export type ToHost =
  | { t: "hello" }
  | { t: "ping" }
  /** 作業を頼む。同じ id をもう一度送ったら、from 番目からの知らせを送り直してもらう(spec は初めて頼むときだけ) */
  | { t: "start"; id: string; spec?: JobSpec; from: number }
  | { t: "cancel"; id: string };

export type ToClient =
  | { t: "hello"; version: string }
  | { t: "pong" }
  /** seq は作業ごとの知らせの番号(0から)。進み具合の知らせは -1(最新のものだけが届けばよい) */
  | { t: "event"; id: string; seq: number; ev: JobEvent }
  /** PC の Euros が起動し直したなどで、その作業がもうない */
  | { t: "gone"; id: string }
  /** PC で設定が変わった */
  | { t: "settings" };

// ---------------------------------------------------------------- 画像を含む JSON

const CHUNK = 0x8000;

function toBase64(bytes: Uint8Array): string {
  let s = "";
  for (let i = 0; i < bytes.length; i += CHUNK) s += String.fromCharCode(...bytes.subarray(i, i + CHUNK));
  return btoa(s);
}

function fromBase64(text: string): Uint8Array {
  const s = atob(text);
  const out = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i);
  return out;
}

/** Uint8Array(画像)を base64 にして JSON にする */
export const encode = (value: unknown): string => JSON.stringify(value, (_k, v: unknown) => (v instanceof Uint8Array ? { $b64: toBase64(v) } : v));

export const decode = <T>(text: string): T =>
  JSON.parse(text, (_k, v: unknown) => {
    if (v && typeof v === "object" && !Array.isArray(v)) {
      const o = v as Record<string, unknown>;
      if (typeof o.$b64 === "string" && Object.keys(o).length === 1) return fromBase64(o.$b64);
    }
    return v;
  }) as T;
