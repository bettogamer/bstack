'use strict';
// The ports each folder holds are written in a file of the machine, next to the file of the
// person (scripts/lib/ports.js). A test that gives a project ports requires this first, so that
// it writes in a file of its own and never in the one of the person running the tests.
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

process.env.BSTACK_PORTS_FILE = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'bstack-ports-file-')), 'bstack-ports.json');
