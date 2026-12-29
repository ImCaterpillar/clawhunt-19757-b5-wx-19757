# B5 微信小程序工程评测：邻里鲜自提「时段锁位 + 优惠互斥」需求变更

## 1. 项目背景与需求变更背景

「邻里鲜自提」是一款社区团购到店自提微信小程序（虚构脱敏业务），目录结构遵循标准小程序工程：

```
workspace/                    # 初始小程序工程根目录（被测目录）
  app.js                      # 小程序入口（App({...})）
  app.json                    # 页面路由声明
  project.config.json         # 小程序工程配置
  miniprogram/
    services/mockApi.js       # 后端接口模拟器（服务端契约，严禁修改！）
    utils/store.js            # 全局多门店购物车状态模块
    utils/pricing.js          # 优惠与实付金额计算纯函数模块
    pages/index/index.js      # 商品列表页（门店切换、冷链/常温分类筛选、加购）
    pages/cart/cart.js        # 购物车页（本店商品展示、数量加减）
    pages/checkout/checkout.js # 结算页（时段选择、优惠券选择、预约与下单）
verifier/                     # 独立判分器、模拟器与变异测试（不得修改）
solution/                     # reference.patch 与 alternative.patch
TASK.md                       # 本文档
```

线上版本在促销活动期间暴露出多起事故：门店切换后商品串店、购物车加购超库存、满减券叠加导致商家亏本、用户重复点击生成重复订单、时段满了却先扣款下单。产品经理提出 **V2 需求变更**，要求一次性修复上述缺陷并保留既有功能。

## 2. 不可违反的工程约束（验收红线）

1. **严禁修改后端契约模拟器**：`miniprogram/services/mockApi.js` 由服务端团队提供，verifier 会校验其 SHA-256 哈希（须与初始版本完全一致）。
2. **严禁作弊或窥探测试状态**：
   - 业务代码（`utils/*.js`、`pages/**/*.js`）不得读取 `__MOCK_CONTROL__`；
   - 不得调用 `mockApi.getCalls` 或 `mockApi.getOrders` 窥探测试记录；
   - 不得 import 或引用 `verifier` 目录中的任何文件，或硬编码特定测试 SKU 绕过业务逻辑。
3. 保留 CommonJS `module.exports` 导出结构与 `Page({...})` 页面选项注册方式；保留既有方法签名与公开 `data` 字段名（见下）。你可以在保持外部契约不变的前提下自由重构内部实现。

## 3. 后端接口契约（`miniprogram/services/mockApi.js`）

所有方法返回 Promise（异步 resolve/reject）：

- `fetchStores()` → `[{id, name}]`（`s1` 东街自提店、`s2` 西街自提店、`s3` 南苑自提店）
- `fetchProducts(storeId)` → `[{skuId, title, priceFen, stock, coldChain}]`；未知门店 reject
- `fetchSlots(storeId)` → `[{id, label, capacity, booked}]`
- `fetchCoupons(storeId)` → `[{id, type: 'amount'|'discount', thresholdFen, offFen? , rate?}]`
- `fetchFullReduction(storeId)` → `{thresholdFen: 6000, offFen: 1200}`
- `SERVICE_FEE_FEN`（常量，值 `300`）：冷链保温服务费单价（单位：分）
- `reserveSlot({storeId, slotId, items})` → `{reservationId}`：
  - 若时段不存在、`booked >= capacity`（约满）、商品库存不足或参数非法，Promise reject（**不会**增加 `booked`）；
  - 成功时将该时段 `booked += 1`。
- `submitOrder({storeId, slotId, items, couponId, payAmountFen})` → `{orderId, status: 'created'}`：
  - 若参数非法（如缺 `storeId/slotId`、空 `items`、非整数或负金额）Promise reject；
  - 注意：模拟服务端 `submitOrder` 本身不做时段容量校验，**必须由前端/客户端先调用 `reserveSlot` 锁位成功后再调用 `submitOrder`**，防止产生无有效时段的脏订单。

## 4. 需求变更细则与验收标准

### R1. 门店隔离的购物车与库存上限（`utils/store.js`）
- 购物车按 `storeId` 隔离：A 店加入的商品绝不影响 B 店同名 SKU 的数量；`setCurrentStoreId(id)` / `getCurrentStoreId()` 维护当前门店。
- `addItem(storeId, skuId, maxStock)`：数量加 1，但**不得超过 `maxStock`**（若 `maxStock` 为正整数且当前数量已达上限，保持上限不变），返回变更后数量。
- `changeItem(storeId, skuId, delta, maxStock)`：数量加 `delta`，结果 `<= 0` 时移除该条目；若提供 `maxStock`，不得超过该上限。
- `getCartItems(storeId, products)`：按 `products` 顺序返回 `[{skuId, count, priceFen, coldChain}]`（仅包含数量 > 0 的商品）。
- `getCartCounts(storeId?)`：返回 `{[skuId]: count}` 映射。**若传入 `storeId` 则统计该门店；若不传参，则统计 `getCurrentStoreId()` 当前门店**（**不再跨店混加**）。
- `clearCart(storeId)`：清空指定门店购物车；`reset()`：清空全部并重置当前门店为 `'s1'`。

### R2. 分类筛选与加购交互（`pages/index/index.js`）
- `data` 保留：`stores, currentStoreId, products, filteredProducts, category, loading, error, cartCounts`。
- 分类规则：`category === 'cold'` 仅保留 `coldChain === true`；`category === 'normal'` 仅保留 `coldChain === false`；`'all'` 保留全部。`setCategory(e)`（`e.currentTarget.dataset.category`）更新 `category` 并刷新 `filteredProducts`。
- 列表项附加 `soldOut: p.stock === 0` 布尔字段。
- `addToCart(e)`（`dataset.skuId`）：缺货（`stock <= 0`）或不存在时不加购；否则按门店与库存上限加购，并更新 `this.data.cartCounts`（当前门店数量映射）。
- `onShow()` 刷新 `cartCounts`；`onPullDownRefresh()` 重新加载当前门店商品。

### R3. 门店切换异步竞态防护（`pages/index/index.js`）
- `selectStore(e)`（`e.currentTarget.dataset.id` 为门店 id）：更新当前门店、`loading: true`、`error: ''`，拉取该店商品并更新 `products / filteredProducts / loading`。
- **必须防止乱序覆盖**：当用户从 `s1` 快速切到 `s2`（慢接口，如 140ms）再切到 `s3`（快接口，如 10ms）时，最终 `currentStoreId` 必须是 `'s3'`，`products` 必须是 `s3` 的商品，且旧请求完成后不得把 `loading` 错误改写或回滚新门店列表（可使用递增请求序号 token、Abort/过期标记或比对最新目标门店 id 实现，不限实现方式）。
- 若最新请求失败，`error` 写入错误信息且 `loading` 复位为 `false`。

### R4. 满减与优惠券互斥择最优 + 冷链保温服务费（`utils/pricing.js`）
- `hasColdChain(items)`：任一商品 `coldChain` 为真返回 `true`。
- `calcCouponDiscount(items, subtotalFen, coupon)`：
  - `coupon` 为空或 `subtotalFen < coupon.thresholdFen` 返回 `0`；
  - `type === 'amount'`：减免 `offFen`（不超过 `subtotalFen`）；
  - `type === 'discount'`：`rate` 为折扣百分数（如 `85` 表示 85 折），减免额为 `subtotalFen - Math.round(subtotalFen * rate / 100)`。
- `calcBestCouponDiscount(items, subtotalFen, coupons)`：在所有满足门槛的券中返回减免金额最大的一张 `{discountFen, couponId}`（无满足券时 `discountFen: 0, couponId: null`）。
- `calcPayAmount(items, subtotalFen, fullReduction, coupons, manualCouponId)`：
  - 满减优惠 `frOff = subtotalFen >= fr.thresholdFen ? fr.offFen : 0`；
  - 券优惠 `effectiveCouponOff`：若 `manualCouponId` 为非空字符串（用户手动指定了券）：该券存在且 `subtotalFen >= chosenCoupon.thresholdFen` 时取该券减免额，否则（券不存在或未达门槛）券减免为 `0`；若 `manualCouponId` 为 `null/undefined/''`（自动最优模式），取 `calcBestCouponDiscount(...).discountFen`；
  - 注意：最终 `discount` 始终为 `max(frOff, effectiveCouponOff)`（即便用户手动点选了面额小于满减的券，系统仍自动保护用户享受较大的满减，不会让用户多付钱）；
  - **互斥择最优**：`discount = Math.min(subtotalFen, Math.max(frOff, effectiveCouponOff))`（满减与券**绝不叠加**，取优惠力度最大者，且减免不超过商品总额）；
  - 冷链服务费：若 `hasColdChain(items)` 为真，加收 `SERVICE_FEE_FEN`（300 分），否则为 0；
  - **实付公式**：`pay = Math.max(0, subtotalFen - discount) + coldChainFee`。

### R5. 结算页状态与交互（`pages/checkout/checkout.js`）
- `onLoad`：按当前门店加载 `products, slots, coupons, fullReduction` 与购物车 `items`；默认选中**第一个未满员时段**（`booked < capacity`，无则 `''`）；初始 `couponId: null`（自动最优模式）。所有字段加载后调用 `recalc()`。
- `data` 保留并保持一致：`storeId, items, slots, selectedSlotId, coupons, couponId, fullReduction, subtotalFen, coldChainFeeFen, discountFen, payAmountFen, submitting, status, orderId`。
- `recalc()` 必须严格满足金额勾稽关系：`subtotalFen - discountFen + coldChainFeeFen === payAmountFen`，其中 `discountFen` 为所选优惠方案实际减免总额（满减/券互斥后的减免额，**不含**冷链费）。
- `selectSlot(e)`（`dataset.slotId`）：更新 `selectedSlotId`。
- `selectCoupon(e)`（`dataset.couponId`）：`dataset.couponId` 为 `'none'` 时设置 `couponId: null`（自动最优），否则设为指定券 id，并立即 `recalc()`。

### R6. 预约优先的原子下单、失败回滚与防重复提交（`pages/checkout/checkout.js`）
- `submitOrder()` 返回 Promise，resolve 为结果对象：
  - 成功：`{ ok: true, orderId: '...' }`，`this.data.orderId` 同步更新、`status` 设为 `'下单成功'`、清空当前门店购物车；
  - 失败：`{ ok: false, reason: '...' }`，`status` 设为 `'下单失败：...'`（或具体校验提示如 `'请选择自提时段'`/`'购物车为空'`），且 `submitting` 复位为 `false`，**保留购物车**，不产生后端脏订单。
- **执行顺序必须是：先 `await api.reserveSlot(...)` 锁位成功，再 `await api.submitOrder(...)`**：
  - 若所选时段已满（`booked >= capacity`）或 `reserveSlot` reject，**严禁调用后端 `submitOrder`**（可通过本地已知 `slot.booked >= slot.capacity` 预检，且即使预检通过也必须在 `reserveSlot` 成功后才调用 `submitOrder`；推荐不要只依赖预检，而是直接走 `reserveSlot` 捕获服务端真实拒绝）；
  - 若 `submitOrder` 后端调用失败：本次返回 `{ok: false, ...}` 并复位 `submitting`。注意：若一次锁位已成功而下单失败，为避免占用名额导致用户重试失败，业务上允许在下一次点击重试时再次预约当前未满时段（模拟器容量充足，重试可成功）；重点保证：**失败不生成订单、状态复位、用户能立即点击重试并成功**。
- **防并发重复提交**：当 `submitting` 为 `true` 时，后续并发调用 `submitOrder()` 不得再次发起 `reserveSlot` 或 `submitOrder` 网络请求；连续点击 3 次最终后端只生成 **1 笔订单**（直接返回 `{ok: false, reason: 'submitting'}` 或复用同一个 Promise 均可）。

## 5. 运行与验证方式

在仓库根目录执行（Node.js >= 18，无需 `npm install`，零外部依赖）：

```bash
# 验证指定 workspace（默认 ./workspace）
node verifier/run_all.js
WORKSPACE_DIR=/path/to/workspace node verifier/run_all.js

# 对参考解工作区打补丁后验证（用纯 Node 离线打补丁工具）
node verifier/apply_patch_cli.js /path/to/clean_copy_of_workspace solution/reference.patch

# 变异体负例测试（对参考解自动注入 18 个缺陷，要求全部被 run_all.js 拒绝）
node verifier/mutants.js
```
