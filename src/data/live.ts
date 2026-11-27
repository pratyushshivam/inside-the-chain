/**
 * The live feed: new block headers and pending transactions over public
 * WebSockets. Two full-transaction feeds run side by side (each sees a
 * different slice of the mempool) and are de-duplicated; a hash-only feed and
 * then plain HTTP polling take over if they fail or rate-limit.
 */
import { parseTx } from "./parse.ts";
import { batch, blockFull, headNumber } from "./rpc.ts";
import type { Block, Tx } from "./types.ts";

interface Feed {
  url: string;
  /** Sends whole pending transactions, not only hashes. */
  full: boolean;
  ws: WebSocket | null;
  open: boolean;
  lastMsg: number;
  retries: number;
  pending: number;
}

export interface LiveStatus {
  feeds: { url: string; open: boolean; pending: number }[];
  polling: boolean;
}

export interface LiveEvents {
  onTx(tx: Tx): void;
  onBlock(b: Block): void;
}

export class Live {
  private feeds: Feed[] = [
    { url: "wss://ethereum-rpc.publicnode.com", full: true, ws: null, open: false, lastMsg: 0, retries: 0, pending: 0 },
    { url: "wss://0xrpc.io/eth", full: true, ws: null, open: false, lastMsg: 0, retries: 0, pending: 0 },
    { url: "wss://eth.drpc.org", full: false, ws: null, open: false, lastMsg: 0, retries: 0, pending: 0 },
  ];
  private seen = new Map<string, number>();
  private lastHead = 0;
  private headInFlight = new Set<number>();
  private hashQueue: string[] = [];
  private pollTimer = 0;
  polling = false;
  /** Total distinct pending transactions received. */
  pendingTotal = 0;

  constructor(private ev: LiveEvents) {}

  start(): void {
    for (const f of this.feeds) if (f.full) this.connect(f);
    // The hash-only feed joins only if both full feeds are down.
    setInterval(() => this.watchdog(), 4000);
    setInterval(() => this.drainHashes(), 700);
    // Seed the head so the first block can be drawn quickly.
    headNumber().then((n) => (this.lastHead = this.lastHead || n - 1)).catch(() => undefined);
  }

  status(): LiveStatus {
    return { feeds: this.feeds.map((f) => ({ url: f.url, open: f.open, pending: f.pending })), polling: this.polling };
  }

  private connect(f: Feed): void {
    if (f.ws) return;
    let ws: WebSocket;
    try {
      ws = new WebSocket(f.url);
    } catch {
      this.retryLater(f);
      return;
    }
    f.ws = ws;
    const subs = new Map<string, "heads" | "pending">();
    ws.onopen = () => {
      f.open = true;
      f.retries = 0;
      f.lastMsg = performance.now();
      ws.send(JSON.stringify({ jsonrpc: "2.0", id: 1, method: "eth_subscribe", params: ["newHeads"] }));
      ws.send(JSON.stringify({ jsonrpc: "2.0", id: 2, method: "eth_subscribe", params: f.full ? ["newPendingTransactions", true] : ["newPendingTransactions"] }));
    };
    ws.onmessage = (e) => {
      f.lastMsg = performance.now();
      let m: { id?: number; result?: unknown; error?: unknown; params?: { subscription: string; result: unknown } };
      try {
        m = JSON.parse(typeof e.data === "string" ? e.data : "");
      } catch {
        return;
      }
      if (m.id != null) {
        if (typeof m.result === "string") subs.set(m.result, m.id === 1 ? "heads" : "pending");
        else if (m.error) ws.close(); // rate-limited or refused: try again later
        return;
      }
      const p = m.params;
      if (!p) return;
      const kind = subs.get(p.subscription);
      if (kind === "heads") this.head(p.result as { number: string; hash: string });
      else if (kind === "pending") {
        if (typeof p.result === "object" && p.result) this.pending(p.result, f);
        else if (typeof p.result === "string") this.queueHash(p.result);
      }
    };
    ws.onclose = () => {
      f.open = false;
      f.ws = null;
      this.retryLater(f);
    };
    ws.onerror = () => {
      try {
        ws.close();
      } catch {
        /* closed already */
      }
    };
  }

  private retryLater(f: Feed): void {
    f.retries++;
    const wait = Math.min(60000, 1500 * 2 ** Math.min(f.retries, 6));
    setTimeout(() => {
      if (f.full || this.fullDown()) this.connect(f);
    }, wait);
  }

  private fullDown(): boolean {
    return this.feeds.filter((f) => f.full).every((f) => !f.open);
  }

  private watchdog(): void {
    const now = performance.now();
    for (const f of this.feeds) {
      // A silent socket is as good as a closed one.
      if (f.open && now - f.lastMsg > 30000) f.ws?.close();
    }
    const hashFeed = this.feeds.find((f) => !f.full)!;
    if (this.fullDown()) this.connect(hashFeed);
    else if (hashFeed.ws && this.feeds.some((f) => f.full && f.open && now - f.lastMsg < 5000)) {
      hashFeed.ws.onclose = null;
      hashFeed.ws.close();
      hashFeed.ws = null;
      hashFeed.open = false;
    }
    // No socket at all: poll for blocks over HTTP.
    const anyOpen = this.feeds.some((f) => f.open);
    if (!anyOpen && !this.pollTimer) {
      this.polling = true;
      this.pollTimer = window.setInterval(() => {
        headNumber().then((n) => this.head({ number: "0x" + n.toString(16) })).catch(() => undefined);
      }, 4000);
    } else if (anyOpen && this.pollTimer) {
      clearInterval(this.pollTimer);
      this.pollTimer = 0;
      this.polling = false;
    }
    // Forget old hashes so the map does not grow forever.
    if (this.seen.size > 200000) {
      const cut = Date.now() - 30 * 60000;
      for (const [h, t] of this.seen) if (t < cut) this.seen.delete(h);
    }
  }

  private pending(raw: unknown, f: Feed): void {
    const h = String((raw as { hash?: string }).hash ?? "").toLowerCase();
    if (!h || this.seen.has(h)) return;
    const now = Date.now();
    this.seen.set(h, now);
    f.pending++;
    this.pendingTotal++;
    this.ev.onTx(parseTx(raw, now));
  }

  private queueHash(h: string): void {
    h = h.toLowerCase();
    if (this.seen.has(h)) return;
    this.seen.set(h, Date.now());
    if (this.hashQueue.length < 400) this.hashQueue.push(h);
  }

  /** With only hashes, read a sample of the transactions themselves. */
  private drainHashes(): void {
    if (!this.hashQueue.length) return;
    const take = this.hashQueue.splice(0, 12);
    batch(take.map((h) => ({ method: "eth_getTransactionByHash", params: [h] })))
      .then((res) => {
        for (const r of res) {
          if (r && !(r as { blockNumber?: string }).blockNumber) {
            this.pendingTotal++;
            this.ev.onTx(parseTx(r, this.seen.get(String((r as { hash: string }).hash).toLowerCase()) ?? Date.now()));
          }
        }
      })
      .catch(() => undefined);
  }

  private head(h: { number: string }): void {
    const n = parseInt(h.number, 16);
    if (!n || n <= this.lastHead || this.headInFlight.has(n)) return;
    // If blocks were skipped (a socket hiccup), fetch the latest only.
    this.headInFlight.add(n);
    const arrived = Date.now();
    const attempt = (tries: number): void => {
      blockFull(n)
        .then((b) => {
          if (!b) throw new Error("not yet");
          this.headInFlight.delete(n);
          if (n <= this.lastHead) return;
          this.lastHead = n;
          b.arrived = arrived;
          for (const t of b.txs ?? []) {
            t.seen = this.seen.get(t.hash) ?? 0;
          }
          this.ev.onBlock(b);
        })
        .catch(() => {
          if (tries < 5) setTimeout(() => attempt(tries + 1), 800 * (tries + 1));
          else this.headInFlight.delete(n);
        });
    };
    attempt(0);
  }
}
