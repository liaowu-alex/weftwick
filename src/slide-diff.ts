/** Logical slides follow the editor headings, before PPTX pagination. */
export function slidePages(content: string) {
  return content
    .replace(/\r\n?/g, '\n')
    .split(/(?=^##[ \t]+\S)/gm)
    .map((text) => text.trim())
    .filter(Boolean)
}

export function slideDiff(before: string, after: string) {
  const oldPages = slidePages(before)
  const newPages = slidePages(after)
  const pages = Array.from({ length: Math.max(oldPages.length, newPages.length) }, (_, i) => {
    const oldText = oldPages[i] ?? ''
    const newText = newPages[i] ?? ''
    return { index: i + 1, oldText, newText, changed: oldText !== newText }
  })
  return { pages, changedCount: pages.filter((page) => page.changed).length }
}
