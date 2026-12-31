import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { flushSync } from 'react-dom'
import { createRoot } from 'react-dom/client'
import { SessionSync } from '../src/components/layout/session-sync'

const wait = (ms = 0) => new Promise(resolve => setTimeout(resolve, ms))

function check(condition, message) {
  if (!condition) {
    document.body.dataset.result = message
    throw new Error(message)
  }
}

async function main() {
  window.__cleared = []
  const firstClient = {}
  const subscribers = new Set()
  let snapshot = {
    status: 'ready',
    userId: 'alice',
    connection: { client: firstClient, serverUrl: 'https://music.example' },
    targetUrl: 'https://music.example',
    error: null,
  }
  window.__runtime = {
    getSnapshot: () => snapshot,
    subscribe(listener) {
      subscribers.add(listener)
      return () => subscribers.delete(listener)
    },
    replaceClient(client) {
      snapshot = {
        ...snapshot,
        userId: 'bob',
        connection: { ...snapshot.connection, client },
      }
      for (const listener of [...subscribers]) listener(snapshot)
    },
  }
  window.__router = {
    state: { location: { pathname: '/tracks', searchStr: '?q=jazz' } },
    cleared: 0,
    invalidated: 0,
    navigations: [],
    clearCache() {
      this.cleared += 1
    },
    invalidate() {
      this.invalidated += 1
      return Promise.resolve()
    },
    navigate(options) {
      this.navigations.push(options)
      return Promise.resolve()
    },
  }

  const queryClient = new QueryClient()
  const root = createRoot(document.body)
  flushSync(() => root.render(
    <QueryClientProvider client={queryClient}>
      <SessionSync />
    </QueryClientProvider>,
  ))
  await wait()

  queryClient.setQueryData(['probe'], { ok: true })
  function setUser(userId) {
    snapshot = { ...snapshot, userId, loss: userId ? undefined : 'unauthorized' }
    for (const listener of subscribers) listener(snapshot)
  }
  setUser(null)
  await wait()
  check(queryClient.getQueryCache().getAll().length === 0, 'loss did not clear query cache')
  check(window.__router.cleared === 1, 'loss did not clear router cache')
  check(window.__router.invalidated === 0, 'loss triggered invalidation loop')
  const navigation = window.__router.navigations[0]
  check(
    window.__router.navigations.length === 1 &&
      navigation.to === '/login' &&
      navigation.search?.redirect === '/tracks?q=jazz' &&
      navigation.replace === true &&
      navigation.ignoreBlocker === true,
    'loss did not navigate to login with redirect and ignoreBlocker',
  )

  window.__router.state.location = { pathname: '/login', searchStr: '' }
  setUser(null)
  await wait()
  check(window.__router.navigations.length === 1, 'loss navigated away from login')

  queryClient.setQueryData(['probe'], { ok: true })
  setUser('alice')
  check(queryClient.getQueryCache().getAll().length === 0, 'login did not clear queries')
  check(window.__router.invalidated === 0, 'login triggered invalidation')
  check(window.__router.navigations.length === 1, 'login navigated')

  const secondClient = {}
  window.__router.state.location = { pathname: '/tracks', searchStr: '' }
  queryClient.setQueryData(['probe'], { ok: true })
  window.__runtime.replaceClient(secondClient)
  await wait()
  check(queryClient.getQueryCache().getAll().length === 0, 'client swap did not clear queries')
  check(window.__router.invalidated === 1, 'client swap did not re-evaluate protected route')

  setUser(null)
  await wait()
  check(window.__router.navigations.length === 2, 'new client loss did not navigate')
  check(window.__router.navigations[1].to === '/login', 'new client loss went to wrong route')

  setUser('bob')
  snapshot = { ...snapshot, userId: null, loss: 'logout' }
  for (const listener of subscribers) listener(snapshot)
  await wait()
  check(window.__router.navigations.length === 3, 'logout did not navigate')
  check(
    window.__router.navigations[2].to === '/login' &&
      window.__router.navigations[2].ignoreBlocker === true &&
      !window.__router.navigations[2].search?.redirect,
    'logout included redirect or missed ignoreBlocker',
  )

  document.body.dataset.result = 'passed'
  root.unmount()
}

main().catch(error => {
  document.body.dataset.result = error instanceof Error ? error.message : String(error)
  throw error
})
