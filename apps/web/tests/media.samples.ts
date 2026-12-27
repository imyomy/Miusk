import type { ApiErrorResponse, TrackMedia } from '@miusk/shared'

export const mediaSample = {
  revision: 1, lyrics: '', artworkId: 'cover', albumRevisions: { a: 1, b: 2 },
  pendingTags: ['title', 'artworkId', 'lyrics'], writebackStatus: 'PENDING_WRITE',
} satisfies TrackMedia

export const errors = {
  conflict: { code: 'METADATA_VERSION_CONFLICT', message: 'Metadata changed' },
  recovery: { code: 'TAG_RECOVERY_REQUIRED', message: 'Check backup .miusk-123.bak' },
  failure: { code: 'TAG_WRITE_FAILED', message: 'Tag write failed' },
  readonly: { code: 'TAG_READ_ONLY', message: 'Library is not writable' },
} satisfies Record<string, ApiErrorResponse>
