// Only screen-authorized artwork is saved persistently. Filenames are immutable
// UUIDs; replacing a poster creates a new key rather than overwriting old bytes.
export const DISPLAY_POLL_MS = 30_000;
export const MAX_POLL_MS = 300_000;
export const estimatedMonthlyPolls = (screens: number, days = 31) => Math.ceil(Math.max(0, screens) * days * 86_400_000 / DISPLAY_POLL_MS);
export const pollDelay = (failures: number, hidden = false, limited = false) =>
  limited ? MAX_POLL_MS : Math.min(MAX_POLL_MS, Math.max(hidden ? 120_000 : DISPLAY_POLL_MS, DISPLAY_POLL_MS * 2 ** Math.min(failures, 4)));
const MEMORY_LIMIT = 96 * 1024 * 1024;
const DISK_LIMIT = 256 * 1024 * 1024;
const PREFIX = 'lab-life-screen-media-v1-';
const IMAGE = /^[a-zA-Z0-9-]+\.(png|jpeg|webp)$/;
export async function fingerprint(value: string) {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value));
  return Array.from(new Uint8Array(digest), b => b.toString(16).padStart(2, '0')).join('');
}
export function publishedImages(content: {posters: {image: string}[]; appearance?: {logo?: string}}, screen?: {logo?: string;layout?: string}) {
  return [...new Set([screen?.logo || content.appearance?.logo || '', ...(screen?.layout === 'information' ? [] : content.posters.map(p => p.image))].filter(image => IMAGE.test(image)))];
}

type Loader = (signal: AbortSignal) => Promise<Blob>;
type Job = { controller: AbortController; promise: Promise<Blob> };
type Usage = { requests: number; downloadedBytes: number; cacheHits: number; avoidedBytes: number; failures: number };
const emptyUsage = (): Usage => ({requests: 0, downloadedBytes: 0, cacheHits: 0, avoidedBytes: 0, failures: 0});

export class ScreenMediaCache {
  private readonly name: Promise<string>;
  private readonly storage: CacheStorage | undefined;
  private readonly origin: string;
  private readonly memory = new Map<string, Blob>();
  private readonly pending = new Map<string, Job>();
  private allowed = new Set<string>();
  private initialized = false;
  private blockedUntil = 0;
  private retryAfter = new Map<string, number>();
  private memoryBytes = 0;
  private generation = 0;
  private disposed = false;
  private diskQueue: Promise<void> = Promise.resolve();
  private usage = emptyUsage();
  private month = new Date().toISOString().slice(0, 7);
  private usageQueue: Promise<void> = Promise.resolve();

  constructor(board: string, screen: string, token: string, storage = globalThis.caches, origin = globalThis.location?.origin || 'https://local.invalid') {
    this.storage = storage;
    this.origin = origin;
    this.name = Promise.all([fingerprint(JSON.stringify([board, screen])), fingerprint(token)]).then(([scope, key]) => PREFIX + scope + '-' + key);
    // Secure browsers support hashing; if unavailable, still use in-memory caching.
    void this.name.catch(() => {});
  }
  private key(image: string) { return this.origin + '/lab-life/__screen_cache__/' + encodeURIComponent(image); }
  private valid(image: string, generation = this.generation) { return !this.disposed && generation === this.generation && this.allowed.has(image); }
  private async disk() {
    try { return await this.storage?.open(await this.name); } catch { return undefined; }
  }
  private writeDisk(fn: () => Promise<void>) {
    const result = this.diskQueue.then(fn).catch(() => {});
    this.diskQueue = result;
    return result;
  }
  private keep(image: string, blob: Blob) {
    const previous = this.memory.get(image);
    if (previous) { this.memoryBytes -= previous.size; this.memory.delete(image); }
    if (blob.size > MEMORY_LIMIT) return;
    this.memory.set(image, blob); this.memoryBytes += blob.size;
    while (this.memoryBytes > MEMORY_LIMIT) {
      const first = this.memory.keys().next().value;
      if (!first) break;
      this.memoryBytes -= this.memory.get(first)!.size; this.memory.delete(first);
    }
  }
  private count(event: Partial<Usage>) {
    const month = new Date().toISOString().slice(0, 7);
    if (month !== this.month) { this.month = month; this.usage = emptyUsage(); }
    for (const key of Object.keys(event) as (keyof Usage)[]) this.usage[key] += event[key] || 0;
    // Store local aggregate metrics without tokens, filenames or extra API calls.
    this.usageQueue = this.usageQueue.then(async () => {
      try {
        const key = 'lab-life-media-usage-' + (await this.name).slice(PREFIX.length, PREFIX.length + 64);
        const previous = JSON.parse(globalThis.localStorage.getItem(key) || 'null');
        const next = previous?.month === month ? {...emptyUsage(), ...previous} : {...emptyUsage(), month};
        for (const field of Object.keys(event) as (keyof Usage)[]) next[field] += event[field] || 0;
        globalThis.localStorage.setItem(key, JSON.stringify(next));
      } catch { /* diagnostic storage must never break playback */ }
    });
  }
  stats() { return {...this.usage}; }
  setAllowed(images: Iterable<string>) {
    if (this.disposed) return;
    const next = new Set([...images].filter(image => IMAGE.test(image)));
    if (this.initialized && next.size === this.allowed.size && [...next].every(image => this.allowed.has(image))) return;
    this.initialized = true;
    this.allowed = next;
    for (const [image, blob] of this.memory) if (!next.has(image)) {this.memory.delete(image); this.memoryBytes -= blob.size;}
    for (const [image, task] of this.pending) if (!next.has(image)) {task.controller.abort(); this.pending.delete(image);}
    for (const image of this.retryAfter.keys()) if (!next.has(image)) this.retryAfter.delete(image);
    void this.writeDisk(async () => {
      const cache = await this.disk();
      if (!cache || this.disposed) return;
      const keys = new Set([...this.allowed].map(image => this.key(image)));
      for (const request of await cache.keys()) if (!keys.has(request.url)) await cache.delete(request);
    });
  }
  get(image: string, load: Loader): Promise<Blob> {
    if (!this.valid(image)) return Promise.reject(Error('Image is not on this screen.'));
    const existing = this.memory.get(image);
    if (existing) {this.keep(image, existing); this.count({cacheHits: 1, avoidedBytes: existing.size}); return Promise.resolve(existing);}
    const pending = this.pending.get(image);
    if (pending) return pending.promise;
    const generation = this.generation, controller = new AbortController();
    const assertAllowed = () => {if (!this.valid(image, generation) || controller.signal.aborted) throw Error('Image access ended.');};
    const promise = (async () => {
      try {
        const cached = await this.disk().then(cache => cache?.match(this.key(image))).catch(() => undefined);
        assertAllowed();
        if (cached) {
          const blob = await cached.blob(); assertAllowed(); this.keep(image, blob);
          this.count({cacheHits: 1, avoidedBytes: blob.size}); return blob;
        }
        if (Date.now() < Math.max(this.blockedUntil, this.retryAfter.get(image) || 0))
          throw Object.assign(Error('Waiting before retrying image.'), {cooldown: true});
        this.count({requests: 1});
        const blob = await load(controller.signal);
        assertAllowed();
        if (!blob.size || !blob.type.startsWith('image/')) throw Error('Image unavailable.');
        this.count({downloadedBytes: blob.size}); this.keep(image, blob); this.retryAfter.delete(image);
        await this.writeDisk(async () => {
          if (!this.valid(image, generation) || controller.signal.aborted || blob.size > DISK_LIMIT) return;
          const cache = await this.disk(); if (!cache || !this.valid(image, generation)) return;
          // Keep the persistent disk cache bounded even with unusually large posters.
          const entries = await cache.keys(); let used = 0;
          const sizes = await Promise.all(entries.map(async key => {
            const response = await cache.match(key);
            return Number(response?.headers.get('content-length')) || 0;
          }));
          used = sizes.reduce((sum, size) => sum + size, 0);
          for (let i = 0; i < entries.length && used + blob.size > DISK_LIMIT; i++) {
            await cache.delete(entries[i]); used -= sizes[i];
          }
          if (this.valid(image, generation) && !controller.signal.aborted)
            await cache.put(this.key(image), new Response(blob, {headers: {'content-type': blob.type, 'content-length': String(blob.size)}}));
        });
        assertAllowed(); return blob;
      } catch (error) {
        const detail = error as {status?: number; cooldown?: boolean};
        if (!controller.signal.aborted && !detail?.cooldown) {
          this.count({failures: 1});
          if (detail?.status === 402 || detail?.status === 429) this.blockedUntil = Date.now() + MAX_POLL_MS;
          else this.retryAfter.set(image, Date.now() + DISPLAY_POLL_MS);
        }
        throw error;
      } finally {
        if (this.pending.get(image)?.controller === controller) this.pending.delete(image);
      }
    })();
    this.pending.set(image, {controller, promise});
    return promise;
  }
  // A denied link must immediately stop serving old in-memory/pending blobs and
  // remove its private disk cache. Normal tab closure preserves the offline cache.
  revoke() {
    this.generation++; this.allowed.clear(); this.memory.clear(); this.memoryBytes = 0;
    this.retryAfter.clear(); this.blockedUntil = 0; this.initialized = false;
    for (const task of this.pending.values()) task.controller.abort();
    this.pending.clear();
    return this.writeDisk(async () => {await this.storage?.delete(await this.name);});
  }
  dispose() {
    this.disposed = true; this.generation++; this.memory.clear(); this.memoryBytes = 0;
    for (const task of this.pending.values()) task.controller.abort();
    this.pending.clear();
  }
}
