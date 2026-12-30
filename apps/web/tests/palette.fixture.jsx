import { useState } from 'react'
import { createRoot } from 'react-dom/client'
import { Dialog, DialogPopup, DialogTitle } from '../src/components/ui/dialog'
import { CommandPalette } from '../src/components/layout/command-palette'

window.starts = []
window.queries = []
let closes = 0
const previews = []
let opens = 0
const root = createRoot(document.body)
function Fixture({ editing }) {
  const [open, setOpen] = useState(false)
  return (
    <>
      <CommandPalette open={open} onInspectTrack={item => previews.push(item.track.id)}
        user={{ permissions: ['LIBRARY_READ'] }} onOpenChange={next => { if (next) { opens++; setOpen(true) } else closes++ }} />
      {editing && <Dialog open><DialogPopup><DialogTitle>编辑歌词</DialogTitle><textarea /></DialogPopup></Dialog>}
    </>
  )
}
const wait = ms => new Promise(resolve => setTimeout(resolve, ms))
async function run() {
  root.render(<Fixture editing />)
  await wait(100)
  const shortcut = () => window.dispatchEvent(new KeyboardEvent('keydown', { key: 'k', ctrlKey: true, cancelable: true }))
  shortcut()
  if (opens) return 'opened over editor'
  root.render(<Fixture editing={false} />)
  await wait(100)
  shortcut()
  if (opens !== 1) return 'shortcut blocked after edit'
  await wait(100)
  const input = document.querySelector('input')
  const type = value => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, value)
    input.dispatchEvent(new Event('input', { bubbles: true }))
  }
  const enter = shiftKey => input.dispatchEvent(new KeyboardEvent('keydown', {
    key: 'Enter', bubbles: true, cancelable: true, shiftKey,
  }))
  type(':lyr')
  await wait(100)
  enter(false)
  await wait(100)
  if (input.value !== 'lyrics:' || closes) return 'completion'
  input.dispatchEvent(new CompositionEvent('compositionstart', { bubbles: true }))
  type('zhou')
  await wait(500)
  if (window.queries.length) return 'searched during composition'
  enter(false)
  input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, isComposing: true }))
  await wait(50)
  if (closes || previews.length) return 'composition key escaped'
  type('周')
  input.dispatchEvent(new CompositionEvent('compositionend', { bubbles: true, data: '周' }))
  await wait(500)
  if (window.queries.join() !== '周') return 'composition commit: ' + window.queries.join()
  type('lyrics:Hello')
  await wait(500)
  window.releaseOldSearch()
  await wait(50)
  if (document.querySelector('mark')?.textContent !== 'Hello') return 'highlight'
  if (!document.body.textContent.includes('Artist · Album')) return 'album'
  enter(true)
  await wait(50)
  if (window.starts.join() !== '6.2') return 'shift-' + window.starts.join()
  document.querySelector('button[aria-label^="从"]').click()
  await wait(50)
  enter(false)
  await wait(50)
  document.querySelector('mark').click()
  await wait(50)
  if (previews.join() !== 't,t' || closes !== 4) return 'preview-' + previews.join()
  return window.starts.join() === '6.2,6.2' ? 'passed' : 'starts-' + window.starts.join()
}
run().then(result => { document.body.dataset.result = result })
  .catch(error => { document.body.dataset.result = error.message })
