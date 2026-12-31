export type QueryParamValue = string | number | boolean | undefined

export function buildQuery(
  params: Record<string, QueryParamValue>,
  options: { keepEmpty?: boolean } = {},
): string {
  const search = new URLSearchParams()
  for (const [key, value] of Object.entries(params)) {
    if (value === undefined) continue
    if (value === '' && !options.keepEmpty) continue
    search.set(key, String(value))
  }
  const query = search.toString()
  return query ? `?${query}` : ''
}
