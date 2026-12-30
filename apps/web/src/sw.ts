/// <reference lib="webworker" />
import {
  CacheFirst,
  CacheableResponsePlugin,
  ExpirationPlugin,
  NetworkOnly,
  Serwist,
} from 'serwist'
import type { PrecacheEntry, SerwistGlobalConfig, SerwistPlugin } from 'serwist'
import { isCacheableArtworkUrl } from './lib/artwork-url'

declare global {
  interface WorkerGlobalScope extends SerwistGlobalConfig {
    __SW_MANIFEST: (PrecacheEntry | string)[] | undefined
  }
}

declare const self: ServiceWorkerGlobalScope

const STATIC_CACHE_NAME = 'miusk-static-v1'
const ARTWORK_CACHE_NAME = 'miusk-artworks-v2'
const OFFLINE_FALLBACK_URL = '/offline.html'

// 移除旧版按 URL 共享的遗留封面缓存，新缓存由下方运行时策略统一管理。
self.addEventListener('activate', (event) => {
  event.waitUntil(caches.delete('miusk-artworks-v1'))
})

interface StaticRouteRule {
  condition: { urlPattern: string | URLPattern }
  source: 'network'
}

type InstallEventWithStaticRouting = ExtendableEvent & {
  addRoutes?: (routes: StaticRouteRule | StaticRouteRule[]) => Promise<void>
}

// Chrome 123+ Static Routing API: bypass SW thread for SSE, RPC, and Range audio streams,
// keeping the artwork route on the normal fetch path.
self.addEventListener('install', (event) => {
  const routingEvent = event as InstallEventWithStaticRouting
  if (typeof routingEvent.addRoutes !== 'function') return

  routingEvent.waitUntil(
    routingEvent
      .addRoutes([
        { condition: { urlPattern: '/api/scans/*' }, source: 'network' },
        { condition: { urlPattern: '/api/tracks/*' }, source: 'network' },
        { condition: { urlPattern: '/api/avatars/*' }, source: 'network' },
        { condition: { urlPattern: '/api/match-cover/*' }, source: 'network' },
        { condition: { urlPattern: '/_serverFn/*' }, source: 'network' },
      ])
      .catch(() => {
        // Ignore if pattern syntax is rejected by a browser engine.
      }),
  )
})

const imageResponsePlugin: SerwistPlugin = {
  cacheWillUpdate: async ({ response }) =>
    response.headers.get('content-type')?.toLowerCase().startsWith('image/')
      ? response
      : null,
}

const serwist = new Serwist({
  precacheEntries: self.__SW_MANIFEST,
  skipWaiting: false,
  clientsClaim: true,
  navigationPreload: true,
  precacheOptions: {
    cleanupOutdatedCaches: true,
  },
  runtimeCaching: [
    // Never cache authenticated SSR HTML navigations; fall back to offline.html when unreachable.
    {
      matcher: ({ request, url }) =>
        request.mode === 'navigate' &&
        !url.pathname.startsWith('/api/') &&
        !url.pathname.startsWith('/_serverFn/'),
      handler: new NetworkOnly(),
    },
    // Runtime cache for hashed assets & font subsets excluded from precache.
    {
      matcher: ({ request, url }) =>
        request.method === 'GET' &&
        url.origin === self.location.origin &&
        url.pathname.startsWith('/assets/'),
      handler: new CacheFirst({
        cacheName: STATIC_CACHE_NAME,
        plugins: [
          new CacheableResponsePlugin({ statuses: [200] }),
          new ExpirationPlugin({
            maxEntries: 120,
            maxAgeSeconds: 30 * 24 * 60 * 60,
          }),
        ],
      }),
    },
    // Shared same-origin artwork cache; cache misses go through the private auth proxy.
    {
      matcher: ({ request, url }) =>
        request.method === 'GET' &&
        url.origin === self.location.origin &&
        !request.headers.has('range') &&
        isCacheableArtworkUrl(url),
      handler: new CacheFirst({
        cacheName: ARTWORK_CACHE_NAME,
        plugins: [
          new CacheableResponsePlugin({ statuses: [200] }),
          imageResponsePlugin,
          new ExpirationPlugin({
            maxEntries: 300,
            maxAgeSeconds: 14 * 24 * 60 * 60,
            purgeOnQuotaError: true,
          }),
        ],
      }),
    },
  ],
  fallbacks: {
    entries: [
      {
        url: OFFLINE_FALLBACK_URL,
        matcher: ({ request }) => request.destination === 'document',
      },
    ],
  },
})

serwist.addEventListeners()
