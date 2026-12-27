import { expect, test } from 'bun:test'
import { renderToStaticMarkup } from 'react-dom/server'
import { Progress, ProgressIndicator, ProgressTrack } from '../src/components/ui/progress'
import { Slider } from '../src/components/ui/slider'
import { Spinner } from '../src/components/ui/spinner'
import { FieldPrimitive, Textarea } from '../src/components/ui/textarea'

test('slider names reach the focusable range inputs, with per-thumb labels taking precedence', () => {
  const single = renderToStaticMarkup(<Slider aria-label="播放进度" defaultValue={10} />)
  expect(single).toMatch(/<input\b[^>]*aria-label="播放进度"/)
  const range = renderToStaticMarkup(
    <Slider aria-label="速度" defaultValue={[30, 60]} getAriaLabel={i => i ? '最大' : '最小'} />,
  )
  expect(range).toMatch(/<input\b[^>]*aria-label="最小"/)
  expect(range).toMatch(/<input\b[^>]*aria-label="最大"/)
})

test('textarea respects field-level disabled state and name', () => {
  const html = renderToStaticMarkup(
    <FieldPrimitive.Root disabled name="lyrics">
      <Textarea disabled={false} name="ignored" defaultValue="draft" />
    </FieldPrimitive.Root>,
  )
  expect(html).toMatch(/<textarea\b[^>]*disabled/)
  expect(html).toMatch(/<textarea\b[^>]*name="lyrics"[^>]*>draft<\/textarea>/)
})

test('progress indicator inherits the closest track variant', () => {
  const html = renderToStaticMarkup(
    <Progress value={50} variant="warning">
      <ProgressTrack variant="success"><ProgressIndicator /></ProgressTrack>
    </Progress>,
  )
  expect(html).toMatch(/data-slot="progress-indicator"[^>]*data-variant="success"/)
})

test('expressive spinner has a visible path before motion loads', () => {
  const html = renderToStaticMarkup(<Spinner variant="expressive" />)
  expect(html).toMatch(/<path\b[^>]* d="M[\d. ]+L/)
})
