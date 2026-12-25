#!/usr/bin/env bash
# Discord の更新用ボット: いくつものプロジェクトの更新・起動・停止・ログなどを Discord から動かす。設定と使い方は README.md
#   ./start.sh start    裏で動かす（ログは bot.log。PC を起動し直したら、もう一度 start するか、README.md の自動起動）
#   ./start.sh stop     止める
#   ./start.sh status   動いているか
#   ./start.sh log      ログを見続ける（Ctrl + C で見るのをやめる。ボットは止まらない）
#   ./start.sh          前で動かす（Ctrl + C で止める。自動起動の設定から呼ぶのもこれ）
cd "$(dirname "$0")" || exit 1
PID=bot.pid LOG=bot.log
alive() { [ -f "$PID" ] && kill -0 "$(cat "$PID")" 2>/dev/null; }
case "$1" in
  start)
    alive && { echo "もう動いています（./start.sh status）"; exit 0; }
    command -v setsid >/dev/null 2>&1 && S=setsid || S=
    $S nohup bash ./start.sh >>"$LOG" 2>&1 </dev/null &
    echo $! >"$PID"
    sleep 3
    alive && echo "▶ ボットを裏で動かしました（ログ: ./start.sh log）" || { echo "起動できませんでした。ログ:"; tail -20 "$LOG"; exit 1; }
    exit 0 ;;
  stop)
    alive || { echo "動いていません"; rm -f "$PID"; exit 0; }
    p=$(cat "$PID"); kill -- "-$p" 2>/dev/null || kill "$p"; rm -f "$PID"; echo "■ ボットを止めました"; exit 0 ;;
  status) alive && echo "動いています（PID $(cat "$PID")）" || echo "止まっています"; exit 0 ;;
  log) touch "$LOG"; tail -n 50 -f "$LOG"; exit 0 ;;
  "") ;;
  *) sed -n '2,7p' "$0" | sed 's/^# \{0,1\}//'; exit 1 ;;
esac
# Node.js: この PC の node が 20 以上ならそれを使う。ない・古いときは、ボット専用の Node.js 22 を .node に自動で入れて使う
# （sudo はいらない。この PC のほかの Node.js には影響しない。ダウンロードしたものは、下に書いた値と照らし合わせてから使う）
NODE_V=22.23.3
nodeok() { [ -n "$1" ] && [ -x "$1" ] && [ "$("$1" -p 'process.versions.node.split(".")[0]' 2>/dev/null || echo 0)" -ge 20 ]; }
if ! nodeok "$(command -v node)"; then
  [ "$(uname -s)" = Linux ] || { echo "Node.js 20 以上を https://nodejs.org/ から入れてください" >&2; exit 0; }
  case "$(uname -m)" in
    x86_64 | amd64) arch=x64 sum=df450af89261115ef9f9e3830c3eeb2cc9213b63c720b1af623cb5dcbe2e02de ;;
    aarch64 | arm64) arch=arm64 sum=a44aeb94849a299b22df10b9e622ec2f605c2183501bc40590705131de7c740f ;;
    *) echo "この PC（$(uname -m)）には自動で入れられません。Node.js 20 以上を入れてください（README.md）" >&2; exit 0 ;;
  esac
  dir="$PWD/.node/node-v$NODE_V-linux-$arch"
  if ! nodeok "$dir/bin/node"; then
    echo "▶ この PC の Node.js が古い（またはない）ので、ボット用の Node.js $NODE_V を入れます（.node。最初の1回だけ）"
    mkdir -p .node
    f=.node/node.tar.xz url="https://nodejs.org/dist/v$NODE_V/node-v$NODE_V-linux-$arch.tar.xz"
    { curl -fsSL "$url" -o "$f" 2>/dev/null || wget -qO "$f" "$url"; } || { echo "ダウンロードできませんでした（ネットを確かめてください）" >&2; rm -f "$f"; exit 0; }
    echo "$sum  $f" | sha256sum -c --quiet - || { echo "ダウンロードしたファイルが正しくありません。やめました" >&2; rm -f "$f"; exit 0; }
    tar -xJf "$f" -C .node && rm -f "$f" || { echo "広げられませんでした（xz-utils を入れてください: sudo apt install xz-utils）" >&2; exit 0; }
  fi
  export PATH="$dir/bin:$PATH"
fi
# 部品が入っていない・変わったときだけ入れる。ボットが 75 で終わったら（/bot・ボットや設定が新しくなった）起動し直す
while :; do
  if [ ! -f node_modules/.package-lock.json ] || [ package-lock.json -nt node_modules/.package-lock.json ]; then
    npm ci --omit=dev --no-audit --no-fund || { echo "部品を入れられませんでした。30秒後にもう一度" >&2; sleep 30; continue; }
  fi
  echo "[$(date '+%F %T')] ボットを起動します"
  BOT_LAST_EXIT="${code:-}" node index.mjs # 前に止まったときの番号（起動したら Discord で知らせる）
  code=$?
  [ "$code" -eq 0 ] && exit 0
  [ "$code" -eq 75 ] && continue
  echo "[$(date '+%F %T')] ボットが止まりました（$code）。30秒後に起動し直します" >&2
  sleep 30
done
