import { createRoot } from 'react-dom/client'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { EditProfileButton } from '../src/features/music/entity-profile-dialog'
import { MediaDialog } from '../src/features/music/media-dialog'

const root = createRoot(document.body.appendChild(document.createElement('main')))
const track = { id: 'a', relativePath: 'song.mp3', title: 'Song', displayArtist: 'Artist' }
const wait = () => new Promise(resolve => setTimeout(resolve, 50))
let sequence = 0
async function open(mode, media = {}) {
  window.media = media
  window.saved = null
  window.closeCount = 0
  root.render(
    <QueryClientProvider client={new QueryClient()}>
      <MediaDialog key={++sequence} mode={mode} track={track} close={() => { window.closeCount++ }} />
    </QueryClientProvider>,
  )
  for (let n = 0; n < 30; n++) {
    await wait()
    if (media.writebackStatus === 'READ_ONLY' ? document.body.innerText.includes('只读') : document.querySelector('fieldset')) return
  }
  throw new Error('No editor for ' + mode)
}
async function click(selector) {
  const target = document.querySelector(selector)
  if (!target || target.disabled) throw new Error('Unavailable ' + selector)
  target.click()
  await wait()
}
async function profile(kind) {
  window.saved = null
  root.render(
    <QueryClientProvider client={new QueryClient()}>
      <EditProfileButton key={kind} kind={kind} id="a" />
    </QueryClientProvider>,
  )
  await wait()
  for (let n = 0; n < 20 && !document.querySelector('main button'); n++) await wait()
  await click('main button')
  for (let n = 0; n < 20 && !document.querySelector('summary'); n++) await wait()
  await click('summary')
  if (!document.body.innerText.includes('Song')) throw new Error('track preview')
  if (kind === 'albums') {
    await click('fieldset > div:first-child button')
    if (document.querySelector('#profile-title').value !== 'Original') throw new Error('restore preview')
  } else {
    const aliases = document.querySelector('#profile-aliases')
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set.call(aliases, 'Other')
    aliases.dispatchEvent(new Event('input', { bubbles: true }))
    await wait()
  }
  await click('fieldset [data-slot=dialog-footer] button')
  if (window.saved?.kind !== kind || (kind === 'albums' ? window.saved.restore[0] !== 'title' : window.saved.changes.aliases !== 'Other'))
    throw new Error('profile edit ' + kind)
}
async function run() {
  await profile('albums')
  await profile('artists')
  await open('cover')
  await click('[role=switch]')
  await click('fieldset [data-slot=dialog-footer] button')
  if (!window.saved?.useCurrent || window.saved.albumRevisions.b !== 2) throw new Error('reuse album cover')
  await click('[data-slot=button-group] button:nth-child(2)')
  await click('fieldset [data-slot=dialog-footer] button')
  if (!window.saved?.remove || window.saved.albumRevisions.b !== 2) throw new Error('album removal')

  await open('lyrics')
  const files = new DataTransfer()
  files.items.add(new File(['[00:01.00]test'], 'song.lrc'))
  const picker = document.querySelector('input[type=file]')
  picker.files = files.files
  picker.dispatchEvent(new Event('change', { bubbles: true }))
  for (let n = 0; n < 20 && !document.querySelector('input[type=number]'); n++) await wait()
  const shift = document.querySelector('input[type=number]')
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(shift, '100')
  shift.dispatchEvent(new Event('input', { bubbles: true }))
  await wait()
  if (!document.body.innerText.includes('1.000 → 0.900')) throw new Error('offset preview')
  await click('fieldset > button:last-child')
  if (window.saved?.content !== '[offset:100]\n[00:01.00]test') throw new Error('lyrics offset')

  if (!window.toast.title.includes('保存到曲库')) throw new Error('lyrics toast')
  await open('lyrics', { lyrics: 'New', originalLyrics: 'Original' })
  await click('fieldset > div:first-of-type button')
  if (document.querySelector('#lyrics-content').value !== 'Original') throw new Error('restore lyrics preview')
  await click('fieldset > button:last-child')
  if (!window.saved.restore || window.saved.content) throw new Error('restore lyrics')
  await open('writeback', { writebackStatus: 'READ_ONLY' })
  if (document.querySelector('fieldset')) throw new Error('readonly submission')
  for (const [key, expected] of [
    ['datePrecision', '完整日期或年份'],
    ['commentAmbiguous', '多个无法区分'],
    ['commentProtected', '已保护'],
  ]) {
    await open('writeback', { writebackError: window.errors[key] })
    if (!document.body.innerText.includes(expected)) throw new Error('precheck reason ' + key)
    const submit = document.querySelector('fieldset [data-slot=dialog-footer] button')
    if (!submit?.disabled) throw new Error('precheck must disable submit ' + key)
    if (window.saved) throw new Error('precheck must not submit ' + key)
  }
  await open('writeback')
  const switches = document.querySelectorAll('[role=switch]')
  if (switches.length !== 2 || [...switches].some(el => el.getAttribute('aria-checked') !== 'false'))
    throw new Error('media must be opt-in')
  await click('fieldset [data-slot=dialog-footer] button')
  if (window.saved?.fields.join() !== 'title' || !window.toast.description.includes('.miusk-1.bak'))
    throw new Error('text only writeback')
  await click('[role=switch]')
  await click('fieldset [data-slot=dialog-footer] button')
  if (window.saved?.fields.join() !== 'title,artworkId' || window.saved.revision !== 1)
    throw new Error('writeback selection')
  for (const [key, message] of [['conflict', '重新加载'], ['recovery', '.miusk-123.bak'], ['readonly', '可写'], ['failure', '写回失败']]) {
    await open('writeback')
    window.failure = window.errors[key]
    await click('fieldset [data-slot=dialog-footer] button')
    if (!document.body.innerText.includes(message)) throw new Error(key)
    if (key !== 'failure' && document.querySelector('fieldset')) throw new Error('unsafe retry ' + key)
  }
  await open('lyrics')
  const click1 = () => document.querySelector('[data-slot="dialog-popup"] button[aria-label="关闭"]').click()
  click1()
  await wait()
  if (document.body.innerText.includes('放弃未保存的修改')) throw new Error('clean lyrics prompted')
  if (window.closeCount !== 1) throw new Error('clean lyrics close')
  await open('lyrics')
  const lyricsArea = document.querySelector('#lyrics-content')
  Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set.call(lyricsArea, '[00:01.00]Dirty')
  lyricsArea.dispatchEvent(new Event('input', { bubbles: true }))
  await wait()
  click1()
  await wait()
  if (!document.body.innerText.includes('放弃未保存的修改')) throw new Error('dirty lyrics prompt')
  const keepEditing = [...document.querySelectorAll('button')].find(el => el.textContent?.trim() === '继续编辑')
  keepEditing.click()
  await wait()
  if (document.querySelector('#lyrics-content').value !== '[00:01.00]Dirty') throw new Error('dirty lyrics retained')
  click1()
  await wait()
  const discard = [...document.querySelectorAll('button')].find(el => el.textContent?.trim() === '放弃修改')
  discard.click()
  await wait()
  if (window.closeCount !== 1) throw new Error('discard lyrics close')
  document.body.dataset.result = 'passed'
}
run().catch(error => { document.body.dataset.result = error.stack })
