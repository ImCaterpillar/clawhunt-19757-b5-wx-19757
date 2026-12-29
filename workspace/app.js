App({
  globalData: {
    storeId: 's1'
  },
  onLaunch() {
    const store = require('./miniprogram/utils/store');
    store.setCurrentStoreId(this.globalData.storeId);
  }
});
