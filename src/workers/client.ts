import type { WorkerRequest, WorkerResponse } from './protocol';

interface Pending {
  resolve: (r: WorkerResponse) => void;
  reject: (e: Error) => void;
  onProgress?: (f: number, label?: string) => void;
}
interface Job {
  req: WorkerRequest;
  transfer: Transferable[];
  pending: Pending;
}

// Distributive Omit so each request variant keeps its own fields.
type DistOmit<T, K extends PropertyKey> = T extends unknown ? Omit<T, K> : never;
export type RequestBody = DistOmit<WorkerRequest, 'id'>;

/** Small pool of geometry workers. Batch imports parse in parallel; each job reports progress. */
class GeometryPool {
  private workers: Worker[] = [];
  private busy = new Set<Worker>();
  private queue: Job[] = [];
  private pending = new Map<number, Pending>();
  private owner = new Map<number, Worker>();
  private nextId = 1;
  private size = Math.max(1, Math.min(4, (typeof navigator !== 'undefined' && navigator.hardwareConcurrency) || 2) - 1);

  private spawn(): Worker {
    const w = new Worker(new URL('./geometry.worker.ts', import.meta.url), { type: 'module' });
    w.onmessage = (ev: MessageEvent<WorkerResponse>) => {
      const msg = ev.data;
      const p = this.pending.get(msg.id);
      if (!p) return;
      if (msg.type === 'progress') {
        p.onProgress?.(msg.fraction, msg.label);
        return;
      }
      this.pending.delete(msg.id);
      this.owner.delete(msg.id);
      this.busy.delete(w);
      if (msg.type === 'error') p.reject(new Error(msg.message));
      else p.resolve(msg);
      this.pump();
    };
    w.onerror = (ev) => {
      // A crashed worker fails its in-flight job and is replaced.
      ev.preventDefault();
      for (const [id, owner] of this.owner) {
        if (owner === w) {
          this.pending.get(id)?.reject(new Error(ev.message || 'Geometry worker crashed'));
          this.pending.delete(id);
          this.owner.delete(id);
        }
      }
      this.busy.delete(w);
      this.workers = this.workers.filter((x) => x !== w);
      w.terminate();
      this.pump();
    };
    this.workers.push(w);
    return w;
  }

  private idleWorker(): Worker | null {
    const idle = this.workers.find((w) => !this.busy.has(w));
    if (idle) return idle;
    if (this.workers.length < this.size) return this.spawn();
    return null;
  }

  private pump() {
    while (this.queue.length) {
      const w = this.idleWorker();
      if (!w) return;
      const job = this.queue.shift()!;
      this.busy.add(w);
      this.pending.set(job.req.id, job.pending);
      this.owner.set(job.req.id, w);
      w.postMessage(job.req, job.transfer);
    }
  }

  run<T extends WorkerResponse['type']>(
    body: RequestBody,
    opts: { transfer?: Transferable[]; onProgress?: (f: number, label?: string) => void } = {},
  ): Promise<Extract<WorkerResponse, { type: T }>> {
    const id = this.nextId++;
    const req = { ...body, id } as WorkerRequest;
    return new Promise((resolve, reject) => {
      this.queue.push({
        req,
        transfer: opts.transfer ?? [],
        pending: { resolve: resolve as (r: WorkerResponse) => void, reject, onProgress: opts.onProgress },
      });
      this.pump();
    });
  }
}

export const geometry = new GeometryPool();
