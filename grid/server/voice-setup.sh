#!/usr/bin/env bash
# 开通「在服务器上朗读」：手机、平板、任何电脑打开网页就能用演说人（赵老师…）的声音念文字，不用装东西
#   sudo bash /opt/laolao/grid/server/voice-setup.sh              开通 / 检查一遍（可以重复跑）
#   sudo bash /opt/laolao/grid/server/voice-setup.sh --new-code   换一个新口令（旧的马上失效）
#   sudo bash /opt/laolao/grid/server/voice-setup.sh --off        关掉
# 口令写进 /etc/laolao-grid.env（只有 root 能看）。只发给要用的人：拿到它的人能用赵老师的声音念任何话。
set -euo pipefail
if [ "$(id -u)" != 0 ]; then echo "要用 sudo 运行"; exit 1; fi
DATA=/var/lib/laolao-grid; ENVF=/etc/laolao-grid.env; PORT="${PORT:-8787}"
NODE="$(command -v node || echo /usr/local/bin/node)"
NPM="$(command -v npm || true)"; [ -n "$NPM" ] || NPM="$(dirname "$(readlink -f "$NODE")")/npm"
touch "$ENVF"; chmod 600 "$ENVF"
if [ "${1:-}" = "--off" ]; then sed -i '/^GRID_VOICE_CODE=/d' "$ENVF"; systemctl restart laolao-grid; echo "好了：服务器朗读关掉了"; exit 0; fi

echo "1/3 念句子的组件"
if [ -f "$DATA/sherpa/node_modules/sherpa-onnx-node/package.json" ]; then echo "    已经装好了"; else
  [ -e "$NPM" ] || { echo "!! 找不到 npm：先跑一次 deploy.sh"; exit 1; }
  mkdir -p "$DATA/sherpa"
  PATH="$(dirname "$(readlink -f "$NODE")"):$PATH" "$NPM" install --prefix "$DATA/sherpa" --no-audit --no-fund sherpa-onnx-node@2.0.2 \
    || PATH="$(dirname "$(readlink -f "$NODE")"):$PATH" "$NPM" install --prefix "$DATA/sherpa" --no-audit --no-fund --registry https://registry.npmmirror.com sherpa-onnx-node@2.0.2
  chown -R lgrid:lgrid "$DATA/sherpa"
fi
if [ -f "$DATA/ort/.ok" ]; then echo "    整句念的组件也装好了"; else
  echo "    装整句念的组件（约 115 M，要等一会儿）"
  ONP="$(dirname "$(readlink -f "$NODE")"):$PATH"; rm -rf "$DATA/ort"; mkdir -p "$DATA/ort"
  for REG in https://registry.npmmirror.com https://registry.npmjs.org; do
    PATH="$ONP" "$NPM" install --prefix "$DATA/ort" --no-audit --no-fund --ignore-scripts --registry "$REG" onnxruntime-node@1.31.1 >/dev/null 2>&1 || continue
    B="$DATA/ort/node_modules/onnxruntime-node/bin"; find "$B" -mindepth 2 -maxdepth 2 -type d ! -name linux -exec rm -rf {} +   # 只留 Linux 的
    if "$NODE" -e "require('$DATA/ort/node_modules/onnxruntime-node')" 2>/dev/null; then touch "$DATA/ort/.ok"; break; fi
  done
  if [ -f "$DATA/ort/.ok" ]; then echo "    装好了"; else rm -rf "$DATA/ort"; echo "    没装上：先用自带的，能用，只是慢一点"; fi
  [ -d "$DATA/ort" ] && chown -R lgrid:lgrid "$DATA/ort" || true
fi
echo "2/3 转 mp3 的程序（省手机流量）"
if ! command -v ffmpeg >/dev/null; then
  if command -v apt-get >/dev/null; then (apt-get update -y -q && apt-get install -y -q --no-install-recommends ffmpeg) >/dev/null 2>&1 || true
  elif command -v dnf >/dev/null; then dnf install -y -q ffmpeg >/dev/null 2>&1 || true; fi
fi
command -v ffmpeg >/dev/null && echo "    好了" || echo "    没装上：先发 wav，也能听，只是费流量"
echo "3/3 口令"
if [ "${1:-}" = "--new-code" ] || ! grep -q "^GRID_VOICE_CODE=." "$ENVF"; then
  CODE="$("$NODE" -e 'const a="abcdefghjkmnpqrstuvwxyz23456789";process.stdout.write([...require("crypto").randomBytes(14)].map(x=>a[x%a.length]).join(""))')"
  sed -i '/^GRID_VOICE_CODE=/d' "$ENVF"; printf '\nGRID_VOICE_CODE=%s\n' "$CODE" >> "$ENVF"
fi
CODE="$(sed -n 's/^GRID_VOICE_CODE=//p' "$ENVF" | tail -1)"
systemctl restart laolao-grid
for _ in $(seq 1 20); do curl -fsS --max-time 2 "http://127.0.0.1:$PORT/dl/voice/voices" >/dev/null 2>&1 && break; sleep 1; done

BASE="$(sed -n 's/^GRID_PUBLIC_URL=//p' "$ENVF" | tail -1)"; BASE="${BASE:-https://dl.laolaokechengbiao.cn}"
echo
if ! V="$(curl -fsS --max-time 10 "http://127.0.0.1:$PORT/dl/voice/voices")"; then echo "!! 调度中心还是旧版本：先跑 update.sh，再跑这个脚本"; exit 1; fi
echo "服务器（$(nproc) 核，$(free -m | awk '/^Mem/{print $2}') M 内存）现在能念的声音：$(echo "$V" | "$NODE" -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>console.log(JSON.parse(s).voices.map(v=>v.label).join("、")||"还没有"))')"
if echo "$V" | grep -q '"key"'; then
  echo "试念一句（第一次要把模型拿下来，最多等几分钟）…"
  GRID_T_CODE="$CODE" GRID_T_PORT="$PORT" "$NODE" -e '
    const b="http://127.0.0.1:"+process.env.GRID_T_PORT;(async()=>{const t=Date.now();
    const r=await fetch(b+"/dl/voice/read",{method:"POST",headers:{"content-type":"application/json",authorization:"Bearer "+process.env.GRID_T_CODE},body:JSON.stringify({text:"同学们好，现在是服务器在朗读，编号"+Date.now()%1000+"。"})}),j=await r.json();if(!r.ok)throw new Error(j.error);
    const a=await fetch(b+j.parts[0].url,{signal:AbortSignal.timeout(280e3)});if(!a.ok)throw new Error((await a.json()).error);const n=(await a.arrayBuffer()).byteLength,i=await(await fetch(b+j.parts[0].info)).json();
    console.log("念成了："+j.label+"，"+(i.ms/1000).toFixed(1)+" 秒的话，用了 "+((Date.now()-t)/1000).toFixed(1)+" 秒（"+Math.round(n/1024)+" K）");})().catch(e=>{console.log("!! 没念成："+e.message);process.exit(1)})'
else
  echo "还差一步：演说人的「轻量版」要先训练好、发布（控制中心里的「赵老师的声音轻量版」）。发布后自动就能念，不用再跑这个脚本。"
fi
echo
echo "手机上打开（点开就能用，口令已经带在里面；不要截图、不要发到群里）："
echo "  $BASE/dl/voice/#k=$CODE"
