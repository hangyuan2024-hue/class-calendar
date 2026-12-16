#!/usr/bin/env bash
# 捞捞内置 DeepSeek：把你的 DeepSeek 密钥填到调度中心服务器上（只有用邀请码加入了的电脑能经调度中心用它）
#   sudo bash /opt/laolao/grid/server/llm-key.sh          填 / 换密钥（屏幕上不显示），填好自动试一下通不通
#   sudo bash /opt/laolao/grid/server/llm-key.sh --off    停用（删掉密钥）
#   sudo bash /opt/laolao/grid/server/llm-key.sh --vision 填智谱的 Key：大家看 Blender 快照、照片用免费的 GLM-4.6V-Flash（在 open.bigmodel.cn 申请）
#   sudo bash /opt/laolao/grid/server/llm-key.sh --gui-ali 填阿里百炼的 Key：实时模式「直驱」用 GUI-Plus 操作电脑（在 bailian.console.aliyun.com 申请，北京地域）
#   sudo bash /opt/laolao/grid/server/llm-key.sh --gui-ark 填火山方舟的 Key：实时模式「直驱」用豆包 UI-TARS 操作电脑（在 console.volcengine.com/ark 申请，要先开通 doubao-1.5-ui-tars）
#   每人每天的上限（可选）：在 /etc/laolao-grid.env 里加 LAOLAO_LLM_DAILY_REQ=3000、LAOLAO_LLM_DAILY_TOKENS=4000000
# 密钥写进 /etc/laolao-grid.env（只有 root 能看），不进代码、不进 GitHub。不要截图、不要发给任何人。
set -euo pipefail
if [ "$(id -u)" != 0 ]; then echo "要用 sudo 运行"; exit 1; fi
ENVF=/etc/laolao-grid.env
touch "$ENVF"; chmod 600 "$ENVF"
if [ "${1:-}" = "--off" ]; then
  sed -i '/^LAOLAO_DEEPSEEK_KEY=/d' "$ENVF"
  systemctl restart laolao-grid
  echo "好了：捞捞内置 DeepSeek 停用了（大家的捞小智会提示换本机模型或者填自己的 Key）"
  exit 0
fi
if [ "${1:-}" = "--gui-ali" ] || [ "${1:-}" = "--gui-ark" ]; then
  if [ "$1" = "--gui-ali" ]; then VAR=LAOLAO_DASHSCOPE_KEY; NAME="阿里百炼"; TURL="https://dashscope.aliyuncs.com/compatible-mode/v1/models"; else VAR=LAOLAO_ARK_KEY; NAME="火山方舟"; TURL="https://ark.cn-beijing.volces.com/api/v3/models"; fi
  read -r -s -p "贴上${NAME}的 API Key（屏幕上不显示）：" GK; echo
  GK="$(echo -n "$GK" | tr -d '[:space:]')"
  if ! [[ "$GK" =~ ^[A-Za-z0-9._-]{16,200}$ ]]; then echo "看着不像 Key，没改"; exit 1; fi
  CODE=$(curl -sS -o /dev/null -w '%{http_code}' --max-time 30 "$TURL" -H "Authorization: Bearer $GK" || echo 000)
  if [ "$CODE" = "401" ]; then echo "${NAME}说这个 Key 不对（401），没改"; unset GK; exit 1; fi
  sed -i "/^${VAR}=/d" "$ENVF"
  echo "${VAR}=$GK" >> "$ENVF"
  unset GK
  systemctl restart laolao-grid
  echo "好了：${NAME}的 Key 存上了（试了一下：$CODE）。实时模式的「直驱」会优先用它操作电脑"
  echo "顺序可以在 /etc/laolao-grid.env 里改：LAOLAO_GUI_MODELS=qwen3.7-plus,gui-plus,doubao-1-5-ui-tars-250428,glm-4.6v"
  exit 0
fi
if [ "${1:-}" = "--vision" ]; then
  read -r -s -p "贴上智谱的 API Key（屏幕上不显示）：" ZK; echo
  ZK="$(echo -n "$ZK" | tr -d '[:space:]')"
  if ! [[ "$ZK" =~ ^[A-Za-z0-9._-]{16,200}$ ]]; then echo "看着不像 Key，没改"; exit 1; fi
  sed -i '/^LAOLAO_ZHIPU_KEY=/d' "$ENVF"
  echo "LAOLAO_ZHIPU_KEY=$ZK" >> "$ENVF"
  unset ZK
  systemctl restart laolao-grid
  echo "好了：捞捞内置的看图模型（GLM-4.6V-Flash）开通了，捞小智看 Blender 快照会自动用它"
  exit 0
fi
read -r -s -p "贴上 DeepSeek 的 API Key（sk- 开头，屏幕上不显示）：" KEY; echo
KEY="$(echo -n "$KEY" | tr -d '[:space:]')"
if ! [[ "$KEY" =~ ^[A-Za-z0-9_-]{16,200}$ ]]; then echo "看着不像 Key（应该是 sk- 开头的一串字母数字），没改"; exit 1; fi
echo "试一下这个 Key 能不能用…"
CODE=$(curl -sS -o /tmp/llm-key-test.json -w '%{http_code}' --max-time 30 https://api.deepseek.com/models -H "Authorization: Bearer $KEY" || echo 000)
rm -f /tmp/llm-key-test.json
if [ "$CODE" = "401" ]; then echo "DeepSeek 说这个 Key 不对（401），没改"; exit 1; fi
if [ "$CODE" != "200" ]; then echo "连 DeepSeek 没成功（$CODE），先照样存上，过会儿在捞小智里试"; fi
sed -i '/^LAOLAO_DEEPSEEK_KEY=/d' "$ENVF"
echo "LAOLAO_DEEPSEEK_KEY=$KEY" >> "$ENVF"
unset KEY
systemctl restart laolao-grid
# HTTPS 域名也转发 /api/llm/（有的网络连不上 IP:8787 这个端口；走 HTTPS 口令也加密）
CF=/etc/caddy/laolao-dl.caddy
if [ -f "$CF" ] && ! grep -q "/api/llm/" "$CF"; then
  bash "$(dirname "$0")/dl-https.sh" </dev/null >/dev/null 2>&1 && echo "HTTPS 域名也能用捞捞内置 DeepSeek 了" || echo "!! HTTPS 域名没配上转发：再跑一次 sudo bash $(dirname "$0")/dl-https.sh 看看报什么"
fi
echo "好了：捞捞内置 DeepSeek 开通了。加入了捞捞的电脑在「设置 → 大脑」里选「捞捞内置 DeepSeek」就能用（新加入的电脑默认就用它）。"
echo "用量在控制中心看（/api/admin/llm），也存在 /var/lib/laolao-grid/llm-usage.json"
