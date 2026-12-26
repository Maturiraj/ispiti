import React, { Fragment } from 'react'
import { parseRichText } from '@/lib/discere/rich-text'

function MathNode({ node }) {
  switch (node.kind) {
    case 'num': return <mn>{node.value}</mn>
    case 'id': return <mi>{node.value}</mi>
    case 'text': return node.fn ? <><mi>{node.value}</mi><mspace width="0.17em" /></> : <mtext>{node.value.replaceAll(' ', '\u00a0')}</mtext>
    case 'op': return <mo>{node.value}</mo>
    case 'space': return <mspace width={node.width} />
    case 'frac': return <mfrac><Row node={node.top} /><Row node={node.bottom} /></mfrac>
    case 'sqrt': return <msqrt><Row node={node.base} /></msqrt>
    case 'root': return <mroot><Row node={node.base} /><Row node={node.degree} /></mroot>
    case 'over': return <mover accent="true"><Row node={node.base} /><mo stretchy="false">{node.accent}</mo></mover>
    case 'script':
      if (node.sub && node.sup) return <msubsup><Row node={node.base} /><Row node={node.sub} /><Row node={node.sup} /></msubsup>
      return node.sub
        ? <msub><Row node={node.base} /><Row node={node.sub} /></msub>
        : <msup><Row node={node.base} /><Row node={node.sup} /></msup>
    default: return <Row node={node} />
  }
}

function Row({ node }) {
  const items = node.kind === 'row' ? node.items : [node]
  return <mrow>{items.map((item, index) => <MathNode key={index} node={item} />)}</mrow>
}

function Part({ part }) {
  if (part.kind === 'text') return part.value
  if (part.kind === 'bold') return <strong>{part.parts.map((inner, index) => <Part key={index} part={inner} />)}</strong>
  if (part.error) return <code>{part.raw}</code>
  return <math>{part.items.map((item, index) => <MathNode key={index} node={item} />)}</math>
}

export default function RichText({ text }) {
  return parseRichText(text).map((part, index) => <Fragment key={index}><Part part={part} /></Fragment>)
}
