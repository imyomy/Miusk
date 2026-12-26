import { createRoot } from 'react-dom/client'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { MediaDialog } from '../src/features/music/media-dialog'

const root = createRoot(document.body.appendChild(document.createElement('main')))
const track = { id: 'a', relativePath: 'song.mp3', title: 'Song', displayArtist: 'Artist' }
const wait = () => new Promise(resolve => setTimeout(resolve, 50))
async function open(mode) {
  window.saved = null
  root.render(
    <QueryClientProvider client={new QueryClient()}>
      <MediaDialog key={mode} mode={mode} track={track} close={() => {}} />
    </QueryClientProvider>,
  )
  for (let n = 0; n < 30; n++) {
    await wait()
    if (document.querySelector('fieldset')) return
  }
  throw new Error('No editor for ' + mode)
}
async function click(selector) {
  const target = document.querySelector(selector)
  if (!target || target.disabled) throw new Error('Unavailable ' + selector)
  target.click()
  await wait()
}
async function run() {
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
  await click('fieldset > button:last-child')
  if (window.saved?.content !== '[offset:100]\n[00:01.00]test') throw new Error('lyrics offset')

  await open('writeback')
  const switches = document.querySelectorAll('[role=switch]')
  if (switches.length !== 2 || [...switches].some(el => el.getAttribute('aria-checked') !== 'false'))
    throw new Error('media must be opt-in')
  await click('[role=switch]')
  await click('fieldset [data-slot=dialog-footer] button')
  if (window.saved?.fields.join() !== 'title,artworkId' || window.saved.revision !== 1)
    throw new Error('writeback selection')
  document.body.dataset.result = 'passed'
}
run().catch(error => { document.body.dataset.result = error.message })
