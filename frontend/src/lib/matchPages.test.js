import { readMatchPages } from "./matchPages";

const rows = Array.from({ length: 101 }, (_, i) => ({ id: i }));
const manifest = { schema: "match-pages-v1", total: rows.length,
  pages: ["p1", "p2", "p3"], counts: [50, 50, 1] };
const files = { p1: rows.slice(0, 50), p2: rows.slice(50, 100), p3: rows.slice(100) };

test("profile requests exactly one history page", async () => {
  const load = jest.fn(async (path) => files[path]);
  expect(await readMatchPages(manifest, load, 1)).toEqual({
    matches: files.p2, page: 1, totalPages: 3, total: 101
  });
  expect(load).toHaveBeenCalledTimes(1);
  expect(load).toHaveBeenCalledWith("p2");
});

test("comparisons reconstruct every row in order", async () => {
  expect(await readMatchPages(manifest, async (path) => files[path])).toEqual(rows);
});

test("legacy arrays support both page and full-history requests", async () => {
  const load = jest.fn();
  expect(await readMatchPages(rows, load)).toEqual(rows);
  expect((await readMatchPages(rows, load, 2)).matches).toEqual(files.p3);
  expect(load).not.toHaveBeenCalled();
});

test("empty and incomplete manifests are handled explicitly", async () => {
  expect(await readMatchPages({ ...manifest, total: 0, pages: [], counts: [] }, jest.fn(), 0))
    .toEqual({ matches: [], page: 0, totalPages: 0, total: 0 });
  await expect(readMatchPages(manifest, async () => [], 0)).rejects.toThrow("Incomplete");
});
