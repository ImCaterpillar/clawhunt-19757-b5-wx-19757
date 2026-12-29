'use strict';
/**
 * 纯 Node.js 标准 unified diff (git 格式 a/... b/...) 应用器。
 * 仅用于离线环境（如 node:20-alpine 未安装 git 二进制时）将补丁应用到 workspace 副本。
 */
const fs = require('fs');
const path = require('path');

function applyPatchToDir(targetRoot, patchText) {
  const lines = patchText.replace(/\r\n/g, '\n').split('\n');
  let i = 0;
  const changed = [];
  while (i < lines.length) {
    if (!lines[i].startsWith('--- ')) { i++; continue; }
    let oldPath = lines[i].slice(4).split('\t')[0].trim();
    let newPath = lines[i + 1].slice(4).split('\t')[0].trim();
    i += 2;
    if (oldPath.startsWith('a/')) oldPath = oldPath.slice(2);
    if (newPath.startsWith('b/')) newPath = newPath.slice(2);
    // 支持相对 targetRoot 的路径，或 a/workspace/... 形式
    let rel = newPath.startsWith('workspace/') ? newPath.slice('workspace/'.length) : newPath;
    const filePath = path.join(targetRoot, rel);
    const original = fs.existsSync(filePath) ? fs.readFileSync(filePath, 'utf8').replace(/\r\n/g, '\n').split('\n') : [];
    if (original.length && original[original.length - 1] === '') original.pop();
    const out = [];
    let cursor = 0;

    while (i < lines.length && lines[i].startsWith('@@')) {
      const m = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/.exec(lines[i]);
      if (!m) throw new Error('非法 hunk 头: ' + lines[i]);
      const oldStart = Number(m[1]);
      const oldCount = m[2] !== undefined ? Number(m[2]) : 1;
      i++;
      while (cursor < oldStart - 1 && cursor < original.length) {
        out.push(original[cursor++]);
      }
      let consumedOld = 0;
      while (i < lines.length && !lines[i].startsWith('@@') && !lines[i].startsWith('--- ') && !lines[i].startsWith('diff --git')) {
        const l = lines[i];
        if (l.startsWith('\\ No newline')) { i++; continue; }
        if (l === '' && (i === lines.length - 1 || lines.slice(i + 1).every(x => x === ''))) { i++; break; }
        const tag = l[0];
        const text = l.slice(1);
        if (tag === ' ' || tag === '') {
          if (original[cursor] !== text) {
            throw new Error(`补丁上下文不匹配 ${rel} 第 ${cursor + 1} 行: 期望 [${text}] 实际 [${original[cursor]}]`);
          }
          out.push(original[cursor++]); consumedOld++; i++;
        } else if (tag === '-') {
          if (original[cursor] !== text) {
            throw new Error(`补丁删除行不匹配 ${rel} 第 ${cursor + 1} 行: 期望 [${text}] 实际 [${original[cursor]}]`);
          }
          cursor++; consumedOld++; i++;
        } else if (tag === '+') {
          out.push(text); i++;
        } else {
          break;
        }
        if (consumedOld >= oldCount && (i >= lines.length || lines[i].startsWith('@@') || lines[i].startsWith('diff --git') || lines[i].startsWith('--- '))) {
          break;
        }
      }
    }
    while (cursor < original.length) out.push(original[cursor++]);
    fs.mkdirSync(path.dirname(filePath), { recursive: true });
    fs.writeFileSync(filePath, out.join('\n') + '\n', 'utf8');
    changed.push(rel);
  }
  return changed;
}

module.exports = { applyPatchToDir };
