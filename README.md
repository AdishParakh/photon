# Photon

A LaTeX editor for the Mac that shows the finished page as you type, and lets friends write with you.
For reports, papers, essays, letters and slides, whether or not you've used LaTeX before.

![Photon, with the code on the left and the finished page on the right](docs/screenshot.png)

## What it does

- **The page keeps up with you.** The paragraph you're editing redraws at once. The exact PDF follows a second or two later.
- **You don't need to know LaTeX.** Buttons and forms add equations, figures, tables, graphs, references and citations. Ten short lessons teach the rest.
- **Your documents at a glance.** The start screen shows the first page of everything you've opened, and you can search or sort them.
- **Templates for most things.** Reports, letters, proposals, invoices, books, essays, theses, lab reports, posters, slides, tests, CVs and application essays.
- **Journal formats.** IEEE, ACM, Springer LNCS, JMLR, Elsevier, APS and AIP, AAS, MNRAS, ACS, Quantum, AMS and APA, each using the publisher's own LaTeX class.
- **IB coursework.** IAs, extended essays, the TOK essay and the HL essay, in two looks. *Format as IB work*, in the More menu, does the same to something you've already written.
- **Check before handing in.** Finds words over the limit, your name in anonymous work, notes left behind, figures nobody mentions and sources nobody cites. It also shows how many words each part has.
- **Graphs from data.** Paste columns from a spreadsheet. Get error bars, a best-fit line, and a gradient with its uncertainty. Or start from a picture of a graph: mark the axes, and Photon reads the points off it.
- **Drawings from pictures.** Choose a photo of a sketch, a screenshot or a scan, and Photon turns the lines, boxes, circles, curves and arrows into TikZ you can keep editing with the mouse. You type the labels. It all happens on your computer, with no AI service. Clear lines on plain paper work best.
- **Fonts.** Eight font sets and three text sizes from the toolbar, with matching maths where there is one.
- **Sources in one step.** Paste a DOI, an ISBN, an arXiv number or a web address.
- **Google Docs, Word files and PDFs** become LaTeX, with their tables, pictures and footnotes. Equations come over from Docs and Word as code. A PDF doesn't keep that code, so its displayed equations come in as pictures for you to retype.
- **Read aloud**, spelling, history, two-way jumping between code and page, and Python scripts that rebuild your figures.

## Install

**Download:** get `Photon-for-Mac.zip` from the [latest release](https://github.com/AdishParakh/photon/releases/latest). It needs a Mac with an Apple chip, and the note inside explains how to open it the first time.

If your Mac has no LaTeX, Photon offers to install it the first time you open it: about 300 MB from TeX Live, with the signature checked, kept in `~/Library/PhotonTools` with no password needed. If you already have [MacTeX](https://tug.org/mactex), it uses that. Missing LaTeX packages, Python packages, Git and Python are offered the same way, and nothing is installed until you say yes.

To build it yourself, you need [Node](https://nodejs.org) 22 or newer:

```bash
npm install
npm run package
```

The app appears in `dist/app`. Drag it to Applications. It isn't signed with a paid Apple certificate, so another Mac will block a copy you send. That person can allow it in System Settings, Privacy & Security.

## Writing together

| | What friends need | When it works |
|---|---|---|
| **Share link** | A browser | On the same Wi-Fi, while your Mac is awake with Photon open. The link is plain HTTP, so use a network you trust |
| **Shared folder** | Photon | Same, and each person keeps a full copy that catches up after working offline |
| **Overleaf** | Overleaf | Any time. It uses Overleaf's Git access, which needs a paid plan on the project owner's side |
| **Your own server** | A browser or Photon | Any time |

### Running a server

```bash
DOMAIN=photon.example.com docker compose up -d
docker compose logs photon
```

Point the domain at the machine first. The log shows a sign-up code for the first account, which can make codes for everyone else. Plan for 2 GB of memory and 10 GB of disk, mostly for LaTeX. These are estimates.

**The Docker setup hasn't been tried yet**, including the part that keeps each project's LaTeX away from the others. Test it with something unimportant before you trust it, and only give accounts to people you know. Python never runs on a server.

## Good to know

- The IB templates follow the guides as closely as I could check. Each says how sure it is under *Rules*. Your teacher and the current guide have the last word.
- Word counts come from `texcount`. Your school may count some things differently.
- The PDF is saved next to your `.tex` file. You can turn that off in Settings.
- Nothing leaves your computer unless you share, sync, bring in a Google Doc or look up a source. A lookup sends only the DOI, ISBN or address.
- Photon isn't connected with or endorsed by the International Baccalaureate, Overleaf, Google, UCAS or the Common App.

## For developers

```bash
npm run app
```

`npm test` runs the server tests, which need a LaTeX install. `npm run test:app` drives the real app. `node test/setup.mjs prompt` clicks through the install prompts, and downloads for real. `server/` builds documents and syncs them, `web/` is the interface, `shared/` holds the templates and checks, and `desktop/` is the Mac shell.

## Use of AI tools

AI tools were used in writing this software.

## Licence

[MIT](LICENSE)
