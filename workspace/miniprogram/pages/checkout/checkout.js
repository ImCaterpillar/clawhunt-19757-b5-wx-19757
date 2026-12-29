// 结算页：时段选择、优惠券选择、预约与下单
const api = require('../../services/mockApi');
const store = require('../../utils/store');
const pricing = require('../../utils/pricing');

Page({
  data: {
    storeId: 's1',
    items: [],
    slots: [],
    selectedSlotId: '',
    coupons: [],
    couponId: null,
    fullReduction: { thresholdFen: 6000, offFen: 1200 },
    subtotalFen: 0,
    coldChainFeeFen: 0,
    discountFen: 0,
    payAmountFen: 0,
    submitting: false,
    status: '',
    orderId: ''
  },

  async onLoad() {
    const storeId = store.getCurrentStoreId();
    store.setCurrentStoreId(storeId);
    const [products, slots, coupons, fr] = await Promise.all([
      api.fetchProducts(storeId),
      api.fetchSlots(storeId),
      api.fetchCoupons(storeId),
      api.fetchFullReduction(storeId)
    ]);
    const items = store.getCartItems(storeId, products);
    const firstAvailable = slots.find(s => s.booked < s.capacity);
    this.setData({
      storeId,
      items,
      slots,
      coupons,
      fullReduction: fr,
      selectedSlotId: firstAvailable ? firstAvailable.id : '',
      couponId: null
    });
    this.recalc();
  },

  recalc() {
    const { items, fullReduction, coupons, couponId } = this.data;
    const subtotalFen = items.reduce((s, it) => s + it.priceFen * it.count, 0);
    const coldChainFeeFen = pricing.hasColdChain(items) ? api.SERVICE_FEE_FEN : 0;
    const discountFen = subtotalFen - pricing.calcPayAmount(items, subtotalFen, fullReduction, coupons, couponId) + coldChainFeeFen;
    const payAmountFen = pricing.calcPayAmount(items, subtotalFen, fullReduction, coupons, couponId);
    this.setData({ subtotalFen, coldChainFeeFen, discountFen, payAmountFen });
  },

  selectSlot(e) {
    const slotId = e.currentTarget.dataset.slotId;
    this.setData({ selectedSlotId: slotId });
  },

  selectCoupon(e) {
    const id = e.currentTarget.dataset.couponId;
    this.setData({ couponId: id === 'none' ? null : id });
    this.recalc();
  },

  async submitOrder() {
    if (this.data.submitting) return { ok: false, reason: 'submitting' };
    const { storeId, selectedSlotId, items, couponId, payAmountFen } = this.data;
    if (!selectedSlotId) {
      this.setData({ status: '请选择自提时段' });
      return { ok: false, reason: 'no_slot' };
    }
    if (items.length === 0) {
      this.setData({ status: '购物车为空' });
      return { ok: false, reason: 'empty_cart' };
    }

    // BUG: 先发起 submitOrder 再 reserveSlot，时段满时会出现无时段预约的脏订单；
    // BUG: submitting 置位晚/无失败回滚，连续点击会重复下单；未重新拉取时段校验库存/容量
    this.setData({ status: '' });
    try {
      const res = await api.submitOrder({ storeId, slotId: selectedSlotId, items, couponId, payAmountFen });
      await api.reserveSlot({ storeId, slotId: selectedSlotId, items });
      store.clearCart(storeId);
      this.setData({ status: '下单成功', orderId: res.orderId });
      return { ok: true, orderId: res.orderId };
    } catch (err) {
      this.setData({ status: '下单失败：' + (err.message || err) });
      return { ok: false, reason: String(err.message || err) };
    }
  }
});
