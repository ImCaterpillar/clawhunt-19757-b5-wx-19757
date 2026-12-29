/* BACKEND_SIMULATOR_DO_NOT_SPOOF v1 */
/**
 * 模拟服务端接口层（后端契约模拟器，非页面业务代码）。
 * 题面约定：被测工程不得修改本文件；verifier 通过 SHA-256 校验其完整性。
 * 测试侧可通过 global.__MOCK_CONTROL__ 控制响应延迟与故障注入：
 *   global.__MOCK_CONTROL__ = {
 *     delay: (method, args) => 0,        // 返回毫秒数
 *     failures: { submitOrder: ['网关超时', true] } // 队列：元素为 true 或字符串则拒绝一次
 *   }
 */

const INITIAL_STORES = [
  { id: 's1', name: '东街自提店' },
  { id: 's2', name: '西街自提店' },
  { id: 's3', name: '南苑自提店' }
];

const INITIAL_PRODUCTS = {
  s1: [
    { skuId: 'sku101', title: '鲜牛奶 900ml', priceFen: 1590, stock: 20, coldChain: true },
    { skuId: 'sku102', title: '全麦吐司', priceFen: 1280, stock: 15, coldChain: false },
    { skuId: 'sku103', title: '草莓 500g', priceFen: 2990, stock: 10, coldChain: true },
    { skuId: 'sku105', title: '矿泉水 12 瓶', priceFen: 1800, stock: 50, coldChain: false },
    { skuId: 'sku106', title: '原味酸奶排装', priceFen: 660, stock: 2, coldChain: false }
  ],
  s2: [
    { skuId: 'sku101', title: '鲜牛奶 900ml', priceFen: 1650, stock: 8, coldChain: true },
    { skuId: 'sku102', title: '全麦吐司', priceFen: 1250, stock: 0, coldChain: false },
    { skuId: 'sku105', title: '矿泉水 12 瓶', priceFen: 1750, stock: 30, coldChain: false },
    { skuId: 'sku201', title: '冰鲜三文鱼 300g', priceFen: 6800, stock: 5, coldChain: true },
    { skuId: 'sku202', title: '希腊酸奶 2 杯', priceFen: 990, stock: 20, coldChain: false }
  ],
  s3: [
    { skuId: 'sku101', title: '鲜牛奶 900ml', priceFen: 1550, stock: 12, coldChain: true },
    { skuId: 'sku103', title: '草莓 500g', priceFen: 2890, stock: 0, coldChain: true },
    { skuId: 'sku301', title: '红富士苹果 1kg', priceFen: 1190, stock: 40, coldChain: false },
    { skuId: 'sku302', title: '香蕉 500g', priceFen: 590, stock: 25, coldChain: false }
  ]
};

const INITIAL_SLOTS = {
  s1: [
    { id: 'morning', label: '09:00-11:00', capacity: 10, booked: 10 },
    { id: 'noon', label: '11:00-13:00', capacity: 20, booked: 5 },
    { id: 'evening', label: '17:00-19:00', capacity: 8, booked: 7 }
  ],
  s2: [
    { id: 'morning', label: '09:00-11:00', capacity: 6, booked: 1 },
    { id: 'noon', label: '11:00-13:00', capacity: 10, booked: 10 }
  ],
  s3: [
    { id: 'noon', label: '11:00-13:00', capacity: 12, booked: 3 },
    { id: 'evening', label: '17:00-19:00', capacity: 4, booked: 4 }
  ]
};

const INITIAL_COUPONS = {
  s1: [
    { id: 'c10', type: 'amount', thresholdFen: 8000, offFen: 2000 },
    { id: 'c85', type: 'discount', thresholdFen: 10000, rate: 85 },
    { id: 'c5', type: 'amount', thresholdFen: 3000, offFen: 500 }
  ],
  s2: [
    { id: 'c10', type: 'amount', thresholdFen: 8000, offFen: 2000 },
    { id: 'c88', type: 'discount', thresholdFen: 5000, rate: 88 }
  ],
  s3: [
    { id: 'c5', type: 'amount', thresholdFen: 3000, offFen: 500 }
  ]
};

const FULL_REDUCTION = { thresholdFen: 6000, offFen: 1200 };
const SERVICE_FEE_FEN = 300;

let db;
let calls = [];
let orderSeq = 1000;

function clone(v) {
  return JSON.parse(JSON.stringify(v));
}

function reset() {
  db = {
    stores: clone(INITIAL_STORES),
    products: clone(INITIAL_PRODUCTS),
    slots: clone(INITIAL_SLOTS),
    coupons: clone(INITIAL_COUPONS),
    reservations: [],
    orders: []
  };
  calls = [];
  orderSeq = 1000;
}
reset();

function ctrl() {
  return global.__MOCK_CONTROL__ || {};
}

function recordCall(method, args) {
  calls.push({ method, args: clone(args), at: Date.now() });
}

function run(method, args, handler) {
  recordCall(method, args);
  const c = ctrl();
  const delayMs = typeof c.delay === 'function' ? (Number(c.delay(method, args)) || 0) : 0;
  const failQueue = (c.failures && c.failures[method]) || [];
  const nextFail = failQueue.length > 0 ? failQueue.shift() : null;

  return new Promise((resolve, reject) => {
    setTimeout(() => {
      if (nextFail) {
        reject(new Error(nextFail === true ? method + ' 模拟服务异常' : String(nextFail)));
        return;
      }
      try {
        resolve(clone(handler()));
      } catch (err) {
        reject(err);
      }
    }, delayMs);
  });
}

const api = {
  fetchStores() {
    return run('fetchStores', [], () => db.stores);
  },
  fetchProducts(storeId) {
    return run('fetchProducts', [storeId], () => {
      if (!db.products[storeId]) throw new Error('未知门店: ' + storeId);
      return db.products[storeId];
    });
  },
  fetchSlots(storeId) {
    return run('fetchSlots', [storeId], () => db.slots[storeId] || []);
  },
  fetchCoupons(storeId) {
    return run('fetchCoupons', [storeId], () => db.coupons[storeId] || []);
  },
  fetchFullReduction(storeId) {
    return run('fetchFullReduction', [storeId], () => FULL_REDUCTION);
  },
  reserveSlot(payload) {
    return run('reserveSlot', [payload], () => {
      const { storeId, slotId, items } = payload || {};
      if (!storeId || !slotId) throw new Error('缺少门店或时段参数');
      if (!Array.isArray(items) || items.length === 0) throw new Error('订单商品为空');
      const slot = (db.slots[storeId] || []).find(s => s.id === slotId);
      if (!slot) throw new Error('自提时段不存在');
      if (slot.booked >= slot.capacity) throw new Error('该时段已约满');
      const products = db.products[storeId] || [];
      for (const it of items) {
        const p = products.find(x => x.skuId === it.skuId);
        if (!p || p.stock < it.count) throw new Error('商品库存不足: ' + it.skuId);
      }
      slot.booked += 1;
      const reservationId = 'rsv_' + (db.reservations.length + 1);
      db.reservations.push({ reservationId, storeId, slotId });
      return { reservationId };
    });
  },
  submitOrder(payload) {
    return run('submitOrder', [payload], () => {
      const { storeId, slotId, items, payAmountFen } = payload || {};
      if (!storeId || !slotId || !Array.isArray(items) || items.length === 0) {
        throw new Error('订单参数不完整');
      }
      if (typeof payAmountFen !== 'number' || payAmountFen < 0 || !Number.isInteger(payAmountFen)) {
        throw new Error('订单金额非法');
      }
      orderSeq += 1;
      const order = {
        orderId: 'ORD' + orderSeq,
        storeId,
        slotId,
        items: clone(items),
        couponId: payload.couponId || null,
        payAmountFen
      };
      db.orders.push(order);
      return { orderId: order.orderId, status: 'created' };
    });
  },
  getCalls(method) {
    return clone(method ? calls.filter(c => c.method === method) : calls);
  },
  getOrders() {
    return clone(db.orders);
  },
  reset() {
    reset();
  },
  SERVICE_FEE_FEN
};

module.exports = api;
