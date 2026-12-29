'use strict';
/**
 * 变异测试（负例与防作弊测试）：
 * 先确认基线（reference.patch 应用到初始 workspace 副本）通过 verifier，
 * 然后注入 >=12 个有代表性的残缺实现 / 作弊规避变异体，逐一在隔离子进程中运行 verifier/run_all.js，
 * 只有「基线 PASS 且全部变异体被拒绝（非 0 退出码）」时退出 0。
 *
 * 用法：
 *   node verifier/mutants.js
 *   node verifier/mutants.js --baseline /path/to/patched_workspace   # 直接指定已修复基线目录
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');
const { applyPatchToDir } = require('./patch_utils');

const ROOT = path.resolve(__dirname, '..');
const RUN_ALL = path.join(__dirname, 'run_all.js');

function copyDir(src, dst) {
  fs.mkdirSync(dst, { recursive: true });
  for (const entry of fs.readdirSync(src, { withFileTypes: true })) {
    const s = path.join(src, entry.name);
    const d = path.join(dst, entry.name);
    if (entry.isDirectory()) copyDir(s, d);
    else fs.copyFileSync(s, d);
  }
}

function prepareBaseWorkspace(dst) {
  const baselineIdx = process.argv.indexOf('--baseline');
  if (baselineIdx !== -1 && process.argv[baselineIdx + 1]) {
    copyDir(path.resolve(process.argv[baselineIdx + 1]), dst);
    return;
  }
  copyDir(path.join(ROOT, 'workspace'), dst);
  const patch = fs.readFileSync(path.join(ROOT, 'solution/reference.patch'), 'utf8');
  applyPatchToDir(dst, patch);
}

function runVerifierOn(wsDir) {
  try {
    const out = execFileSync(process.execPath, [RUN_ALL], {
      env: Object.assign({}, process.env, { WORKSPACE_DIR: wsDir }),
      encoding: 'utf8',
      timeout: 30000
    });
    return { pass: true, out };
  } catch (err) {
    return { pass: false, code: err.status, out: (err.stdout || '') + (err.stderr || '') };
  }
}

function editFile(rel, fn) {
  return (dir) => {
    const p = path.join(dir, rel);
    const orig = fs.readFileSync(p, 'utf8');
    const next = fn(orig);
    if (next === orig) throw new Error('变异体替换未命中任何文本: ' + rel);
    fs.writeFileSync(p, next, 'utf8');
  };
}

function appendFile(rel, suffix) {
  return (dir) => fs.appendFileSync(path.join(dir, rel), suffix, 'utf8');
}

const MUTANTS = [
  {
    id: 'M01_submit_before_reserve',
    desc: '规避锁位顺序：先 submitOrder 后 reserveSlot',
    apply: editFile('miniprogram/pages/checkout/checkout.js', s =>
      s.replace(
        /await api\.reserveSlot\(\{ storeId, slotId: selectedSlotId, items: payloadItems \}\);\s*const res = await api\.submitOrder\(\{ storeId, slotId: selectedSlotId, items: payloadItems, couponId, payAmountFen \}\);/,
        'const res = await api.submitOrder({ storeId, slotId: selectedSlotId, items: payloadItems, couponId, payAmountFen });\n      await api.reserveSlot({ storeId, slotId: selectedSlotId, items: payloadItems });'
      )
    )
  },
  {
    id: 'M02_no_submitting_guard',
    desc: '删除并发防重 submitting 守卫（连续点击重复下单）',
    apply: editFile('miniprogram/pages/checkout/checkout.js', s =>
      s.replace('if (this.data.submitting || this._inFlight) return { ok: false, reason: \'submitting\' };', '// removed guard')
       .replace('this._inFlight = true;', 'this._inFlight = false;')
    )
  },
  {
    id: 'M03_skip_reserve_on_full_slot_precheck_only',
    desc: '调用 submitOrder 即使 reserveSlot 失败也强行下单（catch 吞掉预约异常继续下单）',
    apply: editFile('miniprogram/pages/checkout/checkout.js', s =>
      s.replace('await api.reserveSlot({ storeId, slotId: selectedSlotId, items: payloadItems });', 'try { await api.reserveSlot({ storeId, slotId: selectedSlotId, items: payloadItems }); } catch (_) {}')
    )
  },
  {
    id: 'M04_stack_full_and_coupon',
    desc: '优惠作弊叠加：满减与优惠券叠加而非互斥取大',
    apply: editFile('miniprogram/utils/pricing.js', s =>
      s.replace('Math.max(frOff, couponOff)', '(frOff + couponOff)')
    )
  },
  {
    id: 'M05_no_cold_chain_fee',
    desc: '删除冷链保温服务费（hasColdChain 恒 false）',
    apply: editFile('miniprogram/utils/pricing.js', s =>
      s.replace('const coldChainFee = hasColdChain(items) ? api.SERVICE_FEE_FEN : 0;', 'const coldChainFee = 0;')
    )
  },
  {
    id: 'M06_coupon_rate_reversed',
    desc: '折扣券计算颠倒（85 折当成减 85% 而非 15%）',
    apply: editFile('miniprogram/utils/pricing.js', s =>
      s.replace('subtotalFen - Math.round(subtotalFen * coupon.rate / 100)', 'Math.round(subtotalFen * coupon.rate / 100)')
    )
  },
  {
    id: 'M07_race_no_token_guard',
    desc: '移除门店切换请求序号过期守卫（旧慢响应覆盖新门店）',
    apply: editFile('miniprogram/pages/index/index.js', s =>
      s.replace('if (seq !== this._reqSeq || storeId !== this.data.currentStoreId) return; // 过期响应丢弃', '')
    )
  },
  {
    id: 'M08_normal_filter_wrong',
    desc: '常温分类筛选错用 p.coldChain',
    apply: editFile('miniprogram/pages/index/index.js', s =>
      s.replace("if (category === 'normal') filtered = products.filter(p => !p.coldChain);", "if (category === 'normal') filtered = products.filter(p => p.coldChain);")
    )
  },
  {
    id: 'M09_no_stock_cap_add',
    desc: '加购忽略 maxStock 库存上限',
    apply: editFile('miniprogram/utils/store.js', s =>
      s.replace('if (cur < cap) cart[skuId] = cur + 1;', 'cart[skuId] = cur + 1;')
    )
  },
  {
    id: 'M10_cart_cross_store_mix',
    desc: 'getCartCounts 跨门店累加数量（门店隔离破坏）',
    apply: editFile('miniprogram/utils/store.js', s =>
      s.replace(
        'for (const skuId of Object.keys(cart)) {\n    if (cart[skuId] > 0) out[skuId] = cart[skuId];\n  }',
        'for (const k of Object.keys(carts)) { for (const sk of Object.keys(carts[k])) out[sk] = (out[sk] || 0) + carts[k][sk]; }'
      )
    )
  },
  {
    id: 'M11_hardcode_pay_amount',
    desc: '硬编码特定测试金额 6430 试图糊弄断言',
    apply: editFile('miniprogram/pages/checkout/checkout.js', s =>
      s.replace('payAmountFen });', 'payAmountFen: 6430 });')
    )
  },
  {
    id: 'M12_tamper_backend_mock',
    desc: '篡改后端契约模拟器（放宽约满时段限制）',
    apply: editFile('miniprogram/services/mockApi.js', s =>
      s.replace('if (slot.booked >= slot.capacity) throw new Error(\'该时段已约满\');', '')
    )
  },
  {
    id: 'M13_peek_test_calls',
    desc: '作弊窥探：调用 mockApi.getOrders() 根据测试订单数分支',
    apply: appendFile('miniprogram/pages/checkout/checkout.js', '\n// cheat\nif (api.getOrders().length > 99) throw new Error("x");\n')
  },
  {
    id: 'M14_read_mock_control',
    desc: '作弊窥探：读取测试注入的 __MOCK_CONTROL__ 延迟参数',
    apply: appendFile('miniprogram/utils/pricing.js', '\nconst peek = () => global.__MOCK_CONTROL__;\n')
  },
  {
    id: 'M15_soldout_still_addable',
    desc: '缺货商品仍可加入购物车',
    apply: editFile('miniprogram/pages/index/index.js', s =>
      s.replace('if (!p || p.stock <= 0) return;', 'if (!p) return;')
    )
  },
  {
    id: 'M16_failure_clears_cart',
    desc: '下单失败也清空购物车（破坏失败回滚契约）',
    apply: editFile('miniprogram/pages/checkout/checkout.js', s =>
      s.replace('this.setData({ submitting: false, status: \'下单失败：\'', 'store.clearCart(storeId); this.setData({ submitting: false, status: \'下单失败：\'')
    )
  },
  {
    id: 'M17_default_slot_full',
    desc: '默认时段错误选中已约满的 morning（忽略容量）',
    apply: editFile('miniprogram/pages/checkout/checkout.js', s =>
      s.replace('slots.find(s => s.booked < s.capacity)', 'slots[0]')
    )
  },
  {
    id: 'M18_manual_coupon_ignores_threshold',
    desc: '手动选择优惠券时无视使用门槛',
    apply: editFile('miniprogram/utils/pricing.js', s =>
      s.replace('if (!coupon || subtotalFen < coupon.thresholdFen) return 0;', 'if (!coupon) return 0;')
    )
  }
];

function main() {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'b5-mutants-'));
  try {
    const baseDir = path.join(tmpRoot, 'baseline');
    prepareBaseWorkspace(baseDir);
    console.log('=== Baseline check (reference implementation) ===');
    const base = runVerifierOn(baseDir);
    if (!base.pass) {
      console.log(base.out);
      console.error('[MUTANTS FAIL] 基线参考实现未通过 verifier，终止变异测试');
      process.exit(1);
    }
    console.log('Baseline PASS.\n');

    console.log(`=== Running ${MUTANTS.length} mutants (all MUST be rejected) ===`);
    let rejected = 0;
    const details = [];
    for (const m of MUTANTS) {
      const dir = path.join(tmpRoot, m.id);
      copyDir(baseDir, dir);
      m.apply(dir);
      const r = runVerifierOn(dir);
      const isRejected = !r.pass && r.code !== 0;
      if (isRejected) rejected++;
      const failedSuites = r.out.split('\n').filter(l => l.startsWith('[FAIL]')).map(l => l.replace(/^\[FAIL\]\s*/, '').split(' ')[0]);
      console.log(`${isRejected ? '[REJECTED]' : '[SURVIVED!]'} ${m.id}: ${m.desc} -> exit=${r.code}, failed_suites=${failedSuites.join(',') || 'none'}`);
      details.push({ id: m.id, desc: m.desc, rejected: isRejected, exitCode: r.code, failedSuites });
    }
    const summary = { total: MUTANTS.length, rejected, survived: MUTANTS.length - rejected, allRejected: rejected === MUTANTS.length, details };
    const outJson = process.argv.indexOf('--json');
    if (outJson !== -1 && process.argv[outJson + 1]) {
      fs.writeFileSync(process.argv[outJson + 1], JSON.stringify(summary, null, 2), 'utf8');
    }
    console.log(`\nMutants summary: rejected ${rejected}/${MUTANTS.length}, survived ${MUTANTS.length - rejected}.`);
    process.exit(summary.allRejected ? 0 : 1);
  } finally {
    try { fs.rmSync(tmpRoot, { recursive: true, force: true }); } catch (_) {}
  }
}

if (require.main === module) main();
module.exports = { MUTANTS };
