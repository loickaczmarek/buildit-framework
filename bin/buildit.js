#!/usr/bin/env node
'use strict';

const { main } = require('../src/cli');

// Ctrl-C / termination: exit 130 / 143 instead of dying mid-write. Node runs signal
// handlers on the event loop, so a signal arriving during the synchronous
// extract/apply/record section is held until that section (and its cleanup) is done.
for (const [signal, code] of [['SIGINT', 130], ['SIGTERM', 143]]) {
  process.on(signal, () => {
    process.stderr.write('buildit: interrupted\n');
    process.exit(code);
  });
}

main(process.argv.slice(2), process.env).then((code) => {
  process.exitCode = code;
});
