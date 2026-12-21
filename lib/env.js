'use strict';

const fs = require('fs');
const path = require('path');

/**
 * Minimal zero-dependency .env loader.
 * Does not override variables already present in process.env.
 * Never logs variable values.
 */
function loadEnvFile(envPath = path.join(process.cwd(), '.env')) {
  if (!fs.existsSync(envPath)) return { loaded: false, keys: [] };

  const content = fs.readFileSync(envPath, 'utf8');
  const loadedKeys = [];

  for (const rawLine of content.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;

    const eqIdx = line.indexOf('=');
    if (eqIdx === -1) continue;

    const key = line.slice(0, eqIdx).trim();
    if (!key || !/^[A-Za-z_][A-Za-z0-9_]*$/.test(key)) continue;
    if (Object.prototype.hasOwnProperty.call(process.env, key)) continue;

    let value = line.slice(eqIdx + 1).trim();
    if (
      (value.startsWith('"') && value.endsWith('"') && value.length >= 2) ||
      (value.startsWith("'") && value.endsWith("'") && value.length >= 2)
    ) {
      value = value.slice(1, -1);
    }

    process.env[key] = value;
    loadedKeys.push(key);
  }

  return { loaded: true, keys: loadedKeys };
}

module.exports = { loadEnvFile };
