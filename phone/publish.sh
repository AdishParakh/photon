#!/bin/sh
# Puts the phone app's code and the built page into a folder that is a clone of the public repository: phone/publish.sh <folder>
# It only prepares the two branches' files. Committing and pushing are up to you.
set -e
cd "$(dirname "$0")/.."
to=$1; [ -d "$to/.git" ] || { echo "Give the folder of the repository."; exit 1; }
mkdir -p "$to/phone/tex" "$to/phone/test" "$to/phone/public" "$to/server" "$to/shared" "$to/web/src"
rm -rf "$to/phone/src"
cp -R phone/src phone/index.html phone/lab.html phone/tsconfig.json phone/vite.config.ts "$to/phone/"
cp phone/public/icon* phone/public/app.webmanifest "$to/phone/public/"
cp phone/tex/format.mjs phone/tex/make.sh phone/tex/more.txt phone/tex/need.txt phone/tex/pack.mjs phone/tex/texmf.cnf "$to/phone/tex/"
cp phone/test/serve.mjs phone/test/window.mjs "$to/phone/test/"
cp server/texlog.ts server/synctex.ts "$to/server/"; cp web/src/pdf.ts web/src/icons.tsx "$to/web/src/"; cp shared/ib.ts shared/templates.ts shared/college.ts shared/text.ts shared/check.ts shared/merge.ts "$to/shared/"
cp phone/README.md phone/LICENSE "$to/"
node -e '
const p = require("./package.json"), all = { ...p.dependencies, ...p.devDependencies }, pick = (l) => Object.fromEntries(l.map((n) => [n, all[n]]))
const deps = ["@codemirror/autocomplete", "@codemirror/commands", "@codemirror/language", "@codemirror/legacy-modes", "@codemirror/search", "@codemirror/state", "@codemirror/view", "@lezer/highlight", "@preact/preset-vite", "@preact/signals", "@types/node", "electron", "fflate", "katex", "pdfjs-dist", "playwright-core", "preact", "typescript", "vite", "fast-diff", "y-websocket", "yjs"]
console.log(JSON.stringify({ name: "photon-phone", version: "0.2.0", private: true, description: "LaTeX that runs on your iPhone", license: "AGPL-3.0-or-later", author: "Adish Parakh", type: "module", scripts: { dev: "vite -c phone/vite.config.ts", build: "tsc -p phone && vite build -c phone/vite.config.ts", tex: "sh phone/tex/make.sh" }, devDependencies: pick(deps) }, null, 2))' > "$to/package.json"
cp tsconfig.json "$to/"
printf 'node_modules\ndist\n.DS_Store\nphone/public/tex\nphone/tex/pdflatex.fmt\n' > "$to/.gitignore"
