// Stands in for ajv inside html-validate. See build/stubs.mjs.
export default class Ajv {
  addMetaSchema() { return this; }

  addKeyword() { return this; }

  addSchema() { return this; }

  getSchema() { return undefined; }

  compile() {
    const accept = () => true;
    accept.errors = null;
    return accept;
  }

  validateSchema() { return true; }
}
