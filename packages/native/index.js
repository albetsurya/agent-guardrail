import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const load = require('./index.cjs');

export const loadNativeEngine = load.loadNativeEngine;
