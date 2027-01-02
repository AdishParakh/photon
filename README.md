# Photon

A LaTeX editor for Mac and Windows that shows the finished page as you type, and lets friends write with you.
For reports, papers, essays, letters and slides, whether or not you've used LaTeX before.

![Photon, with the code on the left and the finished page on the right](docs/screenshot.png)

## What it does

- **The page keeps up with you.** The paragraph you're editing redraws at once. The exact PDF follows a second or two later.
- **You don't need to know LaTeX.** Buttons and forms add equations, figures, tables, graphs, references and citations. Ten short lessons teach the rest.
- **Your documents at a glance.** The start screen shows the first page of everything you've opened, and you can search or sort them.
- **Templates for most things.** Reports, letters, proposals, invoices, books, essays, theses, lab reports, posters, slides, tests, CVs and application essays.
- **Journal formats.** IEEE, ACM, Springer LNCS, JMLR, Elsevier, APS and AIP, AAS, MNRAS, ACS, Quantum, AMS and APA, each using the publisher's own LaTeX class.
- **IB coursework.** IAs, extended essays, the TOK essay and the HL essay. *Format as IB work*, in the More menu, does the same to something you've already written.
- **Check before handing in.** Finds words over the limit, your name in anonymous work, notes left behind, figures nobody mentions and sources nobody cites. It also shows how many words each part has.
- **Live numbers.** Keep your readings in one place and put the table, graph, gradient and results in your writing from there. Correct one reading and all of them change, and Photon tells you if a result stops agreeing with the accepted value. It writes ordinary LaTeX, so the document still builds on Overleaf and for people without Photon.
- **Uncertainties worked out for you.** Type a formula and your measurements. Photon finds the uncertainty, rounds it properly and writes out the working.
- **Graphs from data.** Paste columns from a spreadsheet. Get error bars, residuals and a fitted line or curve, including sine waves and formulas of your own, with an uncertainty on every fitted value. Points can count for more when their error bars are smaller. Or start from a picture of a graph: mark the axes, and Photon reads the points off it.
- **Equations from photos.** Take a photo of handwritten or printed maths and Photon turns it into an equation you can edit. It's new, so compare the result with your photo. The first time, it asks to download a 318 MB reader. Your photos never leave your computer.
- **Units checked.** Say what each letter is measured in, and Photon points out equations whose two sides don't match.
- **Drawings from pictures.** Choose a photo of a sketch, a screenshot or a scan, and Photon turns the lines, boxes, circles, curves and arrows into TikZ you can keep editing with the mouse. You type the labels. It all happens on your computer, with no AI service. Clear lines on plain paper work best.
- **Themes.** Eight of them, light and dark, each colouring the whole app.
- **Fonts.** Eight font sets and three text sizes from the toolbar, with matching maths where there is one.
- **Sources in one step.** Paste a DOI, an ISBN, an arXiv number or a web address, or bring in what you already have from Zotero or a `.bib` file.
- **A record of your drafts.** A dated history of how the document grew, which you can save as a page to help show the work is your own. It stays on your computer. It supports what you say; it isn't proof.
- **Google Docs, Word files and PDFs** become LaTeX, with their tables, pictures and footnotes. Equations come over from Docs and Word as code. A PDF doesn't keep that code, so its displayed equations come in as pictures for you to retype.
- **Read aloud**, spelling, history, two-way jumping between code and page, and Python scripts that rebuild your figures.

## Install

**Download:** get `Photon-for-Mac.zip` from the [latest release](https://github.com/AdishParakh/photon/releases/latest). It needs a Mac with an Apple chip, and the note inside explains how to open it the first time.

**Updates:** from version 0.4.0 on, Photon keeps itself up to date. A new version downloads quietly and goes in when you quit, or straight away if you press **Restart now**. Each one has to carry the signature of the person who makes Photon, and if it can't go in, the one you have stays. If you have an older Photon, install 0.4.0 yourself once. You can turn this off in Settings. On a Mac, keep Photon in Applications, since an app run from Downloads or a disk image can't be replaced.

### Windows

Get `Photon-for-Windows.zip` from the same page, choose **Extract All**, and open `Photon.exe` in the new folder. It needs Windows 10 or 11. **The Windows version is new.** It passes its checks on a clean Windows computer, but few people have used it yet, so [say what goes wrong](https://github.com/AdishParakh/photon/issues). If you have [TeX Live](https://tug.org/texlive/windows.html) or [MiKTeX](https://miktex.org/download), Photon finds it by itself, and if not, it offers to install LaTeX for you.

- Photon isn't signed with a paid certificate, so Windows may say it protected your PC. Choose **More info**, then **Run anyway**. Smart App Control, which some Windows 11 computers have on, blocks it completely.
- Windows has no way to keep LaTeX locked in as the Mac does. Photon therefore builds a document that other people can change only after you say you trust them.

### Mac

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

### Your documents on every device

Sign in to the same [Photon server](#running-a-server) on each computer (**Your devices** on the start screen). New documents then go to all of them, and older ones go when you ask. [Photon for iPhone](https://github.com/AdishParakh/photon-phone) will be able to sign in after its next update. Each device keeps a whole copy, so you can write with no connection or while the other one is off, and the changes merge afterwards. Share links from a signed-in document work from anywhere, and friends don't need an account.

Photon looks for a new version on GitHub every few hours and tells you when there is one. Nothing about you or your documents is sent. You can turn this off in Settings.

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

`npm test` runs the server tests, which need a LaTeX install. `npm run test:app` drives the real app. `node test/setup.mjs prompt` clicks through the install prompts, and downloads for real. `server/` builds documents and syncs them, `web/` is the interface, `shared/` holds the templates and checks, and `desktop/` is the shell for Mac and Windows. `npm run package:windows` makes the Windows version, on a Mac too.

## Use of AI tools

AI tools were used in writing this software.

## Licence

[MIT](LICENSE)
