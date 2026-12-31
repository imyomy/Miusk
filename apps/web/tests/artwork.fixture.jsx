import { createRoot } from 'react-dom/client'
import { ArtworkImage } from '../src/features/music/artwork'

const wait = (ms = 20) => new Promise(resolve => setTimeout(resolve, ms))

function check(condition, message) {
  if (!condition) {
    document.body.dataset.result = message
    throw new Error(message)
  }
}

async function waitUntil(predicate, message, tries = 100) {
  for (let i = 0; i < tries; i++) {
    if (predicate()) return
    await wait(20)
  }
  throw new Error(message)
}

async function main() {
  window.__requests = []
  window.__released = []
  window.__client = {}
  const observers = []
  class FakeIntersectionObserver {
    constructor(callback, options) {
      this.callback = callback
      this.options = options
      this.targets = []
      this.disconnected = false
      observers.push(this)
    }
    observe(target) {
      this.targets.push(target)
    }
    disconnect() {
      this.disconnected = true
      this.targets = []
    }
    intersect() {
      if (this.disconnected) return
      this.callback(this.targets.map(target => ({ isIntersecting: true, target })))
    }
  }
  window.IntersectionObserver = FakeIntersectionObserver
  const findObserver = (selector) =>
    observers.find(observer =>
      observer.targets.some(target => target.closest(selector)),
    )

  const root = createRoot(document.body)
  root.render(
    <div>
      <div id="near"><ArtworkImage artworkId="near" thumbnail className="size-10" /></div>
      <div style={{ height: '3000px' }} />
      <div id="far"><ArtworkImage artworkId="far" className="size-10" /></div>
      <div id="priority"><ArtworkImage artworkId="priority" priority className="size-10" /></div>
    </div>,
  )
  await wait()
  await waitUntil(() => window.__requests.some(item => item.id === 'priority'), 'priority artwork did not load')
  check(!window.__requests.some(item => item.id === 'near'), 'near artwork loaded before entering viewport')
  check(!window.__requests.some(item => item.id === 'far'), 'far artwork loaded eagerly')
  check(findObserver('#near'), 'near artwork was not observed')
  check(findObserver('#far'), 'far artwork was not observed')
  check(!findObserver('#priority'), 'priority artwork waited for intersection')
  check(document.querySelector('#far span') && !document.querySelector('#far img'), 'far placeholder missing')
  check(window.__requests.find(item => item.id === 'priority')?.size === null, 'priority did not request original')

  findObserver('#near').intersect()
  await waitUntil(() => window.__requests.some(item => item.id === 'near'), 'near artwork did not load after intersection')
  check(!window.__requests.some(item => item.id === 'far'), 'intersecting near loaded far artwork')
  check(window.__requests.find(item => item.id === 'near')?.size === 128, 'thumbnail size mismatch')
  await waitUntil(() => document.querySelector('#near img'), 'near image did not render')

  findObserver('#far').intersect()
  await waitUntil(() => window.__requests.some(item => item.id === 'far'), 'far artwork did not load after intersection')
  await waitUntil(() => document.querySelector('#far img'), 'far image did not render')
  check(window.__requests.find(item => item.id === 'far')?.size === null, 'far size mismatch')
  check(document.querySelector('#priority img'), 'priority image did not render')

  document.body.dataset.result = 'passed'
  root.unmount()
}

main().catch(error => {
  document.body.dataset.result = error instanceof Error ? error.message : String(error)
  throw error
})
