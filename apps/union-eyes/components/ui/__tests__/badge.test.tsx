import { renderToString } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { Badge } from '../badge'

describe('Badge', () => {
  it('is an inline element: a paragraph may hold it, and the browser keeps the page the server sent', () => {
    const html = renderToString(<p>Dues <Badge variant="outline">Not available yet</Badge></p>)
    expect(html).toMatch(/^<p>.*<span class="[^"]*inline-flex[^"]*">Not available yet<\/span><\/p>$/)
    expect(html).not.toContain('<div')
  })
})
