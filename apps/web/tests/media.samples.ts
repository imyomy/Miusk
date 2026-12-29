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
  datePrecision: { code: 'TAG_DATE_PRECISION', message: 'ID3v2.3 cannot write year-month' },
  commentAmbiguous: { code: 'TAG_COMMENT_AMBIGUOUS', message: 'Multiple COMM frames' },
  commentProtected: { code: 'TAG_COMMENT_PROTECTED', message: 'Described COMM protected' },
} satisfies Record<string, ApiErrorResponse>
