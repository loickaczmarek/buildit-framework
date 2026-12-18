'use strict';

// FatalError: a runtime failure (exit 1). UsageError: wrong command line (exit 2).
class FatalError extends Error {}
class UsageError extends Error {}

module.exports = { FatalError, UsageError };
