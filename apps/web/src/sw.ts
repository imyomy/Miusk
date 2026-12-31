/// <reference lib="webworker" />
import {
  CacheFirst,
  CacheableResponsePlugin,
  ExpirationPlugin,
  NetworkOnly,
  Serwist,
} from 'serwist'
import type { PrecacheEntry, SerwistGlobalConfig } from 'serwist'
import { isCacheableStaticAsset, isNetworkOnlyRequest } from './sw-rules'

declare global {
  interface WorkerGlobalScope extends SerwistGlobalConfig {
    __SW_MANIFEST: (PrecacheEntry | string)[] | undefined
  }
}

declare const self: ServiceWorkerGlobalScope

const STATIC_CACHE_NAME = 'miusk-static-v1'
const OFFLINE_FALLBACK_URL = '/offline.html'

// Remove legacy shared artwork caches; protected media is never cached by the SW.
self.addEventListener('activate', (event) => {
  event.waitUntil(
    Promise.all([
      caches.delete('miusk-artworks-v1'),
      caches.delete('miusk-artworks-v2'),
    ]),
  )
})

interface StaticRouteRule {
  condition: { urlPattern: string | URLPattern }
  source: 'network'
}

type InstallEventWithStaticRouting = ExtendableEvent & {
  addRoutes?: (routes: StaticRouteRule | StaticRouteRule[]) => Promise<void>
}

// Chrome 123+ Static Routing API bypasses the SW thread for API, SSE and Range audio.
self.addEventListener('install', (event) => {
  const routingEvent = event as InstallEventWithStaticRouting
  if (typeof routingEvent.addRoutes !== 'function') return
  routingEvent
    .addRoutes([{ condition: { urlPattern: '/api/*' }, source: 'network' }])
    .catch(() => {
      // Ignore if pattern syntax is rejected by a browser engine.
    })
})

const serwist = new Serwist({
  precacheEntries: self.__SW_MANIFEST,
  skipWaiting: false,
  clientsClaim: true,
  navigationPreload: true,
  precacheOptions: {
    cleanupOutdatedCaches: true,
  },
  runtimeCaching: [
    // SPA navigations and all API/auth/media/ticket requests stay network-only.
    {
      matcher: ({ request, url }) => isNetworkOnlyRequest(request, url),
      handler: new NetworkOnly(),
    },
    {
      matcher: ({ request, url }) =>
        isCacheableStaticAsset(request, url, self.location.origin),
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
