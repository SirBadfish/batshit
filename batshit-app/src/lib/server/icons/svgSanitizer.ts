import { render } from 'dom-serializer'
import { isTag, type Element } from 'domhandler'
import { findAll, removeElement } from 'domutils'
import { parseDocument } from 'htmlparser2'

import { IconLibraryError } from './iconLibraryErrors'

const SAFE_SVG_TAGS = new Set([
  'svg',
  'g',
  'defs',
  'filter',
  'feblend',
  'fecolormatrix',
  'fecomposite',
  'feflood',
  'fegaussianblur',
  'feoffset',
  'path',
  'circle',
  'rect',
  'ellipse',
  'line',
  'polyline',
  'polygon',
  'lineargradient',
  'radialgradient',
  'stop',
  'clippath',
  'mask',
  'use'
])

const STRIPPED_TEXT_TAGS = new Set(['metadata', 'title', 'desc'])

const SAFE_SVG_ATTRIBUTES = new Set([
  'aria-hidden',
  'clip-path',
  'clip-rule',
  'color',
  'color-interpolation-filters',
  'cx',
  'cy',
  'd',
  'fill',
  'fill-opacity',
  'fill-rule',
  'filter',
  'filterunits',
  'focusable',
  'flood-opacity',
  'fx',
  'fy',
  'gradienttransform',
  'gradientunits',
  'height',
  'href',
  'id',
  'in',
  'in2',
  'k2',
  'k3',
  'mask',
  'maskunits',
  'offset',
  'opacity',
  'operator',
  'points',
  'preserveaspectratio',
  'r',
  'result',
  'role',
  'rx',
  'ry',
  'shape-rendering',
  'stop-color',
  'stop-opacity',
  'stroke',
  'stroke-dasharray',
  'stroke-dashoffset',
  'stroke-linecap',
  'stroke-linejoin',
  'stroke-miterlimit',
  'stroke-opacity',
  'stroke-width',
  'stddeviation',
  'transform',
  'values',
  'viewbox',
  'width',
  'x',
  'x1',
  'x2',
  'xlink:href',
  'xmlns',
  'xmlns:xlink',
  'y',
  'y1',
  'y2'
])

const UNSAFE_URL_PATTERN = /\b(?:javascript|data|http|https|file|ftp|blob):/i
const LOCAL_FRAGMENT_URL_PATTERN = /^url\(\s*(['"]?)#[A-Za-z0-9_.:-]+\1\s*\)$/i
const HEX_COLOR_PATTERN = /^#?([0-9a-f]{3}|[0-9a-f]{6})$/i
const PAINT_ATTRIBUTES = ['fill', 'stroke', 'color', 'stop-color'] as const

function assertNoUnsafeSvgText(svgText: string) {
  const lowered = svgText.toLowerCase()
  if (lowered.includes('<!doctype') || lowered.includes('<!entity')) {
    throw new IconLibraryError('SVG icon uploads cannot include document type or entity declarations')
  }
}

function assertSafeAttributeValue(attrName: string, attrValue: string) {
  const trimmed = attrValue.trim()
  const lowered = trimmed.toLowerCase()

  if (UNSAFE_URL_PATTERN.test(lowered)) {
    throw new IconLibraryError('SVG icon uploads cannot reference external or executable URLs')
  }

  if ((attrName === 'href' || attrName === 'xlink:href') && trimmed && !trimmed.startsWith('#')) {
    throw new IconLibraryError('SVG icon uploads can only use local fragment references')
  }

  if (lowered.includes('url(') && !LOCAL_FRAGMENT_URL_PATTERN.test(trimmed)) {
    throw new IconLibraryError('SVG icon uploads can only use local fragment paint references')
  }
}

export function sanitizeIconSvg(svgText: string) {
  assertNoUnsafeSvgText(svgText)

  const document = parseDocument(svgText, { xmlMode: true })
  // The element we return must also be the sole document element we check.
  const roots = document.children.filter(isTag)
  const svg = roots[0]
  if (roots.length !== 1 || svg?.name !== 'svg') {
    throw new IconLibraryError('SVG icon uploads must contain an <svg> root element')
  }

  // These nodes bypass the element allowlist and serialize verbatim. Inspect the
  // entire icon before stripping metadata, leaving the document prolog outside.
  for (const element of findAll(() => true, [svg])) {
    if (element.children.some(child => child.type === 'directive' || child.type === 'cdata')) {
      throw new IconLibraryError('SVG icon uploads cannot include directives or CDATA')
    }
  }

  const stripped = findAll(element => STRIPPED_TEXT_TAGS.has(element.name), svg.children)
  for (const element of stripped) removeElement(element)

  for (const element of findAll(() => true, [svg])) {
    for (const child of element.children.filter(node => node.type === 'comment')) {
      removeElement(child)
    }

    const tagName = element.name.toLowerCase()
    if (!SAFE_SVG_TAGS.has(tagName)) {
      throw new IconLibraryError(`SVG icon uploads cannot include <${tagName}> elements`)
    }

    for (const [name, value] of Object.entries(element.attribs)) {
      const attrName = name.toLowerCase()

      if (attrName.startsWith('on')) {
        throw new IconLibraryError('SVG icon uploads cannot include event handler attributes')
      }

      if (!SAFE_SVG_ATTRIBUTES.has(attrName)) {
        delete element.attribs[name]
        continue
      }

      if (attrName === 'xmlns' || attrName === 'xmlns:xlink') {
        continue
      }

      assertSafeAttributeValue(attrName, value)
    }
  }

  const serialized = render(svg, { xmlMode: true })
  if (!serialized.includes('<svg')) {
    throw new IconLibraryError('SVG icon uploads could not be sanitized')
  }

  return serialized
}

export function normalizeIconHexColor(input: unknown): string | null {
  if (typeof input !== 'string') return null
  const match = input.trim().match(HEX_COLOR_PATTERN)
  if (!match) return null

  const raw = match[1]
  const expanded =
    raw.length === 3
      ? raw
          .split('')
          .map((character) => `${character}${character}`)
          .join('')
      : raw

  return `#${expanded.toUpperCase()}`
}

function isNonePaint(value: string) {
  const normalized = value.trim().toLowerCase()
  return normalized === 'none' || normalized === 'transparent'
}

function isCurrentColorPaint(value: string) {
  return value.trim().toLowerCase() === 'currentcolor'
}

function isLocalPaintReference(value: string) {
  return LOCAL_FRAGMENT_URL_PATTERN.test(value.trim())
}

function isExplicitPaint(value: string) {
  const trimmed = value.trim()
  if (!trimmed) return false
  if (isNonePaint(trimmed) || isCurrentColorPaint(trimmed) || isLocalPaintReference(trimmed)) return false
  return true
}

function svgHasExplicitPaint(elements: Element[]): boolean {
  return elements.some(({ attribs }) => PAINT_ATTRIBUTES.some(name => {
    const value = attribs[name]
    return typeof value === 'string' && isExplicitPaint(value)
  }))
}

export function applySvgPaintColor(
  svgText: string,
  color: string | null | undefined,
  options: { force?: boolean } = {}
) {
  const normalizedColor = normalizeIconHexColor(color)
  if (!normalizedColor) return svgText

  const document = parseDocument(svgText, { xmlMode: true })
  const elements = findAll(() => true, document.children)
  const svg = elements.find(element => element.name === 'svg')
  if (!svg) return svgText

  if (!options.force && svgHasExplicitPaint(elements)) {
    return svgText
  }

  let hasFillPaint = false
  let hasStrokePaint = false
  for (const { attribs } of elements) {
    if (typeof attribs.fill === 'string' && !isNonePaint(attribs.fill)) hasFillPaint = true
    if (typeof attribs.stroke === 'string' && !isNonePaint(attribs.stroke)) hasStrokePaint = true

    for (const attrName of PAINT_ATTRIBUTES) {
      const value = attribs[attrName]
      if (typeof value !== 'string' || isNonePaint(value)) continue
      if (options.force || isCurrentColorPaint(value)) {
        attribs[attrName] = normalizedColor
      }
    }
  }

  const rootFill = svg.attribs.fill
  if ((!rootFill || isCurrentColorPaint(rootFill)) && (hasFillPaint || !hasStrokePaint)) {
    svg.attribs.fill = normalizedColor
  }

  return render(svg, { xmlMode: true })
}
