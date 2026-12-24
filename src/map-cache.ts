// Share in-flight decodes as well as completed maps. Eviction only releases
// the cache's reference: a group may still be displaying that set of maps.
export class MapCache<T> {
  private readonly entries = new Map<string, Promise<T>>();

  constructor(private readonly limit = 6) {}

  has(key: string) {
    return this.entries.has(key);
  }

  get(key: string, prepare: () => Promise<T>): Promise<T> {
    const hit = this.entries.get(key);
    if (hit) {
      this.entries.delete(key);
      this.entries.set(key, hit);
      return hit;
    }
    const pending = prepare().catch(error => {
      if (this.entries.get(key) === pending) this.entries.delete(key);
      throw error;
    });
    this.entries.set(key, pending);
    if (this.entries.size > this.limit) this.entries.delete(this.entries.keys().next().value!);
    return pending;
  }
}
