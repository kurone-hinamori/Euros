import { useEffect, useRef, useState } from "react";
import { listen } from "@tauri-apps/api/event";
import type { Settings } from "../types";
import { DEFAULT_WEB_PORT } from "../types";
import { loadSettings } from "../lib/storage";
import { isWeb } from "../lib/platform";
import { WebHost } from "./host";
import { link } from "./link";

/**
 * Web 版のつなぎ。
 * - PC の画面: 設定でオンにしたら Web サーバーを動かし、ブラウザーから頼まれた作業を行う
 * - ブラウザー: PC の Euros につなぎ、PC で設定が変わったら読み直す
 * status は、PC では Web サーバーの様子("ok"・失敗の理由・空は準備中)、ブラウザーでは PC とつながっていれば "ok"
 */
export function useWeb(settings: Settings, setSettings: (s: Settings) => void, ready: boolean) {
  const [status, setStatus] = useState("");
  const current = useRef(settings);
  current.current = settings;
  const host = useRef<WebHost | null>(null);

  const reload = () => void loadSettings().then(setSettings);

  // ブラウザー
  useEffect(() => {
    if (!isWeb) return;
    link.onSettings = reload;
    link.onConnection = (ok) => setStatus(ok ? "ok" : "");
    link.start();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // PC の画面: ブラウザーで設定を変えたら読み直す
  useEffect(() => {
    if (isWeb) return;
    const off = listen("web-settings", reload);
    return () => void off.then((f) => f());
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const on = !isWeb && ready && !!settings.web;
  const port = settings.webPort ?? DEFAULT_WEB_PORT;
  useEffect(() => {
    if (isWeb || !ready) return;
    if (!on) {
      setStatus("");
      if (host.current) void host.current.stop().catch(() => undefined);
      host.current = null;
      return;
    }
    const h = host.current ?? new WebHost(() => current.current);
    host.current = h;
    setStatus("");
    h.start(port).then(
      () => setStatus("ok"),
      (e: unknown) => setStatus(e instanceof Error ? e.message : String(e)),
    );
  }, [on, port, ready]);

  /** PC で設定を変えたら、ブラウザーにも知らせる */
  const settingsSaved = () => host.current?.settingsChanged();

  return { status, settingsSaved };
}
