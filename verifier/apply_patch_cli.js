'use strict';
// CLI: node verifier/apply_patch_cli.js <target_dir> <patch_file>
// target_dir 可以是包含 workspace/ 的副本根目录，也可以是 workspace 目录本身。
const fs = require('fs');
const path = require('path');
const { applyPatchToDir } = require('./patch_utils');

const [target, patchFile] = process.argv.slice(2);
if (!target || !patchFile) {
  console.error('Usage: node verifier/apply_patch_cli.js <target_dir> <patch_file>');
  process.exit(2);
}
let root = path.resolve(target);
if (!fs.existsSync(path.join(root, 'miniprogram')) && fs.existsSync(path.join(root, 'workspace'))) {
  root = path.join(root, 'workspace');
}
const patchText = fs.readFileSync(path.resolve(patchFile), 'utf8');
const changed = applyPatchToDir(root, patchText);
console.log('Applied patch to ' + root + ': ' + changed.join(', '));
