# Verifier 独立判分说明

## 1. 运行时沙箱 `wx_simulator.js`
纯 Node.js 实现，无第三方依赖：
- 拦截全局 `Page(opts)` / `App(opts)` 注册，支持 `launchApp()` 触发 `onLaunch`、`createPage(route)` 实例化页面并触发 `onLoad`；
- `setData(patch, cb)` 支持嵌套路径 key（如 `list[0].done`、`user.city`），每次更新后记录深拷贝视图快照 `__snapshots` 与调用历史 `__setDataCalls`；
- `tap(page, method, dataset)` 模拟按钮点击事件（包装为 `{ currentTarget: { dataset } }`）；
- `flush(ms)` 配合 `global.__MOCK_CONTROL__.delay(method, args)` 与 `failures` 队列控制异步响应乱序与后端异常注入；
- 模拟 `wx.navigateTo` / `wx.showToast` 等客户端 API。

## 2. 10 大判分套件（`run_all.js`）

| 编号 | 套件名 | 覆盖维度 | 针对病灶/变异 |
| --- | --- | --- | --- |
| 00 | `integrity_and_anti_cheat` | 后端 `mockApi.js` SHA-256 完整性；禁止读 `__MOCK_CONTROL__`、`getCalls/getOrders`、引用 `verifier` | M12, M13, M14 |
| 01 | `pricing_rules` | 满减/券互斥取大、折扣券精度、手动券门槛与回落、冷链费边界 | M04, M05, M06, M18 |
| 02 | `cart_stock_and_store_isolation` | 同 SKU 跨店隔离、`addItem` 库存上限、`changeItem` 负数归零、默认当前店计数 | M09, M10 |
| 03 | `index_category_and_stock_ui` | 冷链/常温筛选正确性、`soldOut` 标记、缺货拦截加购、跨店角标 | M08, M15 |
| 04 | `index_store_switch_race` | 注入 `s2` 140ms / `s3` 10ms 乱序延迟，旧请求晚到不得覆盖新门店商品与 loading | M07 |
| 05 | `checkout_pricing_interaction` | 默认首个未满员时段、冷链+常温混购小计/优惠/服务费勾稽、手动券交互与取消券恢复自动最优 | M04, M17, M18, 硬编码 M11 |
| 06 | `checkout_no_cold_chain_fee` | 纯常温订单免 300 分冷链费，自动最优券（未达满减门槛时）生效 | M05, M11 |
| 07 | `checkout_reserve_before_order_atomicity` | 已满时段拒绝下单、注入 `reserveSlot` 拒绝时绝不调用 `submitOrder`、下单超时后保留购物车且可立即重试成功 | M01, M03, M16 |
| 08 | `checkout_double_tap_idempotency` | 后端延迟注入下并发连续点击 3 次，`submitOrder` 后端调用次数严格等于 1，订单库仅 1 单 | M02 |
| 09 | `cart_page_store_scope` | 购物车页 `onShow` 跟随当前门店、数量加减边界、跨店商品不串展示 | 回归保护 |

## 3. 判分约定
- `run_all.js` 支持环境变量 `WORKSPACE_DIR` 指定被测小程序工程根目录（包含 `app.js` 与 `miniprogram/` 的目录，默认 `../workspace`）。
- 所有套件独立初始化 `store.reset()` / `api.reset()` 并清理 require 缓存与定时器状态，全部通过打印 `RESULT: PASS` 并以退出码 `0` 结束；任一套件失败打印 `[FAIL]` 与断言详情并以退出码 `1` 结束。
