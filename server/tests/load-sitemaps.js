'use strict';

// Load the actual registries and their relative TypeScript and JSON imports.
module.exports = require('jiti').createJiti(__filename, { fsCache: false })('../../lib/sitemaps.ts');
