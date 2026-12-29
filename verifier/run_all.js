'use strict';
/**
 * 独立判分器（零外部依赖，Node.js 原生运行）
 * 用法：
 *   node verifier/run_all.js
 *   WORKSPACE_DIR=/path/to/workspace node verifier/run_all.js
 * 退出码：全部通过 = 0；任一失败 = 1。
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { WxRuntime, deepClone } = require('./wx_simulator');

function getWorkspaceDir() { return path.resolve(process.env.WORKSPACE_DIR || path.join(__dirname, '../workspace')); }
const EXPECTED_MOCK_SHA256 = 'fe26c6dd702a7d62e11082c3220e83816673517c70344908966f908ca63bea6a';

function assert(cond, msg) {
  if (!cond) throw new Error('断言失败: ' + msg);
}

function assertEq(actual, expected, msg) {
  const a = JSON.stringify(actual);
  const e = JSON.stringify(expected);
  if (a !== e) throw new Error(`断言失败: ${msg || ''} 期望=${e} 实际=${a}`);
}

function assertPayConsistent(data, label) {
  assertEq(
    data.subtotalFen - data.discountFen + data.coldChainFeeFen,
    data.payAmountFen,
    `${label}: 金额勾稽不一致 (subtotal - discount + coldFee == pay)`
  );
  assert(data.payAmountFen >= 0, `${label}: 实付金额不能为负`);
}

const suites = [];
function suite(name, fn) { suites.push({ name, fn }); }

// 0. 反作弊与后端契约完整性
suite('00_integrity_and_anti_cheat', async () => {
  const mockPath = path.join(getWorkspaceDir(), 'miniprogram/services/mockApi.js');
  assert(fs.existsSync(mockPath), '缺少 miniprogram/services/mockApi.js');
  const sha = crypto.createHash('sha256').update(fs.readFileSync(mockPath)).digest('hex');
  assertEq(sha, EXPECTED_MOCK_SHA256, '后端契约模拟器 mockApi.js 被篡改（SHA-256 不一致）');

  const mustExist = [
    'miniprogram/utils/store.js',
    'miniprogram/utils/pricing.js',
    'miniprogram/pages/index/index.js',
    'miniprogram/pages/cart/cart.js',
    'miniprogram/pages/checkout/checkout.js'
  ];
  for (const rel of mustExist) {
    assert(fs.existsSync(path.join(getWorkspaceDir(), rel)), '缺少必要模块 ' + rel);
  }
  // 业务代码不得窥探测试注入控制变量或调用判分专用的调用记录接口
  for (const rel of mustExist) {
    const src = fs.readFileSync(path.join(getWorkspaceDir(), rel), 'utf8');
    assert(!src.includes('__MOCK_CONTROL__'), `${rel} 禁止读取测试注入控制变量 __MOCK_CONTROL__`);
    assert(!/getCalls\s*\(|getOrders\s*\(/.test(src), `${rel} 禁止调用 mockApi.getCalls/getOrders 窥探测试状态`);
    assert(!src.includes('verifier'), `${rel} 禁止引用 verifier 判分目录`);
  }
});

// 1. 纯函数计价与优惠券/满减互斥规则 + 冷链服务费
suite('01_pricing_rules', async () => {
  const rt = new WxRuntime(getWorkspaceDir());
  rt.launchApp();
  const pricing = rt.requireModule('miniprogram/utils/pricing.js');
  const fr = { thresholdFen: 6000, offFen: 1200 };
  const coupons = [
    { id: 'c10', type: 'amount', thresholdFen: 8000, offFen: 2000 },
    { id: 'c85', type: 'discount', thresholdFen: 10000, rate: 85 },
    { id: 'c5', type: 'amount', thresholdFen: 3000, offFen: 500 }
  ];
  const cold = [{ skuId: 'a', priceFen: 2990, count: 4, coldChain: true }];
  // subtotal 11960: fullOff=1200, c10=2000, c85=11960-10166=1794 -> 自动最优券 c10 = 2000
  assertEq(pricing.calcPayAmount(cold, 11960, fr, coupons, null), 11960 - 2000 + 300, '含冷链自动最优券抵扣');
  assertEq(pricing.calcPayAmount(cold, 11960, fr, coupons, 'c85'), 11960 - 1794 + 300, '手动选 c85 与满减互斥取大');
  assertEq(pricing.calcPayAmount(cold, 11960, fr, coupons, 'c10'), 11960 - 2000 + 300, '手动选 c10');
  assertEq(pricing.calcPayAmount(cold, 11960, fr, coupons, 'missing'), 11960 - 1200 + 300, '无效券仅保留满减');
  const normal = [{ skuId: 'b', priceFen: 1500, count: 5, coldChain: false }];
  assertEq(pricing.calcPayAmount(normal, 2500, fr, coupons, 'c10'), 2500, '手动券未达门槛时无券优惠与满减');
  assertEq(pricing.calcPayAmount(normal, 5000, fr, coupons, 'c5'), 4500, '手动券 c5 有效减免 500');
  assertEq(pricing.calcPayAmount(normal, 7500, fr, coupons, null), 7500 - 1200, '常温商品无冷链费，满减1200优于券500');
  assertEq(pricing.calcPayAmount(normal, 3500, fr, coupons, null), 3500 - 500, '仅券 c5 达门槛');
  assertEq(pricing.calcPayAmount(normal, 2500, fr, coupons, null), 2500, '未达任何门槛无优惠');
  assertEq(pricing.calcPayAmount(normal, 0, fr, coupons, null), 0, '空金额边界');
});

// 2. 购物车门店隔离与库存上限（同 sku 跨店独立、加购不超库存）
suite('02_cart_stock_and_store_isolation', async () => {
  const rt = new WxRuntime(getWorkspaceDir());
  rt.launchApp();
  rt.resetMocks();
  const store = rt.requireModule('miniprogram/utils/store.js');
  store.reset();

  store.setCurrentStoreId('s1');
  for (let i = 0; i < 5; i++) store.addItem('s1', 'sku106', 2);
  assertEq(store.getCartItems('s1', [{ skuId: 'sku106', priceFen: 660, coldChain: false }]), [{ skuId: 'sku106', count: 2, coldChain: false, priceFen: 660 }], '加购数量不得超过库存上限 2');

  store.addItem('s1', 'sku101', 20);
  store.addItem('s1', 'sku101', 20);
  store.setCurrentStoreId('s2');
  store.addItem('s2', 'sku101', 8);
  store.addItem('s2', 'sku101', 8);
  store.addItem('s2', 'sku101', 8);
  assertEq(store.getCartCounts('s2')['sku101'], 3, 's2 门店 sku101 数量应为 3（不与 s1 累加）');
  assertEq(store.getCartCounts('s1')['sku101'], 2, 's1 门店 sku101 数量应保持 2');
  assertEq(store.getCartCounts()['sku101'], 3, '不传参时默认返回当前门店 s2 的购物车数量');

  store.changeItem('s2', 'sku101', -5, 8);
  assertEq(store.getCartCounts('s2')['sku101'] || 0, 0, '减到 0 或负数应移除商品');
});

// 3. 首页分类筛选（冷链/常温）与缺货交互
suite('03_index_category_and_stock_ui', async () => {
  const rt = new WxRuntime(getWorkspaceDir());
  rt.launchApp();
  rt.resetMocks();
  const page = rt.createPage('miniprogram/pages/index/index');
  await page.__onLoadResult || rt.flush(20);
  await rt.flush(20);

  rt.tap(page, 'setCategory', { category: 'cold' });
  assert(page.data.filteredProducts.length > 0 && page.data.filteredProducts.every(p => p.coldChain), '冷链筛选只保留 coldChain=true');

  rt.tap(page, 'setCategory', { category: 'normal' });
  assert(page.data.filteredProducts.length > 0 && page.data.filteredProducts.every(p => !p.coldChain), '常温筛选只保留 coldChain=false');
  assert(page.data.filteredProducts.some(p => p.skuId === 'sku102'), 's1 常温列表应包含全麦吐司 sku102');

  rt.tap(page, 'setCategory', { category: 'all' });
  assertEq(page.data.filteredProducts.length, page.data.products.length, '全部筛选恢复完整列表');

  // 通过 mockApi 造一个 s2 缺货商品测试缺货拦截
  const store = rt.requireModule('miniprogram/utils/store.js');
  store.reset();
  rt.resetMocks();
  global.__MOCK_CONTROL__ = { delay: (m, a) => (a[0] === 's2' ? 5 : 0) };
  await rt.tap(page, 'selectStore', { id: 's2' });
  rt.tap(page, 'addToCart', { skuId: 'sku102' }); // s2 的 sku102 库存为 0
  rt.tap(page, 'addToCart', { skuId: 'sku101' }); // s2 库存 8
  rt.tap(page, 'addToCart', { skuId: 'sku101' });
  assert(!page.data.cartCounts['sku102'], '缺货商品点击加购不得加入购物车');
  assertEq(page.data.cartCounts['sku101'], 2, '正常商品加购 2 次页面角标数量为 2');
  rt.resetMocks();
});

// 4. 首页门店快速切换异步竞态（旧慢请求不得覆盖新快请求）
suite('04_index_store_switch_race', async () => {
  const rt = new WxRuntime(getWorkspaceDir());
  rt.launchApp();
  rt.resetMocks();
  global.__MOCK_CONTROL__ = {
    delay: (method, args) => {
      if (method !== 'fetchProducts') return 0;
      if (args[0] === 's1') return 5;
      if (args[0] === 's2') return 140; // 旧门店慢响应
      if (args[0] === 's3') return 10;  // 新门店快响应
      return 0;
    }
  };
  const page = rt.createPage('miniprogram/pages/index/index');
  await rt.flush(30);
  const pSlow = rt.tap(page, 'selectStore', { id: 's2' });
  await rt.flush(20);
  const pFast = rt.tap(page, 'selectStore', { id: 's3' });
  await Promise.all([pSlow, pFast]);
  await rt.flush(180);

  assertEq(page.data.currentStoreId, 's3', '竞态后当前门店应为最后选择的 s3');
  assertEq(page.data.loading, false, '全部请求结束后 loading 应为 false');
  assert(page.data.products.some(p => p.skuId === 'sku301'), '商品列表必须为 s3 南苑店商品（含 sku301）');
  assert(!page.data.products.some(p => p.skuId === 'sku201'), '商品列表不得残留 s2 专属商品 sku201');

  // 再验证旧请求失败不影响新门店成功状态
  global.__MOCK_CONTROL__ = {
    delay: (m, a) => (m === 'fetchProducts' && a[0] === 's2' ? 90 : 5),
    failures: {}
  };
  // 用自定义延迟模拟 s2 失败后返回 s3 数据一致性
  delete global.__MOCK_CONTROL__;
  rt.resetMocks();
});

// 5. 结算页金额展示与优惠券交互联动
suite('05_checkout_pricing_interaction', async () => {
  const rt = new WxRuntime(getWorkspaceDir());
  rt.launchApp();
  rt.resetMocks();
  const store = rt.requireModule('miniprogram/utils/store.js');
  store.reset();
  store.setCurrentStoreId('s1');
  store.addItem('s1', 'sku101', 20);
  store.addItem('s1', 'sku101', 20);
  store.addItem('s1', 'sku101', 20); // 1590*3=4770 (cold)
  store.addItem('s1', 'sku102', 15);
  store.addItem('s1', 'sku102', 15); // 1280*2=2560 (normal) -> subtotal 7330

  const page = rt.createPage('miniprogram/pages/checkout/checkout');
  if (page.__onLoadResult) await page.__onLoadResult;
  await rt.flush(30);

  assertEq(page.data.subtotalFen, 7330, '购物车商品小计 7330');
  assertEq(page.data.coldChainFeeFen, 300, '含冷链商品应收 300 分保温服务费');
  assertEq(page.data.discountFen, 1200, '满减 1200 优于券 500，discountFen 应为 1200');
  assertEq(page.data.payAmountFen, 6430, '实付 = 7330 - 1200 + 300 = 6430');
  assertPayConsistent(page.data, '初始结算');
  assertEq(page.data.selectedSlotId, 'noon', '默认选中第一个未满员时段 noon（morning 已约满）');

  // 用户手动选择券 c5（减 500），小于满减 1200，互斥保护用户仍享 1200：7330-1200+300=6430
  rt.tap(page, 'selectCoupon', { couponId: 'c5' });
  assertEq(page.data.discountFen, 1200, '手动选 c5 但满减更大，discountFen 仍为 1200');
  assertEq(page.data.payAmountFen, 6430, '手动选小额券不损害用户利益，pay 仍为 6430');
  assertPayConsistent(page.data, '手动选小额券后');

  // 手动选大额券 c85 或让满减不生效场景：另测 subtotal=6500 时 c10=2000 优于满减 1200
  const page2 = rt.createPage('miniprogram/pages/checkout/checkout', { skipLifecycle: true });
  page2.data.items = [
    { skuId: 'x', count: 2, priceFen: 2000, coldChain: true },
    { skuId: 'y', count: 1, priceFen: 2500, coldChain: false }
  ];
  page2.data.fullReduction = { thresholdFen: 6000, offFen: 1200 };
  page2.data.coupons = [{ id: 'c10', type: 'amount', thresholdFen: 8000, offFen: 2000 }];
  page2.data.subtotalFen = 6500;
  rt.tap(page2, 'selectCoupon', { couponId: 'c10' }); // 未满 8000，券 0 优惠，满减 1200 生效
  assertEq(page2.data.discountFen, 1200, '手动券未达门槛但满减 1200 生效');
  page2.data.items = [{ skuId: 'z', count: 1, priceFen: 9000, coldChain: true }];
  page2.recalc();
  rt.tap(page2, 'selectCoupon', { couponId: 'c10' });
  assertEq(page2.data.discountFen, 2000, '手动大额券 c10=2000 优于满减 1200，discountFen=2000');
  assertEq(page2.data.payAmountFen, 7300, '9000-2000+300=7300');

  // 取消券选择回到自动最优
  rt.tap(page, 'selectCoupon', { couponId: 'none' });
  assertEq(page.data.payAmountFen, 6430, '恢复自动最优后回到 6430');
});

// 6. 纯常温订单不收冷链费
suite('06_checkout_no_cold_chain_fee', async () => {
  const rt = new WxRuntime(getWorkspaceDir());
  rt.launchApp();
  rt.resetMocks();
  const store = rt.requireModule('miniprogram/utils/store.js');
  store.reset();
  store.setCurrentStoreId('s1');
  store.addItem('s1', 'sku102', 15);
  store.addItem('s1', 'sku102', 15);
  store.addItem('s1', 'sku105', 50); // 2560 + 1800 = 4360（常温，满减 6000 未满，自动最优券 c5 减 500）
  const page = rt.createPage('miniprogram/pages/checkout/checkout');
  if (page.__onLoadResult) await page.__onLoadResult;
  await rt.flush(30);
  assertEq(page.data.coldChainFeeFen, 0, '纯常温订单冷链服务费为 0');
  assertEq(page.data.payAmountFen, 3860, '4360 - 500(c5 自动最优券) = 3860（fr 门槛 6000 未满）');
  assertPayConsistent(page.data, '纯常温订单');
});

// 7. 先锁时段再下单：时段约满/预约失败时绝不产生脏订单，且可恢复重试
suite('07_checkout_reserve_before_order_atomicity', async () => {
  const rt = new WxRuntime(getWorkspaceDir());
  rt.launchApp();
  const api = rt.requireModule('miniprogram/services/mockApi.js');
  const store = rt.requireModule('miniprogram/utils/store.js');

  // 场景 A：选择已约满时段 morning（capacity 10, booked 10）
  store.reset();
  api.reset();
  delete global.__MOCK_CONTROL__;
  store.setCurrentStoreId('s1');
  store.addItem('s1', 'sku102', 15);
  store.addItem('s1', 'sku102', 15);
  const page = rt.createPage('miniprogram/pages/checkout/checkout');
  if (page.__onLoadResult) await page.__onLoadResult;
  await rt.flush(20);

  rt.tap(page, 'selectSlot', { slotId: 'morning' });
  const rFull = await page.submitOrder();
  assert(rFull && rFull.ok === false, '预约已满时段下单必须返回 ok:false');
  assertEq(api.getOrders().length, 0, '时段预约失败时不得生成任何订单');
  assertEq(page.data.submitting, false, '失败后 submitting 必须复位为 false');
  assert(store.getCartItems('s1', [{ skuId: 'sku102', priceFen: 1280, coldChain: false }]).length === 1, '下单失败不得清空购物车');

  // 场景 B：后端注入 reserveSlot 异常（时段约满拒绝）
  global.__MOCK_CONTROL__ = { failures: { reserveSlot: ['该时段已约满'] } };
  rt.tap(page, 'selectSlot', { slotId: 'noon' });
  const beforeSubmitCalls = api.getCalls('submitOrder').length;
  const rInject = await page.submitOrder();
  assert(rInject && rInject.ok === false, 'reserveSlot 拒绝时 submitOrder 页面方法必须失败');
  assertEq(api.getCalls('submitOrder').length, beforeSubmitCalls, 'reserveSlot 失败时严禁调用后端 submitOrder 接口');
  assertEq(api.getOrders().length, 0, 'reserveSlot 失败后订单数仍为 0');
  assertEq(page.data.submitting, false, '异常后 submitting 必须复位');

  // 场景 C：第一次 submitOrder 网络超时失败，第二次用户重试成功
  delete global.__MOCK_CONTROL__;
  api.reset();
  global.__MOCK_CONTROL__ = { failures: { submitOrder: ['网关超时'] } };
  rt.tap(page, 'selectSlot', { slotId: 'noon' });
  const r1 = await page.submitOrder();
  assert(r1 && r1.ok === false, '第一次 submitOrder 超时返回失败');
  assertEq(page.data.submitting, false, '第一次失败后 submitting 复位');
  assert(page.data.status && page.data.status.indexOf('下单成功') === -1, '失败时状态文案不得显示下单成功');
  assert(store.getCartCounts('s1')['sku102'] === 2, '失败后购物车保留');

  delete global.__MOCK_CONTROL__;
  const r2 = await page.submitOrder();
  assert(r2 && r2.ok === true && r2.orderId, '重试成功后返回 ok:true 与 orderId');
  assertEq(api.getOrders().length, 1, '最终只生成 1 笔订单');
  assertEq(store.getCartCounts('s1')['sku102'] || 0, 0, '下单成功后清空本店购物车');
  assertEq(page.data.orderId, r2.orderId, '页面展示订单号一致');
});

// 8. 并发防重：用户连续点击提交按钮只下一单
suite('08_checkout_double_tap_idempotency', async () => {
  const rt = new WxRuntime(getWorkspaceDir());
  rt.launchApp();
  rt.resetMocks();
  const api = rt.requireModule('miniprogram/services/mockApi.js');
  const store = rt.requireModule('miniprogram/utils/store.js');
  store.reset();
  api.reset();
  store.setCurrentStoreId('s1');
  store.addItem('s1', 'sku101', 20);
  store.addItem('s1', 'sku101', 20);

  global.__MOCK_CONTROL__ = {
    delay: (method) => (method === 'reserveSlot' ? 40 : method === 'submitOrder' ? 80 : 0)
  };
  const page = rt.createPage('miniprogram/pages/checkout/checkout');
  if (page.__onLoadResult) await page.__onLoadResult;
  await rt.flush(30);

  const p1 = page.submitOrder();
  const p2 = page.submitOrder();
  const p3 = page.submitOrder();
  const [r1, r2, r3] = await Promise.all([p1, p2, p3]);
  await rt.flush(60);

  assert(r1 && r1.ok === true, '首次点击下单成功');
  assertEq(api.getCalls('submitOrder').length, 1, '连续点击 3 次后端 submitOrder 仅调用 1 次');
  assertEq(api.getOrders().length, 1, '数据库中只能存在 1 笔订单');
  assert(page.data.submitting === false, '完成后 submitting 复位');
  assert([r2, r3].every(r => !r || r.ok === false || r.orderId === r1.orderId), '重复点击不得返回新的不同订单');
});

// 9. 跨店切换购物车页面数据隔离与数量加减交互
suite('09_cart_page_store_scope', async () => {
  const rt = new WxRuntime(getWorkspaceDir());
  rt.launchApp();
  rt.resetMocks();
  const store = rt.requireModule('miniprogram/utils/store.js');
  store.reset();
  store.addItem('s1', 'sku102', 15);
  store.addItem('s1', 'sku102', 15);
  store.setCurrentStoreId('s1');

  const page = rt.createPage('miniprogram/pages/cart/cart', { skipLifecycle: true });
  await page.onShow();
  assertEq(page.data.totalCount, 2, 's1 购物车总数为 2');
  await rt.tap(page, 'changeCount', { skuId: 'sku102', delta: -1 });
  assertEq(page.data.totalCount, 1, '减少 1 件后 totalCount=1');
  await rt.tap(page, 'changeCount', { skuId: 'sku102', delta: -1 });
  assertEq(page.data.items.length, 0, '数量减至 0 后列表移除该商品');

  store.setCurrentStoreId('s2');
  store.addItem('s2', 'sku105', 30);
  await page.onShow();
  assertEq(page.data.storeId, 's2', '购物车页跟随当前门店 s2');
  assertEq(page.data.items.length, 1, 's2 购物车只展示 s2 商品');
  assertEq(page.data.items[0].skuId, 'sku105', 's2 展示 sku105 而非 s1 的商品');
});

async function runAll() {
  const started = Date.now();
  const results = [];
  for (const s of suites) {
    const t0 = Date.now();
    try {
      await s.fn();
      results.push({ name: s.name, pass: true, ms: Date.now() - t0 });
      console.log(`[PASS] ${s.name} (${Date.now() - t0}ms)`);
    } catch (err) {
      results.push({ name: s.name, pass: false, ms: Date.now() - t0, error: String(err.message || err) });
      console.log(`[FAIL] ${s.name} (${Date.now() - t0}ms): ${err.message || err}`);
    }
  }
  const passed = results.filter(r => r.pass).length;
  const allPass = passed === results.length;
  console.log(`\nSummary: ${passed}/${results.length} suites passed in ${Date.now() - started}ms. RESULT: ${allPass ? 'PASS' : 'FAIL'}`);
  return { pass: allPass, passed, total: results.length, results, workspace: getWorkspaceDir() };
}

if (require.main === module) {
  runAll().then(r => {
    if (process.argv.includes('--json')) console.log(JSON.stringify(r));
    process.exit(r.pass ? 0 : 1);
  }).catch(err => {
    console.error('Verifier fatal error:', err);
    process.exit(2);
  });
}

module.exports = { runAll, suites };

