// A dashboard loads one page of each list, so mark a count that has more behind it.
export function pageCount(length, hasMore) {
  return hasMore ? `${length}+` : length;
}
