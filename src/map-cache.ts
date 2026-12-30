// Share in-flight decodes as well as completed maps. Eviction only releases
// the cache's reference: a group may still be displaying that set of maps.
export class MapCache<T> {
  private readonly entries = new Map<string, Promise<T>>();
  private readonly shared = new WeakSet<Promise<T>>();

  constructor(private readonly limit = 6) {}

  has(key: string) {
    return this.entries.has(key);
  }

  /** `prepare` can ask, once it has waited, whether anyone else has come to want the entry. */
  get(key: string, prepare: (shared: () => boolean) => Promise<T>): Promise<T> {
    const hit = this.entries.get(key);
    if (hit) {
      this.shared.add(hit);
      this.entries.delete(key);
      this.entries.set(key, hit);
      return hit;
    }
    const pending: Promise<T> = prepare(() => this.shared.has(pending)).catch(error => {
      if (this.entries.get(key) === pending) this.entries.delete(key);
      throw error;
    });
    this.entries.set(key, pending);
    if (this.entries.size > this.limit) this.entries.delete(this.entries.keys().next().value!);
    return pending;
  }
}
