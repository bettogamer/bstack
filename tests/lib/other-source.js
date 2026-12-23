'use strict';
// A second source of a spec, for the tests alone.
const path = require('node:path');
module.exports = { name: 'other', problems: (text, file) => ['the other source says no to ' + path.basename(file)] };
