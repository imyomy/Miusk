import { useState } from 'react'
import { createRoot } from 'react-dom/client'
import {
  Outlet,
  RouterProvider,
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  useRouter,
} from '@tanstack/react-router'
import { TaskHistory, useTaskLayer } from '../src/hooks/task-history'

function Page({ slug }) {
  const router = useRouter()
  const [detail, setDetail] = useTaskLayer('detail')
  const [editor, setEditor] = useTaskLayer('editor')
  return (
    <main data-page={slug}>
      <span id="detail" data-value={detail ?? ''} />
      <span id="editor" data-value={editor ?? ''} />
      <button id="open-detail" onClick={() => setDetail('a')}>open detail</button>
      <button id="change-detail" onClick={() => setDetail('b')}>change detail</button>
      <button id="close-detail" onClick={() => setDetail(null)}>close detail</button>
      <button id="open-editor" onClick={() => setEditor('tags')}>open editor</button>
      <button id="close-editor" onClick={() => setEditor(null)}>close editor</button>
      <button id="back" onClick={() => router.history.back()}>back</button>
      <button id="forward" onClick={() => router.history.forward()}>forward</button>
      <button id="replace-other" onClick={() => void router.navigate({ to: '/other', replace: true })}>replace other</button>
    </main>
  )
}
const rootRoute = createRootRoute({
  component: () => <Outlet />,
})
const indexRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/',
  component: () => <Page slug="index" />,
})
const otherRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/other',
  component: () => <Page slug="other" />,
})
const routeTree = rootRoute.addChildren([indexRoute, otherRoute])
const router = createRouter({
  routeTree,
  history: createMemoryHistory({ initialEntries: ['/other', '/'], initialIndex: 1 }),
})
const root = createRoot(document.body.appendChild(document.createElement('div')))

let remountKey = 0
function Host() {
  const [key, setKey] = useState(0)
  window.__remount = () => {
    remountKey += 1
    setKey(remountKey)
  }
  return (
    <TaskHistory key={key}>
      <RouterProvider router={router} />
    </TaskHistory>
  )
}
root.render(<Host />)
const wait = ms => new Promise(resolve => setTimeout(resolve, ms))
const attr = id => document.getElementById(id)?.getAttribute('data-value') || null
const click = async id => {
  document.getElementById(id).click()
  await wait(60)
}
const result = async () => {
  await wait(120)
  if (attr('detail') !== null || attr('editor') !== null) throw new Error('initial state')
  await click('open-detail')
  if (attr('detail') !== 'a') throw new Error('open detail')
  await click('open-editor')
  if (attr('editor') !== 'tags') throw new Error('open editor')
  await click('back')
  if (attr('editor') !== null || attr('detail') !== 'a') throw new Error('back editor')
  await click('back')
  if (attr('detail') !== null) throw new Error('back detail')
  await click('forward')
  if (attr('detail') !== 'a' || attr('editor') !== null) throw new Error('forward detail')
  await click('close-detail')
  if (attr('detail') !== null) throw new Error('manual close')
  if (!location.hash && document.querySelector('[data-page="index"]') === null) throw new Error('landing')
  await click('back')
  if (!document.querySelector('[data-page="other"]')) throw new Error('next back not previous page')
  await click('forward')
  if (!document.querySelector('[data-page="index"]') || attr('detail') !== null) throw new Error('forward list')
  await click('forward')
  if (attr('detail') !== 'a') throw new Error('forward layered detail')
  await click('change-detail')
  if (attr('detail') !== 'b') throw new Error('replace detail')
  await click('close-detail')
  await click('open-detail')
  window.__remount()
  await wait(120)
  if (attr('detail') !== null) throw new Error('remount clears session')
  await click('open-detail')
  if (attr('detail') !== 'a') throw new Error('reopen after remount')
  await click('replace-other')
  if (!document.querySelector('[data-page="other"]')) throw new Error('replace other landing')
  if (attr('detail') !== null) throw new Error('replace clears task')
  await click('back')
  if (!document.querySelector('[data-page="index"]')) throw new Error('back after replace')
  return 'passed'
}
result().then(value => { document.body.dataset.result = value })
  .catch(error => { document.body.dataset.result = error.message })
