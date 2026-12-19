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
echo "1/5 语音组件"
if [ -f "$DATA/sherpa/node_modules/sherpa-onnx-node/package.json" ]; then echo "    已经装好了"; else
  mkdir -p "$DATA/sherpa"; for REG in https://registry.npmjs.org https://registry.npmmirror.com; do PATH="$NP" "$NPM" install --prefix "$DATA/sherpa" --no-audit --no-fund --registry "$REG" sherpa-onnx-node@2.0.2 >/dev/null 2>&1 && break; done; chown -R lgrid:lgrid "$DATA/sherpa"
  [ -f "$DATA/sherpa/node_modules/sherpa-onnx-node/package.json" ] && echo "    装好了" || echo "    !! 没装上：录音先只能听，不能转文字"
fi
echo "2/5 听写模型（听两遍：快的 75 M，准的 350 M，省内存的 60 M；第一次要下一会儿）"
command -v bzip2 >/dev/null || (apt-get install -y -q bzip2 >/dev/null 2>&1 || dnf install -y -q bzip2 >/dev/null 2>&1 || true)
model(){   # 放哪 包名 叫什么
  if [ -f "$DATA/$1/model.int8.onnx" ] && [ -f "$DATA/$1/tokens.txt" ]; then echo "    $3：已经下好了"; return 0; fi
  local U="https://github.com/k2-fsa/sherpa-onnx/releases/download/asr-models/$2.tar.bz2" T X; T="$(mktemp -d -p "$DATA")"
  for X in "$U" "https://gh-proxy.com/$U" "https://ghfast.top/$U"; do curl -fL --connect-timeout 15 --max-time 1500 -sS "$X" -o "$T/a.tar.bz2" && tar -xjf "$T/a.tar.bz2" -C "$T" 2>/dev/null && [ -f "$T/$2/model.int8.onnx" ] && [ -f "$T/$2/tokens.txt" ] && break; done
  if [ -f "$T/$2/model.int8.onnx" ] && [ -f "$T/$2/tokens.txt" ]; then mkdir -p "$DATA/$1"; cp "$T/$2/tokens.txt" "$DATA/$1/"; mv "$T/$2/model.int8.onnx" "$DATA/$1/"; chown -R lgrid:lgrid "$DATA/$1"; echo "    $3：好了"; else echo "    !! $3：没下下来，过一会儿再跑一次这个脚本"; fi; rm -rf "$T"
}
model asr sherpa-onnx-paraformer-zh-small-2024-03-09 "第一遍（快）"
if [ "$(awk '/^MemTotal/{print int($2/1024)}' /proc/meminfo)" -ge 1500 ] && { [ -d "$DATA/asr-big" ] || [ "$(df -m --output=avail "$DATA" | tail -1)" -ge 2500 ]; }; then model asr-big sherpa-onnx-zipformer-ctc-zh-int8-2025-07-03 "第二遍（准）"; else echo "    第二遍（准）：内存或硬盘不够，只用省内存的"; fi
model asr-two sherpa-onnx-zipformer-ctc-small-zh-int8-2025-07-16 "第二遍（省内存，忙的时候用）"
echo "3/5 处理录音的程序"
command -v ffmpeg >/dev/null || (apt-get update -y -q && apt-get install -y -q --no-install-recommends ffmpeg) >/dev/null 2>&1 || dnf install -y -q ffmpeg >/dev/null 2>&1 || true
command -v ffmpeg >/dev/null && echo "    好了" || echo "    !! 没装上：不能传录音，课件和题不受影响"
echo "4/5 照片认字（约 31 M）"
OD="$DATA/ocr"; HD=090f04abcd9d9a7498bc4ebf677e4cb9bdce1fe4197ddb7e529f1ef44e1ff94f; HR=6f327246b50388f3c176ae304bd95767ea6dc0c9ae92153ef8cbe210b3c14884
same(){ [ -f "$1" ] && [ "$(sha256sum "$1" | cut -d' ' -f1)" = "$2" ]; }
ocrok(){ same "$1/det.onnx" $HD && same "$1/rec.onnx" $HR; }
if ocrok "$OD"; then echo "    已经下好了"; else
  T="$(mktemp -d)"; B=https://www.modelscope.cn/models/RapidAI/RapidOCR/resolve/v3.10.0/onnx/PP-OCRv6
  for K in det rec; do curl -fL --connect-timeout 15 --max-time 600 -sS "$B/$K/PP-OCRv6_${K}_small.onnx" -o "$T/$K.onnx" 2>/dev/null || true; done
  if ! ocrok "$T"; then   # 换一条路：同一份模型也在 PyPI 的 rapidocr 包里
    W="$(curl -fsS --connect-timeout 15 --max-time 60 https://pypi.org/pypi/rapidocr/3.10.1/json 2>/dev/null | grep -o 'https://files[^"]*\.whl' | head -1 || true)"
    [ -n "$W" ] && for X in "$W" "${W/files.pythonhosted.org/mirrors.aliyun.com\/pypi}"; do
      curl -fL --connect-timeout 15 --max-time 600 -sS "$X" -o "$T/a.whl" 2>/dev/null && python3 -I -c 'import sys,zipfile
z=zipfile.ZipFile(sys.argv[1])
for k in ("det","rec"): open(sys.argv[2]+"/"+k+".onnx","wb").write(z.read("rapidocr/models/PP-OCRv6_"+k+"_small.onnx"))' "$T/a.whl" "$T" 2>/dev/null && ocrok "$T" && break; done
  fi
  if ocrok "$T"; then mkdir -p "$OD"; cp "$T/det.onnx" "$T/rec.onnx" "$OD/"; chown -R lgrid:lgrid "$OD"; echo "    好了"; else echo "    !! 没下下来：照片和扫描件先认不了字，过一会儿再跑一次这个脚本"; fi; rm -rf "$T"
fi
if [ ! -f "$DATA/ort/.ok" ]; then   # 和朗读用的是同一个组件，voice-setup.sh 装过就不用再装
  rm -rf "$DATA/ort"; mkdir -p "$DATA/ort"
  for REG in https://registry.npmjs.org https://registry.npmmirror.com; do
    PATH="$NP" "$NPM" install --prefix "$DATA/ort" --no-audit --no-fund --ignore-scripts --registry "$REG" onnxruntime-node@1.31.1 >/dev/null 2>&1 || continue
    find "$DATA/ort/node_modules/onnxruntime-node/bin" -mindepth 2 -maxdepth 2 -type d ! -name linux -exec rm -rf {} +
    if "$NODE" -e "require('$DATA/ort/node_modules/onnxruntime-node')" 2>/dev/null; then touch "$DATA/ort/.ok"; break; fi
  done
  if [ -f "$DATA/ort/.ok" ]; then chown -R lgrid:lgrid "$DATA/ort"; echo "    认字组件装好了"; else rm -rf "$DATA/ort"; echo "    !! 认字组件没装上：照片和扫描件先认不了字"; fi
fi
echo "5/5 打开"
grep -q "^GRID_COURSE=1" "$ENVF" || { sed -i '/^GRID_COURSE=/d' "$ENVF"; printf '\n# 我的课\nGRID_COURSE=1\n' >> "$ENVF"; }
systemctl restart laolao-grid; R=""; for _ in $(seq 1 20); do R="$(curl -fsS --max-time 3 "http://127.0.0.1:$PORT/dl/course/api/health" 2>/dev/null || true)"; [ -n "$R" ] && break; sleep 1; done
echo
if [ -z "$R" ]; then echo "!! 没起来。先跑 update.sh 更新到最新，再跑这个脚本；还不行就把这几行截图给我："; journalctl -u laolao-grid -n 8 --no-pager | cut -c1-200; exit 1; fi
echo "开通了：https://www.laolaokechengbiao.cn/course/"
echo "$R" | grep -q '"asr":true' && echo "  录音转文字：好的$(echo "$R" | grep -q '"ears":[12]' && echo '，听两遍；以前的录音会自动重新听一遍' || echo '，但只能听一遍，不太准（看上面第 2 步）')" || echo "  录音转文字：还不能用（看上面哪一步没成）"
echo "$R" | grep -q '"ocr":true' && echo "  照片和扫描件认字：好的" || echo "  照片和扫描件认字：还不能用（看上面第 4 步）"
echo "$R" | grep -q '"voice":true' && echo "  用老师的声音讲课：好的" || echo "  用老师的声音讲课：还不能用（先跑 voice-setup.sh，再在声音工坊发布声音）"
echo "$R" | grep -q '"ai":true' && echo "  AI 整理和答疑：好的" || echo "  AI 整理和答疑：没有（用 sudo bash llm-key.sh 填 DeepSeek 密钥；没有它也能用，只是整理得粗一些）"
W="$(curl -s -o /dev/null -w '%{http_code}' --max-time 15 "$(sed -n 's/^GRID_PUBLIC_URL=//p' "$ENVF" | tail -1 | grep . || echo https://dl.laolaokechengbiao.cn)/dl/course/api/health" || true)"; [ "$W" = 200 ] && echo "  手机能连上：好的" || echo "  !! 外面连不上（$W）：跑一次 sudo bash /opt/laolao/grid/server/dl-https.sh"
free -m | awk '/^Mem/{printf "  内存 %s M，还剩 %s M\n",$2,$7}'; df -h "$DATA" | awk 'NR==2{print "  硬盘还剩 "$4}'
