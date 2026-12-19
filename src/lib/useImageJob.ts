import { useCallback, useEffect, useRef, useState } from "react";
import type { Settings } from "../types";
import { type ComfyModels, type GenerateResult, type ImageRequest, type Progress, detectComfy, generateImage, progressText } from "./comfy";
import { sameMachine, unloadModel } from "./ollama";

export type JobResult = GenerateResult & { models: ComfyModels };

/** made は、中断・失敗するまでにできた枚数 */
export type JobState =
  | { kind: "idle" }
  | { kind: "running"; text: string }
  | { kind: "done"; result: JobResult; made: number }
  | { kind: "cancelled"; made: number }
  | { kind: "error"; message: string; made: number };

/** 一度に作る枚数の選択肢と既定値 */
export const MAX_COUNT = 10;
export const DEFAULT_COUNT = 4;

/** 中断・失敗したときに、それまでにできた枚数を添える */
export const madeText = (made: number) => (made > 0 ? `(${made}枚はできています)` : "");

/**
 * 画像を作る処理と、その進み具合・中断。
 * ComfyUI と同じ GPU に Ollama のモデルが載ったままだと止まることがあるので、先に Ollama のモデルを外す。
 * ComfyUI と Ollama が別の機械(LAN のサーバーなど)にあるときは、GPU を取り合わないので外さない。
 */
export function useImageJob(settings: Settings) {
  const [state, setState] = useState<JobState>({ kind: "idle" });
  const abort = useRef<AbortController | null>(null);

  // 画面を離れたら中断する
  useEffect(() => () => abort.current?.abort(), []);

  /**
   * 何枚かを1枚ずつ順に作る(seed などは build で1枚ごとに決める)。
   * できた画像はその都度 onResult に渡すので、途中で中断・失敗しても、それまでの画像は残る。
   * build が null を返したら、そこで終える(同じ seed で何枚作っても同じ画像になる場合など)。
   * できた枚数を返す。
   */
  const runMany = useCallback(
    async (
      count: number,
      build: (models: ComfyModels, index: number) => ImageRequest | null,
      onResult: (r: JobResult, index: number) => void,
      /** 描く前に一度だけする作業(エンハンサーなど)。status で進み具合を見せる */
      before?: (models: ComfyModels, signal: AbortSignal, status: (text: string) => void, progress: (p: Progress) => void) => Promise<void>,
    ): Promise<number> => {
      abort.current?.abort();
      const ctrl = new AbortController();
      abort.current = ctrl;
      let made = 0;
      try {
        setState({ kind: "running", text: "ComfyUI のモデルを確認しています" });
        const models = await detectComfy(settings);
        if (sameMachine(settings.comfyUrl, settings.ollamaUrl)) {
          setState({ kind: "running", text: "Ollama のモデルを GPU から外しています" });
          await unloadModel(settings);
        }
        if (before)
          await before(
            models,
            ctrl.signal,
            (text) => !ctrl.signal.aborted && setState({ kind: "running", text }),
            (p) => !ctrl.signal.aborted && setState({ kind: "running", text: `エンハンサー:${progressText(p)}` }),
          );
        let last: JobResult | null = null;
        for (let i = 0; i < count; i++) {
          if (ctrl.signal.aborted) throw new DOMException("中断しました", "AbortError");
          const request = build(models, i);
          if (!request) break;
          const prefix = count > 1 ? `${i + 1}/${count}枚目:` : "";
          const generated = await generateImage(settings, models, request, ctrl.signal, (p) => {
            if (!ctrl.signal.aborted) setState({ kind: "running", text: prefix + progressText(p) });
          });
          last = { ...generated, models };
          made++;
          onResult(last, i);
        }
        if (last) setState({ kind: "done", result: last, made });
        else setState({ kind: "idle" });
        return made;
      } catch (e) {
        if (ctrl.signal.aborted || (e instanceof DOMException && e.name === "AbortError")) setState({ kind: "cancelled", made });
        else setState({ kind: "error", message: e instanceof Error ? e.message : String(e), made });
        return made;
      } finally {
        if (abort.current === ctrl) abort.current = null;
      }
    },
    [settings],
  );

  /** 1枚だけ作る。依頼の中身がモデルで変わる(参照できるかなど)ときは、関数で受け取る */
  const run = useCallback(
    async (req: ImageRequest | ((models: ComfyModels) => ImageRequest)): Promise<JobResult | null> => {
      let out: JobResult | null = null;
      await runMany(
        1,
        (models) => (typeof req === "function" ? req(models) : req),
        (r) => (out = r),
      );
      return out;
    },
    [runMany],
  );

  const cancel = useCallback(() => abort.current?.abort(), []);

  return { state, run, runMany, cancel, running: state.kind === "running" };
}
