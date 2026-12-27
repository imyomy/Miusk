import { createRoot } from 'react-dom/client'
import { CommandPalette } from '../src/components/layout/command-palette'

window.starts = []
let closes = 0
createRoot(document.body).render(
  <CommandPalette open user={{ permissions: ['LIBRARY_READ'] }} onOpenChange={open => { if (!open) closes++ }} />,
)
const wait = ms => new Promise(resolve => setTimeout(resolve, ms))
async function run() {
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
  type('lyrics:Hello')
  await wait(500)
  if (document.querySelector('mark')?.textContent !== 'Hello') return 'highlight'
  if (!document.body.textContent.includes('Artist · Album')) return 'album'
  enter(true)
  await wait(50)
  if (window.starts.join() !== '6.2') return 'shift-' + window.starts.join()
  document.querySelector('button[aria-label^="从"]').click()
  await wait(50)
  enter(false)
  await wait(50)
  return window.starts.join() === '6.2,6.2,0' ? 'passed' : 'starts-' + window.starts.join()
}
run().then(result => { document.body.dataset.result = result })
  .catch(error => { document.body.dataset.result = error.message })
