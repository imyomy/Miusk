type Tags = {
  title?: string
  artists?: string[]
  albumTitle?: string
  albumArtists?: string[]
  releaseDate?: string
  trackNumber?: number
  discNumber?: number
  genres?: string[]
  comment?: string
}
export type Candidate = {
  id: string
  tags: Tags
  durationMs?: number
  ref: Record<string, string>
  coverUrl?: string
}
interface Provider {
  search(q: { keyword: string; page: number; pageSize: number }): Candidate[]
  resolve(song: Candidate): { tags: Tags; coverUrl?: string }
  lyrics(song: Candidate): string | null
}

// The only values crossing the Rhino boundary are strings.
declare const requestText: (url: string, body?: string, type?: string, referer?: string) => string
declare const decodeText: (base64: string) => string
export const decode = (value: string) => decodeText(value)
export function request(url: string, body = '', type = '', referer = '') {
  return JSON.parse(requestText(url, body, type, referer))
}
export function register(provider: Provider) {
  Object.assign(globalThis, {
    invoke(method: keyof Provider, argument: string) {
      return JSON.stringify(provider[method](JSON.parse(argument)))
    },
  })
}
export function names(rows?: Array<{ name: string }>) {
  return rows?.map((row) => row.name?.trim()).filter(Boolean)
}
