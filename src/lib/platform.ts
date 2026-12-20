import { invoke as tauriInvoke } from "@tauri-apps/api/core";
import { getVersion } from "@tauri-apps/api/app";
import { ask as tauriAsk } from "@tauri-apps/plugin-dialog";
import { fetch as tauriFetch } from "@tauri-apps/plugin-http";

/** PC のアプリではなく、外出先のブラウザーで開いている */
export const isWeb = !("__TAURI_INTERNALS__" in window);

const failed = async (res: Response, what: string) =>
  new Error((await res.text().catch(() => "")) || `PC の Euros で${what}できませんでした(${res.status})`);

/** PC の Euros の処理を呼ぶ。ブラウザーからは、PC の Euros に頼む */
export async function call<T>(cmd: string, args?: Record<string, unknown>): Promise<T> {
  if (!isWeb) return tauriInvoke<T>(cmd, args);
  const res = await fetch(`/api/invoke/${cmd}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(args ?? {}) });
  if (!res.ok) throw await failed(res, "読み書き");
  return (await res.json()) as T;
}

const fileQuery = (id: string, file: string, kind: string) => new URLSearchParams({ kind, id, file }).toString();

/** ライブラリに画像を保存する */
export async function writeLibraryFile(id: string, file: string, bytes: Uint8Array, kind: string): Promise<void> {
  if (!isWeb) return tauriInvoke<void>("save_file", bytes, { headers: { id, file, kind } });
  const res = await fetch(`/api/file?${fileQuery(id, file, kind)}`, { method: "PUT", body: bytes as BlobPart });
  if (!res.ok) throw await failed(res, "画像を保存");
}

/** ライブラリの画像を読む */
export async function readLibraryFile(id: string, file: string, kind: string): Promise<Uint8Array> {
  if (!isWeb) return new Uint8Array(await tauriInvoke<ArrayBuffer>("load_file", { id, file, kind }));
  const res = await fetch(`/api/file?${fileQuery(id, file, kind)}`);
  if (!res.ok) throw await failed(res, "画像を読み込み");
  return new Uint8Array(await res.arrayBuffer());
}

/**
 * ComfyUI・Ollama とやり取りする。ブラウザーからは PC の Euros に中継してもらう
 * (接続の確認・モデルの一覧・英語への書き直しだけ。画像の生成は PC の画面が行う)
 */
export const httpFetch: typeof fetch = isWeb
  ? async (input, init) => {
      const headers = new Headers(init?.headers);
      headers.delete("origin");
      headers.set("x-euros-url", String(input));
      return fetch("/api/proxy", { method: init?.method ?? "GET", body: init?.body, signal: init?.signal, headers });
    }
  : (tauriFetch as typeof fetch);

/** はい・いいえで確かめる */
export async function ask(text: string, opts?: Parameters<typeof tauriAsk>[1]): Promise<boolean> {
  if (!isWeb) return tauriAsk(text, opts);
  return window.confirm(text);
}

/** アプリのバージョン */
export async function appVersion(): Promise<string> {
  if (!isWeb) return getVersion();
  const res = await fetch("/api/info");
  if (!res.ok) throw await failed(res, "バージョンを確認");
  return ((await res.json()) as { version: string }).version;
}

/** この端末にダウンロードする(ブラウザーで、書き出しの代わりに使う) */
export function download(name: string, bytes: Uint8Array, type = "application/octet-stream") {
  const url = URL.createObjectURL(new Blob([bytes as BlobPart], { type }));
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  a.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 60_000);
}
