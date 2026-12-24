import { expect, it, vi } from "vitest";
import { MapCache } from "./map-cache";

it("shares pending and decoded maps and evicts the least recently used shape", async () => {
  const cache = new MapCache<number>(2);
  const prepare = vi.fn(async () => 1);
  const first = cache.get("a", prepare);
  expect(cache.get("a", prepare)).toBe(first);
  await first;
  await cache.get("b", prepare);
  expect(cache.get("a", prepare)).toBe(first);
  await cache.get("c", prepare);
  expect(cache.get("a", prepare)).toBe(first);
  await cache.get("b", prepare);
  expect(prepare).toHaveBeenCalledTimes(4);
});

it("allows a retry after a decode failure", async () => {
  const cache = new MapCache<number>();
  await expect(cache.get("a", async () => { throw new Error("decode"); })).rejects.toThrow("decode");
  await expect(cache.get("a", async () => 7)).resolves.toBe(7);
});
