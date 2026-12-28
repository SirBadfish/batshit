// @vitest-environment node
import { describe, expect, it } from 'vitest'
import { applySvgPaintColor, sanitizeIconSvg } from './svgSanitizer'

const icon = '<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" viewBox="0 0 16 16"><defs><linearGradient id="paint"><stop stop-color="currentColor"/></linearGradient><path id="shape" fill="none"/></defs><use xlink:href="#shape" fill="url(#paint)"/></svg>'

describe('SVG icon parser and serializer', () => {
  it('preserves XML case, namespaces and local references while stripping non-rendering content', () => {
    const withMetadata = icon
      .replace('<defs>', '<!-- a comment --><defs><metadata><title>internal title</title></metadata>')
      .replace('viewBox=', 'style="width:1em" data-extra="label" viewBox=')
    expect(sanitizeIconSvg(withMetadata)).toBe(icon)
  })

  it.each(['metadata', 'title', 'desc', 'g'])('requires the SVG itself as the root, outside %s', tag => {
    expect(() => sanitizeIconSvg(`<${tag}>${icon}</${tag}>`)).toThrow('root element')
  })

  it('accepts a single root with a comment but refuses multiple root elements', () => {
    expect(sanitizeIconSvg(`<!-- icon -->${icon}`)).toBe(icon)
    expect(() => sanitizeIconSvg(icon + icon)).toThrow('root element')
  })

  it('preserves saved SVG paint rules when rendering a color override', () => {
    const color = '#1B2C3D'
    const recolored = applySvgPaintColor(sanitizeIconSvg(icon), color)
    expect(recolored).toBe(icon.replace('viewBox="0 0 16 16"', `viewBox="0 0 16 16" fill="${color}"`)
      .replace('stop-color="currentColor"', `stop-color="${color}"`))
    const brandPaint = icon.replace('currentColor', '#2111EE')
    expect(applySvgPaintColor(brandPaint, color)).toBe(brandPaint)
    expect(applySvgPaintColor(brandPaint, color, { force: true })).toContain('fill="none"')
  })

  it('omits an ordinary XML declaration outside the SVG', () => {
    expect(sanitizeIconSvg(`<?xml version="1.0" encoding="UTF-8"?>\n${icon}`)).toBe(icon)
  })

  it.each([
    '<?x ><svg onload=alert(1)>?>',
    '<?x ><script>alert(1)</script>?>',
    '<?x ><img src=x onerror=alert(1)>?>',
    '<?xml-stylesheet type="text/css" href="https://example.test/x.css"?>',
    '<?xml-stylesheet type="text/css" href="https://example.test/x.css"??>',
    '<!foo bar>',
    '<![CDATA[<script>alert(1)</script>]]>',
    '<g><!--note--><?x note?></g>',
    '<metadata><![CDATA[hidden]]></metadata>'
  ])('rejects non-element XML instructions and CDATA inside the SVG: %s', body => {
    const source = `<svg xmlns="http://www.w3.org/2000/svg">${body}<path d="M0 0"/></svg>`
    expect(() => sanitizeIconSvg(source)).toThrow('directives or CDATA')
  })

  it.each([
    ['<!DOCTYPE svg><svg/>', 'document type or entity declarations'],
    ['<svg><script/></svg>', 'cannot include <script> elements'],
    ['<svg><path onload="handler"/></svg>', 'event handler attributes'],
    ['<svg><use href="https://images.example/shape.svg#shape"/></svg>', 'external or executable URLs']
  ])('rejects out-of-policy SVG %s', (source, reason) => {
    expect(() => sanitizeIconSvg(source)).toThrow(reason)
  })
})
