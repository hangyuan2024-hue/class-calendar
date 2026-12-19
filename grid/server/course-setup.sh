#!/usr/bin/env bash
# 开通「我的课」：资料丢进来，AI 整理成知识点、练习和每天的安排（网页 www.laolaokechengbiao.cn/course/）
#   sudo bash /opt/laolao/grid/server/course-setup.sh            开通 / 检查一遍（可以重复跑，资料不会丢）
#   sudo bash /opt/laolao/grid/server/course-setup.sh --status   看看有多少课、占多少硬盘、有没有在排队
#   sudo bash /opt/laolao/grid/server/course-setup.sh --off      关掉（资料还在，再开就回来）
set -euo pipefail
if [ "$(id -u)" != 0 ]; then echo "要用 sudo 运行"; exit 1; fi
DATA=/var/lib/laolao-grid; ENVF=/etc/laolao-grid.env; PORT="${PORT:-8787}"
NODE="$(command -v node || echo /usr/local/bin/node)"; NPM="$(command -v npm || true)"; [ -n "$NPM" ] || NPM="$(dirname "$(readlink -f "$NODE")")/npm"; NP="$(dirname "$(readlink -f "$NODE")"):$PATH"
touch "$ENVF"; chmod 600 "$ENVF"
if [ "${1:-}" = "--off" ]; then sed -i '/^GRID_COURSE=/d' "$ENVF"; systemctl restart laolao-grid; echo "好了：「我的课」关掉了，资料还在"; exit 0; fi
if [ "${1:-}" = "--status" ]; then
  [ -f "$DATA/course/course.db" ] || { echo "还没有数据"; exit 0; }
  NODE_NO_WARNINGS=1 "$NODE" -e 'const {DatabaseSync:D}=require("node:sqlite");const d=new D(process.argv[1],{readOnly:true}),n=(q)=>d.prepare(q).get().n;console.log("课 "+n("select count(*) n from courses")+" 门，成员 "+n("select count(distinct user) n from members")+" 人，资料 "+n("select count(*) n from files")+" 份，题 "+n("select count(*) n from questions")+" 道");const t=new Date(Date.now()-7*864e5).toISOString().slice(0,10);console.log("最近 7 天来过 "+d.prepare("select count(distinct user) n from days where day>=?").get(t).n+" 人");console.log("还在排队 "+n("select count(*) n from jobs")+" 件，没整理成 "+n("select count(*) n from files where state=char(101,114,114,111,114)")+" 份")' "$DATA/course/course.db" || echo "!! 没读出来，再跑一次试试"
  du -sh "$DATA/course" 2>/dev/null | awk '{print "占硬盘 "$1}'; df -h "$DATA" | awk 'NR==2{print "硬盘还剩 "$4}'; exit 0
fi
echo "1/4 语音组件"
if [ -f "$DATA/sherpa/node_modules/sherpa-onnx-node/package.json" ]; then echo "    已经装好了"; else
  mkdir -p "$DATA/sherpa"; for REG in https://registry.npmjs.org https://registry.npmmirror.com; do PATH="$NP" "$NPM" install --prefix "$DATA/sherpa" --no-audit --no-fund --registry "$REG" sherpa-onnx-node@2.0.2 >/dev/null 2>&1 && break; done; chown -R lgrid:lgrid "$DATA/sherpa"
  [ -f "$DATA/sherpa/node_modules/sherpa-onnx-node/package.json" ] && echo "    装好了" || echo "    !! 没装上：录音先只能听，不能转文字"
fi
echo "2/4 听写模型（约 75 M）"
if [ -f "$DATA/asr/model.int8.onnx" ] && [ -f "$DATA/asr/tokens.txt" ]; then echo "    已经下好了"; else
  N=sherpa-onnx-paraformer-zh-small-2024-03-09; U="https://github.com/k2-fsa/sherpa-onnx/releases/download/asr-models/$N.tar.bz2"; T="$(mktemp -d)"
  command -v bzip2 >/dev/null || (apt-get install -y -q bzip2 >/dev/null 2>&1 || dnf install -y -q bzip2 >/dev/null 2>&1 || true)
  for X in "$U" "https://gh-proxy.com/$U" "https://ghfast.top/$U"; do curl -fL --connect-timeout 15 --max-time 900 -sS "$X" -o "$T/a.tar.bz2" && tar -xjf "$T/a.tar.bz2" -C "$T" 2>/dev/null && [ -f "$T/$N/model.int8.onnx" ] && break; done
  if [ -f "$T/$N/model.int8.onnx" ]; then mkdir -p "$DATA/asr"; cp "$T/$N/model.int8.onnx" "$T/$N/tokens.txt" "$DATA/asr/"; chown -R lgrid:lgrid "$DATA/asr"; echo "    好了"; else echo "    !! 没下下来：录音先只能听，过一会儿再跑一次这个脚本"; fi; rm -rf "$T"
fi
echo "3/4 处理录音的程序"
command -v ffmpeg >/dev/null || (apt-get update -y -q && apt-get install -y -q --no-install-recommends ffmpeg) >/dev/null 2>&1 || dnf install -y -q ffmpeg >/dev/null 2>&1 || true
command -v ffmpeg >/dev/null && echo "    好了" || echo "    !! 没装上：不能传录音，课件和题不受影响"
echo "4/4 打开"
grep -q "^GRID_COURSE=1" "$ENVF" || { sed -i '/^GRID_COURSE=/d' "$ENVF"; printf '\n# 我的课\nGRID_COURSE=1\n' >> "$ENVF"; }
systemctl restart laolao-grid; R=""; for _ in $(seq 1 20); do R="$(curl -fsS --max-time 3 "http://127.0.0.1:$PORT/dl/course/api/health" 2>/dev/null || true)"; [ -n "$R" ] && break; sleep 1; done
echo
if [ -z "$R" ]; then echo "!! 没起来。先跑 update.sh 更新到最新，再跑这个脚本；还不行就把这几行截图给我："; journalctl -u laolao-grid -n 8 --no-pager | cut -c1-200; exit 1; fi
echo "开通了：https://www.laolaokechengbiao.cn/course/"
echo "$R" | grep -q '"asr":true' && echo "  录音转文字：好的" || echo "  录音转文字：还不能用（看上面哪一步没成）"
echo "$R" | grep -q '"ai":true' && echo "  AI 整理和答疑：好的" || echo "  AI 整理和答疑：没有（用 sudo bash llm-key.sh 填 DeepSeek 密钥；没有它也能用，只是整理得粗一些）"
W="$(curl -s -o /dev/null -w '%{http_code}' --max-time 15 "$(sed -n 's/^GRID_PUBLIC_URL=//p' "$ENVF" | tail -1 | grep . || echo https://dl.laolaokechengbiao.cn)/dl/course/api/health" || true)"; [ "$W" = 200 ] && echo "  手机能连上：好的" || echo "  !! 外面连不上（$W）：跑一次 sudo bash /opt/laolao/grid/server/dl-https.sh"
free -m | awk '/^Mem/{printf "  内存 %s M，还剩 %s M\n",$2,$7}'; df -h "$DATA" | awk 'NR==2{print "  硬盘还剩 "$4}'
