// The Backend counts the whole authorized list in the database; one row is enough to carry that total.
export async function fetchListTotal(client, path, params) {
  const response = await client.get(path, { params: { ...params, limit: 1 } });
  const total = response?.data?.pagination?.total;
  return Number.isInteger(total) ? total : null;
}
