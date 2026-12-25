# deploy-bot

Discord から、いくつものプロジェクトの更新・起動・停止・ログ・バックアップなどを動かすボットです。プロジェクトを動かしている PC の上で動かします（GitHub や Discord 側では動きません）。

- **1つのボットで、いくつものプロジェクト**: `/ridelink update`・`/shift logs` のように、プロジェクトの名前のあとにコマンド
- **チャンネルも分けられる**: プロジェクトごとに Discord のチャンネルを決めると、そのプロジェクトのコマンドはそのチャンネルでだけ使え、止まった・戻ったの知らせもそこに届く
- **何ができるかは設定で決める**: 各プロジェクトの直下の `bot.config.json` に書いたコマンドだけが動きます。好きなコマンドは打てません（シェルも通しません）
- **どのコマンドにも共通**: 確認のボタン・時間切れ（中で動いている docker なども一緒に止める）・`/cancel`・途中経過の表示・長い出力はファイルで・出力のメールアドレスや鍵らしきものを伏せる・アプリの見守り
- **はじめからあるコマンド**: `/health`（アプリが返事をするか）・`/cancel`（いま動かしているものを止める）・`/bot`（起動し直す・ボット自身を `git pull` で更新）・`/help`（一覧。設定から自動で作る）
  - `/health`・`/cancel`・`/help` は、プロジェクトのチャンネルで使うとそのプロジェクトのこと（`project` で選ぶこともできる）

## ファイル

| ファイル | 中身 |
|---|---|
| `index.mjs` | ボット本体（Discord・動かす・見守り） |
| `commands.mjs` | 設定を確かめる・Discord のコマンドの形にする・引数を作る（Discord なしで試せる） |
| `start.sh`・`start.bat` | 起動（落ちたら起動し直す・Node.js がなければ入れる） |
| `.env.example` | ボットの .env のお手本（Discord のトークン・ID） |
| `bot.config.example.json` | ボットの設定のお手本（受けもつプロジェクト） |
| `examples/` | プロジェクトのコマンドの設定のお手本（`project.bot.config.json`・`shift-kanri-app.bot.config.json`: git pull ＋ docker compose、`ridelink.bot.config.json`: scripts/ を動かす） |
| `test/` | `npm test` |

## ボットの設定（このフォルダの bot.config.json）

```jsonc
{
  "projects": [
    {
      "id": "ridelink",          // Discord のコマンドの名前（/ridelink …）。小文字の英数字・_・-
      "name": "Ride Link",       // 知らせ・/help に出る名前（なければプロジェクトの設定の name）
      "path": "~/ridelink",      // プロジェクトの場所
      "config": "bot.config.json", // プロジェクトの中の、コマンドの設定（なければ bot.config.json）
      "channel": "1234567890"    // このプロジェクトのチャンネルの ID（なければ .env の DISCORD_CHANNEL_ID）
    }
  ]
}
```

プロジェクトの設定をボットの設定の中に直接書くこともできます（`"commands": [ … ]` をプロジェクトに書く）。

## プロジェクトのコマンドの設定（各プロジェクトの bot.config.json）

```jsonc
{
  "name": "Ride Link",                    // 知らせ・/help に出る名前
  "healthUrl": "${APP_URL}/api/health",   // 見守りで確かめる URL（${名前} はプロジェクトの .env の値）。なければ見守りなし
  "watchMinutes": 5,                      // 見守りの間かく（分。0 で止める）
  "scripts": "scripts",                   // "script" の置き場所（<名前>.sh。Windows は <名前>.bat）
  "env": { "RIDELINK_BOT": "1" },         // 動かすものに渡す環境変数（DEPLOY_BOT=1 はいつも渡す）
  "commands": [ … ]
}
```

`role: "update"` のコマンドでこの設定ファイルが変わったら、ボットは起動し直して新しいコマンドを読みなおします。

### コマンド

| 項目 | 意味 |
|---|---|
| `name` | コマンドの名前（小文字の英数字・`_`・`-`。1つのプロジェクトで 25 個まで） |
| `description` | Discord に出る説明（100 文字まで） |
| `title` | 「○○ できました」などに使う名前（`{値}` が使える。なければ `name`） |
| `script` | プロジェクトの `scripts/<名前>.sh` を動かす（場所は `scripts` で変えられる）（`{値}` が使える。英数字・`.`・`_`・`-` だけ） |
| `run` | プログラムを直接動かす（シェルは通さない）。`["git", "pull"]`、または `[["git", "pull"], ["docker", "compose", "up", "-d"]]` のように順に（失敗したらそこでやめる） |
| `args` | 後ろに付ける引数（下の「引数の書き方」）。`run` が2つ以上のときは使えない |
| `winArgs` | Windows のときだけ足す引数（例 `["nopause"]`） |
| `confirm` | 押す前に確認のボタンを出す（押した本人だけ・60 秒） |
| `write` | サーバーを変えるもの。同時に1つだけ動かし、動かしているあいだは見守りの知らせを止める。`/cancel` で止められる |
| `quiet` | 結果を押した人にだけ見せる（ログなど） |
| `limit` | 何分で打ち切るか（ふつうは 30） |
| `role` | `update`（前とあとの版を出す・アプリの返事を確かめる・プロジェクトの設定が変わったらボットを起動し直して読みなおす）、`stop`（見守りの知らせを止める）、`start`（見守りを戻す） |
| `danger` | 確認のボタンを赤に（`role: "stop"` ははじめから赤） |
| `button` | 確認のボタンの文字（なければ「<title>する」） |
| `requireEnv` | プロジェクトの `.env` にないと動かさない値（例 `["BOT_ADMIN"]`） |
| `options` | 入れてもらう値（下） |
| `subcommands` | `/ridelink user ban` のようなサブコマンド（25 個まで。中にさらにサブコマンドは書けない）。中は上と同じ書き方で、書いていない項目（`script`・`limit`・`confirm` など）は親のものを使う |

### 入れてもらう値（options）

| 項目 | 意味 |
|---|---|
| `name`・`description` | 名前と説明 |
| `type` | `string`（ふつう）・`integer`・`boolean` |
| `required` | 必ず入れる |
| `choices` | 選ぶだけにする `[{ "name": "表示", "value": "値" }]` |
| `default` | 入れなかったときの値 |
| `maxLength`・`min`・`max` | 長さ・数の範囲 |
| `strip` | 先に消す部分（正規表現。例 `"^[@＠]"`） |
| `pattern`・`error` | 決まった形（正規表現）でなければ、`error` を出して動かさない。**自由に書ける値には必ず付ける** |

### 引数の書き方

| 書き方 | 意味 |
|---|---|
| `{名前}` | 入れた値 |
| `{名前...}` | 空白で区切って、いくつかの引数に（その引数まるごとのときだけ） |
| `{名前?あり\|なし}` | 値があれば「あり」（`$` は値に置きかわる）、なければ「なし」 |
| `{@user}` | 押した人の Discord の名前 |
| `{env.名前}` | プロジェクトの `.env` の値 |
| `{ "value": "…", "when": { "名前": "値" } }` | 条件に合うときだけ渡す（値は `["a", "b"]` でも） |
| `{ "value": "…", "encode": "base64url" }` | 記号でこわれないように base64url にして渡す |

空になった引数は渡しません。シェルは通さないので、値に記号が入っていても別のコマンドにはなりません。

## 用意（1回だけ）

1. **Node.js**: Linux・Ubuntu は何もしなくて OK（PC の Node.js が古い・ないときは、`./start.sh` がボット用の Node.js 22 を `.node` に自動で入れて使います。sudo はいりません）。Windows は https://nodejs.org/ の LTS を入れる
2. **ボットを作る**: https://discord.com/developers/applications →「New Application」（名前は「サーバー管理」など）
   - 左の「Bot」→「Reset Token」→ 出たトークンをコピー（`DISCORD_BOT_TOKEN`。**人に見せない・チャットに貼らない**。漏れたらすぐ Reset）
   - 「Public Bot」はオフ（ほかの人が自分のサーバーに入れられないように）
   - 「Privileged Gateway Intents」は3つともオフのままで OK
3. **自分の Discord サーバーに入れる**: 左の「OAuth2」→「URL Generator」→ Scopes に `bot` と `applications.commands`、Bot Permissions に `View Channels`・`Send Messages`・`Attach Files` → 下の URL を開いて、自分のサーバーを選ぶ
   - 運用のためのチャンネル（例 `#サーバー管理`）を作り、自分とボットだけが見られるようにしておくと安心
4. **ID を調べる**: Discord の「設定」→「詳細設定」→「開発者モード」をオン → サーバーのアイコン・自分の名前・チャンネルを右クリック →「ID をコピー」
5. **このボットのフォルダの .env に書く**（プロジェクトの .env とは別）。`cp .env.example .env`（Windows は `copy .env.example .env`）で作って、次の 4 つを埋める

   ```
   DISCORD_BOT_TOKEN=（2 のトークン）
   DISCORD_GUILD_ID=（サーバーの ID）
   DISCORD_ADMIN_IDS=（自分のユーザー ID。何人かなら , で区切る）
   DISCORD_CHANNEL_ID=（3 のチャンネルの ID。プロジェクトごとに分けるなら bot.config.json の channel）
   ```

   **チャンネルにアクセスできる人みんなで使うとき**: `DISCORD_ADMIN_IDS` の代わりに `DISCORD_ALLOW=channel` と書く（`DISCORD_CHANNEL_ID` は必ず書く）
   - だれが使えるかは、Discord のそのチャンネルの権限（だれが見られるか）で決まります。チャンネルを「プライベート」にして、使ってよい人・ロールだけを入れてください
   - そのチャンネルが見える人はみんな、更新・停止・BAN などができます。信用できる人だけにしてください
   - コマンドはサーバーのみんなに表示されますが、そのチャンネルの外では「<#チャンネル> で使ってください」と断ります

6. **プロジェクトを書く**: `bot.config.example.json` を `bot.config.json` に写して、受けもつプロジェクトを書く（下の「ボットの設定」）。各プロジェクトの直下に、そのプロジェクトのコマンドの設定（`bot.config.json`）を置く
7. **動かす**: `./start.sh start`（Windows は `start.bat`）→ チャンネルに「ボットが起動しました」と出たら OK。`/help` で一覧

## PC を起動したときに自動で動かす

**Linux（systemd）**: `/etc/systemd/system/deploy-bot.service` を作る（`User` とフォルダは自分のものに）

```
[Unit]
Description=Discord deploy bot
After=network-online.target docker.service
Wants=network-online.target

[Service]
User=you
WorkingDirectory=/home/you/deploy-bot
ExecStart=/usr/bin/bash start.sh
Restart=on-failure
RestartSec=30

[Install]
WantedBy=multi-user.target
```

`sudo systemctl daemon-reload && sudo systemctl enable --now deploy-bot` → ログは `journalctl -u deploy-bot -f`
（`Restart=on-failure` は、落ちたときだけ起動し直す。設定のまちがいで止まったときは起動し直さない。systemd で動かすときは `./start.sh start` は使わない。`User` のユーザーが `docker` を使えるように `sudo usermod -aG docker <ユーザー>`）

**Windows**: 「タスク スケジューラ」→「タスクの作成」→ トリガー「ログオン時」、操作「プログラムの開始」で `start.bat`、開始（作業フォルダー）にこのボットのフォルダ

## 困ったとき

- コマンドが出てこない: ボットを入れたサーバーの ID（`DISCORD_GUILD_ID`）が合っているか。Discord を再起動すると出ることもあります
- 「このボットは使えません」: `DISCORD_ADMIN_IDS` に自分のユーザー ID が入っているか
- ボットがすぐ止まる: 設定のまちがい（どのプロジェクトのどこか）をログとチャンネルに出して止まります（`./start.sh log`）
- エラーの知らせ: 動いているあいだのエラーでは止まらず、チャンネルに「⚠️ エラーが出ました」と出して動き続けます（同じものは1分に1回まで）。それでも落ちたときは、`start.sh`・`start.bat` が30秒後に起動し直し、「ボットが止まっていた」と知らせます
- 勝手に止まる: `./start.sh`（start なし）はその画面で動くので、画面や SSH を閉じると止まります。`./start.sh start` か、上の「PC を起動したときに自動で動かす」（systemd）で動かしてください
- 「○○ で使ってください」: そのプロジェクトのコマンドは、bot.config.json の channel のチャンネルでだけ使えます
- ログ: `./start.sh log`（Windows はウィンドウに出ます）
