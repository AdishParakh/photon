// What Photon does differently on Windows, as far as it can be checked on any computer: names, paths, finding programs and starting them.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test, { after, before } from 'node:test'
import { Data } from 'resedit'
// @ts-expect-error a plain script, without types
import { ico } from '../scripts/icon.mjs'
import { byHand, isMiktex, refusal } from '../server/compile.ts'
import { findTool, venvPython, windowsPlaces, windowsTool, withPath } from '../server/config.ts'
import { windowsPng } from '../server/docx.ts'
import { keepable, recased } from '../server/mirror.ts'
import { helper } from '../server/overleaf.ts'
import { kit, profile } from '../server/setup.ts'
import { inverse, parseSynctex, rehome, tagsFor } from '../server/synctex.ts'
import { fileFor } from '../server/update.ts'
import { cleanRel, fold, killTree, kindOf, lanAddress, launch, pathKey, patiently, patientlySync, run, safeName, shownName, windowsName, within } from '../server/util.ts'
import { start, until } from './help.ts'

/** A pretend disk: folders, and the names in them. */
const disk = (files: string[]) => { const at = new Map<string, Set<string>>(); for (const f of files) for (let p = f, d = path.win32.dirname(f); ; p = d, d = path.win32.dirname(d)) { const k = d.toLowerCase(); if (!at.has(k)) at.set(k, new Set()); at.get(k)!.add(path.win32.basename(p)); if (d === path.win32.dirname(d)) break } return (d: string) => [...(at.get(d.toLowerCase().replace(/(?<!:)\\$/, '')) ?? [])] }
const ENV = { SystemDrive: 'C:', SystemRoot: 'C:\\Windows', ProgramFiles: 'C:\\Program Files', LocalAppData: 'C:\\Users\\Ana\\AppData\\Local', APPDATA: 'C:\\Users\\Ana\\AppData\\Roaming', USERPROFILE: 'C:\\Users\\Ana' }

test('programs are found where Windows installers put them', () => {
  const find = (name: string, files: string[], first: string[] = []) => { const l = disk(files); return windowsTool(name, [...first, ...windowsPlaces(ENV, l)], l) }
  const t = (y: number, b = 'windows') => `C:\\texlive\\${y}\\bin\\${b}\\pdflatex.exe`
  assert.equal(find('pdflatex', [t(2022, 'win32'), t(2026), t(2024)]), t(2026), 'the newest year')
  assert.equal(find('pdflatex', [t(2022, 'win32')]), t(2022, 'win32'), 'before 2023')
  for (const f of ['C:\\Program Files\\MiKTeX\\miktex\\bin\\x64\\pdflatex.exe', 'C:\\Users\\Ana\\AppData\\Local\\Programs\\MiKTeX\\miktex\\bin\\x64\\pdflatex.exe', 'C:\\Users\\Ana\\AppData\\Roaming\\TinyTeX\\bin\\windows\\pdflatex.exe']) assert.equal(find('pdflatex', [f]), f)
  for (const f of ['C:\\Program Files\\Git\\cmd\\git.exe', 'C:\\Users\\Ana\\AppData\\Local\\Programs\\Git\\cmd\\git.exe']) assert.equal(find('git', [f]), f)
  assert.equal(find('tlmgr', ['C:\\texlive\\2026\\bin\\windows\\tlmgr.bat']), 'C:\\texlive\\2026\\bin\\windows\\tlmgr.bat')
  assert.equal(find('pdflatex', []), undefined)
  const py = (v: string) => `C:\\Users\\Ana\\AppData\\Local\\Programs\\Python\\${v}\\python.exe`
  assert.equal(find('python3', [py('Python39'), py('Python313')]), py('Python313'), '3.13 is newer than 3.9')
  assert.equal(find('python3', ['C:\\Windows\\py.exe']), 'C:\\Windows\\py.exe')
})
test('the python that only opens the Microsoft Store doesn’t count', () => {
  const apps = 'C:\\Users\\Ana\\AppData\\Local\\Microsoft\\WindowsApps', stub = [`${apps}\\python.exe`, `${apps}\\python3.exe`]
  assert.equal(windowsTool('python3', [apps], disk(stub)), undefined)
  assert.equal(windowsTool('python3', [apps], disk([...stub, `${apps}\\PythonSoftwareFoundation.Python.3.13_qbz5n2kfra8p0\\python.exe`])), stub[0])
  const real = 'C:\\Program Files\\Python312'
  assert.equal(windowsTool('python3', [apps, real], disk([...stub, `${real}\\python.exe`])), `${real}\\python.exe`)
  assert.equal(venvPython('C:\\p\\.venv', 'win32'), 'C:\\p\\.venv\\Scripts\\python.exe'); assert.equal(venvPython('/p/.venv', 'darwin'), '/p/.venv/bin/python')
})
test('there is only ever one PATH', () => {
  const e = withPath({ Path: 'old', path: 'older', HOME: 'x' }, ['C:\\a', 'C:\\b'], ';')
  assert.deepEqual(Object.keys(e).filter((k) => /^path$/i.test(k)), ['PATH']); assert.equal(e.PATH, 'C:\\a;C:\\b'); assert.equal(e.HOME, 'x')
})

test('names Windows can’t keep are refused, with a reason', () => {
  for (const n of ['aux.tex', 'AUX', 'parts/con.tex', 'nul', 'com1.log', 'LPT9.txt', 'com¹', 'aux .tex', 'aux.tar.gz', 'a:b.tex', 'why?.tex', 'a*', '"a".tex', 'a<b', 'a|b', 'a.', 'a ', 'dir./x.tex', 'a\u0007b', 'main.tex:stream', 'C:x.tex']) { assert.ok(windowsName(n), n); assert.throws(() => cleanRel(n, true), n); if (!/[\u0000-\u001f]/.test(n)) assert.equal(cleanRel(n, false), n) }
  for (const n of ['main.tex', 'auxiliary.tex', 'com10.tex', 'console.log', '.latexmkrc', 'été – ünï.tex', 'a b/c (my copy).tex', 'x~1.tex.bak', 'v1.2.tex', 'com.tex', "it's.tex"]) assert.equal(windowsName(n), undefined, n)
  // Other names for the build settings file, which is a program and which guests mustn't touch.
  for (const n of ['latexmkrc.', 'latexmkrc ', 'latexmkrc::$DATA', 'LATEXM~1', '.latexmkrc.']) assert.throws(() => cleanRel(n, true), n)
  for (const n of ['../x', '/x', 'a\\b', '..\\x']) assert.throws(() => cleanRel(n, true), n)
})
test('a document’s name becomes a folder Windows will make', () => {
  for (const [a, b] of [['Lab: part 1?', 'Lab- part 1-'], ['aux', '_aux'], ['Essay...', 'Essay'], ['con.txt', '_con.txt'], ['Notes', 'Notes'], ['???', '---']]) { assert.equal(safeName(a, true), b); assert.equal(windowsName(safeName(a, true)), undefined) }
  assert.equal(safeName('Why? A:B', false), 'Why? A-B', 'on a Mac only slashes and colons go')
})
test('paths are compared the way Windows does, and are always written with / inside Photon', () => {
  const d = 'C:\\Users\\Ana\\Thesis'
  assert.equal(within(d, 'c:/users/ana/thesis/Parts/One.tex', true), 'Parts/One.tex')
  assert.equal(within(d, 'C:\\Users\\Ana\\Thesis\\.\\main.tex', true), 'main.tex')
  assert.equal(within('\\\\server\\share\\T', '//server/share/T/a/b.tex', true), 'a/b.tex')
  assert.equal(within('D:\\', 'D:\\main.tex', true), 'main.tex', 'a whole drive')
  for (const f of ['C:\\Users\\Ana\\Thesis2\\a.tex', 'D:\\Users\\Ana\\Thesis\\a.tex', 'C:\\Users\\Ana\\Thesis\\..\\secret', d]) assert.equal(within(d, f, true), undefined, f)
  assert.equal(within('C:\\Users\\İpek\\Tez', 'C:/Users/İpek/Tez/main.tex', true), 'main.tex', 'İ is longer in small letters')
  assert.equal(within('/p', '/p/a/B.tex', false), 'a/B.tex'); assert.equal(within('/p', '/P/a', false), undefined); assert.equal(within('/p', '/pq/a', false), undefined)
  assert.equal(pathKey('C:/A/./B\\', true), 'c:\\a\\b'); assert.equal(pathKey('C:\\', true), 'c:\\'); assert.equal(pathKey('/A/b', false), '/A/b')
})

test('files that OneDrive looks after are files, and real links are still links', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'photon-links-')), listed = { isSymbolicLink: () => true, isFile: () => false, isDirectory: () => false } as fs.Dirent // how Node lists all three on Windows
  try {
    fs.writeFileSync(path.join(dir, 'main.tex'), 'x'); fs.mkdirSync(path.join(dir, 'parts'))
    assert.ok((await kindOf(listed, path.join(dir, 'main.tex'), true)).isFile()); assert.ok((await kindOf(listed, path.join(dir, 'parts'), true)).isDirectory())
    if (process.platform !== 'win32') { fs.symlinkSync('/etc', path.join(dir, 'out')); assert.ok((await kindOf(listed, path.join(dir, 'out'), true)).isSymbolicLink()) }
    assert.equal(await kindOf(listed, path.join(dir, 'gone'), true), listed); assert.equal(await kindOf(listed, path.join(dir, 'main.tex'), false), listed)
  } finally { fs.rmSync(dir, { recursive: true }) }
})
test('names a Mac takes for the same are seen as the same', () => {
  assert.equal(fold('latexm\u212Arc'), 'latexmkrc'); assert.equal(fold('TE\u017FT.PY'), 'test.py'); assert.notEqual(fold('a.py'), fold('b.py'))
})
test('a share link has the address of the real network', () => {
  const at = (address: string, internal = false) => [{ address, internal, family: 'IPv4' }] as never
  assert.equal(lanAddress({ Loopback: at('127.0.0.1', true), 'vEthernet (WSL)': at('172.20.1.1'), 'VirtualBox Host-Only Network': at('192.168.56.1'), 'Wi-Fi': at('192.168.1.7') }), '192.168.1.7')
  assert.equal(lanAddress({ lo0: at('127.0.0.1', true), en0: at('10.0.0.5') }), '10.0.0.5'); assert.equal(lanAddress({ 'vEthernet (Bridge)': at('10.0.0.9') }), '10.0.0.9', 'the only one there is'); assert.equal(lanAddress({}), '127.0.0.1')
})

test('a batch file is never given anything cmd.exe could take as a command', () => {
  assert.deepEqual(launch('C:\\t\\pdflatex.exe', ['a b&c'], true), { cmd: 'C:\\t\\pdflatex.exe', args: ['a b&c'] }, 'programs get their arguments as they are')
  const b = launch('C:\\My tools\\latexindent.bat', ['-o=out.tex', 'in.tex', 'C:\\x\\'], true, 'cmd.exe')
  assert.equal(b.cmd, 'cmd.exe'); assert.equal(b.verbatim, true); assert.equal(b.args.at(-1), '""C:\\My tools\\latexindent.bat" "-o=out.tex" "in.tex" "C:\\x\\\\""')
  for (const x of ['a&calc', '"', '%PATH%', 'a|b', 'a^b', 'a\nb', '!x!', 'a>b']) assert.throws(() => launch('C:\\x.cmd', [x], true), x)
  assert.deepEqual(launch('/usr/bin/x', ['&'], false), { cmd: '/usr/bin/x', args: ['&'] })
  assert.deepEqual(killTree(42, 'C:\\Windows'), ['C:\\Windows\\System32\\taskkill.exe', ['/pid', '42', '/t', '/f']])
})
test('a file another program is holding is tried again, and other errors aren’t', async () => {
  const held = (times: number, code: string) => { let n = 0; return () => { if (n++ < times) throw Object.assign(new Error(code), { code }); return n } }
  for (const c of ['EPERM', 'EBUSY', 'EACCES']) { assert.equal(await patiently(async () => held(0, c)(), true), 1); const f = held(3, c); assert.equal(await patiently(async () => f(), true), 4); assert.equal(patientlySync(held(2, c), true), 3) }
  const gone = held(1, 'ENOENT'); await assert.rejects(patiently(async () => gone(), true)); const mac = held(1, 'EPERM'); await assert.rejects(patiently(async () => mac(), false)); assert.equal(mac(), 2)
})
test('stopping a program still stops what it started', async () => {
  const r = run(process.execPath, ['-e', 'require("child_process").spawn(process.execPath,["-e","setInterval(()=>{},1e3)"],{stdio:"inherit"});setInterval(()=>{},1e3);console.log("up")'], { cwd: os.tmpdir(), onData: () => r.kill() })
  const d = await r.done; assert.equal(d.killed, true)
})

test('clicks find their place when TeX writes Windows paths', () => {
  const box = (tag: number, line: number) => `(${tag},${line}:4000000,8000000:20000000,500000,0\r\nh${tag},${line}:4000000,8000000:0,0,0\r\n)\r\n`
  const map = parseSynctex(`SyncTeX Version:1\r\nInput:1:C:/Users/Ana/Thesis/./main.tex\r\nInput:2:c:\\users\\ana\\thesis\\Parts\\One.tex\r\nUnit:1\r\nX Offset:0\r\nY Offset:0\r\n{1\r\n${box(1, 12)}}1\r\n`)
  assert.deepEqual([...tagsFor(map, 'C:\\Users\\Ana\\Thesis\\main.tex', true)], [1]); assert.deepEqual([...tagsFor(map, 'C:\\Users\\Ana\\Thesis\\parts\\one.tex', true)], [2])
  assert.deepEqual(inverse(map, 1, 70, 120, true), { file: 'C:\\Users\\Ana\\Thesis\\main.tex', line: 12 })
})
test('a folder whose name TeX couldn’t write is put right', () => {
  const map = parseSynctex('Input:1:C:/Users/\uFFFDukasz/T/./main.tex\nInput:2:C:/Users/\uFFFDukasz/T/../Shared/a.tex\nInput:3:C:/cache/fast/./main.aux\nInput:4:C:/texlive/x.sty\n')
  assert.deepEqual([...rehome(map, 'C:/Users/Łukasz/T', 'C:/cache/fast').inputs.values()], ['C:/Users/Łukasz/T/./main.tex', 'C:/Users/Łukasz/T/../Shared/a.tex', 'C:/cache/fast/./main.aux', 'C:/texlive/x.sty'])
  assert.deepEqual([...tagsFor(map, 'C:\\Users\\Łukasz\\T\\main.tex', true)], [1]); assert.deepEqual([...tagsFor(map, 'C:\\Users\\Łukasz\\Shared\\a.tex', true)], [2])
})
test('MiKTeX without Perl is noticed', () => {
  const m = 'C:\\Program Files\\MiKTeX\\miktex\\bin\\x64\\latexmk.exe', t = 'C:\\texlive\\2026\\bin\\windows\\latexmk.exe'
  assert.ok(isMiktex(m)); assert.ok(!isMiktex(t)); assert.ok(byHand(m, undefined)); assert.ok(byHand(undefined, 'x')); assert.ok(!byHand(m, 'C:\\Strawberry\\perl\\bin\\perl.exe')); assert.ok(!byHand(t, undefined), 'TeX Live brings its own')
})
test('what other people write isn’t built where LaTeX can’t be locked in, until the owner agrees', () => {
  const s = { sandbox: true, trustRc: false }, no = refusal(s, false)
  assert.equal(no?.extra.need, 'trust'); assert.match(no!.message, /trust everyone/)
  assert.equal(refusal(s, true), undefined); assert.equal(refusal({ ...s, sandbox: false }, false), undefined); assert.equal(refusal({ ...s, trusted: true }, false), undefined)
})

test('the other side’s files that can’t be kept here are left alone', () => {
  const ours = (x: string) => x === 'fig.png', theirs = ['aux.tex', 'Fig.png', 'fig.png', 'main.tex', 'a:b.tex']
  assert.deepEqual([...keepable(theirs, ours, 'win32').left.keys()].sort(), ['Fig.png', 'a:b.tex', 'aux.tex'])
  assert.deepEqual([...keepable(theirs, ours, 'darwin').left.keys()], ['Fig.png']); assert.equal(keepable(theirs, ours, 'linux').left.size, 0)
  const wanted = new Map([['figs/a.png', 'figs/A.png'], ['main.tex', 'main.tex']])
  assert.deepEqual(recased('Figs/a.png', wanted), ['Figs', 'figs']); assert.deepEqual(recased('figs/a.png', wanted), ['figs/a.png', 'figs/A.png']); assert.equal(recased('main.tex', wanted), undefined); assert.equal(recased('new.tex', wanted), undefined)
})
test('the right download is offered', () => {
  const all = ['Photon-for-Mac.zip', 'Photon-for-Windows-arm64.zip', 'Photon-for-Windows.zip', 'Source.zip'].map((name) => ({ name })), at = (p: string, a = 'x64', l = all) => fileFor(l, p, a)?.name
  assert.equal(at('darwin', 'arm64'), 'Photon-for-Mac.zip'); assert.equal(at('win32'), 'Photon-for-Windows.zip'); assert.equal(at('win32', 'arm64'), 'Photon-for-Windows-arm64.zip')
  assert.equal(at('win32', 'arm64', all.filter((x) => !/arm64/.test(x.name))), 'Photon-for-Windows.zip'); assert.equal(at('win32', 'x64', [all[0]]), undefined); assert.equal(at('linux'), undefined); assert.equal(fileFor(undefined, 'win32'), undefined)
})
test('TeX Live is asked to stay in its own folder', () => {
  const p = profile('C:\\Users\\Ana\\AppData\\Local\\Photon\\tools\\texlive', ['collection-basic'], 'windows')
  for (const l of ['TEXDIR C:/Users/Ana/AppData/Local/Photon/tools/texlive', 'binary_windows 1', 'instopt_portable 1', 'instopt_adjustpath 0', 'tlpdbopt_desktop_integration 0', 'tlpdbopt_file_assocs 0', 'tlpdbopt_w32_multi_user 0']) assert.ok(p.split('\n').includes(l), l)
  assert.ok(!/w32/.test(profile('/x', [], 'universal-darwin'))); assert.match(kit('win32').file, /\.zip$/); assert.ok(kit('win32').extra.includes('tlperl.windows')); assert.equal(kit('darwin').perl, '/usr/bin/perl')
  assert.equal(helper('win32'), 'manager'); assert.equal(helper('darwin'), 'osxkeychain'); assert.equal(helper('linux'), undefined)
})
test('the name on the sign-in screen is read', () => {
  assert.equal(shownName('\r\nHKEY_LOCAL_MACHINE\\SOFTWARE\\X\r\n    LastLoggedOnDisplayName    REG_SZ    Ana García Ruiz\r\n\r\n'), 'Ana García Ruiz'); assert.equal(shownName('ERROR: not found'), '')
})
test('a picture’s file name can’t become a command', () => {
  const c = windowsPng("C:\\a'; calc #.bmp", 'C:\\b.png', 'C:\\Windows'); assert.ok(!c.args.join(' ').includes('calc')); assert.equal(c.env.PHOTON_FROM, "C:\\a'; calc #.bmp"); assert.match(c.cmd, /^C:\\Windows\\System32\\/)
})
test('the Windows icon is a real one', () => {
  const b = fs.readFileSync(path.join(import.meta.dirname, '../desktop/icon.ico')), f = Data.IconFile.from(new Uint8Array(b).buffer)
  assert.deepEqual(f.icons.map((i) => i.width || 256), [16, 20, 24, 32, 40, 48, 64, 128, 256])
  assert.throws(() => ico([Buffer.alloc(40)]))
})

let s: Awaited<ReturnType<typeof start>>, friend: typeof s
before(async () => { s = await start(5310); friend = await start(5330) })
after(async () => { await friend.stop(); await s.stop() })
const project = async (name: string, files: Record<string, string>) => { const dir = path.join(s.dir, name); fs.mkdirSync(dir); for (const [f, t] of Object.entries(files)) { fs.mkdirSync(path.dirname(path.join(dir, f)), { recursive: true }); fs.writeFileSync(path.join(dir, f), t) } return { dir, id: (await s.me.call('POST', '/api/projects', { dir })).json.id as string } }

test('a file with Windows line endings keeps them, and is only written when it changes', async () => {
  const body = '\uFEFF\\documentclass{article}\r\n\\begin{document}\r\nHello\r\n\\end{document}\r\n', { dir, id } = await project('crlf', { 'main.tex': body }), f = path.join(dir, 'main.tex'), was = fs.statSync(f).mtimeMs
  const t = await s.me.type(id, 'main.tex'); assert.ok(!t.text.toString().includes('\r'), 'everyone shares the same text')
  await new Promise((r) => setTimeout(r, 900)); assert.equal(fs.readFileSync(f, 'utf8'), body); assert.equal(fs.statSync(f).mtimeMs, was)
  t.text.insert(t.text.toString().indexOf('Hello') + 5, ' there'); await until(() => fs.readFileSync(f, 'utf8') === body.replace('Hello', 'Hello there'), 'the edit, and nothing else, to be saved'); t.end()
})
test('changing only the capitals of a name doesn’t lose the file on either side', async () => {
  const { dir, id } = await project('caps', { 'main.tex': 'x\n', 'Figs/Plot.png': 'PNGDATA' })
  const link = (await s.me.call('POST', `/api/p/${id}/share`, { role: 'edit' })).json.url; process.env.PHOTON_PROJECTS = path.join(friend.dir, 'projects')
  const got = (await friend.me.call('POST', '/api/join-remote', { link, name: 'Friend' })).json; await friend.me.call('GET', `/api/p/${got.id}`)
  const there = path.join(friend.dir, 'projects/caps'), names = (d: string) => fs.readdirSync(d, { recursive: true }).map((x) => String(x).split(path.sep).join('/')).filter((x) => /plot/i.test(x)).join()
  await until(() => fs.existsSync(there) && names(there) === 'Figs/Plot.png', 'the picture to arrive')
  await new Promise((r) => setTimeout(r, 1000))
  assert.equal((await s.me.call('POST', `/api/p/${id}/rename`, { from: 'Figs/Plot.png', to: 'Figs/plot.png' })).status, 200); await until(() => names(there) === 'Figs/plot.png', 'the new name to arrive')
  assert.equal((await s.me.call('POST', `/api/p/${id}/rename`, { from: 'Figs', to: 'figs' })).status, 200); await until(() => names(there) === 'figs/plot.png', 'the folder’s new name to arrive')
  await new Promise((r) => setTimeout(r, 2500))
  // And the other way round: renamed in the Finder or File Explorer on the friend's side, where only the disk knows.
  fs.renameSync(path.join(there, 'figs/plot.png'), path.join(there, 'figs/PLOT.png')); await until(() => names(dir) === 'figs/PLOT.png', 'a rename outside Photon to reach the owner')
  await wait(1000)
  fs.renameSync(path.join(there, 'figs/PLOT.png'), path.join(there, 'figs/plot.png')); await until(() => names(dir) === 'figs/plot.png', 'and back again')
  await new Promise((r) => setTimeout(r, 2500))
  for (const d of [dir, there]) { assert.equal(names(d), 'figs/plot.png'); assert.equal(fs.readFileSync(path.join(d, 'figs/plot.png'), 'utf8'), 'PNGDATA') }
})
test('a document settles without latexmk too', { skip: !findTool('pdflatex') || !findTool('biber') }, async () => {
  const { id } = await project('hand', { 'main.tex': '\\documentclass{article}\\usepackage{biblatex,makeidx}\\makeindex\\addbibresource{r.bib}\\begin{document}\\tableofcontents\\section{One}\\label{s}See \\cite{k} and section~\\ref{s}.\\index{one}\\printbibliography\\printindex\\end{document}\n', 'r.bib': '@book{k, author={Ann Lee}, title={Waves}, year={2001}, publisher={P}}\n' })
  process.env.PHOTON_BY_HAND = '1'
  try { const b = await s.me.build(id); assert.equal(b.ok, true); assert.deepEqual(b.diagnostics, []); assert.equal(b.pages, 2) } finally { delete process.env.PHOTON_BY_HAND }
})

const TEX = !findTool('pdflatex') || !findTool('latexmk')
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms)), simple = (x: string) => `\\documentclass{article}\n\\begin{document}\n${x}\n\\end{document}\n`
test('a page is still made when latexmk can’t start, or its shortcut is broken', { skip: TEX || process.platform === 'win32' }, async () => {
  const bin = path.join(s.dir, 'bin'), was = process.env.PATH; fs.mkdirSync(bin); fs.writeFileSync(path.join(bin, 'latexmk'), '#!/bin/sh\necho "no perl"; exit 2\n', { mode: 0o755 })
  const { dir, id } = await project('bare', { 'main.tex': simple('One') }); process.env.PATH = `${bin}:${was}`
  try { const b = await s.me.build(id); assert.equal(b.ok, true); assert.deepEqual(b.diagnostics, []); assert.equal(b.pages, 1) } finally { process.env.PATH = was }
  const live = s.me.events(id); await live.open(); live.ws.send(JSON.stringify({ type: 'root', root: 'main.tex' }))
  const cache = path.join(s.dir, 'cache'), fmt = () => fs.readdirSync(cache, { recursive: true }).map(String).filter((f) => /fast.photonpre\.fmt$/.test(f)).map((f) => path.join(cache, f))
  await until(() => fmt().length, 'the shortcut to be made'); await wait(500)
  for (const f of fmt()) fs.writeFileSync(f, 'junk')
  const n = live.seen.length; fs.writeFileSync(path.join(dir, 'main.tex'), simple('One\\newpage Two'))
  await until(() => live.seen.slice(n).some((e) => e.type === 'build' && e.info.ok && e.info.pages === 2), 'the new page'); live.end()
})
test('closing Photon leaves no LaTeX running', { skip: TEX || process.platform === 'win32' }, async () => {
  const x = await start(5350)
  try {
    const dir = path.join(x.dir, 'loop'); fs.mkdirSync(dir); fs.writeFileSync(path.join(dir, 'main.tex'), simple('\\loop\\iftrue\\repeat'))
    const id = (await x.me.call('POST', '/api/projects', { dir })).json.id, running = () => execFileSync('ps', ['-axo', 'command'], { maxBuffer: 1e8 }).toString().split('\n').filter((l) => l.includes(path.join(x.dir, 'cache')) && /tex/.test(l)).length
    await x.me.call('POST', `/api/p/${id}/build`, { root: 'main.tex' }); await until(() => running(), 'LaTeX to start'); await wait(1500)
    await x.app.close(); await wait(500); assert.equal(running(), 0)
  } finally { await x.stop().catch(() => {}) }
})

test('the files the phone app shares don’t need anything a browser lacks', () => {
  const here = path.join(import.meta.dirname, '..'), list = [...fs.readFileSync(path.join(here, 'phone/publish.sh'), 'utf8').matchAll(/\b(?:server|shared)\/[a-z]+\.ts\b/g)].map((m) => m[0])
  assert.ok(list.includes('server/synctex.ts') && list.length >= 8, list.join())
  for (const f of list) {
    const src = fs.readFileSync(path.join(here, f), 'utf8').replace(/typeof process !== 'undefined' && process\.platform/g, '')
    assert.doesNotMatch(src, /\bprocess\.|\bBuffer\.|\b__dirname\b|\brequire\(/, f)
    for (const m of src.matchAll(/^import .* from '((?:node:|\.)[^']+)'/gm)) assert.ok(m[1] === 'node:path' || list.includes(path.posix.join(path.posix.dirname(f), m[1])), `${f} brings in ${m[1]}, which the phone app isn’t given`)
  }
})
