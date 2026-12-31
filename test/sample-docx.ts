// Builds a small Word file laid out the way Google Docs exports one.
import zlib from 'node:zlib'
import { zip } from '../server/zip.ts'
export const png = (w = 60, h = 40) => {
  const raw = Buffer.alloc((w * 3 + 1) * h, 120); for (let y = 0; y < h; y++) raw[y * (w * 3 + 1)] = 0
  const chunk = (t: string, d: Buffer) => { const b = Buffer.concat([Buffer.from(t), d]), o = Buffer.alloc(b.length + 8); o.writeUInt32BE(d.length, 0); b.copy(o, 4); o.writeUInt32BE(zlib.crc32(b), b.length + 4); return o }
  const head = Buffer.alloc(13); head.writeUInt32BE(w, 0); head.writeUInt32BE(h, 4); head[8] = 8; head[9] = 2
  return Buffer.concat([Buffer.from('89504e470d0a1a0a', 'hex'), chunk('IHDR', head), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0))])
}
const r = (t: string, f = '') => `<w:r><w:rPr>${f}</w:rPr><w:t xml:space="preserve">${t}</w:t></w:r>`
const p = (x: string, s = '', more = '') => `<w:p><w:pPr>${s ? `<w:pStyle w:val="${s}"/>` : ''}${more}</w:pPr>${x}</w:p>`
const mr = (t: string) => `<m:r><w:rPr><w:rFonts w:ascii="Cambria Math"/></w:rPr><m:t>${t}</m:t></m:r>`
const M = (x: string) => `<m:oMath>${x}</m:oMath>`
const frac = (a: string, b: string) => `<m:f><m:fPr><m:ctrlPr/></m:fPr><m:num>${a}</m:num><m:den>${b}</m:den></m:f>`
const sup = (a: string, b: string) => `<m:sSup><m:e>${a}</m:e><m:sup>${b}</m:sup></m:sSup>`
const sub = (a: string, b: string) => `<m:sSub><m:e>${a}</m:e><m:sub>${b}</m:sub></m:sSub>`
const pic = (id: string, link = '') => `<w:r><w:drawing><wp:inline><wp:extent cx="3600000" cy="2400000"/><wp:docPr id="1" name="${id}.png" descr="">${link ? `<a:hlinkClick r:id="${link}"/>` : ''}</wp:docPr><a:graphic><a:graphicData><pic:pic><pic:blipFill><a:blip r:embed="${id}"/><a:srcRect b="0" l="0" r="0" t="0"/></pic:blipFill></pic:pic></a:graphicData></a:graphic></wp:inline></w:drawing></w:r>`
const li = (t: string, id: number, lv = 0) => p(r(t), '', `<w:numPr><w:ilvl w:val="${lv}"/><w:numId w:val="${id}"/></w:numPr>`)
const tc = (t: string, pr = '') => `<w:tc><w:tcPr>${pr}</w:tcPr>${p(r(t))}</w:tc>`
const centre = '<w:jc w:val="center"/>'
const lvl = (f: string) => [0, 1].map((i) => `<w:lvl w:ilvl="${i}"><w:numFmt w:val="${f}"/></w:lvl>`).join('')
const NS = 'xmlns:w="w" xmlns:m="m" xmlns:wp="wp" xmlns:a="a" xmlns:pic="pic" xmlns:r="r"'

export const sample = (): Buffer => {
  const body = [
    p(r('How does length affect the period of a pendulum?'), 'Title'), p(r('Candidate code: abc123')),
    p(r('1. Introduction'), 'Heading1'),
    p(r('This essay is about ') + r('pendulums', '<w:b w:val="1"/>') + r(', which cost £5 &amp; swing at 30°. The angle ') + M(mr('θ')) + r(' is small, so ') + M(`<m:func><m:fName>${mr('sin')}</m:fName><m:e>${mr('θ')}</m:e></m:func>${mr('≈θ')}`) + r('. See Figure 1, Table 1 and Equation 1.') + `<w:r><w:footnoteReference w:id="1"/></w:r>`),
    p(M(mr('T=2π') + `<m:rad><m:radPr/><m:deg/><m:e>${frac(mr('l'), mr('g'))}</m:e></m:rad>`) + r('\t(1)')),
    p(r('1.1 Theory'), 'Heading2'),
    p(M(`<m:nary><m:naryPr><m:chr m:val="∑"/></m:naryPr><m:sub>${mr('i=1')}</m:sub><m:sup>${mr('n')}</m:sup><m:e>${sup(sub(mr('x'), mr('i')), mr('2'))}</m:e></m:nary>${mr('=')}<m:d><m:dPr><m:begChr m:val="["/><m:endChr m:val="]"/></m:dPr><m:e><m:m><m:mr><m:e>${mr('a')}</m:e><m:e>${mr('b')}</m:e></m:mr><m:mr><m:e>${mr('c')}</m:e><m:e>${mr('d')}</m:e></m:mr></m:m></m:e></m:d>`)),
    p(r('I also typed $$F_{net} = \\frac{mv^2}{r}$$ with an add-on, and here is one drawn as a picture: ') + pic('rId3', 'rId4') + r('.')),
    li('First thing', 1), li('Second thing', 1), li('A detail', 1, 1), p(r('In between.')), li('Third thing', 1), li('A dot', 2),
    p(pic('rId3'), '', centre), p(r('Figure 1: ', '<w:b/>') + r('The set-up, with 50% of the weight'), '', centre),
    p(r('Table 1. Periods for each length')),
    `<w:tbl><w:tr>${tc('Length (m)')}${tc('Period (s)')}</w:tr><w:tr>${tc('0.2')}${tc('0.90 ± 0.01')}</w:tr><w:tr>${tc('Both', '<w:gridSpan w:val="2"/>')}</w:tr></w:tbl>`,
    p(r('Speed was 3 m s⁻¹ and H₂O was used, with x² growing.')),
    p(`<w:hyperlink r:id="rId5">${r('A site')}</w:hyperlink>` + r(' has more.')),
    p(r('References'), 'Heading1'), p(r('Galilei, G. (1638). ') + r('Two New Sciences', '<w:i/>') + r('.')),
  ].join('')
  const f = (path: string, s: string | Buffer) => ({ path, data: Buffer.from(s as string), mtime: Date.now() })
  return zip([
    f('word/document.xml', `<?xml version="1.0"?><w:document ${NS}><w:body>${body}<w:sectPr/></w:body></w:document>`),
    f('word/_rels/document.xml.rels', `<Relationships><Relationship Id="rId3" Target="media/image1.png"/><Relationship Id="rId4" Target="https://www.codecogs.com/eqnedit.php?latex=v%3D%5Csqrt%7B2gh%7D#0"/><Relationship Id="rId5" Target="https://example.org/a_b?x=1&amp;y=2"/></Relationships>`),
    f('word/styles.xml', `<w:styles ${NS}><w:style w:styleId="Title"><w:name w:val="Title"/></w:style>${[1, 2].map((i) => `<w:style w:styleId="Heading${i}"><w:name w:val="heading ${i}"/></w:style>`).join('')}</w:styles>`),
    f('word/numbering.xml', `<w:numbering ${NS}><w:abstractNum w:abstractNumId="1">${lvl('decimal')}</w:abstractNum><w:abstractNum w:abstractNumId="2">${lvl('bullet')}</w:abstractNum><w:num w:numId="1"><w:abstractNumId w:val="1"/></w:num><w:num w:numId="2"><w:abstractNumId w:val="2"/></w:num></w:numbering>`),
    f('word/footnotes.xml', `<w:footnotes ${NS}><w:footnote w:id="1">${p(r(' Small means under 10°.'))}</w:footnote></w:footnotes>`),
    f('word/media/image1.png', png()),
  ])
}
