import { useCallback, useEffect, useRef, useState } from "react";
import type { ArtImage, Settings } from "../types";
import { type ComfyModels, type GenerateResult, type ImageRequest, detectComfy, progressText } from "./comfy";
import { type JobEvent, type JobRequest, type JobSpec, localRunner } from "./jobs";
import { judgeWorkflow, rememberMark } from "./commercial";
import { isWeb } from "./platform";
import { remoteRunner } from "../web/link";

export type JobResult<M = unknown> = GenerateResult & { models: ComfyModels; meta: M; image?: ArtImage };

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

/** 1枚分の依頼。meta は、できた画像と一緒に onResult に返す(その画像を描いたプロンプトなど) */
export type JobItem<M> = ImageRequest & Pick<JobRequest, "fit"> & { meta?: M };

/** 作業を頼む先。ブラウザーでは、PC の Euros に頼む(ブラウザーを閉じても、PC で続く) */
const runner = isWeb ? remoteRunner : localRunner;

/**
 * 画像を作る処理と、その進み具合・中断。作業そのものは PC の画面が行う(lib/jobs.ts)。
 * ComfyUI と同じ GPU に Ollama のモデルが載ったままだと止まることがあるので、先に Ollama のモデルを外す。
 * ComfyUI と Ollama が別の機械(LAN のサーバーなど)にあるときは、GPU を取り合わないので外さない。
 */
export function useImageJob(settings: Settings) {
  const [state, setState] = useState<JobState>({ kind: "idle" });
  const cancelRef = useRef<(() => void) | null>(null);

  // 画面を離れたら中断する
  useEffect(() => () => cancelRef.current?.(), []);

  /**
   * モデルを確かめてから prepare で依頼を作り、作業を頼む。
   * できた画像はその都度 onResult に渡すので、途中で中断・失敗しても、それまでの画像は残る。できた枚数を返す。
   */
  const runSpec = useCallback(
    async <M>(
      prepare: (models: ComfyModels) => Omit<JobSpec, "models">,
      on: { result?: (r: JobResult<M>, index: number) => void | Promise<void>; enhanced?: (text: string, models: ComfyModels) => void },
    ): Promise<number> => {
      cancelRef.current?.();
      let made = 0;
      const ctrl = new AbortController();
      cancelRef.current = () => ctrl.abort();
      try {
        setState({ kind: "running", text: "ComfyUI のモデルを確認しています" });
        const models = await detectComfy(settings, { signal: ctrl.signal, onProgress: (p) => !ctrl.signal.aborted && setState({ kind: "running", text: progressText(p) }) });
        if (ctrl.signal.aborted) throw new DOMException("中断しました", "AbortError");
        const spec: JobSpec = { models, ...(settings.commercialOnly ? { commercial: true } : {}), ...prepare(models) };
        if (!spec.items.length && !spec.enhance && !spec.artwork && !spec.hair) {
          setState({ kind: "idle" });
          return 0;
        }
        return await new Promise<number>((resolve) => {
          let last: JobResult | null = null;
          // onResult の保存などは、届いた順に1つずつ行う
          let chain: Promise<unknown> = Promise.resolve();
          let ended = false;
          let cancel = () => undefined as void;
          const handle = runner.start(settings, spec, (ev: JobEvent) => {
            if (ended) return;
            switch (ev.t) {
              case "status":
                setState({ kind: "running", text: ev.text });
                return;
              case "enhanced":
                chain = chain.then(() => on.enhanced?.(ev.text, models));
                return;
              case "result": {
                const r: JobResult<M> = { png: ev.png, workflow: ev.workflow, promptId: ev.promptId, models: ev.models, meta: ev.meta as M, image: ev.image };
                rememberMark(r.png, judgeWorkflow(r.workflow));
                made++;
                last = r as JobResult;
                chain = chain.then(() => on.result?.(r, ev.i)).catch(() => undefined);
                return;
              }
              case "end":
                ended = true;
                void chain.then(() => {
                  if (ev.kind === "done") setState(last ? { kind: "done", result: last, made } : { kind: "idle" });
                  else if (ev.kind === "cancelled") setState({ kind: "cancelled", made });
                  else setState({ kind: "error", message: ev.message ?? "失敗しました", made });
                  if (cancelRef.current === cancel) cancelRef.current = null;
                  resolve(made);
                });
                return;
            }
          });
          cancel = () => handle.cancel();
          if (!ended) cancelRef.current = cancel;
        });
      } catch (e) {
        if (ctrl.signal.aborted || (e instanceof DOMException && e.name === "AbortError")) setState({ kind: "cancelled", made });
        else setState({ kind: "error", message: e instanceof Error ? e.message : String(e), made });
        return made;
      }
    },
    [settings],
  );

  /**
   * 何枚かを1枚ずつ順に作る(seed などは build で1枚ごとに決める。作り始める前に、全部の依頼を作る)。
   * build が null を返したら、そこまでにする(同じ seed で何枚作っても同じ画像になる場合など)。
   * enhance を渡すと、描く前に一度だけエンハンサーを通し、その文を onEnhanced に渡す。
   */
  const runMany = useCallback(
    <M = undefined>(
      count: number,
      build: (models: ComfyModels, index: number) => JobItem<M> | null,
      onResult: (r: JobResult<M>, index: number) => void | Promise<void>,
      opts?: { enhance?: (models: ComfyModels) => JobSpec["enhance"] | null; onEnhanced?: (text: string, models: ComfyModels) => void },
    ): Promise<number> =>
      runSpec<M>(
        (models) => {
          const items: JobSpec["items"] = [];
          for (let i = 0; i < count; i++) {
            const item = build(models, i);
            if (!item) break;
            const { meta, fit, ...request } = item;
            items.push({ request, meta, fit });
          }
          return { items, enhance: opts?.enhance?.(models) ?? undefined };
        },
        { result: onResult, enhanced: opts?.onEnhanced },
      ),
    [runSpec],
  );

  /** 1枚だけ作る。依頼の中身がモデルで変わる(参照できるかなど)ときは、関数で受け取る */
  const run = useCallback(
    async (req: ImageRequest | ((models: ComfyModels) => ImageRequest)): Promise<JobResult | null> => {
      let out: JobResult | null = null;
      await runMany(
        1,
        (models) => (typeof req === "function" ? req(models) : req),
        (r) => {
          out = r as JobResult;
        },
      );
      return out;
    },
    [runMany],
  );

  const cancel = useCallback(() => cancelRef.current?.(), []);

  return { state, run, runMany, runSpec, cancel, running: state.kind === "running" };
}
