#!/usr/bin/env node
'use strict';
// bstack · the rule `deploy-before-proof` (PostToolUse + Stop hook).
// The agent deploys the addon to the game folder before asking the owner for anything in the game.
// Inside a proof this cannot be skipped: `proof.js deploy` runs the deploy itself, and nothing is
// asked of the owner before it. This hook is for the rest: a probe during a fix, a look the
// agent asks for outside a proof.
//  - PostToolUse (Bash, PowerShell): a deploy script ran, or `proof.js deploy`, so the time is
//    recorded for this repo.
//  - PostToolUse (Skill): the prove-it-works skill was opened, so this turn is a request.
//  - Stop: the turn asks for something in the game, and addon source is newer than the last
//    recorded deploy (or there is none), so the turn does not end: the agent is told to deploy first.
// A turn asks when, strongest signal first: its message carries the heading of a proof
// (`## Proof:`, or the `## Pull:` of before), the prove-it-works skill was opened in it and the
// message names the game, or a sentence of the message is an instruction to the owner.
// Only acts in an addon (a repository with a .toc file) whose project is set up for bstack
// (it has `.claude/bstack.json`). Fails open: an error of our own never stops the work.

const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');
const config = require('../scripts/lib/config.js');

// Deciding whether a message ASKS the owner to test in the game. Naming the game is not asking:
// in real sessions about half of all closing messages mention "/reload" or "in-game", mostly as
// status ("deployed, not tested in-game") or as behaviour ("it survives a /reload"). So each
// sentence is judged on its own, and it counts only when it is an instruction to the owner.
// The owner works in Spanish and the plugin ships in English, so both are matched.
const GAME = /\bin[- ]?game\b|\bin the game\b|\b(?:en el|dentro del) juego\b/i;
const RELOAD = /\/reload\b/i;
// A report that something was NOT done is not a request to do it.
const NOT_DONE = /\b(?:no (?:lo|la|los|las|se) (?:he|ha|han|hemos)|sin (?:probar|verificar|comprobar|medir|ver)|a[uú]n no|todav[ií]a no|not (?:yet )?(?:been )?(?:tested|verified|checked|run|seen)|have ?n[o']t|has ?n[o']t|did ?n[o']t|untested|unverified|never (?:ran|run|tested))\b/i;
// Verbs addressed to the owner.
const ASK = /\b(?:please|can you|could you|would you|go ahead and|you can now|haz|haga|hagas|escribe|ejecuta|lanza|abre|entra|recarga|mira|m[ií]ralo|m[ií]rala|pru[eé]balo|pru[eé]bala|compru[eé]balo|compru[eé]bala|conf[ií]rmalo|conf[ií]rmame|confirmes|compruebes|pruebes|puedes probar|podr[ií]as probar|falta que|te toca|dime|d[ií]melo|av[ií]same|cu[eé]ntame|sigue el guion|hace falta|falta|faltan|tu prueba|para probar(?:lo|la)?|prueba en|lo ves|your test|needs your)\b|\bprueba\**\s*[(:]/i;
// "You do not need to" is the opposite of asking.
const NO_NEED = /\b(?:no hace falta|no necesitas|no tienes que|no need to|do ?n[o']t need|do not need|not asking)\b/i;
const ASK_EN_VERB = /(?:^|[.:;,]\s*|\band\s+|\bthen\s+|\bto\s+)(?:test|try|check|verify|confirm|reload|look at|open)\b/i;
// "/reload" as part of a description: what happens after one, with one, until one.
const RELOAD_AS_CONTEXT = /\b(?:tras|despu[eé]s de|after|al hacer|al|con|with|sin|without|para|for|hasta|until|antes de|before|cada|every|per|por|sobrevive a?|survives?|across|entre|between|on|upon|de|of)\s+(?:un\s+|una\s+|a\s+|an\s+|el\s+|the\s+|cada\s+|otro\s+|another\s+)?[\`*_"'(]*\/reload\b/i;

function sentences(message) {
  return message.replace(/```[\s\S]*?```/g, ' ').split(/(?<=[.!?:;])\s+|\n+/).map((s) => s.trim()).filter(Boolean);
}

function sentenceAsks(s) {
  const reload = RELOAD.test(s);
  if (!reload && !GAME.test(s)) return false;
  if (NO_NEED.test(s)) return false;
  if (ASK.test(s) || ASK_EN_VERB.test(s)) return true;
  // A bare "/reload" is an instruction ("/reload and then /sack") unless it describes behaviour
  // or reports something that was not done.
  return reload && !RELOAD_AS_CONTEXT.test(s) && !NOT_DONE.test(s);
}

// The fixed heading `proof.js deploy` prints for the owner: "## Proof: <the title of the script>".
// The agent says it in the owner's language, and sessions from before wrote "## Pull: ...".
const PROOF_HEADING = /^[ \t]*(?:#{1,6}[ \t]*\**|\*\*)[ \t]*(?:proof|prueba|pull)\b/im;
const hasProofHeading = (message) => typeof message === 'string' && PROOF_HEADING.test(message);
const namesTheGame = (message) => typeof message === 'string' && (GAME.test(message) || RELOAD.test(message));
const isProofSkill = (toolInput) => !!toolInput && typeof toolInput.skill === 'string' && /(?:^|:)prove-it-works$/i.test(toolInput.skill.trim());

function asksForInGameTest(message) {
  return typeof message === 'string' && sentences(message).some(sentenceAsks);
}

// A deploy script by name: deploy.ps1, deploy-local.ps1, deploy_local.bat, deploy-local.sh ...
const DEPLOY_SCRIPT = /\bdeploy(?:[-_][\w-]+)?\.(?:ps1|bat|cmd|sh)\b/i;
// The deploy of a proof: `proof.js deploy` runs the command of the project itself.
const PROOF_DEPLOY = /\bproof\.js["']?\s+deploy\b/;
// Commands that only look at a file: naming the script in one of these is not running it.
const READ_ONLY = /^\s*(?:cat|type|more|less|head|tail|grep|rg|findstr|select-string|get-content|gc|ls|dir|get-childitem|gci|git|code|wc|test-path|echo|write-output|write-host)\b/i;

const SOURCE_EXT = new Set(['.lua', '.toc', '.xml']);
// Folders that a deploy does not copy into the game.
const SKIP_DIRS = new Set([
  '.git', '.github', '.claude', '.vscode', 'node_modules', 'tests', 'test', 'spec', 'docs',
  'scripts', 'tools', 'dist', 'build', 'related-addons', 'related-addon',
]);
const MAX_FILES = 20000;

function isDeployCommand(command) {
  if (typeof command !== 'string') return false;
  return command.split(/&&|\|\||[;|\n]/).some((part) => (DEPLOY_SCRIPT.test(part) || PROOF_DEPLOY.test(part)) && !READ_ONLY.test(part));
}

// The nearest folder at or above `cwd` that holds a .git entry; `cwd` itself when there is none.
function repoRoot(cwd) {
  let dir = path.resolve(cwd);
  for (;;) {
    if (fs.existsSync(path.join(dir, '.git'))) return dir;
    const up = path.dirname(dir);
    if (up === dir) return path.resolve(cwd);
    dir = up;
  }
}

// Walks the deployable source of the repo. Returns { hasToc, newest: [{ file, mtime }] } with the
// most recently modified files first (at most `keep`).
function scanSource(root, keep = 3) {
  const found = [];
  let hasToc = false, seen = 0;
  const walk = (dir) => {
    let entries;
    try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch (_) { return; }
    for (const e of entries) {
      if (seen >= MAX_FILES) return;
      const full = path.join(dir, e.name);
      if (e.isDirectory()) {
        if (!SKIP_DIRS.has(e.name.toLowerCase())) walk(full);
      } else if (e.isFile()) {
        const ext = path.extname(e.name).toLowerCase();
        if (!SOURCE_EXT.has(ext)) continue;
        seen++;
        if (ext === '.toc') hasToc = true;
        try { found.push({ file: path.relative(root, full), mtime: fs.statSync(full).mtimeMs }); } catch (_) { /* gone */ }
      }
    }
  };
  walk(root);
  found.sort((a, b) => b.mtime - a.mtime);
  return { hasToc, newest: found.slice(0, keep) };
}

function stateFile(root, stateDir) {
  const key = crypto.createHash('sha1').update(root.toLowerCase()).digest('hex').slice(0, 16);
  return path.join(stateDir, key + '.json');
}

function readState(root, stateDir) {
  try { return JSON.parse(fs.readFileSync(stateFile(root, stateDir), 'utf8')) || {}; } catch (_) { return {}; }
}

function writeState(root, stateDir, changes) {
  fs.mkdirSync(stateDir, { recursive: true });
  fs.writeFileSync(stateFile(root, stateDir), JSON.stringify(Object.assign(readState(root, stateDir), { root }, changes)));
}

const readLastDeploy = (root, stateDir) => readState(root, stateDir).deployedAt || 0;
const recordDeploy = (root, stateDir, now) => writeState(root, stateDir, { deployedAt: now });
// The prompt id is the same for every hook call of one turn.
const recordProof = (root, stateDir, promptId) => writeState(root, stateDir, { proofPromptId: promptId || null });

function proofOpenedThisTurn(root, stateDir, promptId) {
  return !!promptId && readState(root, stateDir).proofPromptId === promptId;
}

// When `proof.js deploy` last deployed for the proof that is open in this repository, in ms, or 0.
// Its own record says it, so the rule does not hang on this hook having seen the command.
function proofDeploy(root) {
  try {
    const run = JSON.parse(fs.readFileSync(require('../scripts/proof.js').runFile(root), 'utf8'));
    return (run && run.deployed && Date.parse(run.deployed.at)) || 0;
  } catch (_) { return 0; }
}

// Returns null to let the turn end, or the reason to keep going.
function checkStop(input, stateDir) {
  if (input.stop_hook_active) return null; // already told once this turn: never loop
  const message = input.last_assistant_message;
  const root = repoRoot(input.cwd || process.cwd());
  const asks = hasProofHeading(message)
    || (proofOpenedThisTurn(root, stateDir, input.prompt_id) && namesTheGame(message))
    || asksForInGameTest(message);
  if (!asks || !config.setUp(root)) return null;
  const { hasToc, newest } = scanSource(root);
  if (!hasToc || newest.length === 0) return null;
  const last = Math.max(readLastDeploy(root, stateDir), proofDeploy(root));
  const stale = newest.filter((f) => f.mtime > last);
  if (stale.length === 0) return null;
  const what = last
    ? 'Addon source changed after the last deploy (' + stale.map((f) => f.file).join(', ') + (stale.length === newest.length ? ', ...' : '') + ').'
    : 'There is no record of a deploy from this repository.';
  const p = config.proof(root);
  const how = p.deploy
    ? '`' + p.deploy.replace(/\{client\}/g, p.clients[0] || '<client>') + '` (the deploy ' + config.project(root).named + ' names)'
    : 'the deploy script of this repository (usually `powershell -NoProfile -ExecutionPolicy Bypass -File scripts/deploy-local.ps1`, with its flavor argument if it takes one)';
  return 'bstack [deploy-before-proof]: you asked the owner for something in the game, but the game is not running this code. ' + what +
    ' Owner rule: the agent deploys before asking for anything in the game, without asking for permission.' +
    ' When this is the proof of a change, `proof.js deploy` does it and prints what to say. Otherwise run ' + how + ' now,' +
    ' check that it succeeded, and then ask again.' +
    ' If this repository has no way to deploy, say so to the owner instead of asking.';
}

function main() {
  let input;
  try { input = JSON.parse(fs.readFileSync(0, 'utf8')); } catch (_) { return; }
  if (!input) return;
  const stateDir = path.join(process.env.CLAUDE_PLUGIN_DATA || path.join(os.tmpdir(), 'bstack'), 'deploys');

  if (input.hook_event_name === 'PostToolUse') {
    const root = repoRoot(input.cwd || process.cwd());
    if (input.tool_name === 'Skill') { if (isProofSkill(input.tool_input)) recordProof(root, stateDir, input.prompt_id); return; }
    if (isDeployCommand(input.tool_input && input.tool_input.command)) recordDeploy(root, stateDir, Date.now());
    return;
  }
  if (input.hook_event_name === 'Stop') {
    const reason = checkStop(input, stateDir);
    if (reason) process.stdout.write(JSON.stringify({ decision: 'block', reason }));
  }
}

if (require.main === module) {
  try { main(); } catch (_) { /* fail open */ }
  process.exit(0);
}

module.exports = { asksForInGameTest, sentenceAsks, hasProofHeading, isProofSkill, recordProof, isDeployCommand, repoRoot, scanSource, readLastDeploy, recordDeploy, checkStop };
