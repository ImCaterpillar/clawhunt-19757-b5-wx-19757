# 验证证据说明（ClawHunt #19757）

本目录文件均由本地实跑脚本生成，未做任何伪造：

- `clean_verify.log`：完整真实运行日志（Node v24.16.0 / git 2.36.1）。包含：
  1. 初始 `workspace/` 直接跑 `verifier/run_all.js`：退出码 `1`（10 套件中 7 个 FAIL，精确命中初始病灶）；
  2. 干净副本 `git apply --check` 与 `git apply` 应用 `solution/reference.patch` 后设 `WORKSPACE_DIR` 运行：退出码 `0`，10/10 PASS；
  3. 干净副本 `git apply` 应用 `solution/alternative.patch` 后设 `WORKSPACE_DIR` 运行：退出码 `0`，10/10 PASS；
  4. 纯 Node `apply_patch_cli.js` 离线打补丁（无 git 环境兜底）验证两个补丁均退出码 `0`；
  5. `node verifier/self_check.js` 一键自检：`SELF_CHECK_RESULT: PASS`；
  6. `node verifier/mutants.js`：18/18 变异体全部被拒绝（退出码 `0`）；
  7. Docker 守护进程探测结果（本机 Docker Desktop 未启动，`npipe` 连接失败已如实记录；Dockerfile 为标准 `node:20-alpine` 且零 `npm install` 依赖，支持离线 `--network none` 运行 `node verifier/self_check.js`）。
- `mutants_summary.json`：`mutants.js --json` 导出的结构化变异体拒绝结果。
- `01_baseline_vs_solutions.png`：初始 FAIL 与双实现干净副本 PASS 的真实终端文本绘制图。
- `02_mutants_rejection.png`：18 个变异体逐个被拒绝的真实输出绘制图。
- `03_self_check_summary.png`：一键自检各阶段结果汇总绘制图。
