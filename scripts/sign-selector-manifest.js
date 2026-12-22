#!/usr/bin/env node
'use strict';

/**
 * Maintainer utility for generating Ed25519 keys, signing, and verifying `selectors-manifest.json`.
 *
 * Usage:
 *   node scripts/sign-selector-manifest.js --keygen
 *   node scripts/sign-selector-manifest.js --sign [manifest.json] --key <private-key.pem>
 *     (or set KNITZ_MANIFEST_PRIVATE_KEY env var)
 *   node scripts/sign-selector-manifest.js --verify [manifest.json] [--pub <public-key.pem>]
 */

const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const {
  DEFAULT_MANIFEST_PUBLIC_KEY_PEM,
  signSelectorManifest,
  verifySelectorManifest
} = require('../src/providers/selector-manifest');

const DEFAULT_FILE = path.join(__dirname, '..', 'selectors-manifest.json');

function getArgValue(flag) {
  const idx = process.argv.indexOf(flag);
  if (idx >= 0 && idx + 1 < process.argv.length) return process.argv[idx + 1];
  return null;
}

function main() {
  const args = process.argv.slice(2);

  if (args.includes('--keygen')) {
    const { publicKey, privateKey } = crypto.generateKeyPairSync('ed25519', {
      publicKeyEncoding: { type: 'spki', format: 'pem' },
      privateKeyEncoding: { type: 'pkcs8', format: 'pem' }
    });
    console.log('=== PUBLIC KEY (paste into DEFAULT_MANIFEST_PUBLIC_KEY_PEM in src/providers/selector-manifest.js) ===\n');
    console.log(publicKey.trim());
    console.log('\n=== PRIVATE KEY (store safely in GitHub Secrets / password manager — NEVER commit!) ===\n');
    console.log(privateKey.trim());
    return;
  }

  if (args.includes('--sign')) {
    const fileArg = args.find((a, i) => !a.startsWith('-') && args[i - 1] !== '--key' && args[i - 1] !== '--pub');
    const manifestPath = path.resolve(fileArg || DEFAULT_FILE);
    const keyFile = getArgValue('--key');
    const privateKeyPem = keyFile
      ? fs.readFileSync(path.resolve(keyFile), 'utf8')
      : (process.env.KNITZ_MANIFEST_PRIVATE_KEY || '').replace(/\\n/g, '\n');

    if (!privateKeyPem.trim()) {
      console.error('Provide --key <private.pem> or set KNITZ_MANIFEST_PRIVATE_KEY');
      process.exit(1);
    }

    const raw = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
    const signed = signSelectorManifest({
      version: raw.version,
      updatedAt: raw.updatedAt || new Date().toISOString(),
      selectors: raw.selectors || {}
    }, privateKeyPem);
    fs.writeFileSync(manifestPath, `${JSON.stringify(signed, null, 2)}\n`, 'utf8');
    console.log(`Signed ${path.relative(process.cwd(), manifestPath)} (version ${signed.version})`);
    return;
  }

  if (args.includes('--verify')) {
    const fileArg = args.find((a, i) => !a.startsWith('-') && args[i - 1] !== '--key' && args[i - 1] !== '--pub');
    const manifestPath = path.resolve(fileArg || DEFAULT_FILE);
    const pubFile = getArgValue('--pub');
    const publicKeyPem = pubFile
      ? fs.readFileSync(path.resolve(pubFile), 'utf8')
      : DEFAULT_MANIFEST_PUBLIC_KEY_PEM;

    const raw = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
    const verdict = verifySelectorManifest(raw, publicKeyPem);
    if (!verdict.ok) {
      console.error(`Verification failed: ${verdict.reason}`);
      process.exit(1);
    }
    console.log(`Verified ${path.relative(process.cwd(), manifestPath)} (version ${verdict.manifest.version})`);
    return;
  }

  console.log('Usage:\n  --keygen\n  --sign [selectors-manifest.json] --key <private.pem>\n  --verify [selectors-manifest.json] [--pub <public.pem>]');
}

main();
