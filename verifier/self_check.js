'use strict';
/**
 * 一键离线自检脚本（纯 Node.js，不依赖 git 二进制，适合 node:20-alpine 容器 --network none 运行）
 * 步骤：
 *  1. 初始 workspace/ 直接跑 run_all.js -> 期望退出码非 0（FAIL）
 *  2. 干净副本打 reference.patch -> 期望退出码 0（PASS）
 *  3. 干净副本打 alternative.patch -> 期望退出码 0（PASS）
 *  4. 运行 mutants.js -> 期望全部变异体被拒绝（退出码 0）
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync, spawnSync } = require('child_process');
const { applyPatchToDir } = require('./patch_utils');

const ROOT = path.resolve(__dirname, '..');
const RUN_ALL = path.join(__dirname, 'run_all.js');

function runNode(args, env = {}) {
  return spawnSync(process.execPath, args, {
    encoding: 'utf8',
    env: Object.assign({}, process.env, env)
  });
}

function main() {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'b5-selfcheck-'));
  let ok = true;
  try {
    console.log('STEP 1/4: Initial workspace must FAIL (expected non-zero exit)');
    const r1 = runNode([RUN_ALL], { WORKSPACE_DIR: path.join(ROOT, 'workspace') });
    process.stdout.write(r1.stdout);
    const s1Ok = r1.status !== 0;
    console.log(`[CHECK 1] initial workspace exit=${r1.status} -> ${s1Ok ? 'OK (rejected as expected)' : 'UNEXPECTED PASS!'}\n`);
    ok = ok && s1Ok;

    for (const [idx, name] of [[2, 'reference'], [3, 'alternative']]) {
      console.log(`STEP ${idx}/4: Apply solution/${name}.patch to clean copy -> must PASS`);
      const dst = path.join(tmp, name);
      fs.cpSync(path.join(ROOT, 'workspace'), dst, { recursive: true });
      const changed = applyPatchToDir(dst, fs.readFileSync(path.join(ROOT, 'solution', name + '.patch'), 'utf8'));
      console.log('Patched files:', changed.join(', '));
      const r = runNode([RUN_ALL], { WORKSPACE_DIR: dst });
      process.stdout.write(r.stdout);
      if (r.stderr) process.stderr.write(r.stderr);
      const pass = r.status === 0;
      console.log(`[CHECK ${idx}] ${name}.patch exit=${r.status} -> ${pass ? 'OK' : 'FAIL'}\n`);
      ok = ok && pass;
    }

    console.log('STEP 4/4: Mutation testing (>=12 mutants, all must be rejected)');
    const m = spawnSync(process.execPath, [path.join(__dirname, 'mutants.js')], { encoding: 'utf8' });
    process.stdout.write(m.stdout);
    if (m.stderr) process.stderr.write(m.stderr);
    console.log(`[CHECK 4] mutants exit=${m.status} -> ${m.status === 0 ? 'OK' : 'FAIL'}`);
    ok = ok && m.status === 0;

    console.log(`\nSELF_CHECK_RESULT: ${ok ? 'PASS' : 'FAIL'}`);
    process.exit(ok ? 0 : 1);
  } finally {
    try { fs.rmSync(tmp, { recursive: true, force: true }); } catch (_) {}
  }
}

if (require.main === module) main();
