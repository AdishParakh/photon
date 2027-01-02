import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { files, TEMPLATES } from '../shared/ib.ts'
import { MORE } from '../shared/templates.ts'
import { checkUnits, readUnit, readUnits, withUnits, type Units } from '../shared/unitcheck.ts'
import { sameDim, unitText } from '../shared/units.ts'

const r = String.raw, page = (body: string, head = '') => `\\documentclass{article}\n${head}\\begin{document}\n${body}\n\\end{document}\n`
const check = (src: string, units?: Units) => checkUnits({ files: { 'main.tex': src }, order: ['main.tex'], root: 'main.tex', units })
const one = (tex: string, units: Units) => { const e = check(page(`\\[ ${tex} \\]`), units).equations; assert.equal(e.length, 1, tex); return e[0] }
const pairs = (s: string): Units => Object.fromEntries(s.split(';').map((x) => { const i = x.lastIndexOf('='); return [x.slice(0, i), x.slice(i + 1)] }))
const U = pairs('F=N;m=kg;M=kg;a=m s^-2;g=m s^-2;v=m s^-1;u=m s^-1;c=m s^-1;s=m;x=m;h=m;L=m;d=m;r=m;A=m;y=m;t=s;T=s;tau=s;E=J;W=J;E_k=J;k=N m^-1;V=V;I=A;R=ohm;N=none;omega=rad s^-1;phi=rad;gamma=none;p=kg m s^-1;G=N m^2 kg^-2;theta=rad;V_b=m^3;K=degC')
const guesses = (body: string, name: string) => check(page(body), {}).symbols.find((x) => x.name === name)?.guesses ?? []

/** Equations from textbooks with the units their quantities really have. All are right, so all must pass. */
const RIGHT = r`
s = \frac{(u+v)}{2}t | s=m;u=m/s;v=m/s;t=s
F_c = \frac{mv^2}{r} = m\omega^2 r | F_c=N;m=kg;v=m/s;r=m;omega=rad/s
g = \frac{4\pi^2 L}{T^2} | g=m/s^2;L=m;T=s
pV = nRT | p=Pa;V=m^3;n=mol;R=J mol^-1 K^-1;T=K
PV = NkT | P=Pa;V=dm^3;N=none;k=J/K;T=K
pV = \frac{1}{3}Nm\overline{c^2} | p=Pa;V=m^3;N=none;m=kg;c=m/s
\frac{1}{2}m\langle v^2\rangle = \frac{3}{2}k_B T | m=kg;v=m/s;k_B=J K^-1;T=K
v_{\mathrm{rms}} = \sqrt{\frac{3k_BT}{m}} | v_rms=m/s;k_B=J K^-1;T=K;m=kg
E = hf = \frac{hc}{\lambda} | E=eV;h=J s;f=Hz;c=m/s;lambda=nm
E_{\max} = hf - \phi | E_max=eV;h=J s;f=Hz;phi=eV
\lambda = \frac{h}{mv} | lambda=m;h=J s;m=kg;v=m/s
\Delta x\,\Delta p \ge \frac{\hbar}{2} | x=m;p=kg m s^-1;hbar=J s
N = N_0 e^{-\lambda t} | N=none;N_0=none;lambda=s^-1;t=s
t_{1/2} = \frac{\ln 2}{\lambda} | t_1/2=s;lambda=s^-1
A = \lambda N | A=Bq;lambda=1/s;N=none
P = \sigma A T^4 | P=W;sigma=W m^-2 K^-4;A=m^2;T=K
\lambda_{\max}T = b | lambda_max=m;T=K;b=m K
\frac{1}{f} = \frac{1}{u} + \frac{1}{v} | f=cm;u=cm;v=cm
n_1\sin\theta_1 = n_2\sin\theta_2 | n_1=none;n_2=none;theta_1=deg;theta_2=deg
F = \frac{1}{4\pi\varepsilon_0}\frac{q_1q_2}{r^2} | F=N;epsilon_0=F m^-1;q_1=C;q_2=C;r=m
E = \frac{\sigma}{2\varepsilon_0} | E=V/m;sigma=C m^-2;epsilon_0=F/m
\nabla\cdot\vec{E} = \frac{\rho}{\varepsilon_0} | E=V/m;rho=C m^-3;epsilon_0=F/m
\nabla\times\vec{B} = \mu_0\vec{J} + \mu_0\varepsilon_0\frac{\partial\vec{E}}{\partial t} | B=T;mu_0=T m A^-1;J=A m^-2;epsilon_0=F/m;E=V/m;t=s
\mathcal{E} = -N\frac{d\Phi}{dt} | E script=V;N=none;Phi=Wb;t=s
B = \frac{\mu_0 NI}{L} | B=T;mu_0=T m A^-1;N=none;I=A;L=m
\frac{\partial^2 u}{\partial x^2} = \frac{1}{c^2}\frac{\partial^2 u}{\partial t^2} | u=m;x=m;c=m/s;t=s
I = \int r^2\,dm | I=kg m^2;r=m;m=kg
I = \frac{2}{5}MR^2 | I=kg m^2;M=kg;R=m
\tau = I\alpha = rF\sin\theta | tau=N m;I=kg m^2;alpha=rad s^-2;r=m;F=N;theta=rad
P + \frac{1}{2}\rho v^2 + \rho gh = \text{constant} | P=Pa;rho=kg m^-3;v=m/s;g=m/s^2;h=m
Q = \frac{\pi r^4\Delta P}{8\eta L} | Q=m^3/s;r=m;P=Pa;eta=Pa s;L=m
F = 6\pi\eta rv | F=N;eta=Pa s;r=m;v=m/s
Re = \frac{\rho vL}{\mu} | Re=none;rho=kg/m^3;v=m/s;L=m;mu=Pa s
Q = mc\Delta T | Q=J;m=kg;c=J kg^-1 K^-1;T=K
\Delta G = \Delta H - T\Delta S | G=kJ mol^-1;H=kJ mol^-1;T=K;S=J mol^-1 K^-1
\Delta G^\circ = -RT\ln K | G=J mol^-1;R=J mol^-1 K^-1;T=K;K=none
k = Ae^{-E_a/RT} | k=s^-1;A=s^-1;E_a=J mol^-1;R=J mol^-1 K^-1;T=K
k = A\exp\left(-\frac{E_a}{RT}\right) | k=s^-1;A=s^-1;E_a=kJ mol^-1;R=J mol^-1 K^-1;T=K
\ln k = \ln A - \frac{E_a}{RT} | k=s^-1;A=s^-1;E_a=J mol^-1;R=J mol^-1 K^-1;T=K
\ln\frac{k_2}{k_1} = \frac{E_a}{R}\left(\frac{1}{T_1} - \frac{1}{T_2}\right) | k_1=s^-1;k_2=s^-1;E_a=J mol^-1;R=J mol^-1 K^-1;T_1=K;T_2=K
E = E^\circ - \frac{RT}{nF}\ln Q | E=V;R=J mol^-1 K^-1;T=K;n=none;F=C mol^-1;Q=none
c = \frac{n}{V} | c=mol dm^-3;n=mol;V=dm^3
c_1V_1 = c_2V_2 | c_1=mol dm^-3;V_1=cm^3;c_2=mol dm^-3;V_2=cm^3
A = \varepsilon cl | A=none;epsilon=dm^3 mol^-1 cm^-1;c=mol dm^-3;l=cm
n = \frac{m}{M_r} | n=mol;m=g;M_r=g mol^-1
[\mathrm{A}] = [\mathrm{A}]_0 e^{-kt} | [A]=mol dm^-3;[A]_0=mol dm^-3;k=s^-1;t=s
\frac{1}{[\mathrm{A}]} = \frac{1}{[\mathrm{A}]_0} + kt | [A]=mol dm^-3;[A]_0=mol dm^-3;k=dm^3 mol^-1 s^-1;t=s
\text{rate} = k[\mathrm{NO}]^2[\mathrm{O_2}] | rate=mol dm^-3 s^-1;k=dm^6 mol^-2 s^-1;[NO]=mol dm^-3;[O_2]=mol dm^-3
v = \frac{V_{\max}[S]}{K_m + [S]} | v=mol dm^-3 s^-1;V_max=mol dm^-3 s^-1;[S]=mol dm^-3;K_m=mol dm^-3
\text{speed} = \frac{\text{distance}}{\text{time}} | speed=m/s;distance=m;time=s
\bar{x} = \frac{1}{n}\sum_{i=1}^{n}x_i | x=m;n=none;x_i=m
\sigma = \sqrt{\frac{\sum(x_i-\bar{x})^2}{n-1}} | sigma=s;x_i=s;x=s;n=none
\frac{\Delta g}{g} = \frac{\Delta L}{L} + 2\frac{\Delta T}{T} | g=m/s^2;L=m;T=s
\frac{\Delta T}{T}\times 100\% = 2.5\% | T=s
R = \rho\frac{L}{A} | R=ohm;rho=ohm m;L=m;A=m^2
\varepsilon = I(R + r) | epsilon=V;I=A;R=ohm;r=ohm
\frac{1}{R_T} = \frac{1}{R_1} + \frac{1}{R_2} | R_T=ohm;R_1=ohm;R_2=ohm
V = V_0\left(1 - e^{-\frac{t}{RC}}\right) | V=V;V_0=V;t=s;R=ohm;C=F
V_C = \frac{1}{C}\int_0^t i\,dt | V_C=V;C=F;i=A;t=s
L\frac{d^2q}{dt^2} + R\frac{dq}{dt} + \frac{q}{C} = 0 | L=H;q=C;t=s;R=ohm;C=F
Z = \sqrt{R^2 + \left(\omega L - \frac{1}{\omega C}\right)^2} | Z=ohm;R=ohm;omega=rad/s;L=H;C=F
\omega_0 = \frac{1}{\sqrt{LC}} | omega_0=rad/s;L=H;C=F
f = \frac{1}{2\pi}\sqrt{\frac{k}{m}} | f=Hz;k=N/m;m=kg
T = 2\pi\sqrt{\frac{m}{k}} | T=s;k=N/m;m=kg
F = -kx | F=N;k=N/m;x=cm
y = A\sin(kx - \omega t + \phi) | y=m;A=m;k=rad/m;x=m;omega=rad/s;t=s;phi=none
v = \sqrt{\frac{T}{\mu}} | v=m/s;T=N;mu=kg/m
v_{esc} = \sqrt{\frac{2GM}{r}} | v_esc=m/s;G=N m^2 kg^-2;M=kg;r=m
T^2 = \frac{4\pi^2}{GM}r^3 | T=s;G=N m^2 kg^-2;M=kg;r=m
r_s = \frac{2GM}{c^2} | r_s=m;G=m^3 kg^-1 s^-2;M=kg;c=m/s
\frac{1}{\lambda} = R_\infty\left(\frac{1}{n_1^2} - \frac{1}{n_2^2}\right) | lambda=m;R_infty=m^-1;n_1=none;n_2=none
E_n = -\frac{13.6\,\mathrm{eV}}{n^2} | E_n=eV;n=none
-\frac{\hbar^2}{2m}\frac{d^2\psi}{dx^2} + V(x)\psi = E\psi | hbar=J s;m=kg;psi=m^-0.5;x=m;V=J;E=J
\mathrm{PED} = \frac{\%\Delta Q_d}{\%\Delta P} | PED=none;Q_d=kg;P=none
TR = P \times Q | T=none;R=none;P=none;Q=none
FV = PV(1+r)^n | F=none;V=none;P=none;r=none;n=none
A = P\left(1 + \frac{r}{n}\right)^{nt} | A=none;P=none;r=yr^-1;n=yr^-1;t=yr
\frac{dN}{dt} = rN\left(1 - \frac{N}{K}\right) | N=none;t=day;r=day^-1;K=none
R^2 = 1 - \frac{SS_{res}}{SS_{tot}} | R=none;S=m;S_res=m;S_tot=m
y = mx + c | y=m;m=m/s;x=s;c=m
\theta = \theta_0\cos\left(\sqrt{\frac{g}{L}}\,t\right) | theta=rad;theta_0=rad;g=m/s^2;L=m;t=s
\epsilon = \frac{\Delta L}{L_0} = \frac{\sigma}{E} | epsilon=none;L=m;L_0=m;sigma=Pa;E=Pa
\eta = \frac{P_{out}}{P_{in}} \times 100\% | eta=none;P_out=W;P_in=W
S = k_B\ln W | S=J/K;k_B=J/K;W=none
\Delta S = nR\ln\frac{V_2}{V_1} | S=J/K;n=mol;R=J mol^-1 K^-1;V_1=m^3;V_2=m^3
\phi_E = \oint \vec{E}\cdot d\vec{A} = \frac{Q}{\varepsilon_0} | phi_E=V m;E=V/m;A=m^2;Q=C;epsilon_0=F/m
W = \int_{V_1}^{V_2} p\,dV = nRT\ln\frac{V_2}{V_1} | W=J;p=Pa;V=m^3;n=mol;R=J mol^-1 K^-1;T=K;V_1=m^3;V_2=m^3
\int_{v_0}^{v}\frac{dv'}{v'} = -\frac{b}{m}\int_0^t dt' | v=m/s;v'=m/s;t'=s;b=kg/s;m=kg;t=s
\frac{dv}{dt} = g - \frac{k}{m}v^2 | v=m/s;t=s;g=m/s^2;k=kg/m;m=kg
d = \frac{1}{p} | d=pc;p=pc^-1
L = 4\pi d^2 F | L=W;d=m;F=W m^-2
z = \frac{\Delta\lambda}{\lambda_0} \approx \frac{v}{c} | z=none;lambda=nm;lambda_0=nm;v=km/s;c=m/s
H = \frac{U^2}{2g} + y | H=m;U=m/s;g=m/s^2;y=m
\delta = \frac{5wL^4}{384EI} | delta=m;w=N/m;L=m;E=Pa;I=m^4
`.trim().split('\n').map((l) => l.split(' | ') as [string, string])
test('ninety-odd right equations from physics, chemistry, economics and maths all pass', () => {
  assert.ok(RIGHT.length > 90)
  for (const [tex, units] of RIGHT) { const e = one(tex, pairs(units)); assert.equal(e.status, 'ok', `${tex}: ${e.text}`) }
})
test('those passes mean something: a wrong unit for one letter is noticed', () => {
  let caught = 0
  for (const [tex, units] of RIGHT) { const was = pairs(units); if (Object.keys(was).some((k) => one(tex, { ...was, [k]: was[k] === 'none' ? 'cd' : `(${was[k].replace('/', ')/(')}) cd` }).status === 'bad')) caught++ }
  // The rest are ratios such as ΔL/L, where a wrong unit cancels, and lone letters such as 1/λ.
  assert.ok(caught >= RIGHT.length - 10, `only ${caught} of ${RIGHT.length}`)
})
test('a mismatch says which side has which unit, and hints only when the hint is right', () => {
  const says = (tex: string, text: string, units = U) => { const e = one(tex, units); assert.equal(e.status, 'bad', `${tex}: ${e.text}`); assert.equal(e.text, text) }
  says('v = a', 'The left side is in m s⁻¹ but the right side is in m s⁻². Is a time missing?')
  says('F = mv', 'The left side is in N but the right side is in kg m s⁻¹. Should the right side be divided by a time?')
  says(r`v = 2gh`, 'The left side is in m s⁻¹ but the right side is in m² s⁻². Is a square root missing?')
  says(r`T = 2\pi\sqrt{\frac{g}{L}}`, 'The left side is in s but the right side is in s⁻¹. Is the right side upside down?')
  says(r`E_k = \frac{1}{2}mv`, 'The left side is in J but the right side is in kg m s⁻¹. Should $v$ be squared?')
  says('v^2 = u + 2as', 'Parts that are added need the same units. Here $u$ is in m s⁻¹ but $2as$ is in m² s⁻². Should $u$ be squared?')
  says('v = u + a', 'Parts that are added need the same units. Here $u$ is in m s⁻¹ but $a$ is in m s⁻². They differ by a time.')
  says(r`\gamma = \frac{1}{\sqrt{1 - v^2/c}}`, 'The 1 has no units, but $v^2/c$ is in m s⁻¹. Parts that are added need the same units.')
  says('x = A e^{-t}', 'The power of e should have no units, but $t$ is in s. Should it be divided by a time?')
  says(r`x = A\sin(\omega)`, 'What’s inside sin should have no units, but $\\omega$ is in rad s⁻¹. Is a time missing?')
  says(r`v = u\ln(m)`, 'It takes the log of something that is in kg. A log needs a plain number, such as a ratio of two values.')
  says(r`F = 5.0\,\mathrm{J}`, 'The left side is in N but the right side is in J.')
  says(r`F = ma = mv`, '$F$ is in N but $mv$ is in kg m s⁻¹. Should $mv$ be divided by a time?')
  for (const tex of [r`T = 2\pi\sqrt{L}`, r`F = \frac{GMm}{r}`, 'E = mc', r`s = ut + \frac{1}{2}at`, r`W = \int F\,dt`, r`a = \frac{d^2x}{dt}`, r`T^2 = 4\pi^2 L`, r`E_k = \frac12 (2.0\,\mathrm{kg})(3.0\,\mathrm{m\,s^{-1}})`, r`x = \SI{5}{\newton}`]) assert.equal(one(tex, U).status, 'bad', tex)
})
test('numbers can hide units, so equations with values put in are never called wrong', () => {
  for (const tex of r`y = 1.4x + 0.2; v = 3t + 2; v = 1.4x + 0.2; h = 20t - 5t^2; h = 1.5 + 12t - 4.9t^2; T^2 = 4.02L + 0.01; x = 4\sin(\pi t); x = A e^{-0.5t}; x = A\cos(2\pi t); N = 100e^{t}; N = 1000 \times 2^{t}; T = 20 + 60e^{-t}; v = 10(1 - e^{-t}); T = T + 60e^{-t}; v(t) = t^2 - 4; s(t) = t^3 - 6t^2 + 9t; x = t^2; h(t) = 5\sin(t) + 3; y = \cos(t); x(t) = e^{-t}\sin t; y = \sqrt{x}; y = \ln x; y = \frac{1}{x}; y = 2^x; V_b = \pi\int_0^2 x^4\,dx; V_b = x(20 - 2x)(30 - 2x); a = \frac{dv}{dt} = 2t - 4; \frac{dv}{dt} = -2v; t = \sqrt{\frac{2h}{9.8}}; F = 9.81m; v = \sqrt{19.6h}; v = \sqrt{2(9.81)h}; E_k = \frac{1}{2}(2)v^2; E = 0.5 \times 2 \times 3^2; u = t^2 + 1; 2x + 3 = 7; 2t + 3y = 12; F = 2m; \int_0^3 (t^2 - 4)\,dt = -3`.split('; ')) {
    const e = one(tex, U); assert.notEqual(e.status, 'bad', `${tex}: ${e.text}`)
  }
  assert.equal(one('v = 3t + 2', U).status, 'unsure'); assert.equal(one('v = 3t + 2', U).text, 'The number $2$ has no units written with it, so Photon can’t tell.')
  // Any one letter of a right equation replaced by its value, in brackets, as in a worked example.
  for (const [tex, units] of RIGHT.filter(([t]) => !/circ|partial|'|\\int|d[a-z]/.test(t))) for (const k of Object.keys(pairs(units)).filter((k) => /^[A-Za-z]$/.test(k))) for (const v of ['9.81', '2', '0.5', '250']) {
    const put = tex.replace(new RegExp(`(?<![A-Za-z\\\\{])${k}(?![A-Za-z_])`, 'g'), ` (${v}) `); if (put === tex || !/[a-zA-Z]/.test(put)) continue
    for (const e of check(page(`\\[ ${put} \\]`), pairs(units)).equations) assert.notEqual(e.status, 'bad', `${put}: ${e.text}`)
  }
})
test('numbers with units written in are read however they are typed', () => {
  for (const tex of [r`g = 9.81\,\mathrm{m\,s^{-2}}`, r`g = 9.81~\text{m/s}^2`, r`g = \SI{9.81}{m/s^2}`, r`g = \SI{9.81}{\metre\per\second\squared}`, r`g = \qty{9.81}{m.s^{-2}}`, r`g = \num{9.81}\,\si{\metre\per\square\second}`, r`g = (9.81 \pm 0.02)\,\mathrm{m\,s^{-2}}`, r`g = 9.81\ \rm{m\ s^{-2}}`, 'g = 9.81 m s^{-2}', r`F = 5.0\,\mathrm{kg} \times 9.81\,\mathrm{m\,s^{-2}} = 49\,\mathrm{N}`, r`v = 20\,\mathrm{km\,h^{-1}}`, r`E = 2.0 \times 10^{3}\,\mathrm{kJ}`, r`R = 4.7\,\mathrm{k\Omega}`, r`K = 25\,^\circ\mathrm{C}`, r`\theta = 30^\circ`]) assert.equal(one(tex, U).status, 'ok', `${tex}: ${one(tex, U).text}`)
  assert.match(one(r`g = 9.81\,\mathrm{ms^{-2}}`, U).text, /milliseconds/); assert.equal(one(r`g = 9.81\,\mathrm{ms^{-2}}`, U).status, 'unsure')
  // J/kg K is how people write J/(kg K), so it can't count against anyone.
  for (const tex of [r`E = 2.0\,\mathrm{kg} \times 4200\,\mathrm{J/kg\,K} \times 5\,\mathrm{K}`]) { const e = one(tex, U); assert.equal(e.status, 'unsure'); assert.match(e.text, /two ways/) }
})
test('what Photon can’t read is left alone, and says why', () => {
  for (const [tex, why] of [[r`v \propto t`, /proportional/], [r`x = \begin{cases} 1 & a \\ 2 & b \end{cases}`, /several cases/], [r`x = \begin{pmatrix} 1 \\ 2 \end{pmatrix}`, /./], [r`F = m \mystery{a}`, /./], [r`F = \frac{m}{`, /./], [r`F = m)a(`, /./], ['F = ', /./]] as [string, RegExp][]) for (const e of check(page(`\\[ ${tex} \\]`), U).equations) { assert.equal(e.status, 'skip', `${tex}: ${e.status} ${e.text}`); assert.match(e.text, why) }
  for (const src of ['', '$', '\\[', '\\begin{align}', 'no maths', '$$=$$', '\\[ = \\]', page('\\[ F = \\frac \\]'), page('\\[ {{{ = }}} \\]'), page('$F = ' + '('.repeat(3000) + '$'), page('\\[ x = ' + 'x + '.repeat(3000) + 'x \\]')]) assert.ok(check(src, U).equations.every((e) => e.status !== 'bad'), src.slice(0, 30))
  assert.equal(check(page('% $F = mv$\n\\begin{verbatim}\n$F = mv$\n\\end{verbatim}\nIt costs \\$5 = \\$5.'), U).equations.length, 0)
  assert.equal(check(page('Take $n = 5$ and $x > 3$ where $m$ and $x_i$.'), U).equations.length, 0) // nothing to compare
})
test('letters need units before anything is flagged, and a guess never counts', () => {
  const src = page('where $L$ is the length (m), $T$ is the period in seconds and $g$ is the acceleration due to gravity.\n\\[ T = 2\\pi\\frac{L}{g} \\]'), e = check(src, {})
  assert.deepEqual([e.equations[0].status, e.equations[0].text, e.equations[0].missing], ['needs', 'These need units first: $T$, $L$ and $g$.', ['T', 'L', 'g']])
  assert.equal(check(src, { T: 's', L: 'm' }).equations[0].text, 'This needs a unit first: $g$.')
  assert.equal(check(src, { T: 's', L: 'm', g: 'bananas' }).equations[0].status, 'needs'); assert.match(check(src, { T: 's', L: 'm', g: 'bananas' }).symbols.find((s) => s.name === 'g')!.error!, /doesn’t know the unit “bananas”\. Try/)
  const use = Object.fromEntries(e.symbols.map((s) => [s.name, s.guesses[0].unit])); assert.deepEqual(use, { T: 's', L: 'm', g: 'm s⁻²' })
  assert.equal(check(src, use).equations[0].text, 'The left side is in s but the right side is in s². Is a square root missing?')
})
test('units are found in the text, headings, axis labels and values', () => {
  const has = (body: string, want: Record<string, string | undefined>) => { for (const [k, u] of Object.entries(want)) { const g = guesses(body, k)[0]; u === undefined ? assert.ok(!g?.sure, `${k} got ${g?.unit}: ${body}`) : assert.ok(g && sameDim(readUnit(g.unit).dim, readUnit(u).dim), `${k} got ${g?.unit}, not ${u}: ${body}`) } }
  has(r`where $F$ is the force (N), $k$ is the spring constant (N m$^{-1}$) and $x$ is the extension in metres. \[ F = kx \]`, { F: 'N', k: 'N m^-1', x: 'm' })
  has(r`\begin{tabular}{cc} $T$ / s & Length $L$ (cm) \\ 1 & 2 \end{tabular} \[ T = 2\pi\sqrt{L/g} \]`, { T: 's', L: 'cm', g: undefined })
  has(r`xlabel={Time, $t$ / $\mathrm{s}$}, ylabel={Speed, $v$ / $\mathrm{m\,s^{-1}}$} \[ v = u + at \]`, { t: 's', v: 'm s^-1', u: undefined, a: undefined })
  has(r`We found $L = 0.50\,\mathrm{m}$ and $g = \SI{9.8}{\metre\per\second\squared}$. \[ T = 2\pi\sqrt{L/g} \]`, { L: 'm', g: 'm s^-2', T: undefined })
  assert.equal(guesses(r`where $r$ is the rate and $t$ is the time in days. \[ N = N_0e^{rt} \]`, 't')[0].unit, 'day')
  has(r`The resistor $R$ = 10 k$\Omega$ and the voltage $V$ (V) were noted, the volume $B$ was 25.0 cm$^3$, $n$ = 5 and the mass $m$ = 50 g. \[ V = IR + B + n + m \]`, { R: 'ohm', V: 'V', B: 'cm^3', n: undefined, m: 'kg' })
  has(r`the volume $V$ of oxygen (cm$^3$) \[ v = \frac{V_{\max}[S]}{K_m + [S]} + V \]`, { V: 'cm^3', V_max: undefined }) // a rate, and not a volume
  has(r`where $c$ is the specific heat capacity (J/kg K). \[ Q = mc\Delta T \]`, { c: 'J kg^-1 K^-1' })
  has(r`The number of turns $N$ (Figure 3) and the price $P$ of salt (NaCl) as a function of $Q$. \[ P = NQ \]`, { P: undefined, Q: undefined })
  const two = guesses('where $T$ is the period in seconds. Later $T$ is the temperature in K.\n\\[ T = 2\\pi\\sqrt{L/g} \\]', 'T'); assert.equal(two.length, 2); assert.ok(two.every((g) => !g.sure))
  const R = guesses('The gas constant is $R$. \\[ pV = nRT \\]', 'R')[0]; assert.equal(R.unit, 'J mol⁻¹ K⁻¹'); assert.equal(R.sure, false)
  assert.equal(guesses('A pendulum of short length. \\[ x = R + y \\]', 'R').length, 0)
  const need = check(page('\\[ F = kx \\]'), { F: 'N', x: 'm' }).symbols.find((s) => s.name === 'k')!.guesses[0]; assert.deepEqual([need.unit, need.sure], ['N m⁻¹', false])
})
test('a letter the document uses for two things is never grounds for a flag', () => {
  const body = 'where $T$ is the period in seconds, and later $T$ is the temperature in K.\n\\[ v = aT \\]\n\\[ pV = nRT \\]'
  for (const T of ['s', 'K']) assert.ok(check(page(body), { T, v: 'm s^-1', a: 'm s^-2', p: 'Pa', V: 'm^3', n: 'mol', R: 'J mol^-1 K^-1' }).equations.every((e) => e.status !== 'bad'))
})
test('a letter that means one thing in one equation and another in the next isn’t called wrong', () => {
  const two = (a: string, b: string, units: string) => check(page(`\\[ ${a} \\]\n\\[ ${b} \\]`), pairs(units)).equations.map((e) => e.status)
  for (const [a, b, units] of [
    ['V = IR', 'pV = nRT', 'V=V;I=A;R=ohm;p=Pa;n=mol;T=K'], [r`T = 2\pi\sqrt{\frac{L}{g}}`, r`v = \sqrt{\frac{T}{\mu}}`, 'T=s;L=m;g=m/s^2;v=m/s;mu=kg/m'], ['E = hf', 'F = qE', 'E=J;h=J s;f=Hz;F=N;q=C'], [r`v = f\lambda`, r`N = N_0e^{-\lambda t}`, 'v=m/s;f=Hz;lambda=m;N=none;N_0=none;t=s'],
    ['E = mc^2', r`Q = mc\Delta T`, 'E=J;m=kg;c=m/s;Q=J;T=K'], ['F = ma', 'T^2 = mL + c', 'F=N;m=kg;a=m/s^2;T=s;L=m;c=s^2'], ['F = ma', r`m = \frac{y_2 - y_1}{x_2 - x_1}`, 'F=N;m=kg;a=m/s^2;y_2=s^2;y_1=s^2;x_2=m;x_1=m'], ['v = u + at', r`\frac{1}{f} = \frac{1}{u} + \frac{1}{v}`, 'v=m/s;u=m/s;a=m/s^2;t=s;f=m'],
  ]) assert.deepEqual(two(a, b, units), ['ok', 'unsure'], b)
  for (const [a, b, units] of [
    ['F = ma', r`m = \frac{y_2 - y_1}{x_2 - x_1} = \frac{3.2 - 0.8}{0.8 - 0.2} = 4.0\,\mathrm{s^2\,m^{-1}}`, 'F=N;m=kg;a=m/s^2;y_2=s^2;y_1=s^2;x_2=m;x_1=m'], ['v = at', r`t = \frac{\bar{x}_1 - \bar{x}_2}{\sqrt{\frac{s_1^2}{n_1} + \frac{s_2^2}{n_2}}}`, 'v=m/s;a=m/s^2;t=s;x_1=cm;x_2=cm;s_1=cm;s_2=cm;n_1=none;n_2=none'],
    [r`[A] = [A]_0e^{-kt}`, r`\frac{1}{[A]} = \frac{1}{[A]_0} + kt`, '[A]=mol dm^-3;[A]_0=mol dm^-3;k=s^-1;t=s'], ['V = IR', r`R^2 = 1 - \frac{S_{r}}{S_{t}}`, 'V=V;I=A;R=ohm;S_r=m^2;S_t=m^2'], ['F = kx', r`\sigma = \sqrt{\frac{\sum(x_i - \bar{x})^2}{n - 1}}`, 'F=N;k=N/m;x=m;sigma=s;x_i=s;n=none'],
  ]) assert.deepEqual(two(a, b, units), ['ok', 'unsure'], b)
  const graph = (s: string) => check(page(`${s}\n\\[ W = mg \\]\n\\[ g = \\frac{4\\pi^2}{m} \\]`), pairs('W=N;m=kg;g=m/s^2')).equations[1].status // m is the gradient, and not the mass
  assert.equal(graph('The gradient of the graph gives $g$.'), 'unsure'); assert.equal(graph('We found $g$.'), 'bad')
  // A letter used twice is no excuse when no other meaning would put it right.
  for (const [a, b, units] of [['F = ma', 'E = mv', 'F=N;m=kg;a=m/s^2;E=J;v=m/s'], ['V = IR', 'V = I^2R', 'V=V;I=A;R=ohm'], ['v = u + at', 'v = u + a', 'v=m/s;u=m/s;a=m/s^2;t=s'], ['E = mgh', r`v = 2gh`, 'E=J;m=kg;g=m/s^2;h=m;v=m/s']]) assert.deepEqual(two(a, b, units), ['ok', 'bad'], b)
})
test('every finding has its file and line, in chains, aligned lines and other files', () => {
  const main = page('Let $F = ma$.\n\\begin{align}\n  v^2 &= u^2 + 2as \\label{a} \\\\\n  v &= u^2 + 2as \\nonumber \\\\\n  E &= Fs \\\\\n    &= mv\n\\end{align}\n\\input{b}'), b = '\n\\begin{equation}\n  E = mg\n\\end{equation}\n'
  const e = checkUnits({ files: { 'main.tex': main, 'b.tex': b }, order: ['main.tex', 'b.tex'], root: 'main.tex', units: U }).equations
  assert.deepEqual(e.map((x) => [x.file, x.line, x.status]), [['main.tex', 3, 'ok'], ['main.tex', 5, 'ok'], ['main.tex', 6, 'bad'], ['main.tex', 8, 'bad'], ['b.tex', 3, 'bad']])
  assert.equal(e[3].text, '$E$ is in J but $mv$ is in kg m s⁻¹. Should $v$ be squared?'); assert.equal(e[4].text, 'The left side is in J but the right side is in N. Is a length missing?')
  const two = check(page('\\[ F = ma, \\quad E = mv \\quad \\text{and} \\quad v = u + at \\]'), U).equations; assert.deepEqual(two.map((x) => x.status), ['ok', 'bad', 'ok'])
  const mac = check(page('\\[ W = \\int F \\dd x, \\quad \\ke = \\frac12 mv \\]', '\\newcommand{\\dd}{\\,\\mathrm{d}}\n\\newcommand{\\ke}{E_k}\n'), U).equations; assert.deepEqual(mac.map((x) => x.status), ['ok', 'bad'])
})
test('no template is ever told it is wrong', () => {
  const odd: Units = pairs('x=m;y=s;m=kg;c=m s^-1;a=m s^-2;b=kg;E=J;f=Hz;g=m s^-2;x_1=m;x_2=m;x_3=m;L=m;n=mol;t=s;F=N;V=V;h=m;T=K;A=m^2;k=N/m;epsilon=V;delta=s;R=ohm;p=Pa;r=m')
  let docs = 0, seen = 0
  const scan = (id: string, all: Record<string, string>) => { for (const root of Object.keys(all).filter((f) => /\\documentclass/.test(all[f]))) for (const units of [{}, odd]) { docs++; for (const e of checkUnits({ files: all, order: Object.keys(all).filter((f) => /\.tex$/.test(f)), root, units }).equations) { seen++; assert.notEqual(e.status, 'bad', `${id}, ${e.file}:${e.line}: ${e.tex}: ${e.text}`) } } }
  for (const m of MORE) for (const [o] of m.options?.[1] ?? [['']]) scan(m.id, m.make('T', o))
  for (const t of TEMPLATES) scan(t.id, files(t, 'W'))
  assert.ok(docs >= 2 * (MORE.length + TEMPLATES.length) && seen > 30, `${docs} documents, ${seen} equations`)
})
test('a value with an uncertainty is a value, not a general formula', () => {
  const check = (eq: string) => checkUnits({ files: { 'main.tex': `\\begin{document}\n${eq}\n\\end{document}` }, order: [], root: 'main.tex', units: { g: 'm s^-2' } }).equations[0]?.status
  assert.equal(check('$g = (1.5 \\pm 0.6)\\,\\mathrm{s}$'), 'bad'); assert.equal(check('$g = (9.8 \\pm 0.2)\\,\\mathrm{m}\\,\\mathrm{s}^{-2}$'), 'ok'); assert.equal(check('$g = \\left(9.8 \\pm 0.2\\right)\\,\\mathrm{kg}$'), 'bad')
})
test('units are kept in one line of the main file', () => {
  const src = '% \\begin{document}\n\\documentclass{article}\n\\usepackage{amsmath} % x\n\\begin{document}\nHi % Photon units: {"z":"m"}\n\\end{document}\n', units = { T: 's', g: 'm s⁻²', theta: '°', '[A]': 'mol dm⁻³', 'E_{"}': 'J' }
  const now = withUnits(src, units); assert.deepEqual(readUnits(now), units); assert.deepEqual(readUnits(src), {})
  const at = now.split('\n').findIndex((l) => l.startsWith('% Photon units: {')); assert.ok(at > 0); assert.equal(now.split('\n').toSpliced(at, 1).join('\n'), src)
  assert.equal(now.split('\n')[at + 1], '\\begin{document}'); assert.equal(withUnits(now, units), now); assert.equal(withUnits(now, {}), src); assert.equal(withUnits(now, { T: ' ' }), src)
  const more = withUnits(now, { ...units, L: 'm' }).split('\n'); assert.equal(more.length, now.split('\n').length); assert.equal(more.filter((l, i) => l !== now.split('\n')[i]).length, 1)
  assert.equal(withUnits(src.replace(/\n/g, '\r\n'), units).replace(/\r/g, ''), now)
  assert.throws(() => withUnits('\\chapter{One}', units), /main file/)
  for (const bad of ['{"T":', '[1]', '{"T":5,"L":"m"}', 'null']) assert.ok(Object.values(readUnits(src.replace('% x', `\n% Photon units: ${bad}`))).every((v) => typeof v === 'string'))
  assert.deepEqual(readUnits(src.replace('% x', '\n% Photon units: {"T":5,"__proto__":"s","L":"m"}')).L, 'm')
})
test('a unit that could mean two things is a question, not a guess', () => {
  const is = (a: string, b: string) => assert.equal(unitText(readUnit(a)), b, a)
  is('m/s^2', 'm s⁻²'); is('metres per second squared', 'm s⁻²'); is('Nm', 'N m'); is('J/(kg K)', 'J kg⁻¹ K⁻¹'); is('joules', 'J'); is('ohms', 'Ω'); is('none', ''); is('m^0.5', 'm⁰.⁵'); is('degrees C', '°C')
  assert.throws(() => readUnit('ms^-1'), /milliseconds.*put a space between them, as in m s\^-1/); assert.throws(() => readUnit('J/kg K'), /two ways.*type J\/\(kg K\)/); assert.throws(() => readUnit('$'), /can’t check money\. Type none/); assert.throws(() => readUnit('people'), /none for something you count/)
})
const TEX = '/Library/TeX/texbin/pdflatex'
test('the line doesn’t change what LaTeX makes', { skip: !fs.existsSync(TEX) }, () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'photon-units-'))
  try {
    const src = page('Hello. $T = 2\\pi\\sqrt{L/g}$ \\typeout{PAGE-OK}'), units = { T: 's', g: 'm s⁻²', theta: '°', R: 'Ω', l: 'µm', '[A]': 'mol dm⁻³', x: '%' }
    for (const [name, s] of [['a', src], ['b', withUnits(src, units)]]) { fs.writeFileSync(path.join(dir, `${name}.tex`), s); const out = execFileSync(TEX, ['-interaction=nonstopmode', '-halt-on-error', `${name}.tex`], { cwd: dir, encoding: 'utf8' }); assert.match(out, /PAGE-OK/); assert.ok(!/Warning|^!/m.test(out.replace(/LaTeX Font Warning.*/g, '')), out) }
    assert.ok(Math.abs(fs.statSync(path.join(dir, 'a.pdf')).size - fs.statSync(path.join(dir, 'b.pdf')).size) < 20)
  } finally { fs.rmSync(dir, { recursive: true, force: true }) }
})
