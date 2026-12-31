// What texcount should skip. By itself it reads the names of sources, web addresses, program code and long tables as if they were words.
const SKIP = 'cite Cite parencite Parencite textcite Textcite autocite Autocite footcite Footcite footcitetext smartcite Smartcite supercite fullcite footfullcite citeauthor Citeauthor citeyear citetitle citep Citep citet Citet citealp citealt citeyearpar nocite ref eqref pageref nameref autoref cref Cref vref url'
const MANY = 'cites Cites parencites Parencites textcites Textcites autocites Autocites footcites smartcites supercites'
const ENVS = 'lstlisting minted verbatim Verbatim longtable tabular tabularx tikzpicture circuitikz axis algorithm algorithmic'
const each = (s: string, f: (x: string) => string) => s.split(' ').map(f)
export const COUNT_RULES = [
  ...each(SKIP, (c) => `%macro \\${c} [ignore]`),
  ...each(MANY, (c) => `%macro \\${c} [ignore,ignore]`),
  '%macro \\href [ignore,text]',
  ...each(ENVS, (e) => `%envir ${e} [] ignore`),
].join('\n') + '\n'
