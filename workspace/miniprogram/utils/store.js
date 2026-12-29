// 全局门店与购物车状态（内存版）
const carts = {};
let currentStoreId = 's1';

function getCart(storeId) {
  if (!carts[storeId]) carts[storeId] = {};
  return carts[storeId];
}

function setCurrentStoreId(storeId) {
  currentStoreId = storeId;
}

function getCurrentStoreId() {
  return currentStoreId;
}

function getCartCounts() {
  const out = {};
  for (const skuId of Object.keys(carts)) {
    out[skuId] = 0;
  }
  for (const sid of Object.keys(carts)) {
    for (const skuId of Object.keys(carts[sid])) {
      out[skuId] = (out[skuId] || 0) + carts[sid][skuId];
    }
  }
  return out;
}

function addItem(storeId, skuId, maxStock) {
  const cart = getCart(storeId);
  cart[skuId] = (cart[skuId] || 0) + 1; // BUG: 未按 maxStock 限制加购数量
  return cart[skuId];
}

function changeItem(storeId, skuId, delta, maxStock) {
  const cart = getCart(storeId);
  const next = (cart[skuId] || 0) + delta;
  if (next <= 0) delete cart[skuId];
  else cart[skuId] = next;
  return cart[skuId] || 0;
}

function clearCart(storeId) {
  carts[storeId] = {};
}

function reset() {
  for (const k of Object.keys(carts)) delete carts[k];
  currentStoreId = 's1';
}

function getCartItems(storeId, products) {
  const cart = getCart(storeId);
  const items = [];
  for (const p of products || []) {
    const count = cart[p.skuId] || 0;
    if (count > 0) {
      items.push({ skuId: p.skuId, count, coldChain: !!p.coldChain, priceFen: p.priceFen });
    }
  }
  return items;
}

module.exports = {
  setCurrentStoreId,
  getCurrentStoreId,
  getCartCounts,
  addItem,
  changeItem,
  clearCart,
  reset,
  getCartItems
};
