// Keeps the server's paging next to a list without changing what existing callers receive.
export function listOf(response) {
  const data = response?.data?.data ?? response?.data ?? [];
  const pagination = response?.data?.pagination;
  return Array.isArray(data) && pagination ? Object.assign([...data], { pagination }) : data;
}
