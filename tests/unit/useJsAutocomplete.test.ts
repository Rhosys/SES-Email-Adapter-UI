import { describe, it, expect } from 'vitest'
import { useJsAutocomplete } from '@/composables/useJsAutocomplete'

function suggestionsFor(text: string): string[] {
  const textarea = document.createElement('textarea')
  document.body.appendChild(textarea)
  textarea.value = text
  textarea.setSelectionRange(text.length, text.length)
  const autocomplete = useJsAutocomplete()
  textarea.addEventListener('input', autocomplete.onInput)
  textarea.dispatchEvent(new Event('input'))
  textarea.remove()
  return autocomplete.filtered.value.map((c) => c.path)
}

describe('useJsAutocomplete — signal properties a rule receives', () => {
  it('suggests signal.unsubscribe', () => {
    expect(suggestionsFor('return signal.unsub')).toContain('signal.unsubscribe')
  })

  it('suggests signal.hasCalendarInvite', () => {
    expect(suggestionsFor('return signal.hasCal')).toContain('signal.hasCalendarInvite')
  })
})
