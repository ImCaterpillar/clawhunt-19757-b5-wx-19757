# 邻里鲜自提小程序 · V2「时段锁位 + 优惠互斥」需求变更（B5 工程评测题包）

本仓库是一道完整的 **微信小程序需求变更** 工程评测题（ClawHunt #19757 交付件），100% 原创构建、零外部 npm 依赖，可在本地 Node.js（>=18）或 `node:20-alpine` Docker 容器（`--network none` 完全离线）中复现验证。

## 一、选题与业务场景（真实开发中的多轮需求变更）

社区团购小程序「邻里鲜自提」促销期间出现严重线上事故：门店切换商品串店、加购超库存、满减券叠加亏本、连续点击生成重复订单、自提时段约满却先扣款生成无预约脏订单。产品经理发起 **V2 需求变更**：

- **门店隔离与库存上限**：购物车按门店隔离，加购不超过门店库存，缺货不可加购。
- **分类与竞态治理**：冷链/常温分类筛选修正；快速切换门店（旧接口 140ms、新接口 10ms）时旧响应不得覆盖新门店商品。
- **优惠互斥择最优 + 冷链服务费**：满减（满 6000 减 1200）与优惠券（满减券/折扣券）**互斥取最大优惠，绝不叠加**；含冷链商品订单加收 300 分（3 元）保温服务费，常温订单免收；`subtotal - discount + coldChainFee === pay` 严格勾稽。
- **预约优先的原子下单与幂等防重**：必须先 `reserveSlot` 锁位成功再 `submitOrder`，锁位失败严禁下单；失败后 `submitting` 复位、保留购物车、允许用户重试成功；连续点击 3 次后端只生成 1 笔订单。
- **合规与防作弊红线**：后端契约模拟器 `miniprogram/services/mockApi.js` 锁定 SHA-256 不可篡改；业务代码不得窥探 `__MOCK_CONTROL__`、`getCalls/getOrders` 或引用 `verifier`。

完整需求契约见 [TASK.md](TASK.md)。

## 二、目录结构

```
TASK.md                        # 任务说明、接口契约、需求变更细则 R1~R6、验收红线
workspace/                     # 初始带病灶的小程序工程（8 个业务模块/页面/配置）
solution/
  reference.patch              # 参考解（git unified diff，a/workspace/... b/workspace/...）
  alternative.patch            # 第二正确实现（Map 扁平键隔离 + 复用在途 Promise 锁等不同实现）
verifier/
  wx_simulator.js              # 纯 Node 零依赖小程序沙箱（Page/App、setData 路径更新、快照、tap 交互）
  run_all.js                   # 独立判分器（10 大测试套件，支持 WORKSPACE_DIR 环境变量）
  mutants.js                   # 变异测试（18 个残缺/作弊变异体，全部拒绝才退出 0）
  patch_utils.js               # 纯 Node unified diff 应用器（容器内无 git 也可离线打补丁）
  apply_patch_cli.js           # 命令行打补丁工具
  self_check.js                # 一键自检（初始 FAIL -> ref PASS -> alt PASS -> mutants 全拒）
  README.md                    # 判分设计与测试覆盖说明
Dockerfile                     # 基于 node:20-alpine，支持 --network none 离线运行
evidence/                      # 本地真实运行日志 clean_verify.log 与测试结果证据图 PNG
LICENSE                        # MIT 许可证 + AI 训练与评测授权及原创声明
```

## 三、快速运行（本机零依赖）

环境要求：Node.js >= 18（本地实测 Node v24.16.0，脚本未使用任何外部包；Docker 镜像为 node:20-alpine）。

### 1. 初始工程判分（预期失败，退出码 1）

```bash
node verifier/run_all.js
# 或显式指定被测目录：
WORKSPACE_DIR=./workspace node verifier/run_all.js
```

### 2. 参考解 / 第二实现验证（干净副本打补丁，退出码 0）

Linux / macOS（Git Bash / WSL 同样适用）：
```bash
# 使用标准 git apply（补丁为相对仓库根目录的 a/workspace/... 标准格式）
rm -rf /tmp/ws_ref /tmp/ws_alt
mkdir -p /tmp/ws_ref /tmp/ws_alt
cp -r workspace /tmp/ws_ref/workspace
cp -r workspace /tmp/ws_alt/workspace
(cd /tmp/ws_ref && git apply <repo>/solution/reference.patch)
(cd /tmp/ws_alt && git apply <repo>/solution/alternative.patch)
WORKSPACE_DIR=/tmp/ws_ref/workspace node verifier/run_all.js   # -> 10/10 PASS, exit 0
WORKSPACE_DIR=/tmp/ws_alt/workspace node verifier/run_all.js   # -> 10/10 PASS, exit 0
```

不依赖 git 的纯 Node 方式（推荐在 Alpine 容器内使用）：
```bash
# 复制 workspace 到 /tmp/ws 后：
cp -r workspace /tmp/ws
node verifier/apply_patch_cli.js /tmp/ws solution/reference.patch
WORKSPACE_DIR=/tmp/ws node verifier/run_all.js
```

### 3. 一键全流程自检与变异测试

```bash
node verifier/self_check.js     # 依次验证：初始 FAIL、ref PASS、alt PASS、18/18 变异体被拒绝
node verifier/mutants.js        # 单独运行 18 个变异体负例测试
```

## 四、Docker 离线运行（`--network none`）

```bash
docker build -t clawhunt-19757-b5 .

# 一键完整自检（在 node:20-alpine 无 git 环境下纯 Node 打补丁验证 ref/alt/mutants）
docker run --rm --network none clawhunt-19757-b5 node verifier/self_check.js

# 也可把外部解题 workspace 挂载进去判分：
# docker run --rm --network none -v /abs/path/to/candidate_workspace:/candidate clawhunt-19757-b5 node verifier/run_all.js
# （注：run_all.js 默认读 ../workspace；可通过 -e WORKSPACE_DIR=/candidate 指向挂载目录）
```

## 五、验收标准逐条对应

| 验收标准 | 对应交付与证据 |
| --- | --- |
| 1. 完整「微信小程序·需求变更」题：任务说明、初始 workspace、参考解、verifier 齐全 | `TASK.md`（含需求变更背景与 R1~R6 变更契约）、`workspace/`（含 5 类跨模块真实病灶）、`solution/reference.patch` + `alternative.patch`、`verifier/`（`wx_simulator.js` + `run_all.js`） |
| 2. 环境独立启动并稳定复现 | 零 npm 依赖纯 Node 沙箱；`Dockerfile` 基于 `node:20-alpine`；支持 `docker run --network none ... node verifier/self_check.js` 离线复现；`evidence/clean_verify.log` 记录本地与干净副本实测全过程 |
| 3. verifier 独立设计复核，覆盖功能与回归、正确性、性能/交互 | `verifier/README.md` 与 `run_all.js`：10 个套件覆盖纯函数计价、跨店库存、分类/缺货 UI 交互、异步乱序竞态（性能时序注入）、时段锁位原子性、失败回滚与重试、并发防重（连击 3 次）、跨店购物车页联动；`evidence/` 含证据图 |
| 4. 不完整实现与规避测试不通过；不同正确实现均通过 | `reference.patch` 与 `alternative.patch` 均经干净副本 `git apply` 后 10/10 满分通过（退出码 0）；`mutants.js` 18 个变异体（含硬编码金额、篡改后端 mock、窥探 `__MOCK_CONTROL__`/`getOrders` 等规避手段）全部被拒绝（18/18，退出码 1） |
| 5. 来源与授权说明 | `LICENSE`（MIT + 明确 AI 模型训练/微调/评测/改写授权条款）及以下来源声明 |

## 六、来源与授权说明

- **来源**：全部业务代码、模拟接口数据集、题面规则、参考解与测试代码均为本单 100% 原创设计与编写，非抄袭或搬运第三方项目。
- **数据合规**：门店名（东街/西街/南苑自提店）、商品名称、价格、订单号均为虚构合成数据；不含任何真实生产数据、有效凭证、个人隐私或第三方受限内容。
- **许可证**：MIT License（见 [LICENSE](LICENSE)），并明确附加 **AI 模型训练、微调、强化学习、评测基准及改写加工授权**。
