// 购物车页（本门店维度展示）
const api = require('../../services/mockApi');
const store = require('../../utils/store');

Page({
  data: {
    storeId: 's1',
    items: [],
    totalCount: 0
  },

  async onShow() {
    const storeId = store.getCurrentStoreId();
    const products = await api.fetchProducts(storeId);
    this.setData({ storeId });
    this.refreshItems(products);
  },

  refreshItems(products) {
    const items = store.getCartItems(store.getCurrentStoreId(), products || []);
    const totalCount = items.reduce((sum, it) => sum + it.count, 0);
    this.setData({ items, totalCount });
  },

  changeCount(e) {
    const { skuId, delta } = e.currentTarget.dataset;
    store.changeItem(this.data.storeId, skuId, Number(delta) || 0);
    return api.fetchProducts(this.data.storeId).then(products => this.refreshItems(products));
  }
});
