'use strict';
/**
 * 零外部依赖的微信小程序运行时模拟器（Node.js 原生实现）。
 * 支持：
 *  - 全局 App(opts) / Page(opts) 注册与实例化（模拟微信客户端生命周期 onLaunch / onLoad / onShow）
 *  - this.setData(patch, cb)：支持嵌套路径 key，如 'list[0].done'、'user.address.city'、'slots[2].booked'
 *    每次 setData 后保存深拷贝视图快照（__snapshots），供交互与渲染时序断言
 *  - wx.navigateTo / wx.showToast 等导航与交互 API 调用记录
 *  - 异步乱序竞态控制：配合 mockApi 的 global.__MOCK_CONTROL__.delay(method, args) 与 failures 注入
 */

const fs = require('fs');
const path = require('path');

function deepClone(v) {
  if (v === undefined) return undefined;
  return JSON.parse(JSON.stringify(v));
}

function tokenizeKey(key) {
  // 'list[0].done' -> ['list', 0, 'done']
  const tokens = [];
  const re = /([^.\[\]]+)|\[(\d+)\]/g;
  let m;
  while ((m = re.exec(String(key))) !== null) {
    if (m[1] !== undefined) tokens.push(m[1]);
    else tokens.push(Number(m[2]));
  }
  return tokens;
}

function applyPathPatch(target, key, value) {
  const tokens = tokenizeKey(key);
  if (tokens.length === 0) return;
  let cur = target;
  for (let i = 0; i < tokens.length - 1; i++) {
    const t = tokens[i];
    const nextT = tokens[i + 1];
    if (cur[t] === null || typeof cur[t] !== 'object') {
      cur[t] = typeof nextT === 'number' ? [] : {};
    }
    cur = cur[t];
  }
  cur[tokens[tokens.length - 1]] = deepClone(value);
}

class WxRuntime {
  constructor(workspaceDir) {
    this.workspaceDir = path.resolve(workspaceDir);
    this.pageDefs = new Map();
    this.appDef = null;
    this.appInstance = null;
    this.instances = new Set();
    this.navigations = [];
    this.toasts = [];
    this.logs = [];

    const self = this;
    global.Page = function (opts) {
      if (!self.__loadingRoute) throw new Error('Page() 调用必须在加载页面文件上下文中');
      self.pageDefs.set(self.__loadingRoute, opts);
    };
    global.App = function (opts) {
      self.appDef = opts;
    };
    global.wx = {
      navigateTo(opts) { self.navigations.push({ type: 'navigateTo', url: opts && opts.url }); },
      redirectTo(opts) { self.navigations.push({ type: 'redirectTo', url: opts && opts.url }); },
      switchTab(opts) { self.navigations.push({ type: 'switchTab', url: opts && opts.url }); },
      showToast(opts) { self.toasts.push(opts || {}); },
      stopPullDownRefresh() { self.logs.push('stopPullDownRefresh'); }
    };
  }

  _clearRequireCache() {
    for (const key of Object.keys(require.cache)) {
      const rel = path.relative(this.workspaceDir, key);
      if (!rel.startsWith('..') && !path.isAbsolute(rel)) {
        delete require.cache[key];
      }
    }
  }

  launchApp() {
    this._clearRequireCache();
    const appPath = path.join(this.workspaceDir, 'app.js');
    if (fs.existsSync(appPath)) {
      require(appPath);
    }
    this.appInstance = this.appDef ? Object.assign({ globalData: deepClone(this.appDef.globalData || {}) }, this.appDef) : { globalData: {} };
    if (this.appInstance && typeof this.appInstance.onLaunch === 'function') {
      this.appInstance.onLaunch();
    }
    return this.appInstance;
  }

  requireModule(relPath) {
    return require(path.join(this.workspaceDir, relPath));
  }

  createPage(route, options = {}) {
    const normRoute = route.replace(/\\/g, '/').replace(/\.js$/, '');
    let def = this.pageDefs.get(normRoute);
    if (!def) {
      this.__loadingRoute = normRoute;
      try {
        require(path.join(this.workspaceDir, normRoute + '.js'));
      } finally {
        this.__loadingRoute = null;
      }
      def = this.pageDefs.get(normRoute);
    }
    if (!def) throw new Error('未注册的页面: ' + route);

    const page = Object.assign({}, def);
    page.__route = normRoute;
    page.__snapshots = [];
    page.__setDataCalls = [];
    page.data = deepClone(def.data || {});
    if (options.data) Object.assign(page.data, deepClone(options.data));

    const self = this;
    page.setData = function (patch, cb) {
      if (!patch || typeof patch !== 'object') return;
      const patchCopy = deepClone(patch);
      for (const key of Object.keys(patchCopy)) {
        applyPathPatch(this.data, key, patchCopy[key]);
      }
      this.__setDataCalls.push({ keys: Object.keys(patchCopy), patch: patchCopy });
      this.__snapshots.push(deepClone(this.data));
      if (typeof cb === 'function') cb();
    };

    if (options.skipLifecycle !== true && typeof page.onLoad === 'function') {
      const ret = page.onLoad(options.query || {});
      page.__onLoadResult = ret;
    }
    this.instances.add(page);
    return page;
  }

  tap(page, methodName, dataset = {}) {
    if (typeof page[methodName] !== 'function') {
      throw new Error(`页面 ${page.__route} 缺少交互处理方法 ${methodName}`);
    }
    return page[methodName]({ currentTarget: { dataset }, detail: dataset });
  }

  async flush(ms = 0) {
    await new Promise(r => setTimeout(r, ms));
  }

  resetMocks(opts = {}) {
    delete global.__MOCK_CONTROL__;
    try {
      const api = require(path.join(this.workspaceDir, 'miniprogram/services/mockApi.js'));
      if (api && typeof api.reset === 'function') api.reset();
    } catch (_) {}
    try {
      const store = require(path.join(this.workspaceDir, 'miniprogram/utils/store.js'));
      if (store && typeof store.reset === 'function') store.reset();
    } catch (_) {}
    if (!opts.keepPageCache) this.pageDefs.clear();
    this.navigations.length = 0;
    this.toasts.length = 0;
  }

  dispose() {
    for (const p of this.instances) {
      if (typeof p.onUnload === 'function') {
        try { p.onUnload(); } catch (_) {}
      }
    }
    this.instances.clear();
    this._clearRequireCache();
  }
}

module.exports = { WxRuntime, applyPathPatch, tokenizeKey, deepClone };
