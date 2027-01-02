import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import http from 'node:http'
import type { AddressInfo } from 'node:net'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { bare, dateOf, decode, identOf, isbns, knows, letters, look, merge, parseBib, readSources, texOf, unprintable, type Style } from '../shared/bib.ts'
import { isNamed, items, listEnd } from '../shared/byhand.ts'
import { buildIndex } from '../server/intel.ts'
import { zotero, type Shelf, type ZoteroItem, type ZoteroPage } from '../server/zotero.ts'

const add = (src: string, style: Style = 'biblatex', have = '', more = {}) => merge(have, readSources(src), { style, ...more })

// ---------- a stand-in for Zotero, built from its documentation and its published server code ----------
interface Fake { allowed: boolean; cap: number; bbt: boolean; old: boolean; seen: { url: string; headers: http.IncomingHttpHeaders }[]; close: () => void; port: number; items: any[] }
const KEYS = 'ABCDEFGHIJKLMNPQRSTUVWXYZ23456789', keyOf = (n: number) => Array.from({ length: 8 }, (_, i) => KEYS[Math.floor(n / KEYS.length ** i) % KEYS.length]).join('')
const sample = (n: number, more = {}): any => ({ key: keyOf(n), version: 1, library: { type: 'user', id: 1, name: 'x' }, links: {}, meta: { creatorSummary: 'García and Lee', parsedDate: '2020-03-02', numChildren: 1 }, data: { key: keyOf(n), itemType: 'journalArticle', title: `Paper <i>number</i> ${n}`, creators: [{ creatorType: 'author', firstName: 'Ana', lastName: 'García' }, { creatorType: 'author', firstName: 'Kim', lastName: 'Lee' }], publicationTitle: 'Nature', date: '2 March 2020', DOI: `10.1000/${n}`, url: '', extra: '', tags: [], collections: [], ...more } })
async function fake(o: Partial<Fake> = {}): Promise<Fake> {
  const f: Fake = { allowed: true, cap: Infinity, bbt: false, old: false, seen: [], items: [sample(1, { collections: ['TOPTOPT2'] }), sample(2, { collections: ['SUBSUBS2', 'TOPTOPT2'] }), sample(3, { itemType: 'attachment' }), sample(4, { itemType: 'note' }), sample(5, { itemType: 'book', title: 'A book', DOI: undefined, ISBN: '0-306-40615-2', creators: [{ creatorType: 'author', name: 'World Health Organization' }] })], close: () => {}, port: 0, ...o }
  const folders = [{ key: 'TOPTOPT2', version: 1, meta: { numCollections: 1, numItems: 2 }, data: { key: 'TOPTOPT2', name: 'Biology EE', parentCollection: false } }, { key: 'SUBSUBS2', version: 1, meta: { numCollections: 0, numItems: 1 }, data: { key: 'SUBSUBS2', name: 'Methods', parentCollection: 'TOPTOPT2' } }]
  const entry = (i: any, style: string) => `\n@article{${style}_${i.key},\n\ttitle = {${i.data.title.replace(/<\/?i>/g, '')}},\n\tdoi = {${i.data.DOI ?? ''}},\n\tauthor = {García, Ana and Lee, Kim},\n\t${style === 'bibtex' ? 'journal' : 'journaltitle'} = {Nature},\n\t${style === 'bibtex' ? 'year = {2020}' : 'date = {2020-03-02}'},\n\tkeywords = {private tag},\n\tfile = {Full Text:/Users/someone/Zotero/storage/X/a.pdf:application/pdf},\n}\n`
  const server = http.createServer((req, res) => {
    f.seen.push({ url: req.url!, headers: req.headers })
    if (!/^(127\.0\.0\.1|\[::1\]|localhost)(:\d+)?$/i.test(req.headers.host ?? '')) { res.statusCode = 400; return void res.end('Invalid Host header\n') }
    const u = new URL(req.url!, `http://${req.headers.host}`), p = u.pathname, g = (k: string) => u.searchParams.get(k)
    const known = p.startsWith('/better-bibtex/') ? f.bbt : !f.old && /^\/api\/($|(users|groups)\/\d+\/(items|items\/top|collections|groups)$|groups\/\d+$)/.test(p)
    if (!known) { res.statusCode = 404; return void res.end('No endpoint found\n') }
    // A web page gets no answer at all, so that it can't find out whether Zotero is there.
    if (((req.headers['user-agent'] ?? '').startsWith('Mozilla/') || 'origin' in req.headers) && !req.headers['zotero-allowed-request'] && !req.headers['x-zotero-connector-api-version']) return void req.socket.destroy()
    if (p === '/better-bibtex/json-rpc') {
      if (req.headers['content-type'] !== 'application/json') { res.statusCode = 400; return void res.end('Endpoint does not support content-type\n') }
      let b = ''; req.on('data', (c) => { b += c }); return void req.on('end', () => {
        const { method, params, id } = JSON.parse(b), lib = (k: string) => k.split(':').pop()!
        const result = method === 'api.ready' ? { betterbibtex: '7.0.0', zotero: '7.0.0' } : method === 'user.groups' ? [{ id: 1, name: 'My Library', collections: null }, { id: 9, name: 'Group 4 project', collections: null }] : method === 'item.citationkey' ? Object.fromEntries(params[0].map((k: string) => [k, `bbt${lib(k)}`])) : undefined
        if (method === 'item.export') return void res.end(JSON.stringify({ jsonrpc: '2.0', id, result: params[0].map((k: string) => `@article{${k},\n  title = {${params[1]} ${params[2] ?? 'mine'} ${k}},\n  file = {/home/someone/a.pdf}\n}`).join('\n\n') }))
        res.end(JSON.stringify({ jsonrpc: '2.0', id, result }))
      })
    }
    const head = { 'Zotero-API-Version': '3', 'Zotero-Schema-Version': '33', 'Zotero-Server-ID': 'x' }
    if (!f.allowed) { res.writeHead(403, { ...head, 'Content-Type': 'text/plain' }); return void res.end('Local API is not enabled') }
    if (p === '/api/') { res.writeHead(200, head); return void res.end('Nothing to see here.') }
    const user = /^\/api\/users\/(\d+)/.exec(p)?.[1], group = /^\/api\/groups\/(\d+)/.exec(p)?.[1]
    if (user && user !== '0') { res.writeHead(400, head); return void res.end('Only data for the logged-in user is available locally -- use userID 0') }
    if (group && group !== '77') { res.writeHead(404, head); return void res.end('Not found') }
    const gone = { id: 77, version: 1, meta: {}, data: { id: 77, version: 1, name: 'Group 4 project', description: '' } }
    if (p === '/api/groups/77') { res.writeHead(200, head); return void res.end(JSON.stringify(gone)) }
    let all: any[] = p.endsWith('/groups') ? [gone] : p.endsWith('/collections') ? (group ? [] : folders) : group ? [sample(50, { title: 'Shared paper' })] : f.items
    const no = u.searchParams.getAll('itemType').map((t) => t.replace('-', '')), only = g('itemKey')?.split(',')
    all = all.filter((x) => !no.includes(x.data.itemType) && (!only || only.includes(x.key)))
    const total = all.length, start = Math.min(+(g('start') ?? 0), total), limit = Math.min(+(g('limit') ?? 0) || total - start, f.cap), url = (s: number) => { const n = new URL(u); n.searchParams.set('start', String(s)); return n.toString() }
    const links = [`<${url(0)}>; rel="first"`, ...(start + limit < total ? [`<${url(start + limit)}>; rel="next"`] : []), `<https://www.zotero.org/users/1/items>; rel="alternate"`]
    res.writeHead(200, { ...head, 'Total-Results': String(total), Link: links.join(', '), 'Content-Type': g('format') ? 'text/plain' : 'application/json' })
    all = all.slice(start, start + limit)
    res.end(g('format') ? all.map((i) => entry(i, g('format')!)).join('') : JSON.stringify(all, null, 4))
  })
  await new Promise<void>((ok) => server.listen(0, '127.0.0.1', ok))
  f.port = (server.address() as AddressInfo).port; f.close = () => { server.close(); server.closeAllConnections() }
  return f
}
const why = (p: Promise<unknown>) => p.then(() => 'worked', (e) => e.extra?.why ?? `${e.status} ${e.message}`)

test('a .bib file is cut up and put back byte for byte, whatever is in it', () => {
  const src = '\ufeff% notes to self\r\n@string{ apj = "Astro. J." }\n@Comment{jabref-meta: fileDirectory:/Users/me/x;}\nstray words, me@home.org\n@preamble{ "\\newcommand{\\noop}[1]{}" }\n@Article { Key1 ,Title="A "#{B, {C}} # apj,\n  year=2020 }\n%@book{hidden, title={no}}\n@book(paren, title = {P})\n@misc{open, title = {never ends,\n@misc{fine, title = "a {"} b", note = {x}}\ntail'
  const b = parseBib(src)
  assert.equal(b.parts.map((p) => p.src).join(''), src)
  assert.deepEqual(b.entries.map((e) => [e.type, e.key, e.fields.length]), [['article', 'Key1', 2], ['book', 'paren', 1], ['misc', 'fine', 2]])
  assert.deepEqual(b.parts.filter((p) => p.kind !== 'text').map((p) => p.kind), ['string', 'comment', 'preamble', 'entry', 'entry', 'bad', 'entry'])
  assert.deepEqual(b.bad, [10])
  for (const s of ['', '@', '@article{', '@article{a', '@article{a,b', '@article{a,b={', '@string{x', '@comment{', '{{{', '@article{a, t = "x}', '@article{a,, ,t={x},}']) assert.equal(parseBib(s).parts.map((p) => p.src).join(''), s)
})
test('small mistakes in an entry are mended, and only that entry is rewritten', () => {
  const m = add('@Article{good,\n    Title   = {Kept  as  it is},\n\tyear=1999\n}\n@article{nocomma, title = {One}\n  year = {2001}}\n@article{title = {No key at all}, author = {Jo van Dyke and Lee, Kim}, year = {2002}}\n@misc{brace, title = {Sets \\{ and more}, year = 2003}\n@misc{dash, title={D}, year = 2003-04}')
  assert.equal(m.text.split('\n\n')[0], '@Article{good,\n    Title   = {Kept  as  it is},\n\tyear=1999\n}')
  assert.match(m.text, /@article\{nocomma,\n {2}title = \{One\},\n {2}year = \{2001\},\n\}/)
  assert.match(m.text, /@article\{dyke2002,/)
  assert.match(m.text, /Sets \\ensuremath\{\\lbrace\} and more/)
  assert.match(m.text, /year = \{2003-04\}/)
  assert.deepEqual(m.added.map((a) => a.key), ['good', 'nocomma', 'dyke2002', 'brace', 'dash'])
})
test('a source that is already there is found by DOI, then ISBN, then title, year and first author', () => {
  const have = '@article{old1, doi = {10.1000/AB_c}, title = {X}}\n@book{old2, isbn = {0-306-40615-2}, title = {Waves}, year = 1990}\n@article{old3, title = {{\\"U}ber {DNA} \\& $\\alpha$-cells}, author = {Garc{\\\'\\i}a M{\\\'a}rquez, Ana and Lee, Kim}, year = {2020}}\n@online{old4, title = {Home}, url = {https://www.a.org/x/}}\n@article{old5, eprint = {2001.01234v2}, archiveprefix = {arXiv}, title = {Q}}'
  const same = (e: string) => merge(have, readSources(e), { style: 'biblatex' }).skipped.map((s) => s.key)
  assert.deepEqual(same('@misc{n, url = {https://doi.org/10.1000/ab\\_C}, title = {Other words}}'), ['old1'])
  assert.deepEqual(same('@book{n, isbn = {978-0-306-40615-7}, title = {Waves, 2nd printing}, year = 1991}'), ['old2'])
  assert.deepEqual(same('@article{n, title = {Über DNA and α-cells}, author = {Ana García Márquez}, date = {2020-05}}'), []) // “and” is a different title
  assert.deepEqual(same('@article{n, title = {Über DNA & α-Cells.}, author = {Ana García Márquez}, date = {2020-05}}'), ['old3'])
  assert.deepEqual(same('@article{n, title = {Über DNA & α-Cells.}, author = {Lee, Kim}, year = 2020}'), [])
  assert.deepEqual(same('@online{n, title = {Home}, url = {http://a.org/x}}'), ['old4'])
  assert.deepEqual(same('@online{n, title = {Home}, url = {https://b.org}}'), [])
  assert.deepEqual(same('@online{n, title = {Preprint}, url = {https://arxiv.org/abs/2001.01234}}'), ['old5'])
  // A chapter shares its book's ISBN but isn't the book, and two papers with their own DOIs aren't the same paper.
  assert.deepEqual(same('@incollection{n, isbn = {0-306-40615-2}, title = {Chapter 3}, year = 1990}'), [])
  const twice = '@article{a, title={T}, author={B, C}, year=2000, doi={10.1/x1}}@article{b, title={T}, author={B, C}, year=2000, doi={10.1/x2}}@article{c, title={T}, author={B, C}, year=2000}'
  assert.deepEqual(add(twice.replaceAll('10.1/', '10.1000/')).added.map((a) => a.key), ['a', 'b'])
  // Bringing the same file in again adds nothing, even sources with no title.
  const odd = '@misc{z, note = {Accessed in person}, howpublished = {A letter}}\n@article{y, title={Y}, year=1}'
  const once = add(odd); assert.equal(add(odd, 'biblatex', once.text).added.length, 0); assert.equal(add(odd, 'bibtex', add(odd, 'bibtex').text).added.length, 0)
  assert.equal(knows(have)(identOf({ title: '<i>Waves</i>', isbn: '9780306406157' })), 'old2')
  assert.deepEqual(look(have, readSources('@article{n, doi={10.1000/ab_c}, title={X}}@article{m, title={New \\& \\emph{good}}, author={A, B and C, D and E, F}, date={2021-02-03}, journaltitle={J}}')).map((r) => [r.have, r.title, r.who, r.year, r.where]), [['old1', 'X', '', '', ''], [undefined, 'New & good', 'A et al.', '2021', 'J']])
})
test('keys are made safe, and one that’s taken gets a letter', () => {
  const m = add('@article{smith2020, title={B}}\n@article{Smith2020a, title={C}}\n@article{müller:20 é_1, title={D}}\n@article{x{y}, title={E}}\n@article{plain, title={F}}', 'biblatex', '@article{SMITH2020, title={A}}\n@article{plain, title={G}}')
  assert.deepEqual(m.added.map((a) => [a.key, a.was]).slice(0, 3), [['smith2020a', 'smith2020'], ['Smith2020b', 'Smith2020a'], ['muller:20e_1', 'müller:20 é_1']])
  assert.equal(m.added.at(-1)!.key, 'plaina')
  const lots = add(Array.from({ length: 30 }, (_, i) => `@book{, author={{World Health Organization}}, title={T${i}}, year=2001}`).join('\n'))
  assert.deepEqual([lots.added[0].key, lots.added[1].key, lots.added[26].key, lots.added[27].key], ['who2001', 'who2001a', 'who2001z', 'who2001aa'])
  assert.equal(new Set(lots.added.map((a) => a.key)).size, 30)
  const kin = add('@book{parent, title={P}, publisher={Pub}, year=2000}\n@inbook{child, title={Ch}, crossref={parent}}', 'biblatex', '@book{parent, title={Other}}', { pick: [1] })
  assert.deepEqual(kin.added.map((a) => a.key), ['parenta', 'child']); assert.match(kin.text, /crossref=\{parenta\}/)
  assert.match(add('@book{parent, title={P}, publisher={Pub}, year=2000}\n@inbook{child, title={Ch}, crossref={parent}}', 'bibtex', '', { pick: [1] }).text, /^@incollection\{child, title=\{Ch\}, booktitle = \{P\}, publisher = \{Pub\}, year = 2000,\}$/)
})
test('abbreviations come along only when they’re used, and never change the document’s own', () => {
  const src = '@string{apj = "Astro. J."}\n@string{long = apj # " Letters"}\n@string{unused = "No"}\n@string{jan = "January"}\n@article{a, title={A}, journal = APJ, month = jan}\n@article{b, title={B}, journal = long}\n@article{c, title={C}, journal = mystery}'
  const m = add(src)
  assert.match(m.text, /^@string\{apj = "Astro\. J\."\}\n@string\{long = \{Astro\. J\. Letters\}\}\n\n@article\{a, title=\{A\}, journal = APJ, month = jan\}/)
  assert.doesNotMatch(m.text, /unused|January/)
  assert.match(m.text, /journal = \{mystery\}/); assert.match(add(src, 'bibtex').text, /journal = mystery/) // some BibTeX styles define their own
  const same = add(src, 'biblatex', '@string{APJ = {Astro. J.}}'); assert.doesNotMatch(same.text, /@string\{apj/); assert.match(same.text, /journal = APJ/)
  assert.match(add(src, 'biblatex', '@string{apj = {Something else}}').text, /journal = \{Astro\. J\.\}/)
  assert.match(add('@preamble{"\\providecommand{\\noopsort}[1]{}"}\n@book{a, title={A}, year={{\\noopsort{1}}2000}}').text, /^@preamble/)
  assert.doesNotMatch(add('@preamble{"\\providecommand{\\noopsort}[1]{}"}\n@book{a, title={A}}').text, /@preamble/)
})
test('private fields stay behind, and nothing ever gives away a folder', () => {
  const src = '@article{a,\n  title = {T},\n  abstract = {Abs},\n  file = {:/Users/adish/Zotero/x.pdf:PDF},\n  keywords = {k},\n  note = {my secret thought},\n  annote = {see /home/adish/notes.txt},\n  local-url = {file://localhost/Users/adish/y.pdf},\n  url = {file:///Users/adish/z.pdf},\n  custom = {C\\:\\\\Users\\\\adish\\\\x},\n  year = {2020},\n}\n@misc{b, title={U}, note={Accessed 3 May 2020}, url={https://x.org/Users/bob/page}}\n@Comment{jabref-meta: fileDirectory-adish:/Users/adish;}'
  const m = add(src), k = add(src, 'biblatex', '', { keep: true })
  assert.equal(m.text.split('\n\n')[0], '@article{a,\n  title = {T},\n  year = {2020},\n}')
  assert.match(m.text, /Accessed 3 May 2020/); assert.match(m.text, /x\.org\/Users\/bob/)
  assert.match(k.text, /abstract = \{Abs\}[^]*keywords = \{k\}[^]*my secret thought/)
  for (const t of [m.text, k.text]) assert.doesNotMatch(t, /adish|file/)
})
test('newer sources are put into older words for BibTeX, and left alone for biblatex', () => {
  const src = '@online{w, title={Page}, author={{BBC News}}, url={https://a.b/c_d%20e}, date={2021-03-05}, urldate={2022-01-02}}\n@thesis{t, title={Th}, author={family=Berg, given=Jan, prefix=van der, useprefix=true and Lee, Kim}, type={mathesis}, institution={Uni}, date={2019}}\n@report{r, title={R}, institution={Lab}, number={7}, date={2018-11}, location={Oxford}}\n@article{a, title={Main}, subtitle={Sub}, journaltitle={J}, date={2017}}\n@inbook{i, title={Ch}, booktitle={Bk}, date={2016}, edition={2}}'
  assert.equal(add(src).text, src.split('\n').join('\n\n'))
  const t = add(src, 'bibtex'), one = t.text.split('\n\n')
  assert.match(one[0], /^@misc\{w, .*year = \{2021\}, month = mar, howpublished = \{\\url\{https:\/\/a\.b\/c_d%20e\}\}, note = \{Accessed 2 January 2022\},\}$/); assert.doesNotMatch(one[0], /urldate|[^x]date=|url=/)
  assert.match(one[1], /^@mastersthesis\{t, title=\{Th\}, author=\{van der Berg, Jan and Lee, Kim\}, school=\{Uni\}, year = \{2019\},\}$/)
  assert.match(one[2], /^@techreport\{r, .*address=\{Oxford\}, year = \{2018\}, month = nov,\}$/)
  assert.match(one[3], /^@article\{a, title=\{Main: Sub\}, journal=\{J\}, year = \{2017\},\}$/)
  assert.match(one[4], /^@incollection\{i, .*edition=\{2nd\}, year = \{2016\},\}$/)
  assert.equal(t.url, true)
  const old = '@article{o, title={T}, journal={J}, year={2000}, month=mar}\n\n@phdthesis{p, title={P}, school={S}, year={2001}}'
  assert.equal(add(old).text, old); assert.equal(add(old, 'bibtex').text, old)
})
test('RIS files from Zotero, Mendeley and EndNote', () => {
  const ris = '\ufeffTY  - JOUR\r\nAU  - García, Ana María\r\nAU  - Smith, John, Jr.\r\nAU  - Department of Health and Social Care,\r\nT1  - 50% of <i>E. coli</i> & DNA_repair costs $5\r\nJO  - Nat.\r\nT2  - Nature & Co\r\nPY  - 2020/03/15/\r\nVL  - 12\r\nIS  - 3\r\nSP  - 101\r\nEP  - 110\r\nSN  - 0028-0836\r\nDO  - https://doi.org/10.1000/a_b%c\r\nUR  - https://x.org/a_b?c=1&d=%20\r\nL1  - /Users/me/a.pdf\r\nAB  - Long\r\n  second line\r\nKW  - one\r\nER  - \r\n\r\nTY  - CHAP\r\nAU  - Lee, K.\r\nA2  - Park, J.\r\nTI  - Chapter\r\nT2  - The Book\r\nPB  - OUP\r\nCY  - Oxford\r\nDA  - 5 Mar 2019\r\nSP  - 3-9\r\nSN  - 978-0-306-40615-7\r\nER  - \r\nTY  - THES\r\nAU  - Ng, P\r\nTI  - Work\r\nM3  - PhD Thesis\r\nPB  - MIT\r\nPY  - 2001\r\nTY  - ELEC\r\nTI  - Site\r\nUR  - www.site.org\r\nY2  - 2022/2/3/\r\nER  - '
  const one = add(ris).text.split('\n\n')
  assert.equal(one[0], '@article{garcia2020,\n  author = {García, Ana María and Smith, Jr., John and {Department of Health and Social Care}},\n  title = {50\\% of \\emph{E. coli} \\& {DNA}\\_repair costs \\$5},\n  journaltitle = {Nature \\& Co},\n  date = {2020-03-15},\n  volume = {12},\n  number = {3},\n  pages = {101--110},\n  issn = {0028-0836},\n  doi = {10.1000/a_b%c},\n  url = {https://x.org/a_b?c=1&d=%20},\n}')
  assert.equal(one[1], '@incollection{lee2019,\n  author = {Lee, K.},\n  editor = {Park, J.},\n  title = {Chapter},\n  booktitle = {The Book},\n  date = {2019-03-05},\n  pages = {3--9},\n  publisher = {OUP},\n  location = {Oxford},\n  isbn = {978-0-306-40615-7},\n}')
  assert.match(one[2], /@thesis\{ng2001,[^]*type = \{phdthesis\},\n {2}institution = \{MIT\}/)
  assert.match(one[3], /@online\{site,[^]*url = \{https:\/\/www\.site\.org\},\n {2}urldate = \{2022-02-03\}/)
  assert.match(add(ris, 'biblatex', '', { keep: true }).text, /abstract = \{Long second line\},\n {2}keywords = \{one\}/)
  assert.equal(readSources('TY - BOOK\nAU - Solo\nTI - Name\nER -').entries.length, 1) // one space instead of two
})
test('CSL-JSON files', () => {
  const j = [{ id: 'http://zotero.org/users/1/items/AB', type: 'article-journal', title: 'On the pH of "sea" water: CO<sub>2</sub>', 'container-title': 'J. Sea', author: [{ family: 'Berg', given: 'Jan', 'non-dropping-particle': 'van der' }, { literal: 'UN Environment and Oceans' }, { family: 'King', given: 'Martin', suffix: 'Jr.' }], issued: { 'date-parts': [['2021', 4]] }, page: '1-9', DOI: '10.1000/xyz', abstract: 'x' }, { 'citation-key': 'who2020', type: 'report', title: 'Report', author: [{ family: 'World Health Organization' }], issued: { raw: '2020-05-06' }, publisher: 'WHO', 'publisher-place': 'Geneva' }, { type: 'webpage', title: 'P', URL: 'https://a.b', accessed: { 'date-parts': [[2022, 1, 2]] } }]
  const one = add(JSON.stringify(j)).text.split('\n\n')
  assert.equal(one[0], '@article{vanderberg2021,\n  author = {van der Berg, Jan and {UN Environment and Oceans} and King, Jr., Martin},\n  title = {On the {pH} of ``sea\'\' water: {CO}\\textsubscript{2}},\n  journaltitle = {J. Sea},\n  date = {2021-04},\n  pages = {1--9},\n  doi = {10.1000/xyz},\n}')
  assert.equal(one[1], '@report{who2020,\n  author = {{World Health Organization}},\n  title = {Report},\n  date = {2020-05-06},\n  institution = {WHO},\n  location = {Geneva},\n}')
  assert.match(one[2], /@online\{p?[a-z]*,[^]*urldate = \{2022-01-02\}/)
  assert.equal(add(JSON.stringify({ items: j })).added.length, 3)
  assert.doesNotThrow(() => add(JSON.stringify([{ title: 5, author: 'Jo', issued: null, page: {} }, null, 'x', { type: 'book', author: [null, { given: 'A' }] }])))
})
test('files it can’t use say what to do instead', () => {
  const says = (t: string) => { try { readSources(t); return '' } catch (e) { return (e as Error).message } }
  assert.match(says(''), /empty/); assert.match(says('hello'), /no sources/); assert.match(says('[{"a":'), /Export it again/); assert.match(says('<?xml version="1.0"?><xml/>'), /BibTeX or RIS/)
  assert.match(says('@article{a, title={never'), /near line 1/); assert.match(says('[]'), /no sources/); assert.match(says('{"items":[{"itemType":"book"}]}'), /BibLaTeX/); assert.match(says('%0 Journal Article\n%T X'), /RIS/)
  const e = 'é'; assert.equal(decode(new TextEncoder().encode(e)), e); assert.equal(decode(Uint8Array.of(0xe9)), e); assert.equal(decode(Uint8Array.of(0xff, 0xfe, 0xe9, 0)), e)
})
test('letters, numbers and dates', () => {
  assert.equal(texOf('a\\b {c} ~ ^ x<y #1 a|b'), 'a\\textbackslash{}b \\textbraceleft{}c\\textbraceright{} \\textasciitilde{} \\textasciicircum{} x\\textless{}y \\#1 a\\textbar{}b')
  assert.equal(texOf('ALL CAPS TITLE', true), 'ALL CAPS TITLE'); assert.equal(texOf('<i>open <b>x</i>'), '\\emph{open \\textbf{x}}')
  assert.equal(letters('β-sheets at −5 °C, 10 µm, H₂O, x⁻¹'), '$\\beta$-sheets at $-$5 °C, 10 µm, H\\textsubscript{2}O, x\\textsuperscript{-1}')
  assert.equal(letters('$β$ and $α x$ costs \\$5 α'), '$\\beta $ and $\\alpha  x$ costs \\$5 $\\alpha$')
  assert.equal(letters('{Č}apek, É, “ø” – ế', true), "{{\\v C}}apek, {\\'E}, ``{\\o}'' -- {\\'{\\^e}}")
  assert.equal(bare('{\\"U}ber \\emph{DNA}: $\\beta$'), 'uberdnabeta'); assert.equal(bare('Über DNA β'), 'uberdnabeta')
  assert.deepEqual(unprintable('é 中文 Ж α→'), ['中', '文', 'Ж', 'α']); assert.deepEqual([unprintable('ą'), unprintable('ą', true)], [['ą'], []])
  // 0-306-40615-2: 9*1 + 7*3 + 8 + 0 + 3 + 0 + 6 + 4*3 + 0 + 6*3 + 1 + 5*3 = 93, so the last digit is 7.
  assert.deepEqual(isbns('0-306-40615-2, 9780306406157'), ['9780306406157']); assert.deepEqual(isbns('0028-0836'), [])
  assert.deepEqual(['2020///', '2020/3/5', 'March 5, 2019', '5 Mar 2019', 'n.d.', '2020/13', 'c. 1850'].map(dateOf), ['2020', '2020-03-05', '2019-03-05', '2019-03-05', '', '2020', '1850'])
})
test('5,000 sources come in within about a second', () => {
  const big = Array.from({ length: 5000 }, (_, i) => `@article{garcia_${i},\n\ttitle = {The {DNA} of Müller cells, part ${i}},\n\tauthor = {García, Ana and {World Health Organization}},\n\tdate = {2020-03-02},\n\tdoi = {10.1000/${i}},\n\tabstract = {${'Lorem {ipsum} dolor. '.repeat(40)}},\n\tfile = {/Users/me/${i}.pdf},\n}`).join('\n\n')
  for (const style of ['biblatex', 'bibtex'] as const) { const t = performance.now(), b = readSources(big), rows = look(big.slice(0, 1e6), b), m = merge('', b, { style }); const ms = performance.now() - t; assert.equal(rows.length, 5000); assert.equal(m.added.length, 5000); assert.ok(ms < 2000, `${style} took ${Math.round(ms)} ms`) }
  const broken = Array.from({ length: 5000 }, (_, i) => `@article{a${i}, title = {never {closed}`).join('\n'), t = performance.now(); assert.equal(parseBib(broken).bad.length, 5000); assert.ok(performance.now() - t < 2000)
})
test('what it writes goes through the real LaTeX tools', { skip: !fs.existsSync('/Library/TeX/texbin/biber') && 'no TeX here' }, () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'photon-zotero-')), run = (c: string, ...a: string[]) => spawnSync(`/Library/TeX/texbin/${c}`, a, { cwd: dir, encoding: 'utf8', env: { ...process.env, PAR_GLOBAL_TEMP: dir } })
  try {
    const ris = 'TY  - JOUR\nAU  - Čapek, Élodie\nAU  - van Dyke, Øystein\nTI  - β-sheets & 50% of H₂O at −5 °C {x} ~ ^ \\ | <5 > #1 $3 a_b\nT2  - Physics ≤ Life\nPY  - 2020/03\nSP  - 1\nEP  - 9\nDO  - 10.1002/(SICI)1097(1998)17:15<16::AID_1>3.0.CO;2-2\nUR  - https://a.org/x_y%20z?q=1&r=~b#c\nER  - \nTY  - ELEC\nTI  - A page\nPY  - 2021\nUR  - https://a.org/x_y%20z?q=1&r=~b#c\nY2  - 2022/02/03\nER  - \nTY  - THES\nAU  - Lee, K\nTI  - Thesis\nPB  - Uni & Co\nPY  - 2001\nER  - \n', bib = '@string{j = {Journal of \\& Things}}\n@article{b1, author = {Ångström, Ünal}, title = "Un{\\\'e} {Δ} étude", journal = j, month = feb, year = 1999}\n@misc{b2, title = {Lone \\{ brace}, year = 2000}'
    for (const [style, top, end] of [['biblatex', '\\usepackage[backend=biber]{biblatex}\\addbibresource{r.bib}', '\\printbibliography'], ['bibtex', '\\usepackage{url}', '\\bibliographystyle{abbrv}\\bibliography{r}'], ['bibtex', '\\usepackage{natbib,url}', '\\bibliographystyle{abbrvnat}\\bibliography{r}']] as const) {
      const a = add(ris, style), b = add(bib, style, a.text); assert.deepEqual([...a.odd, ...b.odd], []); assert.equal(a.added.length + b.added.length, 5)
      fs.writeFileSync(path.join(dir, 'r.bib'), `${a.text}\n\n${b.text}\n`); fs.writeFileSync(path.join(dir, 'm.tex'), `\\documentclass{article}\n${top}\n\\begin{document}\nText \\cite{${[...a.added, ...b.added].map((x) => x.key).join(',')}}.\n${end}\n\\end{document}\n`)
      for (const f of ['m.aux', 'm.bbl', 'm.bcf']) fs.rmSync(path.join(dir, f), { force: true })
      run('pdflatex', '-interaction=nonstopmode', 'm.tex'); const t = style === 'biblatex' ? run('biber', 'm') : run('bibtex', 'm'); run('pdflatex', '-interaction=nonstopmode', 'm.tex'); const o = run('pdflatex', '-interaction=nonstopmode', 'm.tex')
      assert.equal(t.status, 0, t.stdout); assert.doesNotMatch(t.stdout.replace(/^Warning--to sort, need author.*$/gm, ''), /WARN|ERROR|Warning--/) // two of them have no author; assert.doesNotMatch(o.stdout, /^!|undefined/m, o.stdout.slice(0, 3000)); assert.match(o.stdout, /Output written on m\.pdf/)
    }
  } finally { fs.rmSync(dir, { recursive: true, force: true }) }
})

test('reading Zotero: libraries, nested collections, and every page of sources', async () => {
  const f = await fake({ cap: 100, items: Array.from({ length: 261 }, (_, i) => sample(i, i % 10 ? {} : { itemType: 'note' })) })
  try {
    const s = (await zotero({ want: 'shelves' }, f.port)) as Shelf[]
    assert.deepEqual(s.map((x) => [x.id, x.name, x.folders.length]), [['0', 'My library', 2], ['77', 'Group 4 project', 0]])
    assert.deepEqual(s[0].folders, [{ key: 'TOPTOPT2', name: 'Biology EE', count: 2 }, { key: 'SUBSUBS2', name: 'Methods', up: 'TOPTOPT2', count: 1 }])
    const got: ZoteroItem[] = []; let calls = 0
    for (let start: number | undefined = 0; start !== undefined; calls++) { const p: ZoteroPage = (await zotero({ want: 'items', library: '0', start }, f.port)) as ZoteroPage; got.push(...p.items); start = p.next; assert.equal(p.total, 234) }
    assert.equal(calls, 3); assert.equal(new Set(got.map((x) => x.key)).size, 234) // 261 less the 27 notes, which sit at 0, 10 … 260
    assert.ok(f.seen.every((r) => r.headers.host === `127.0.0.1:${f.port}` && !/^Mozilla/.test(r.headers['user-agent']!) && !r.headers.origin && r.headers['zotero-allowed-request']))
  } finally { f.close() }
})
test('sources in a Zotero list can be matched with the document’s own', async () => {
  const f = await fake()
  try {
    const p = (await zotero({ want: 'items' }, f.port)) as ZoteroPage, k = knows('@article{mine, doi = {10.1000/1}}\n@book{who, title={A book}, isbn={9780306406157}}')
    assert.deepEqual(p.items.map((x) => [x.title, x.who, x.author, x.year, x.in.length]), [['Paper <i>number</i> 1', 'García and Lee', 'García, Ana', '2020', 1], ['Paper <i>number</i> 2', 'García and Lee', 'García, Ana', '2020', 2], ['A book', 'García and Lee', '{World Health Organization}', '2020', 0]])
    assert.equal(p.next, undefined)
    assert.deepEqual(p.items.map((x) => k(identOf({ doi: x.doi, isbn: x.isbn, title: x.title, year: x.year, author: x.author }))), ['mine', undefined, 'who'])
    for (const style of ['biblatex', 'bibtex'] as const) {
      const r = (await zotero({ want: 'bib', library: '0', keys: [p.items[0].key, p.items[1].key], style }, f.port)) as { text: string; better: boolean }, m = merge('@article{mine, doi = {10.1000/1}}', readSources(r.text), { style })
      assert.equal(r.better, false); assert.deepEqual([m.skipped.map((x) => x.key), m.added.map((x) => x.key)], [['mine'], [`${style}_${p.items[1].key}`]]); assert.doesNotMatch(m.text, /Users|private tag/); assert.match(m.text, style === 'bibtex' ? /\n\tjournal = / : /\n\tjournaltitle = /)
    }
  } finally { f.close() }
})
test('with Better BibTeX, its keys and its export are used', async () => {
  const f = await fake({ bbt: true })
  try {
    assert.deepEqual(await zotero({ want: 'bib', library: '0', keys: ['ABCDEFGH'], style: 'bibtex' }, f.port), { better: true, text: '@article{bbtABCDEFGH,\n  title = {Better BibTeX mine bbtABCDEFGH},\n  file = {/home/someone/a.pdf}\n}' })
    assert.match(((await zotero({ want: 'bib', library: '77', keys: ['ABCDEFGH'] }, f.port)) as any).text, /Better BibLaTeX 9 bbtABCDEFGH/)
  } finally { f.close() }
})
test('when Zotero can’t be reached, the reason is clear', async () => {
  const f = await fake({ allowed: false })
  assert.equal(await why(zotero({ want: 'shelves' }, f.port)), 'blocked'); f.allowed = true; f.old = true
  assert.equal(await why(zotero({ want: 'shelves' }, f.port)), 'old'); f.old = false
  assert.match(await why(zotero({ want: 'items', library: '78' }, f.port)), /^404/)
  const n = f.seen.length
  for (const b of [{ want: 'items', library: '../x' }, { want: 'bib', library: '0', keys: ['../../etc'] }, { want: 'bib', library: '0', keys: [] }, { want: 'bib', keys: Array(51).fill(0).map((_, i) => keyOf(i)) }, { want: 'nothing' }, null]) assert.match(await why(zotero(b as never, f.port)), /^400/)
  assert.equal(f.seen.length, n) // none of those got as far as Zotero
  f.close(); assert.equal(await why(zotero({ want: 'shelves' }, f.port)), 'off')
  const mute = http.createServer((req) => req.socket.destroy()); await new Promise<void>((ok) => mute.listen(0, '127.0.0.1', ok))
  assert.equal(await why(zotero({ want: 'shelves' }, (mute.address() as AddressInfo).port)), 'busy'); mute.close()
  // Something that answers with a redirect isn't followed.
  let went = false; const far = http.createServer((_q, r) => { went = true; r.end('[]') }), sly = http.createServer((_q, r) => { r.writeHead(302, { Location: `http://127.0.0.1:${(far.address() as AddressInfo).port}/` }); r.end() })
  await new Promise<void>((ok) => far.listen(0, '127.0.0.1', ok)); await new Promise<void>((ok) => sly.listen(0, '127.0.0.1', ok))
  assert.equal(await why(zotero({ want: 'shelves' }, (sly.address() as AddressInfo).port)), 'old'); assert.equal(went, false); far.close(); sly.close()
})
test('a document that lists its sources by hand gets new ones in that list, and they build', async () => {
  const bib = '@article{taylor1997,\n  author = {Taylor, John and {Department of Health and Care} and Lee, Kim},\n  title = {Error \\& analysis},\n  journal = {J},\n  volume = {2},\n  pages = {1--9},\n  year = {1997},\n  doi = {10.1/a_b},\n}\n\n@misc{bbc,\n  title = {What?},\n  howpublished = {\\url{https://a.org/b_c?d=1%202}},\n}'
  assert.equal(items(bib), '\\bibitem{taylor1997} John Taylor, Department of Health and Care and Kim Lee. \\emph{Error \\& analysis}. J, 2, 1--9, 1997. doi:10.1/a\\_b.\n\\bibitem{bbc} \\emph{What?} \\url{https://a.org/b_c?d=1%202}.')
  assert.match(items(bib, true), /^\\bibitem\[Taylor et~al\.\(1997\)\]\{taylor1997\}/)
  const doc = '\\documentclass{article}\n\\usepackage{url}\n\\begin{document}\n\\cite{a} \\cite{taylor1997,bbc}\n% \\end{thebibliography}\n\\begin{thebibliography}{9}\n% \\bibitem{no} Not this.\n\\bibitem{a} Old, A. \\emph{A \\& B}. 1999.\n\\end{thebibliography}\n\\end{document}\n', at = listEnd(doc), now = `${doc.slice(0, at)}${items(bib)}\n${doc.slice(at)}`
  assert.ok(doc.slice(at).startsWith('\\end{thebibliography}\n\\end{document}')); assert.equal(listEnd('% \\begin{thebibliography}{9}\n% \\end{thebibliography}'), -1); assert.equal(listEnd('\\end{document}'), -1); assert.equal(listEnd('\\begin{thebibliography}{9}\n\\end{thebibliography}\n% \\end{thebibliography}'), 27)
  assert.ok(!isNamed(doc)); assert.ok(isNamed('\\bibitem[{Smith et~al.}(2000)]{b} x')); assert.ok(!isNamed('\\bibitem[1]{b} x (2000)'))
  const p = { tree: [{ path: 'main.tex' }], read: async () => now } as unknown as Parameters<typeof buildIndex>[0], ix = await buildIndex(p, 'main.tex', '')
  assert.deepEqual(ix.cites.map((c) => [c.key, c.number, c.type, c.file, c.line]), [['a', 1, 'bibitem', 'main.tex', 8], ['taylor1997', 2, 'bibitem', 'main.tex', 9], ['bbc', 3, 'bibitem', 'main.tex', 10]]); assert.equal(ix.cites[0].title, 'Old, A. A & B. 1999.')
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'photon-hand-'))
  try {
    fs.writeFileSync(path.join(dir, 'm.tex'), now)
    for (let i = 0; i < 2; i++) { const r = spawnSync('pdflatex', ['-interaction=nonstopmode', '-no-shell-escape', 'm.tex'], { cwd: dir, encoding: 'utf8' }); if (r.error) return; if (i) { assert.doesNotMatch(r.stdout, /^!|undefined/m) } }
  } finally { fs.rmSync(dir, { recursive: true, force: true }) }
})
