// Tekst zadatka: obični tekst, **podebljano** i formule između $…$ (podskup LaTeX-a).
// Parser vraća stablo; RichText ga crta kao MathML, a plainText daje zapis za
// <option> i čitače zaslona. Neispravna formula ostaje vidljiva kao izvorni tekst,
// a uvoznik je odbija (richTextErrors).

const LETTERS = {
  alpha: 'α', beta: 'β', gamma: 'γ', delta: 'δ', epsilon: 'ε', varepsilon: 'ε', zeta: 'ζ', eta: 'η', theta: 'θ',
  vartheta: 'ϑ', kappa: 'κ', lambda: 'λ', mu: 'μ', nu: 'ν', xi: 'ξ', pi: 'π', rho: 'ρ', sigma: 'σ', tau: 'τ',
  phi: 'φ', varphi: 'φ', chi: 'χ', psi: 'ψ', omega: 'ω', Gamma: 'Γ', Delta: 'Δ', Theta: 'Θ', Lambda: 'Λ',
  Sigma: 'Σ', Phi: 'Φ', Psi: 'Ψ', Omega: 'Ω', ell: 'ℓ', infty: '∞', hbar: 'ℏ', emptyset: '∅', degree: '°',
}
const OPERATORS = {
  cdot: '·', times: '×', div: '÷', pm: '±', mp: '∓', le: '≤', leq: '≤', ge: '≥', geq: '≥', ne: '≠', neq: '≠',
  approx: '≈', equiv: '≡', sim: '∼', propto: '∝', to: '→', rightarrow: '→', leftarrow: '←', Rightarrow: '⇒',
  Leftrightarrow: '⇔', leftrightarrow: '↔', rightleftharpoons: '⇌', uparrow: '↑', downarrow: '↓', in: '∈',
  notin: '∉', cup: '∪', cap: '∩', subset: '⊂', subseteq: '⊆', land: '∧', lor: '∨', neg: '¬', lnot: '¬',
  forall: '∀', exists: '∃', perp: '⊥', parallel: '∥', angle: '∠', sum: '∑', int: '∫', partial: '∂',
  ldots: '…', dots: '…', cdots: '⋯', mid: '∣', therefore: '∴', vdash: '⊢', models: '⊨',
}
const FUNCTIONS = new Set(['sin', 'cos', 'tan', 'tg', 'ctg', 'log', 'ln', 'lim', 'max', 'min', 'arcsin', 'arccos', 'arctan'])
const ACCENTS = { vec: '→', bar: '¯', overline: '¯', hat: '^', dot: '˙' }
const SPACES = { ',': '0.17em', ';': '0.28em', ' ': '0.33em', quad: '1em', qquad: '2em' }
const ESCAPED = new Set(['%', '$', '{', '}', '#', '&', '_'])

function tokenize(source) {
  const tokens = []
  const pattern = /\\([A-Za-z]+|.)|\d+(?:[.,]\d+)*|\s+|[\s\S]/gu
  for (const match of source.matchAll(pattern)) {
    if (match[1] !== undefined) tokens.push({ command: match[1] })
    else if (!/^\s+$/.test(match[0])) tokens.push({ text: match[0], end: match.index + match[0].length })
    else tokens.push({ space: true })
  }
  return tokens
}

export function parseMath(source) {
  const tokens = tokenize(source)
  let at = 0
  const skip = () => { while (tokens[at]?.space) at += 1 }

  function group() {
    skip()
    if (tokens[at]?.text !== '{') return atom()
    at += 1
    const items = row('}')
    if (tokens[at]?.text !== '}') throw new Error('nedostaje }')
    at += 1
    return { kind: 'row', items }
  }

  // Sadržaj \mathrm i \text je doslovan tekst, uz indekse (npr. \mathrm{H_2O}).
  function upright(keepSpaces) {
    skip()
    if (tokens[at]?.text !== '{') throw new Error('očekuje se {')
    at += 1
    const items = []
    let word = ''
    const flush = () => { if (word) items.push({ kind: 'text', value: word }); word = '' }
    while (at < tokens.length && tokens[at].text !== '}') {
      const token = tokens[at]
      if (token.space) { if (keepSpaces) word += ' '; at += 1 }
      else if (token.text === '_' || token.text === '^') {
        flush()
        items.push(scripts(items.pop() ?? { kind: 'row', items: [] }))
      } else if (token.command !== undefined || token.text === '{') { flush(); items.push(atom()) }
      else { word += token.text; at += 1 }
    }
    if (tokens[at]?.text !== '}') throw new Error('nedostaje }')
    at += 1
    flush()
    return { kind: 'row', items }
  }

  function atom() {
    skip()
    const token = tokens[at]
    if (!token) throw new Error('nedopuštena formula')
    if (token.text === '{') return group()
    at += 1
    if (token.command !== undefined) {
      const name = token.command
      if (LETTERS[name]) return { kind: 'id', value: LETTERS[name] }
      if (OPERATORS[name]) return { kind: 'op', value: OPERATORS[name] }
      if (FUNCTIONS.has(name)) return { kind: 'text', value: name, fn: true }
      if (ACCENTS[name]) return { kind: 'over', accent: ACCENTS[name], base: group() }
      if (SPACES[name]) return { kind: 'space', width: SPACES[name] }
      if (ESCAPED.has(name)) return { kind: 'op', value: name }
      if (name === 'frac' || name === 'dfrac') return { kind: 'frac', top: group(), bottom: group() }
      if (name === 'sqrt') {
        skip()
        if (tokens[at]?.text !== '[') return { kind: 'sqrt', base: group() }
        at += 1
        const degree = { kind: 'row', items: row(']') }
        if (tokens[at]?.text !== ']') throw new Error('nedostaje ]')
        at += 1
        return { kind: 'root', degree, base: group() }
      }
      if (name === 'mathrm') return upright(false)
      if (name === 'text') return upright(true)
      if (name === 'left' || name === 'right') return atom()
      throw new Error(`nepoznata naredba \\${name}`)
    }
    const value = token.text
    if (/^\d/.test(value)) return { kind: 'num', value }
    if (/^\p{L}$/u.test(value)) return { kind: 'id', value }
    if (/^[_^}]$/.test(value)) throw new Error(`neočekivan znak ${value}`)
    return { kind: 'op', value: value === '-' ? '−' : value }
  }

  function scripts(base) {
    let sub = null
    let sup = null
    for (;;) {
      skip()
      const mark = tokens[at]?.text
      if (mark === '_' && !sub) { at += 1; sub = group() }
      else if (mark === '^' && !sup) { at += 1; sup = group() }
      else if (mark === '_' || mark === '^') throw new Error('dvostruki indeks')
      else break
    }
    return sub || sup ? { kind: 'script', base, sub, sup } : base
  }

  function row(end) {
    const items = []
    for (skip(); at < tokens.length && tokens[at].text !== end; skip()) items.push(scripts(atom()))
    return items
  }

  const items = row(null)
  if (at < tokens.length || !items.length) throw new Error('prazna formula')
  return items
}

/** Podijeli tekst na dijelove: text, bold i math (s pogreškom kad formula nije ispravna). */
export function parseRichText(value) {
  const source = String(value ?? '')
  const parts = []
  let text = ''
  const flush = () => { if (text) parts.push({ kind: 'text', value: text }); text = '' }
  for (let at = 0; at < source.length;) {
    if (source.startsWith('\\$', at)) { text += '$'; at += 2; continue }
    if (source.startsWith('**', at)) {
      const end = source.indexOf('**', at + 2)
      if (end > at + 2) { flush(); parts.push({ kind: 'bold', parts: parseRichText(source.slice(at + 2, end)) }); at = end + 2; continue }
    }
    if (source[at] === '$') {
      let end = at + 1
      while (end < source.length && source[end] !== '$') end += source[end] === '\\' ? 2 : 1
      if (end < source.length) {
        const raw = source.slice(at + 1, end)
        flush()
        try { parts.push({ kind: 'math', raw, items: parseMath(raw) }) }
        catch (error) { parts.push({ kind: 'math', raw, error: error.message }) }
        at = end + 1
        continue
      }
      flush()
      parts.push({ kind: 'math', raw: source.slice(at + 1), error: 'nedostaje završni $' })
      break
    }
    text += source[at]
    at += 1
  }
  flush()
  return parts
}

export function richTextErrors(value) {
  return parseRichText(value).flatMap(part => part.kind === 'bold' ? part.parts : [part])
    .filter(part => part.error).map(part => `${part.error} u „${part.raw}”`)
}

const SUPERSCRIPT = { 0: '⁰', 1: '¹', 2: '²', 3: '³', 4: '⁴', 5: '⁵', 6: '⁶', 7: '⁷', 8: '⁸', 9: '⁹', '+': '⁺', '−': '⁻', n: 'ⁿ' }
const SUBSCRIPT = { 0: '₀', 1: '₁', 2: '₂', 3: '₃', 4: '₄', 5: '₅', 6: '₆', 7: '₇', 8: '₈', 9: '₉', '+': '₊', '−': '₋' }

function shifted(text, map, mark) {
  const letters = [...text.replaceAll(' ', '')]
  if (letters.every(letter => map[letter])) return letters.map(letter => map[letter]).join('')
  return letters.length > 1 ? `${mark}(${text})` : mark + text
}

function plainNode(node) {
  switch (node.kind) {
    case 'row': return node.items.map(plainNode).join('')
    case 'text': return node.fn ? `${node.value} ` : node.value
    case 'op': return /^[=<>≤≥≠≈→⇌⇒⇔+−·×]$/.test(node.value) ? ` ${node.value} ` : node.value
    case 'space': return ' '
    case 'over': return plainNode(node.base)
    case 'frac': return `${wrap(node.top)}/${wrap(node.bottom)}`
    case 'sqrt': return `√${wrap(node.base)}`
    case 'root': return `${shifted(plainNode(node.degree).trim(), SUPERSCRIPT, '^')}√${wrap(node.base)}`
    case 'script': return plainNode(node.base)
      + (node.sub ? shifted(plainNode(node.sub).trim(), SUBSCRIPT, '_') : '')
      + (node.sup ? shifted(plainNode(node.sup).trim(), SUPERSCRIPT, '^') : '')
    default: return node.value
  }
}

function wrap(node) {
  const text = plainNode(node).trim()
  return /[ +−·/]/.test(text) ? `(${text})` : text
}

/** Isti tekst bez oznaka, za <option>, aria-label i usporedbe. */
export function plainText(value) {
  return parseRichText(value).map(part => {
    if (part.kind === 'text') return part.value
    if (part.kind === 'bold') return part.parts.map(inner => inner.value ?? plainMath(inner)).join('')
    return plainMath(part)
  }).join('').replace(/ {2,}/g, ' ')
}

function plainMath(part) {
  return part.error ? part.raw : part.items.map(plainNode).join('').trim()
}
