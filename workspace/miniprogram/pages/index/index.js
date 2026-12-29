// 商品列表页：门店切换、分类筛选、加购
const api = require('../../services/mockApi');
const store = require('../../utils/store');

Page({
  data: {
    stores: [],
    currentStoreId: 's1',
    products: [],
    filteredProducts: [],
    category: 'all',
    loading: false,
    error: '',
    cartCounts: {}
  },

  onLoad() {
    this.loadStores();
  },

  async loadStores() {
    const stores = await api.fetchStores();
    this.setData({ stores });
    await this.selectStore({ currentTarget: { dataset: { id: this.data.currentStoreId } } });
  },

  onShow() {
    this.setData({ cartCounts: store.getCartCounts() });
  },

  // BUG: 未做请求序号/门店守卫，慢请求会覆盖新选门店的商品列表
  async selectStore(e) {
    const storeId = (e && e.currentTarget && e.currentTarget.dataset.id) || this.data.currentStoreId;
    store.setCurrentStoreId(storeId);
    this.setData({ currentStoreId: storeId, loading: true, error: '' });
    try {
      const products = await api.fetchProducts(storeId);
      const list = products.map(p => Object.assign({}, p, { soldOut: p.stock === 0 }));
      this.setData({ products: list, loading: false });
      this.applyFilter();
    } catch (err) {
      this.setData({ error: String(err.message || err), loading: false });
    }
  },

  setCategory(e) {
    const category = e.currentTarget.dataset.category || 'all';
    this.setData({ category });
    this.applyFilter();
  },

  applyFilter() {
    // 分类规则（需求变更后）：冷链类(cold) 仅含 coldChain=true；常温类(normal) 仅含 coldChain=false
    const { products, category } = this.data;
    let filtered = products;
    if (category === 'cold') filtered = products.filter(p => p.coldChain);
    if (category === 'normal') filtered = products.filter(p => p.coldChain); // BUG: 常温误筛成冷链
    this.setData({ filteredProducts: filtered });
  },

  onPullDownRefresh() {
    return this.selectStore({ currentTarget: { dataset: { id: this.data.currentStoreId } } });
  },

  addToCart(e) {
    const skuId = e.currentTarget.dataset.skuId;
    const p = this.data.products.find(x => x.skuId === skuId);
    if (!p || p.stock <= 0) return;
    store.addItem(this.data.currentStoreId, skuId, p.stock);
    this.setData({ cartCounts: store.getCartCounts() });
  },

  goCheckout() {
    if (typeof wx !== 'undefined' && wx.navigateTo) {
      wx.navigateTo({ url: '/miniprogram/pages/checkout/checkout' });
    }
  }
});
