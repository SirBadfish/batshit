import { compile, selectAll } from 'css-select'
import { isTag, type AnyNode, type Element } from 'domhandler'
import { nextElementSibling, removeElement, textContent, uniqueSort } from 'domutils'
import { parse } from 'parse5'
import { adapter, type Htmlparser2TreeAdapterMap } from 'parse5-htmlparser2-tree-adapter'

export type VoiceHtmlQuery = (input: string | Element) => VoiceHtmlSelection

type NodePredicate = (index: number, node: Element) => boolean

/** The source readers pass fixed selectors. Keep HTML5 document repair and scope checks together. */
export function readVoiceHtml(source: string): VoiceHtmlQuery {
  const document = parse<Htmlparser2TreeAdapterMap>(source, { treeAdapter: adapter })
  return input => new VoiceHtmlSelection(typeof input === 'string'
    ? selectAll<AnyNode, Element>(input, document)
    : [input])
}

export class VoiceHtmlSelection {
  constructor(private readonly nodes: Element[]) {}

  get length(): number {
    return this.nodes.length
  }

  toArray(): Element[] {
    return this.nodes.slice()
  }

  find(selector: string): VoiceHtmlSelection {
    const children = this.nodes.flatMap(node => node.children)
    return new VoiceHtmlSelection(selectAll<AnyNode, Element>(selector, children, { context: this.nodes }))
  }

  children(selector?: string): VoiceHtmlSelection {
    const children = this.nodes.flatMap(node => node.children.filter(isTag))
    const selection = new VoiceHtmlSelection([...new Set(children)])
    return selector ? selection.filter(selector) : selection
  }

  parent(selector?: string): VoiceHtmlSelection {
    const parents = this.nodes.flatMap(({ parent }) => parent && isTag(parent) ? [parent] : [])
    const selection = new VoiceHtmlSelection([...new Set(parents)])
    return selector ? selection.filter(selector) : selection
  }

  hasAncestor(selector: string): boolean {
    const matches = compile<AnyNode, Element>(selector)
    return this.nodes.some(node => {
      for (let parent = node.parent; parent; parent = parent.parent) {
        if (matches(parent)) return true
      }
      return false
    })
  }

  nextUntil(selector: string): VoiceHtmlSelection {
    const matches = compile<AnyNode, Element>(selector)
    const siblings = new Set<Element>()
    for (const node of this.nodes) {
      for (let next = nextElementSibling(node); next && !matches(next); next = nextElementSibling(next)) {
        siblings.add(next)
      }
    }
    return new VoiceHtmlSelection([...siblings])
  }

  filter(selector: string | NodePredicate): VoiceHtmlSelection {
    if (typeof selector === 'function') {
      return new VoiceHtmlSelection(this.nodes.filter((node, index) => selector(index, node)))
    }
    return new VoiceHtmlSelection(this.nodes.filter(compile<AnyNode, Element>(selector)))
  }

  is(selector: string | VoiceHtmlSelection): boolean {
    if (typeof selector === 'string') return this.nodes.some(compile<AnyNode, Element>(selector))
    const otherNodes = new Set(selector.nodes)
    return this.nodes.some(node => otherNodes.has(node))
  }

  add(selection: VoiceHtmlSelection): VoiceHtmlSelection {
    return new VoiceHtmlSelection(uniqueSort([...this.nodes, ...selection.nodes]))
  }

  first(): VoiceHtmlSelection {
    return this.eq(0)
  }

  eq(index: number): VoiceHtmlSelection {
    const node = this.nodes.at(index)
    return new VoiceHtmlSelection(node ? [node] : [])
  }

  slice(start: number, end?: number): VoiceHtmlSelection {
    return new VoiceHtmlSelection(this.nodes.slice(start, end))
  }

  text(): string {
    return textContent(this.nodes)
  }

  textWithoutChildren(tag: string): string {
    return textContent(this.nodes.flatMap(node => node.children.filter(child => !isTag(child) || child.name !== tag)))
  }

  remove(): void {
    for (const node of this.nodes) removeElement(node)
  }
}
