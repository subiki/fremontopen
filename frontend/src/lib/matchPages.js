// The static export uses zero-based UI page indexes and ordered manifest paths.
// Older static exports and the live backend still return arrays.
const PAGE_SIZE = 50;

export async function readMatchPages(payload, loadFile, page = null) {
  if (Array.isArray(payload)) {
    if (page === null) return payload;
    const totalPages = Math.ceil(payload.length / PAGE_SIZE);
    const index = Math.max(0, Math.min(Number(page) || 0, totalPages - 1));
    return { matches: payload.slice(index * PAGE_SIZE, (index + 1) * PAGE_SIZE), page: index, totalPages, total: payload.length };
  }
  if (!payload || payload.schema !== "match-pages-v1" || !Array.isArray(payload.pages) ||
      !Array.isArray(payload.counts) || payload.pages.length !== payload.counts.length ||
      payload.counts.reduce((sum, count) => sum + count, 0) !== payload.total) {
    throw new Error("Invalid match history manifest");
  }
  const loadPage = async (index) => {
    const rows = await loadFile(payload.pages[index]);
    if (!Array.isArray(rows) || rows.length !== payload.counts[index]) {
      throw new Error("Incomplete match history page");
    }
    return rows;
  };
  if (page === null) {
    // Bound concurrency when comparing players with long histories.
    const rows = [];
    for (let start = 0; start < payload.pages.length; start += 4) {
      const batch = await Promise.all(payload.pages.slice(start, start + 4).map((_, i) => loadPage(start + i)));
      rows.push(...batch.flat());
    }
    return rows;
  }
  const totalPages = payload.pages.length;
  const index = Math.max(0, Math.min(Number(page) || 0, totalPages - 1));
  return { matches: totalPages ? await loadPage(index) : [], page: index, totalPages, total: payload.total };
}
