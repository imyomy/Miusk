import { useState } from 'react'
import type { KeyboardEvent } from 'react'

export function useSearchComposition() {
  const [composing, setComposing] = useState(false)

  const inputProps = {
    onCompositionStart: () => setComposing(true),
    onCompositionEnd: () => setComposing(false),
    onKeyDownCapture: (event: KeyboardEvent<HTMLInputElement>) => {
      if (event.key !== 'Enter' && event.key !== 'Escape') return
      if (composing || event.nativeEvent.isComposing || event.keyCode === 229) {
        // Let the IME handle the key without selecting a result or closing a dialog.
        event.stopPropagation()
      }
    },
  }

  return { composing, inputProps }
}
