export function shiftLyrics(text: string, delta: number) {
  if (!delta) return text
  let current = 0
  const lines = text.split(/\r\n?|\n/).filter((line) => {
    const tag = /^\[offset:\s*([+-]?\d+)\s*\]$/i.exec(line.trim())
    if (!tag) return true
    current = Number(tag[1])
    return false
  })
  return [`[offset:${current + delta}]`, ...lines].join('\n')
}
