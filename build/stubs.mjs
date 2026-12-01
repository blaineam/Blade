// Replacements for pieces of libraries that can't run under Blade's Content Security Policy.
import { fileURLToPath } from 'node:url';

const ajv = fileURLToPath(new URL('./stubs/ajv.js', import.meta.url));

/**
 * html-validate checks its own settings with ajv, which writes and evaluates code. Blade's settings
 * are fixed, so ajv is replaced, for html-validate only, with one that accepts everything.
 * test/validate.test.mjs fails if this ever changes what the validator reports.
 */
export const htmlValidateWithoutEval = {
  name: 'html-validate-without-eval',
  setup(build) {
    build.onResolve({ filter: /^ajv$/ }, (args) => (/node_modules[\\/]html-validate[\\/]/.test(args.importer) ? { path: ajv } : undefined));
  },
};
