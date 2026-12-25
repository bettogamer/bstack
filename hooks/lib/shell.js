'use strict';
// Helpers for reading a shell command (bash or PowerShell) without running it.

// One argument: quoted, or a bare word.
const ARG = String.raw`(?:"[^"]*"|'[^']*'|\S+)`;

// `git [global options] <subcommand>`: the subcommand is the first word that is not an option,
// so `git stash push` is `stash`, not `push`.
function gitSub(subcommands) {
  return new RegExp(
    String.raw`\bgit(?:\.exe)?(?:\s+(?:-[Cc]\s+${ARG}|--?[\w-]+(?:=${ARG})?))*\s+(?:${subcommands})\b`, 'i');
}

// Replaces heredoc bodies and PowerShell here-strings with placeholders and leaves quoted strings
// as they are: a path after `cd` is read from them.
function heredocs(command) {
  return command
    .replace(/<<-?\s*(['"]?)(\w+)\1[\s\S]*?\n[ \t]*\2\b/g, ' H ')
    .replace(/@(['"])[\s\S]*?\n\1@/g, ' Q ')
    ;
}

// ---------------------------------------------------------------- what a command line runs
// Until 0.33.0 the rules took every quoted string and every heredoc as text. That is right for the
// message of a commit and wrong for `bash -c "git push"`, for `eval`, for a heredoc that goes to a
// shell and for `"$(git push)"`: there the text is what runs. `commands` reads the line the way a
// shell does and returns every simple command it runs, with the ones another shell runs for it.
//
// What it does not read, because only running it would tell: what a variable or an alias holds,
// a script kept in a file, and what a program that is not a shell runs from its own argument
// (`python -c`, `node -e`, `ssh host '...'`).

const DEEPEST = 40;   // groups and substitutions inside one another; past it the text is read flat
const SCRIPTS = 8;    // scripts handed from one shell to the next

// A command by its name: `/usr/bin/git`, `GIT` and `git.exe` are all `git`.
const base = (word) => word.replace(/^.*[\\/]/, '').replace(/\.exe$/i, '').toLowerCase();

const SHELLS = new Set(['sh', 'bash', 'zsh', 'dash', 'ksh', 'ash', 'fish', 'su']);   // run the word after `-c`
const REST_IS_SCRIPT = new Set(['pwsh', 'powershell', 'cmd', 'eval', 'iex', 'invoke-expression']);
const POWERSHELL = new Set(['pwsh', 'powershell', 'iex', 'invoke-expression']);
const READS_STDIN = new Set([...SHELLS, 'pwsh', 'powershell', 'cmd']);
// Commands that print the words they are given, or say where a command is, and run none of them.
const PRINTS = new Set(['echo', 'printf', 'write-host', 'write-output', 'which', 'whereis', 'type', 'man']);
const C_FLAG = /^-[A-Za-z]*c[A-Za-z]*$/;
const ANSI_C = { n: '\n', t: '\t', r: '\r', a: '', b: '', e: '', f: '', v: '' };
const HERE_STRING = /@(['"])[ \t]*\r?(?=\n)([\s\S]*?)\n\1@/y;

const newStage = () => ({ words: [], texts: [], stdin: [], inner: [], keep: false });

// What backticks hold, from the one at `at`: the text with its escapes taken off, and where it ends.
function ticked(src, at) {
  let text = '';
  let j = at + 1;
  while (j < src.length && src[j] !== '`') {
    if (src[j] === '\\' && j + 1 < src.length) { text += '`\\$'.includes(src[j + 1]) ? src[j + 1] : src[j] + src[j + 1]; j += 2; } else text += src[j++];
  }
  return { text, end: j + 1 };
}

// The commands a text runs while the shell builds it: `$(...)` and backticks in a heredoc whose
// word is bare, or in a PowerShell here-string in double quotes.
function expansions(text, stage, ps, depth) {
  if (depth >= DEEPEST) return;
  for (let k = 0; k < text.length; k++) {
    if (!ps && text[k] === '\\') k++;
    else if (ps && text[k] === '`') k++;
    else if (text[k] === '$' && text[k + 1] === '(') {
      const r = parse(text, ps, k + 2, ')', depth + 1);
      stage.inner.push({ via: 'inside `$(...)`', pipelines: r.pipelines });
      k = r.end - 1;
    } else if (!ps && text[k] === '`') {
      const t = ticked(text, k);
      stage.inner.push({ via: 'inside backticks', pipelines: parse(t.text, ps, 0, null, depth + 1).pipelines });
      k = t.end - 1;
    }
  }
}

// Reads `src` from `at` and returns its pipelines: each a list of stages, each stage one simple
// command. A stage holds its `words` with the quotes taken off, the quoted `texts` among them that
// have a space, what it is given to read (`stdin`: heredocs and here-strings) and what runs inside
// it (`inner`: substitutions and groups). With `closer` it stops at the `)` or `}` that ends a
// group. It reads any text to the end and never throws: a rule that throws lets the command through.
function parse(src, ps, at = 0, closer = null, depth = 0) {
  const n = src.length;
  const pipelines = [];
  const pending = [];    // heredocs whose text starts after the next line break
  let pipeline = [];
  let stage = newStage();
  let word = null;       // { value, quoted, braces }
  let target = null;     // where the next word goes when it is not an argument: 'file' or 'stdin'
  let i = at;

  const open = () => (word = word || { value: '', quoted: false, braces: 0 });
  const endWord = () => {
    if (!word) return;
    if (target === 'stdin') stage.stdin.push(word.value);
    else if (target === null) {
      stage.words.push(word.value);
      if (word.quoted && /\s/.test(word.value)) stage.texts.push(word.value);
    }
    target = null;
    word = null;
  };
  const endStage = () => {
    endWord();
    if (stage.words.length || stage.stdin.length || stage.inner.length || stage.keep) pipeline.push(stage);
    stage = newStage();
  };
  const endPipeline = () => { endStage(); if (pipeline.length) pipelines.push(pipeline); pipeline = []; };
  const inside = (from, close, via) => {
    const r = parse(src, ps, from, close, depth + 1);
    stage.inner.push({ via, pipelines: r.pipelines });
    return r.end;
  };
  const backticks = () => {
    const t = ticked(src, i);
    stage.inner.push({ via: 'inside backticks', pipelines: parse(t.text, ps, 0, null, depth + 1).pipelines });
    return t.end;
  };
  // The text of the heredocs opened on the line that just ended. The line that closes one may be
  // indented and may go on (`EOF)`): what follows it on that line is read as code again.
  const readHeredocs = () => {
    for (const doc of pending.splice(0)) {
      const closes = new RegExp('^[ \\t]*' + doc.word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '(?![\\w-])');
      let body = '';
      while (i < n) {
        const e = src.indexOf('\n', i);
        const line = src.slice(i, e < 0 ? n : e);
        const m = closes.exec(line);
        if (m) { i += m[0].length; break; }
        body += line + '\n';
        i = e < 0 ? n : e + 1;
      }
      doc.stage.stdin.push(body);
      if (doc.bare) expansions(body, doc.stage, ps, depth);
    }
  };

  while (i < n) {
    const c = src[i];
    const d = src[i + 1];
    const deep = depth >= DEEPEST;

    // An escaped character is itself; an escaped line break joins two lines.
    if (c === (ps ? '`' : '\\')) {
      if (d === '\n') i += 2;
      else if (d === '\r' && src[i + 2] === '\n') i += 3;
      else { if (d !== undefined) open().value += d; i += 2; }
      continue;
    }
    if (c === "'") {
      const w = open();
      w.quoted = true;
      for (i++; i < n; i++) {
        if (src[i] !== "'") w.value += src[i];
        else if (ps && src[i + 1] === "'") { w.value += "'"; i++; } else break;
      }
      i++;
      continue;
    }
    if (!ps && c === '$' && d === "'") {
      const w = open();
      w.quoted = true;
      for (i += 2; i < n && src[i] !== "'"; i++) {
        if (src[i] === '\\' && i + 1 < n) { i++; w.value += src[i] in ANSI_C ? ANSI_C[src[i]] : src[i]; } else w.value += src[i];
      }
      i++;
      continue;
    }
    if (c === '@' && !word && (d === "'" || d === '"')) {
      HERE_STRING.lastIndex = i;
      const m = HERE_STRING.exec(src);
      if (m) {
        const w = open();
        w.quoted = true;
        w.value += m[2];
        if (d === '"') expansions(m[2], stage, ps, depth);
        i = HERE_STRING.lastIndex;
        continue;
      }
    }
    if (c === '"') {
      const w = open();
      w.quoted = true;
      for (i++; i < n; ) {
        const q = src[i];
        const r = src[i + 1];
        if (q === '"') { if (ps && r === '"') { w.value += '"'; i += 2; continue; } break; }
        if (!ps && q === '\\' && r !== undefined) { if (r !== '\n') w.value += '$`"\\'.includes(r) ? r : q + r; i += 2; continue; }
        if (ps && q === '`' && r !== undefined) { w.value += r; i += 2; continue; }
        if (q === '$' && r === '(' && !deep) { w.value += '$'; i = inside(i + 2, ')', 'inside `$(...)`'); continue; }
        if (!ps && q === '`' && !deep) { w.value += '$'; i = backticks(); continue; }
        w.value += q;
        i++;
      }
      i++;
      continue;
    }
    // A substitution leaves `$` in the word: what it gives is not known.
    if (c === '$' && d === '(' && !deep) { open().value += '$'; i = inside(i + 2, ')', 'inside `$(...)`'); continue; }
    if (c === '$' && d === '{') {
      let j = i + 2;
      for (let level = 1; j < n && level > 0; j++) { if (src[j] === '{') level++; else if (src[j] === '}') level--; }
      open().value += src.slice(i, j);
      i = j;
      continue;
    }
    if (!ps && c === '`' && !deep) { open().value += '$'; i = backticks(); continue; }
    if (!ps && (c === '<' || c === '>') && d === '(' && !deep) { endWord(); i = inside(i + 2, ')', 'inside `' + c + '(...)`'); continue; }

    if (c === '#' && !word) { const e = src.indexOf('\n', i); i = e < 0 ? n : e; continue; }
    if (c === ' ' || c === '\t' || c === '\r') { endWord(); i++; continue; }
    if (c === '\n') { endPipeline(); i++; if (pending.length) readHeredocs(); continue; }
    if (c === ';') { endPipeline(); i++; continue; }
    if (c === '&' && d === '>') { endWord(); i += src[i + 2] === '>' ? 3 : 2; target = 'file'; continue; }
    if (c === '&') { endPipeline(); i += d === '&' ? 2 : 1; continue; }
    if (c === '|' && d === '|') { endPipeline(); i += 2; continue; }
    if (c === '|') { endStage(); i += d === '&' ? 2 : 1; continue; }

    if (c === '(') { endWord(); i = deep ? i + 1 : inside(i + 1, ')', null); continue; }
    if (c === ')') { endPipeline(); i++; if (closer === ')') return { pipelines, end: i }; continue; }
    if (c === '{' && !word) { i = deep ? i + 1 : inside(i + 1, '}', null); continue; }
    if (c === '{') { word.braces++; word.value += c; i++; continue; }
    if (c === '}' && word && word.braces > 0) { word.braces--; word.value += c; i++; continue; }
    if (c === '}') { endPipeline(); i++; if (closer === '}') return { pipelines, end: i }; continue; }

    if (!ps && c === '<' && d === '<') {
      endWord();
      if (src[i + 2] === '<') { target = 'stdin'; i += 3; continue; }
      let j = i + 2;
      if (src[j] === '-') j++;
      while (src[j] === ' ' || src[j] === '\t') j++;
      // The word that closes the heredoc. Quoted in any way, the text is taken as it is written.
      let closing = '';
      let bare = true;
      for (; j < n && !/[\s;|&<>()]/.test(src[j]); j++) {
        const q = src[j];
        if (q === "'" || q === '"') {
          const e = src.indexOf(q, j + 1);
          closing += src.slice(j + 1, e < 0 ? n : e);
          j = e < 0 ? n : e;
          bare = false;
        } else if (q === '\\') { bare = false; if (j + 1 < n) closing += src[++j]; } else closing += q;
      }
      if (closing) { pending.push({ word: closing, bare, stage }); stage.keep = true; }
      i = j;
      continue;
    }
    if (c === '<' || c === '>') {
      // `2>` and `2>&1`: the number is the stream, not a word of the command.
      if (word && !word.quoted && /^\d+$/.test(word.value)) word = null; else endWord();
      for (i++; i < n && '<>&|'.includes(src[i]); i++);
      target = 'file';
      continue;
    }
    open().value += c;
    i++;
  }
  endPipeline();
  return { pipelines, end: n };
}

// The scripts the words of one command hand to another shell: the first word after `bash -c`
// that is not an option (and `sh`, `zsh`...; the words after it are `$0`, `$1`: text), and all
// that follows `eval`, `powershell`, `cmd` or `Invoke-Expression`. A command that only prints its
// words hands nothing.
function handed(words) {
  const out = [];
  if (!words.length || onlyNames(words)) return out;
  words.forEach((w, i) => {
    const name = base(w);
    const rest = words.slice(i + 1);
    if (SHELLS.has(name)) {
      let c = rest.findIndex((x) => C_FLAG.test(x));
      if (c < 0) return;
      for (c++; c < rest.length && /^[-+]/.test(rest[c]); c++) if (/^[-+][oO]$/.test(rest[c])) c++;
      if (c < rest.length) out.push({ text: rest[c], ps: false, via: 'inside `' + name + ' -c`' });
    } else if (REST_IS_SCRIPT.has(name)) {
      // `powershell -NoProfile -Command <script>` and `cmd /c <script>`: the script starts after that word.
      const from = rest.findIndex((x) => (name === 'cmd' ? /^\/\/?[ck]$/i.test(x) : /^-c/i.test(x) && '-command'.startsWith(x.toLowerCase())));
      const text = rest.slice(from + 1).join(' ');
      if (text) out.push({ text, ps: POWERSHELL.has(name), via: 'inside what `' + name + '` runs' });
    }
  });
  return out;
}

// True when the words run a shell that reads its script from what it is given: `bash`, `sh -s`,
// `sudo bash`, and not `bash -c ...` or `bash file.sh`.
function readsScript(words) {
  const i = words.findIndex((w) => READS_STDIN.has(base(w)));
  if (i < 0) return false;
  // `-o pipefail`: the word after `-o` is its value, not a file to run.
  const rest = words.slice(i + 1).filter((w, k, all) => !(k > 0 && /^[-+][oO]$/.test(all[k - 1])));
  if (rest.some((w) => C_FLAG.test(w))) return false;
  return rest.every((w) => /^[-+]/.test(w)) || rest.some((w) => /^-[A-Za-z]*s[A-Za-z]*$/.test(w));
}

// The texts a stage sends down a pipe: what it is given to read, its quoted strings, and all its
// words when it only prints them.
function sends(stage) {
  const out = [...stage.stdin, ...stage.texts];
  if (stage.words.length > 1 && PRINTS.has(base(stage.words[0]))) out.push(stage.words.slice(1).join(' '));
  for (const inner of stage.inner) {
    if (inner.via === null) for (const pipeline of inner.pipelines) for (const s of pipeline) out.push(...sends(s));
  }
  return out;
}

function collect(pipelines, ps, via, level, out) {
  for (const pipeline of pipelines) {
    pipeline.forEach((stage, k) => {
      if (stage.words.length) out.push({ argv: stage.words, via });
      for (const inner of stage.inner) collect(inner.pipelines, ps, inner.via || via, level, out);
      if (level >= SCRIPTS) return;
      const run = (text, how, asPs) => collect(parse(text, asPs).pipelines, asPs, how, level + 1, out);
      for (const script of handed(stage.words)) run(script.text, script.via, script.ps);
      if (!readsScript(stage.words)) return;
      for (const text of stage.stdin) run(text, 'inside text given to a shell', ps);
      for (const earlier of pipeline.slice(0, k)) for (const text of sends(earlier)) run(text, 'inside text piped into a shell', ps);
    });
  }
}

// Every simple command a command line runs: `argv`, its words with the quotes taken off, and
// `via`, how it gets to run when it is not written in the line itself ("inside `bash -c`").
function commands(command, powershell = false) {
  const out = [];
  collect(parse(String(command), !!powershell).pipelines, !!powershell, null, 0, out);
  return out;
}

// True when the words only name a command, to print it or to find it: `echo git push`,
// `command -v git`.
function onlyNames(argv) {
  const name = base(argv[0]);
  if (PRINTS.has(name)) return true;
  if (name !== 'command') return false;
  for (let i = 1; i < argv.length && argv[i].startsWith('-'); i++) if (/[vV]/.test(argv[i])) return true;
  return false;
}

const GIT_TAKES_VALUE = new Set(['-C', '--git-dir', '--work-tree', '--namespace', '--super-prefix', '--attr-source']);

// Every call to git among the words of one command, wherever it stands (`sudo git ...`,
// `xargs git ...`): the subcommand, which is the first word that is not an option, the words after
// it, and the settings given before it with `-c` (`config`) and `--config-env` (`fromEnv`).
function gitCalls(argv) {
  const out = [];
  if (!argv.length || onlyNames(argv)) return out;
  for (let i = 0; i < argv.length; i++) {
    if (base(argv[i]) !== 'git') continue;
    const config = [];
    const fromEnv = [];
    let j = i + 1;
    for (; j < argv.length && argv[j].startsWith('-'); j++) {
      if (argv[j] === '-c') config.push(argv[++j] || '');
      else if (argv[j] === '--config-env') fromEnv.push(argv[++j] || '');
      else if (argv[j].startsWith('--config-env=')) fromEnv.push(argv[j].slice('--config-env='.length));
      else if (GIT_TAKES_VALUE.has(argv[j])) j++;
    }
    out.push({ sub: (argv[j] || '').toLowerCase(), args: argv.slice(j + 1), config, fromEnv });
  }
  return out;
}

// Every call to gh among the words of one command: `gh [-R repo] <group> <action> ...`.
function ghCalls(argv) {
  const out = [];
  if (!argv.length || onlyNames(argv)) return out;
  for (let i = 0; i < argv.length; i++) {
    if (base(argv[i]) !== 'gh') continue;
    let j = i + 1;
    for (; j < argv.length && argv[j].startsWith('-'); j++) if (argv[j] === '-R' || argv[j] === '--repo') j++;
    out.push({ group: (argv[j] || '').toLowerCase(), action: (argv[j + 1] || '').toLowerCase(), args: argv.slice(j + 2) });
  }
  return out;
}

// The command given to one of bstack's scripts among the words of one command:
// `node <path>/pr.js [--option value]... merge` gives "merge". null when the words do not run it.
function scriptCommand(argv, file) {
  if (!argv.length || onlyNames(argv)) return null;
  for (let i = 0; i + 1 < argv.length; i++) {
    if (base(argv[i]) !== 'node' || argv[i + 1].replace(/^.*[\\/]/, '').toLowerCase() !== file) continue;
    let j = i + 2;
    while (j < argv.length && argv[j].startsWith('--')) j += argv[j].includes('=') ? 1 : 2;
    return (argv[j] || '').toLowerCase();
  }
  return null;
}

// True when a command line runs that command of that script, in the line itself or through another shell.
const runsScript = (command, tool, file, verb) => commands(command, tool === 'PowerShell').some((c) => scriptCommand(c.argv, file) === verb);

module.exports = { ARG, gitSub, heredocs, commands, base, onlyNames, gitCalls, ghCalls, scriptCommand, runsScript };
