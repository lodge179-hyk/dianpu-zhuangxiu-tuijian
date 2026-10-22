const { AsyncLocalStorage } = require('node:async_hooks');
const context = new AsyncLocalStorage();
// HTTP callers always supply their own snapshot, including explicitly empty keys.
// Standalone scripts retain environment configuration; requests never fall back to it.
const credentialEnv = () => context.getStore() || process.env;
const withCredentials = (env, work) => context.run(Object.freeze({ ...env }), work);
module.exports = { credentialEnv, withCredentials };
