import type { JobEvent, JobRunner, JobSpec } from "../lib/jobs";
import { appVersion } from "../lib/platform";
import { type ToClient, type ToHost, decode, encode } from "./protocol";

/** つなぎ直すまでの間隔(だんだん長くする) */
const RETRY_MS = [1000, 2000, 4000, 8000];
/** 返事を確かめる間隔と、返事がないときに切れたとみなすまで(眠っていた端末は、切れたことに気づかないことがある) */
const PING_MS = 10_000;
const DEAD_MS = 25_000;

interface Watched {
  spec: JobSpec;
  /** 受け取った知らせの数(次に受け取る番号) */
  have: number;
  /** PC が受け付けた(つなぎ直したときに spec を送り直さない) */
  accepted: boolean;
  onEvent: (e: JobEvent) => void;
}

/**
 * ブラウザーから PC の Euros につなぐ。
 * 作業は PC で進むので、切れている間も止まらない。つなぎ直したら、受け取っていない知らせから受け取る。
 */
class Link {
  private ws: WebSocket | null = null;
  private open = false;
  private tries = 0;
  private retry: number | undefined;
  private heard = 0;
  private jobs = new Map<string, Watched>();
  /** 切れている間に中断した作業(つながったら PC に伝える) */
  private cancels = new Set<string>();
  private version: Promise<string> | null = null;
  private started = false;
  /** PC で設定が変わったときに呼ぶ */
  onSettings: (() => void) | null = null;
  /** PC とつながったか、切れたか */
  onConnection: ((connected: boolean) => void) | null = null;

  start() {
    if (this.started) return;
    this.started = true;
    this.version = appVersion().catch(() => "");
    this.connect();
    window.setInterval(() => this.check(), PING_MS / 2);
    // 端末が目覚めたとき・電波が戻ったときは、すぐにつなぎ直す
    window.addEventListener("online", () => this.reconnect());
    document.addEventListener("visibilitychange", () => document.visibilityState === "visible" && this.check(true));
  }

  private connect() {
    window.clearTimeout(this.retry);
    const ws = new WebSocket(`${location.protocol === "https:" ? "wss" : "ws"}://${location.host}/api/ws`);
    this.ws = ws;
    this.heard = Date.now();
    ws.onopen = () => {
      if (this.ws !== ws) return;
      this.open = true;
      this.tries = 0;
      this.onConnection?.(true);
      this.send({ t: "hello" });
      for (const id of this.cancels) this.send({ t: "cancel", id });
      this.cancels.clear();
      for (const [id, job] of this.jobs) this.send({ t: "start", id, spec: job.accepted ? undefined : job.spec, from: job.have });
    };
    ws.onmessage = (m) => {
      if (this.ws !== ws) return;
      this.heard = Date.now();
      this.receive(decode<ToClient>(String(m.data)));
    };
    ws.onclose = () => {
      if (this.ws !== ws) return;
      this.ws = null;
      this.open = false;
      this.onConnection?.(false);
      this.retry = window.setTimeout(() => this.connect(), RETRY_MS[Math.min(this.tries++, RETRY_MS.length - 1)]);
    };
  }

  private reconnect() {
    const ws = this.ws;
    this.ws = null;
    this.open = false;
    ws?.close();
    this.connect();
  }

  private check(now = false) {
    if (!this.open) {
      if (now) this.connect();
      return;
    }
    if (Date.now() - this.heard > DEAD_MS) return this.reconnect();
    this.send({ t: "ping" });
  }

  private send(msg: ToHost) {
    if (this.open && this.ws?.readyState === WebSocket.OPEN) this.ws.send(encode(msg));
  }

  private receive(msg: ToClient) {
    switch (msg.t) {
      case "hello":
        // PC の Euros が新しくなっていたら、画面も新しくする(作業は PC で続く)
        void this.version?.then((v) => v && msg.version !== v && !this.jobs.size && location.reload());
        return;
      case "settings":
        this.onSettings?.();
        return;
      case "gone": {
        const job = this.jobs.get(msg.id);
        if (!job) return;
        this.jobs.delete(msg.id);
        job.onEvent({ t: "end", kind: "error", message: "PC の Euros が起動し直したため、作業の続きを受け取れませんでした。", made: 0 });
        return;
      }
      case "event": {
        const job = this.jobs.get(msg.id);
        if (!job) return;
        job.accepted = true;
        // 進み具合(番号なし。最新のものだけが届く)
        if (msg.seq < 0) return job.onEvent(msg.ev);
        // 送り直しで届いた、受け取り済みの知らせ
        if (msg.seq < job.have) return;
        if (msg.seq > job.have) {
          // 抜けがあれば、続きから送り直してもらう
          this.send({ t: "start", id: msg.id, from: job.have });
          return;
        }
        job.have++;
        if (msg.ev.t === "end") this.jobs.delete(msg.id);
        job.onEvent(msg.ev);
        return;
      }
    }
  }

  run(spec: JobSpec, onEvent: (e: JobEvent) => void): { cancel: () => void } {
    this.start();
    const id = crypto.randomUUID();
    this.jobs.set(id, { spec, have: 0, accepted: false, onEvent });
    this.send({ t: "start", id, spec, from: 0 });
    return {
      cancel: () => {
        const job = this.jobs.get(id);
        if (!job) return;
        // 切れていたら、つながったときに PC に伝える(画面では、すぐに中断したことにする)
        if (this.open) this.send({ t: "cancel", id });
        else this.cancels.add(id);
        this.jobs.delete(id);
        job.onEvent({ t: "end", kind: "cancelled", made: 0 });
      },
    };
  }
}

export const link = new Link();

/** PC の Euros に作業を頼む(設定は PC のものを使う) */
export const remoteRunner: JobRunner = {
  start: (_settings, spec, onEvent) => link.run(spec, onEvent),
};
