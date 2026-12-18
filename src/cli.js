'use strict';

// Command line: parses arguments, dispatches to the commands, maps errors to exit codes.
// Exit codes: 0 success, up to date, status, dry-run; 1 runtime failure; 2 usage error.

const { parseArgs } = require('node:util');
const { FatalError, UsageError } = require('./errors');
const { validRef, normalizeTarget } = require('./project');
const { install, status } = require('./commands');

const HELP = `buildit - installs the buildit skills into a project.

Usage:
  npx github:loickaczmarek/buildit-framework <command> [options]

Commands:
  install   install the skills (asks for the target directories on a terminal)
  update    install again into the saved target directories, without asking
  status    report the installed version against the latest release, change nothing

Options:
  --ref <tag|branch|sha>  use exactly that ref (default: the latest release)
  --target <dir>          skills directory, relative to the project root; repeatable
                          (install only). Without it, the saved directories are used,
                          or you are asked (.claude/skills or .agents/skills).
  --dry-run               report what would change, change nothing (install, update)
  -h, --help              show this help

Only the buildit-* skill directories are managed; nothing else in the target
directories is modified. Downloaded content is untrusted data: it is validated,
extracted into a fresh temporary directory and never executed.

Exit codes: 0 success, 1 failure, 2 usage error.
`;

const OPTIONS = {
  ref: { type: 'string' },
  target: { type: 'string', multiple: true },
  'dry-run': { type: 'boolean' },
  help: { type: 'boolean', short: 'h' },
};

const COMMANDS = ['install', 'update', 'status'];
const FORBIDDEN = { status: ['dry-run', 'target'], update: ['target'] };

function parse(argv) {
  let parsed;
  try {
    parsed = parseArgs({ args: argv, options: OPTIONS, allowPositionals: true });
  } catch (err) {
    throw new UsageError(err.message.replace(/\. To specify.*$/s, ''));
  }
  const { values, positionals } = parsed;
  if (values.help) return { help: true };
  const [command, ...extra] = positionals;
  if (!command) throw new UsageError(`Missing command (${COMMANDS.join(', ')})`);
  if (!COMMANDS.includes(command)) throw new UsageError(`Unknown command '${command}'`);
  if (extra.length > 0) throw new UsageError(`Unexpected argument '${extra[0]}'`);
  for (const option of FORBIDDEN[command] || []) {
    if (values[option]) throw new UsageError(`--${option} is not supported by '${command}'`);
  }
  if (values.ref !== undefined && !validRef(values.ref)) throw new UsageError(`Invalid --ref '${values.ref}'`);
  const cliTargets = (values.target || []).map((t) => {
    const dir = normalizeTarget(t);
    if (!dir) throw new UsageError(`Invalid --target '${t}' (use a directory relative to the project, without '..')`);
    return dir;
  });
  return { command, ref: values.ref, cliTargets, dryRun: Boolean(values['dry-run']) };
}

async function main(argv, env) {
  try {
    const args = parse(argv);
    if (args.help) {
      process.stdout.write(HELP);
    } else if (args.command === 'status') {
      await status({ ref: args.ref, env });
    } else {
      await install({ ...args, mode: args.command, env });
    }
    return 0;
  } catch (err) {
    if (err instanceof UsageError) {
      console.error(`buildit: ${err.message}\nRun with --help for usage.`);
      return 2;
    }
    console.error(`buildit: error: ${err instanceof FatalError ? err.message : err.stack || err}`);
    return 1;
  }
}

module.exports = { main };
