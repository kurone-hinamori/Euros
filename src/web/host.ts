import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { getVersion } from "@tauri-apps/api/app";
import type { Settings } from "../types";
import { type JobEvent, type JobSpec, runJob } from "../lib/jobs";
import { type ToClient, type ToHost, decode, encode } from "./protocol";

/** 終わった作業を、つなぎ直したブラウザーのために残しておく時間 */
const KEEP_MS = 30 * 60_000;

interface HostedJob {
  /** 進み具合の知らせ以外(番号を付けて残す) */
  events: JobEvent[];
  /** 最新の進み具合(残さず、つなぎ直したときは最新のものだけを送る) */
  status: JobEvent | null;
  /** 知らせを送るブラウザー(つなぎ直すと替わる) */
  client: number | null;
  ctrl: AbortController;
  endedAt: number | null;
}

/**
 * PC の画面で、外出先のブラウザーから頼まれた作業を行う(Web 版を使うときだけ動かす)。
 * 作業はブラウザーが切れても続け、知らせは残しておいて、つなぎ直したブラウザーに続きから送る。
 */
export class WebHost {
  private jobs = new Map<string, HostedJob>();
  private unlisten: (() => void)[] = [];
  private sweep: number | undefined;
  private version = "";

  constructor(private settings: () => Settings) {}

  async start(port: number): Promise<void> {
    this.version = await getVersion().catch(() => "");
    if (!this.unlisten.length) {
      this.unlisten = await Promise.all([
        listen<{ client: number; text: string }>("web-message", (e) => this.receive(e.payload.client, decode<ToHost>(e.payload.text))),
        listen<{ client: number }>("web-closed", (e) => {
          for (const job of this.jobs.values()) if (job.client === e.payload.client) job.client = null;
        }),
      ]);
      this.sweep = window.setInterval(() => this.prune(), 60_000);
    }
    await invoke("web_start", { port });
  }

  async stop(): Promise<void> {
    this.unlisten.forEach((f) => f());
    this.unlisten = [];
    window.clearInterval(this.sweep);
    await invoke("web_stop");
  }

  /** つながっているブラウザーすべてに、PC で設定が変わったことを知らせる */
  settingsChanged() {
    if (this.unlisten.length) this.post(null, { t: "settings" });
  }

  private post(client: number | null, msg: ToClient) {
    void invoke("web_send", { client, text: encode(msg) }).catch(() => undefined);
  }

  private replay(id: string, job: HostedJob, from: number) {
    if (job.client === null) return;
    for (let seq = Math.max(0, from); seq < job.events.length; seq++) this.post(job.client, { t: "event", id, seq, ev: job.events[seq] });
    if (job.status && job.endedAt === null) this.post(job.client, { t: "event", id, seq: -1, ev: job.status });
  }

  private receive(client: number, msg: ToHost) {
    switch (msg.t) {
      case "hello":
        this.post(client, { t: "hello", version: this.version });
        return;
      case "ping":
        this.post(client, { t: "pong" });
        return;
      case "cancel":
        this.jobs.get(msg.id)?.ctrl.abort();
        return;
      case "start": {
        const known = this.jobs.get(msg.id);
        if (known) {
          // つなぎ直したブラウザー。受け取っていない知らせから送る
          known.client = client;
          this.replay(msg.id, known, msg.from);
          return;
        }
        if (!msg.spec) {
          this.post(client, { t: "gone", id: msg.id });
          return;
        }
        this.run(msg.id, client, msg.spec);
        return;
      }
    }
  }

  private run(id: string, client: number, spec: JobSpec) {
    const job: HostedJob = { events: [], status: null, client, ctrl: new AbortController(), endedAt: null };
    this.jobs.set(id, job);
    void runJob(this.settings(), spec, job.ctrl.signal, (ev) => {
      if (ev.t === "status") {
        job.status = ev;
        if (job.client !== null) this.post(job.client, { t: "event", id, seq: -1, ev });
        return;
      }
      const seq = job.events.length;
      job.events.push(ev);
      if (ev.t === "end") job.endedAt = Date.now();
      if (job.client !== null) this.post(job.client, { t: "event", id, seq, ev });
    });
  }

  private prune() {
    const now = Date.now();
    for (const [id, job] of this.jobs) if (job.endedAt !== null && now - job.endedAt > KEEP_MS) this.jobs.delete(id);
  }
}
