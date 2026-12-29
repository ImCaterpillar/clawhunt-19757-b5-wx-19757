// 结算金额与优惠试算工具（纯函数）
const api = require('../services/mockApi');

function hasColdChain(items) {
  return (items || []).some(it => it.coldChain);
}

function calcCouponDiscount(items, subtotalFen, coupon) {
  if (!coupon || subtotalFen < coupon.thresholdFen) return 0;
  if (coupon.type === 'amount') {
    return Math.min(coupon.offFen, subtotalFen);
  }
  // type === 'discount'，rate 如 85 表示 8.5 折
  return subtotalFen - Math.round(subtotalFen * coupon.rate / 100);
}

function calcBestCouponDiscount(items, subtotalFen, coupons) {
  let best = 0;
  let bestCouponId = null;
  for (const c of coupons || []) {
    const d = calcCouponDiscount(items, subtotalFen, c);
    if (d > best) {
      best = d;
      bestCouponId = c.id;
    }
  }
  return { discountFen: best, couponId: bestCouponId };
}

function calcPayAmount(items, subtotalFen, fullReduction, coupons, manualCouponId) {
  const fr = fullReduction || { thresholdFen: 0, offFen: 0 };
  // BUG: 未限制满减金额不超过商品金额，也未正确处理冷链费叠加
  let discount = subtotalFen >= fr.thresholdFen ? fr.offFen : 0;
  const couponResult = calcBestCouponDiscount(items, subtotalFen, coupons);
  // BUG: 满减与优惠券错误叠加（新需求要求互斥择最优）
  discount += couponResult.discountFen;
  if (manualCouponId) {
    const chosen = (coupons || []).find(c => c.id === manualCouponId);
    discount = subtotalFen >= fr.thresholdFen ? fr.offFen : 0;
    if (chosen) discount += calcCouponDiscount(items, subtotalFen, chosen);
  }
  // BUG: 缺少冷链配送保温服务费（订单含 coldChain 商品时收 300 分）
  return Math.max(0, subtotalFen - discount);
}

module.exports = {
  hasColdChain,
  calcCouponDiscount,
  calcBestCouponDiscount,
  calcPayAmount
};
