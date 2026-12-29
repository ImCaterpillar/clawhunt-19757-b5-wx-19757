FROM node:20-alpine

WORKDIR /app
COPY . /app

# 默认对未修复初始工程判分（预期 FAIL，退出码非 0）；
# 一键离线全套验收（初始 FAIL + ref PASS + alt PASS + 18 变异体全拒）请运行：
#   docker run --rm --network none <image> node verifier/self_check.js
CMD ["node", "verifier/run_all.js"]
