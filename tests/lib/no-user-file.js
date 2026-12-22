'use strict';
// The models of a session and of an agent also come from the file of the person
// (`~/.claude/bstack.json`). A test that asks for them requires this first, so that what the
// person running the tests wrote for themselves does not change what a test sees.
const os = require('node:os');
const path = require('node:path');

process.env.BSTACK_USER_CONFIG = path.join(os.tmpdir(), 'bstack-no-user-file-' + process.pid + '.json');
