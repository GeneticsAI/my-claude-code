#!/bin/bash
# 双击启动《钢潮指令》（macOS）
# 以本地服务器运行，游戏会直接读取 src/data/*.json —— 修改 JSON 后刷新浏览器即可生效。
cd "$(dirname "$0")"
PORT=8642
URL="http://127.0.0.1:$PORT/index.html"

open_game() {
  for B in "Google Chrome" "Microsoft Edge" "Brave Browser" "Chromium"; do
    if open -Ra "$B" >/dev/null 2>&1; then open -na "$B" --args --app="$1" --window-size=1300,780; return; fi
  done
  open "$1"   # Safari / 默认浏览器
}

# 端口已被占用（上次没关）时直接打开
if curl -s -o /dev/null "$URL"; then open_game "$URL"; exit 0; fi

PID=""
if command -v node >/dev/null 2>&1; then
  node -e '
    const http=require("http"),fs=require("fs"),path=require("path");
    const T={".html":"text/html; charset=utf-8",".js":"text/javascript; charset=utf-8",".json":"application/json; charset=utf-8",".png":"image/png"};
    http.createServer((q,s)=>{let p=decodeURIComponent(q.url.split("?")[0]);if(p==="/")p="/index.html";const f=path.join(process.cwd(),path.normalize(p));
      if(!f.startsWith(process.cwd()))return s.writeHead(403).end();
      fs.readFile(f,(e,d)=>{if(e)return s.writeHead(404).end("not found");s.writeHead(200,{"Content-Type":T[path.extname(f)]||"application/octet-stream","Cache-Control":"no-store"});s.end(d);});
    }).listen('"$PORT"',"127.0.0.1");' &
  PID=$!
elif [ "$(command -v python3)" != "/usr/bin/python3" ] || xcode-select -p >/dev/null 2>&1; then
  if command -v python3 >/dev/null 2>&1; then python3 -m http.server $PORT --bind 127.0.0.1 >/dev/null 2>&1 & PID=$!; fi
fi
if [ -z "$PID" ] && command -v ruby >/dev/null 2>&1; then
  ruby -run -e httpd . -p $PORT -b 127.0.0.1 >/dev/null 2>&1 & PID=$!
fi

if [ -z "$PID" ]; then
  echo "未找到 node / python3 / ruby，改为直接打开单文件版 dist/steel-tide.html"
  open_game "file://$(pwd)/dist/steel-tide.html"
  exit 0
fi

trap 'kill $PID 2>/dev/null' EXIT
for i in $(seq 1 30); do curl -s -o /dev/null "$URL" && break; sleep 0.2; done
open_game "$URL"
echo "《钢潮指令》已在浏览器中打开：$URL"
echo "关闭这个终端窗口即可停止本地服务器。"
wait $PID
