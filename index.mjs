// Discord から、いくつものプロジェクトの更新・起動・停止などを動かすボット（くわしくは README.md）
// - 1つのボットで、bot.config.json の projects に書いたプロジェクトをまとめて受けもつ（/ridelink update・/shift logs のように）
// - 動かせるのは、各プロジェクトの設定（commands）に書いたものだけ。好きなコマンドは打てない
// - 使えるのは .env の DISCORD_ADMIN_IDS の人だけ（または DISCORD_ALLOW=channel で決めたチャンネルの人）
// - 確認のボタン・時間切れ・/cancel・出力の伏せ字（メールアドレス・鍵らしきもの）・アプリの見守りは、どのコマンドにも共通
// - 「更新」（role: update）でプロジェクトの設定が変わったら、ボットを起動し直して読みなおす。ボット自身の更新は /bot action:update
import { spawn } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  ActionRowBuilder,
  AttachmentBuilder,
  ButtonBuilder,
  ButtonStyle,
  Client,
  Events,
  GatewayIntentBits,
  MessageFlags,
  REST,
  Routes
} from 'discord.js';
import { helpLines, loadProjects, prepare, slashCommands } from './commands.mjs';

const BOT_DIR = path.dirname(fileURLToPath(import.meta.url));
const WIN = process.platform === 'win32';
const RESTART = 75; // この番号で終わると、start.sh / start.bat がボットを起動し直す
const now = () => new Date().toLocaleString('sv-SE'); // ログに付ける時刻（2026-12-25 21:13:27）
// エラーは落ちずに、ボットのチャンネルで知らせる（Node.js は、受け止めていない失敗があると止まるので、ここで受け止める）
process.on('unhandledRejection', e => report('エラーが出ました（ボットは動き続けます）', e));
process.on('uncaughtException', e => report('思わぬエラーが出ました（ボットは動き続けます）', e));

// ===== 設定 =====
// .env を読む（KEY=値。# からはコメント）
const readEnv = f => {
  const o = {};
  if (!existsSync(f)) return o;
  for (const line of readFileSync(f, 'utf8').split(/\r?\n/)) {
    const m = /^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*?)\s*$/.exec(line);
    if (!m) continue;
    let v = m[2];
    const q = /^(['"])(.*)\1$/.exec(v);
    v = q ? q[2] : v.replace(/\s+#.*$/, '');
    o[m[1]] = v;
  }
  return o;
};
// 設定のまちがい: ログに出し、トークンとチャンネルがわかればそのチャンネルでも知らせてから止まる
// （設定がまちがっているのに起動し直し続けないように、0 で終わる）
const fail = async msg => {
  console.error(msg);
  const token = env?.DISCORD_BOT_TOKEN,
    ch = env?.DISCORD_CHANNEL_ID;
  if (token && ch)
    await new REST()
      .setToken(token)
      .post(Routes.channelMessages(ch), {
        body: { content: `🛑 ボットを起動できません: ${msg}\n直したら、もう一度 ./start.sh で起動してください` }
      })
      .catch(() => {});
  process.exit(0);
};
// ボットの .env（ボットのフォルダ。環境変数にあればそちらが優先）: Discord のトークンなど
const env = { ...readEnv(path.join(BOT_DIR, '.env')), ...process.env };
const TOKEN = env.DISCORD_BOT_TOKEN,
  GUILD = env.DISCORD_GUILD_ID,
  ADMINS = new Set(
    String(env.DISCORD_ADMIN_IDS || '')
      .split(/[\s,]+/)
      .filter(Boolean)
  ),
  CHANNEL = env.DISCORD_CHANNEL_ID || '', // ふだんのチャンネル（プロジェクトに channel がなければここ）
  // DISCORD_ALLOW=channel: 決めたチャンネルにアクセスできる人は、みんな使える
  OPEN = String(env.DISCORD_ALLOW || '').toLowerCase() === 'channel';
for (const [k, v] of [
  ['DISCORD_BOT_TOKEN', TOKEN],
  ['DISCORD_GUILD_ID', GUILD],
  OPEN ? ['DISCORD_CHANNEL_ID（DISCORD_ALLOW=channel のとき）', CHANNEL] : ['DISCORD_ADMIN_IDS', ADMINS.size]
])
  if (!v) await fail(`.env に ${k} がありません（README.md を見てください）`);

// ボットの設定: BOT_CONFIG（なければボットのフォルダの bot.config.json）
const CONFIG_FILE = path.resolve(BOT_DIR, env.BOT_CONFIG || 'bot.config.json');
const readJson = f => {
  try {
    return JSON.parse(readFileSync(f, 'utf8'));
  } catch (e) {
    throw new Error(`${f} が読めません: ${e.code === 'ENOENT' ? 'ありません' : e.message}`);
  }
};
const home = p => (p === '~' || p.startsWith('~/') ? path.join(os.homedir(), p.slice(1)) : p);
// ${名前} を値に（プロジェクトの .env → ボットの .env の順）
const fromEnv = (s, penv) =>
  String(s ?? '').replace(/\$\{([A-Za-z_][A-Za-z0-9_]*)\}/g, (_, k) => penv[k] ?? env[k] ?? '');
const healthUrl = u => (/^https?:\/\/[^/]/.test(u) ? u.replace(/([^:/])\/{2,}/g, '$1/') : '');

let PROJECTS;
try {
  if (!existsSync(CONFIG_FILE))
    throw new Error(`${CONFIG_FILE} がありません（bot.config.example.json を写して作ってください）`);
  PROJECTS = loadProjects(readJson(CONFIG_FILE), p =>
    readJson(path.resolve(home(p.path), p.config || 'bot.config.json'))
  );
} catch (e) {
  await fail(`設定: ${e.message}（README.md）`);
}
// プロジェクトごとに、動かすときに使うもの
for (const p of PROJECTS.values()) {
  p.root = path.resolve(home(p.path));
  if (!existsSync(p.root)) await fail(`設定: ${p.id} の path（${p.root}）がありません`);
  p.env = readEnv(path.join(p.root, '.env')); // {env.名前}・${名前} で使う（ボットの .env とは別）
  p.health = healthUrl(fromEnv(p.cfg.healthUrl, p.env));
  p.watchMin = p.cfg.watchMinutes ?? 5;
  p.scripts = p.cfg.scripts || 'scripts';
  p.runEnv = Object.fromEntries(Object.entries(p.cfg.env || {}).map(([k, v]) => [k, fromEnv(v, p.env)]));
  p.configFile = path.relative(p.root, path.resolve(home(p.path), p.config || 'bot.config.json'));
  p.channel ||= CHANNEL;
  p.busy = null; // 動かしている write の仕事の名前
  p.current = null; // いま動いているもの（/cancel で止める）: { stop, title }
  p.stopped = false; // role: stop のコマンドで止めた（見守りの知らせを出さない）
  p.down = 0; // 見守り: 続けて返事がなかった回数
}
let slash;
try {
  slash = await slashCommands(PROJECTS, OPEN);
} catch (e) {
  await fail(`設定を Discord のコマンドにできません: ${e.message}`);
}

// ===== 動かす（シェルは通さない。引数は設定で決めたものだけ） =====
const clean = s =>
  String(s)
    .replace(/\x1b\[[0-9;?]*[A-Za-z]/g, '') // 色の指定
    .split('\n')
    .map(l => l.split('\r').filter(Boolean).pop() || '') // 進み具合の表示は最後だけ
    .join('\n')
    .replace(/\b([A-Za-z0-9_]*(?:PASSWORD|SECRET|TOKEN|KEY)[A-Za-z0-9_]*)\s*[=:]\s*\S+/gi, '$1=（伏せました）')
    .replace(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g, m => m[0] + '***@' + m.split('@')[1])
    .replace(/\b[A-Za-z0-9_\-]{40,}\b/g, '（長い文字列を伏せました）')
    .trim();
// 中で動いているもの（docker・git など）ごと止める
const killTree = p => {
  if (!p.pid) return;
  if (WIN)
    spawn('taskkill', ['/pid', String(p.pid), '/T', '/F'], {
      windowsHide: true
    }).on('error', () => {});
  else {
    try {
      process.kill(-p.pid, 'SIGTERM');
    } catch {}
    setTimeout(() => {
      try {
        process.kill(-p.pid, 'SIGKILL');
      } catch {}
    }, 5000).unref();
  }
};
// 1つのプログラムを動かす。onTick: 動いているあいだ、20秒ごとにそれまでの出力を渡す
// holder: /cancel で止められるようにするとき、{ current } を置く場所（プロジェクト）
function spawnOne(cwd, runEnv, [cmd, argv], limitMin, onTick, holder, title, prefix = '') {
  return new Promise(resolve => {
    let out = prefix;
    const p = spawn(cmd, argv, {
      cwd,
      stdio: ['ignore', 'pipe', 'pipe'], // 入力はなし（「本当に消しますか」などで止まらない）
      // DISPLAY を外して、ブラウザなどの画面を開かせない（開くとボットが待ったままになる）
      env: {
        ...process.env,
        NO_COLOR: '1',
        COMPOSE_ANSI: 'never',
        DEPLOY_BOT: '1',
        ...runEnv,
        DISPLAY: '',
        WAYLAND_DISPLAY: ''
      },
      windowsHide: true,
      detached: !WIN // 止めるときに、中で動いているものもまとめて止められるように（プロセスグループ）
    });
    const add = d => {
      out += d;
      if (out.length > 600e3) out = out.slice(-300e3);
    };
    p.stdout.on('data', add);
    p.stderr.on('data', add);
    let why = '';
    const stop = reason => {
      if (why) return;
      why = reason;
      out += `\n⏱ ${reason}`;
      killTree(p);
    };
    const t = setTimeout(() => stop(`${limitMin}分たっても終わらないので止めました`), limitMin * 60e3);
    const me = { stop, title };
    if (holder) holder.current = me;
    const started = Date.now(),
      tick = onTick && setInterval(() => onTick(clean(out), Math.round((Date.now() - started) / 1000)), 20e3);
    let done = false;
    const finish = code => {
      if (done) return;
      done = true;
      clearTimeout(t);
      clearInterval(tick);
      if (holder?.current === me) holder.current = null;
      resolve({ code: why ? 'timeout' : code, raw: out, why });
    };
    p.on('error', e => {
      out += '動かせませんでした: ' + e.message;
      finish(-1);
    });
    // 終わったら、出力の口を開けたままのもの（裏で動き続けるプログラム）がいても、2秒だけ待って結果を返す
    p.on('exit', code => setTimeout(() => finish(code), 2000));
    p.on('close', code => finish(code));
  });
}
// script: <scripts>/<名前>.sh（Windows は .bat）。run: [[プログラム, 引数…], …]（順に動かし、失敗したらそこでやめる）
const scriptPath = (p, name) => path.join(p.scripts, name + (WIN ? '.bat' : '.sh'));
// 引数（args）は、script か、run が1つだけのときに後ろに付ける
function stepsOf(p, job, args) {
  if (job.script) {
    const s = scriptPath(p, job.script);
    return [WIN ? ['cmd.exe', ['/d', '/c', s, ...args]] : ['bash', [s, ...args]]];
  }
  return job.run.map(r => [r[0], [...r.slice(1), ...(job.run.length === 1 ? args : [])]]);
}
async function run(p, job, args, onTick) {
  const steps = stepsOf(p, job, args);
  let raw = '',
    r = { code: 0 };
  for (const [n, step] of steps.entries()) {
    const head = steps.length > 1 ? `$ ${step[0]} ${step[1].join(' ')}\n` : '';
    r = await spawnOne(
      p.root,
      p.runEnv,
      step,
      job.limit || 30,
      onTick && ((o, sec) => onTick(clean(raw + o), sec)),
      job.write ? p : null,
      job.title,
      head
    );
    raw += r.raw + (n < steps.length - 1 ? '\n' : '');
    if (r.code !== 0) break;
  }
  return { code: r.code, out: clean(raw), why: r.why };
}
const git = (cwd, ...a) =>
  new Promise(resolve => {
    const p = spawn('git', a, {
      cwd,
      stdio: ['ignore', 'pipe', 'ignore'],
      windowsHide: true
    });
    let o = '';
    p.stdout.on('data', d => (o += d));
    p.on('error', () => resolve(''));
    p.on('close', () => resolve(o.trim()));
  });
const health = async p => {
  if (!p.health)
    return {
      ok: false,
      msg: '確かめる URL がありません（プロジェクトの設定の healthUrl）'
    };
  try {
    const r = await fetch(p.health, {
      signal: AbortSignal.timeout(10e3),
      headers: { 'User-Agent': 'DeployBot' }
    });
    const j = await r.json().catch(() => ({}));
    return { ok: r.ok && j.ok !== false, msg: `HTTP ${r.status}` };
  } catch (e) {
    return {
      ok: false,
      msg: e.name === 'TimeoutError' ? '10秒たっても返事がない' : e.message
    };
  }
};

// 結果を Discord の形に（長いときはファイルにする）
const result = (title, { code, out }, extra = '') => {
  const head =
    code === 0
      ? `✅ **${title}** できました${extra}`
      : code === 'timeout'
        ? `⏱ **${title}** を途中で止めました（時間切れか /cancel）。止めたところまでの出力↓`
        : `❌ **${title}** 失敗しました（終了コード ${code}）${extra}`;
  const body = out || '（出力なし）';
  const tail = body.length > 1700 ? '…\n' + body.slice(-1700) : body;
  const files =
    body.length > 1700
      ? [
          new AttachmentBuilder(Buffer.from(body, 'utf8'), {
            name: 'output.txt'
          })
        ]
      : [];
  return {
    content: `${head}\n\`\`\`\n${tail.replace(/```/g, "'''")}\n\`\`\``,
    files
  };
};

// ===== Discord =====
const client = new Client({ intents: [GatewayIntentBits.Guilds] });
const pending = new Map(); // 確認待ち: id → { project, job, args, user, exp }
// エラーを、ボットのチャンネルで知らせる（同じ知らせは1分に1回まで）
const told = new Map();
function report(what, e) {
  const m = String(e?.stack || e?.message || e)
    .split('\n')
    .slice(0, 4)
    .join('\n');
  console.error(`[${now()}] ${what}:`, m);
  try {
    const key = what + (e?.message || e);
    if (Date.now() - (told.get(key) || 0) < 60e3) return;
    told.set(key, Date.now());
    if (client.isReady())
      say(
        CHANNEL || [...PROJECTS.values()].find(p => p.channel)?.channel,
        `⚠️ ${what}\n\`\`\`\n${clean(m)
          .slice(0, 1500)
          .replace(/\`\`\`/g, "'''")}\n\`\`\``
      );
  } catch {
    // 起動のとちゅう（まだ Discord につながっていない）は、ログだけ
  }
}
const say = async (channel, content) => {
  if (!channel) return;
  try {
    const ch = await client.channels.fetch(channel);
    await ch?.send({ content, allowedMentions: { users: [...ADMINS] } });
  } catch (e) {
    console.error('知らせを送れませんでした:', e.message);
  }
};
// 使ってよいチャンネル: プロジェクトのコマンドはそのプロジェクトのチャンネル、ほかはボットのチャンネル（どちらも決めていなければどこでも）
const channelsOf = p =>
  p
    ? [p.channel].filter(Boolean)
    : [...new Set([CHANNEL, ...[...PROJECTS.values()].map(x => x.channel)])].filter(Boolean);
// DISCORD_ADMIN_IDS の人、または（DISCORD_ALLOW=channel なら）決めたチャンネルで押した人。確認のボタンは、押したコマンドの本人だけ（下で確かめる）
const allowed = (i, p) => {
  if (i.guildId !== GUILD) return false;
  if (i.isButton()) return true;
  const chs = channelsOf(p);
  if (OPEN) return chs.includes(i.channelId);
  return ADMINS.has(i.user.id) && (!chs.length || chs.includes(i.channelId));
};

client.once(Events.ClientReady, async c => {
  console.log(`[${now()}] ログインしました: ${c.user.tag}（プロジェクト: ${[...PROJECTS.keys()].join('・')}）`);
  try {
    await new REST().setToken(TOKEN).put(Routes.applicationGuildCommands(c.application.id, GUILD), {
      body: slash
    });
    console.log('コマンドを登録しました');
  } catch (e) {
    // DISCORD_GUILD_ID がちがう・ネットが一時的に切れた など。前に登録したコマンドはそのまま使えることが多いので、知らせて続ける
    report(
      'Discord にコマンドを登録できませんでした（DISCORD_GUILD_ID と、ボットをサーバーに入れたかを確かめてください）',
      e
    );
  }
  const ver = (await git(BOT_DIR, 'rev-parse', '--short', 'HEAD')) || '?';
  // start.sh / start.bat が、前に落ちたときの番号を BOT_LAST_EXIT で渡す（0 と 75 はふつうの終わり方）
  const last = process.env.BOT_LAST_EXIT || '';
  const crashed =
    last && last !== '0' && last !== String(RESTART)
      ? `⚠️ ボットが止まっていた（終了コード ${last}）ので、起動し直しました。わけはボットのログ（./start.sh log）にあります\n`
      : '';
  for (const ch of channelsOf(null))
    await say(
      ch,
      `${crashed}🤖 ボットが起動しました（${ver}）。受けもち: ${[...PROJECTS.values()]
        .filter(p => p.channel === ch || ch === CHANNEL)
        .map(p => `/${p.id}`)
        .join('・')}。/help でできることを見られます`
    );
  for (const p of PROJECTS.values())
    if (p.watchMin > 0 && p.health) setInterval(() => watch(p), p.watchMin * 60e3).unref();
});

// 見守り: 2回続けて返事がなければ知らせる。戻ったらまた知らせる
async function watch(p) {
  if (p.busy || p.stopped) return;
  const h = await health(p);
  if (h.ok) {
    if (p.down >= 2) await say(p.channel, `✅ ${p.name} が元に戻りました（${h.msg}）`);
    p.down = 0;
    return;
  }
  p.down++;
  if (p.down === 2)
    await say(
      p.channel,
      `⚠️ ${[...ADMINS].map(id => `<@${id}>`).join(' ')} ${p.name} が返事をしません（${h.msg}）。/help でできることを見られます`
    );
}

async function doJob(i, p, job, args, deferred) {
  if (job.write) {
    if (p.busy) {
      const m = `いま「${p.busy}」を動かしています。終わってからもう一度どうぞ`;
      return deferred ? i.editReply(m) : i.reply({ content: m, flags: MessageFlags.Ephemeral });
    }
    p.busy = job.title;
  }
  if (!deferred) await i.deferReply(job.quiet ? { flags: MessageFlags.Ephemeral } : {});
  console.log(`${i.user.tag}: ${job.title} ${args.join(' ')}`);
  try {
    if (job.role === 'stop') p.stopped = true;
    if (job.role === 'start' || job.role === 'update') p.stopped = false;
    const before = job.role === 'update' ? await git(p.root, 'rev-parse', 'HEAD') : '';
    // 長くかかるものは、途中の出力を見せる（「考え中」のままにしない）
    const r = await run(p, job, args, (o, sec) =>
      i
        .editReply({
          content: `⏳ **${job.title}** を動かしています（${sec}秒）\n\`\`\`\n${(o.split('\n').slice(-15).join('\n') || '…').slice(-1500).replace(/\`\`\`/g, "'''")}\n\`\`\``
        })
        .catch(() => {})
    );
    let extra = '';
    if (job.role === 'update' && r.code === 0) {
      const after = await git(p.root, 'rev-parse', '--short', 'HEAD');
      const h = p.health ? await health(p) : null;
      extra =
        (after ? `（${before ? before.slice(0, 7) + ' → ' : ''}${after}）` : '') +
        (!h ? '' : h.ok ? '（アプリの返事: OK）' : `（アプリの返事がまだありません: ${h.msg}。少し待って /health）`);
    }
    const msg = result(job.title, r, extra);
    // 15分を超えると返事を直せないので、ふつうに送る
    await i.editReply(msg).catch(() =>
      client.channels
        .fetch(i.channelId)
        .then(ch => ch.send(msg))
        .catch(e => console.error(`[${now()}] 結果を送れませんでした:`, e.message))
    );
    // 更新でプロジェクトの設定（コマンド）が変わったら、ボットを起動し直して読みなおす
    if (
      job.role === 'update' &&
      before &&
      (await git(p.root, 'diff', '--name-only', before, 'HEAD', '--', p.configFile))
    ) {
      await say(p.channel, `🔁 ${p.name} のボットの設定が変わったので、ボットを起動し直します`);
      process.exit(RESTART);
    }
  } finally {
    if (job.write) p.busy = null;
  }
}

const anyBusy = () => [...PROJECTS.values()].find(p => p.busy);
// only: そのプロジェクトのチャンネルで聞かれたときは、そのプロジェクトのことだけ
const helpText = only =>
  [
    '**できること**（使えるのは決められた人だけ。🔒 は確認のボタンあり）',
    ...helpLines(only ? new Map([[only.id, only]]) : PROJECTS),
    '`/health` アプリが返事をするか　`/cancel` いま動かしているものを止める　`/bot` ボットを起動し直す・ボット自身を更新',
    `見守り: ${
      [...PROJECTS.values()]
        .filter(p => (!only || p === only) && p.watchMin > 0 && p.health)
        .map(p => `${p.name}（${p.watchMin}分ごと）`)
        .join('・') || 'オフ'
    }`
  ].join('\n');

client.on(Events.InteractionCreate, async i => {
  try {
    if (!i.isChatInputCommand() && !i.isButton()) return;
    const proj = i.isChatInputCommand() ? PROJECTS.get(i.commandName) : null;
    if (!allowed(i, proj)) {
      const chs = channelsOf(proj);
      return i.reply({
        content:
          chs.length && !chs.includes(i.channelId)
            ? `${chs.map(c => `<#${c}>`).join('・')} で使ってください`
            : 'このボットは使えません',
        flags: MessageFlags.Ephemeral
      });
    }
    // 確認のボタン
    if (i.isButton()) {
      const [kind, id] = i.customId.split(':'),
        pd = pending.get(id);
      pending.delete(id);
      if (!pd || pd.exp < Date.now() || pd.user !== i.user.id)
        return i.update({
          content: '時間切れか、ほかの人のボタンです。もう一度コマンドからどうぞ',
          components: []
        });
      if (kind !== 'ok') return i.update({ content: 'やめました', components: [] });
      await i.update({
        content: `▶ ${pd.job.title}を始めます`,
        components: []
      });
      const m = await i.followUp({
        content: `▶ ${i.user} が **${pd.job.title}** を動かしています…`
      });
      // 結果は上のメッセージ（みんなに見える）を書き換える
      const fake = {
        user: i.user,
        channel: i.channel,
        editReply: x => m.edit(x),
        reply: x => i.followUp(x),
        deferReply: async () => {}
      };
      return await doJob(fake, pd.project, pd.job, pd.args, true);
    }
    const name = i.commandName;
    const bad = m => i.reply({ content: m, flags: MessageFlags.Ephemeral });
    // このチャンネルを受けもつプロジェクト（1つだけのとき）
    const here = [...PROJECTS.values()].filter(p => p.channel && p.channel === i.channelId);
    const hereOne = here.length === 1 ? here[0] : null;
    // project を選ばなかったときは、このチャンネルのプロジェクト（プロジェクトが1つだけなら、それ）
    const picked = () =>
      PROJECTS.get(i.options.getString('project') || '') ||
      hereOne ||
      (PROJECTS.size === 1 ? [...PROJECTS.values()][0] : null);
    if (name === 'help') return bad(helpText(hereOne));
    if (name === 'health') {
      const p = picked();
      if (!p) return bad('project を選んでください');
      const h = await health(p);
      return bad(`${p.name}: ${h.ok ? '✅ 動いています' : '❌ 返事がありません'}（${h.msg}）`);
    }
    if (name === 'cancel') {
      const p = i.options.getString('project') || hereOne ? picked() : [...PROJECTS.values()].find(x => x.current);
      if (!p?.current) return bad('いま動かしているものはありません');
      const t = p.current.title;
      p.current.stop(`${i.user.username} が /cancel で止めました`);
      return i.reply({
        content: `⏹ 「${t}」を止めています（中で動いているものも止めます）`
      });
    }
    if (name === 'bot') {
      const busy = anyBusy();
      if (busy) return bad(`いま「${busy.busy}」を動かしています。終わってからもう一度どうぞ`);
      if (i.options.getString('action') === 'update') {
        await i.deferReply();
        const before = await git(BOT_DIR, 'rev-parse', '--short', 'HEAD');
        const r = await spawnOne(BOT_DIR, {}, ['git', ['pull', '--ff-only']], 5);
        const after = await git(BOT_DIR, 'rev-parse', '--short', 'HEAD');
        await i.editReply(
          result(
            'ボット自身の更新',
            { code: r.code, out: clean(r.raw) },
            before && after ? `（${before} → ${after}）` : ''
          )
        );
        if (r.code !== 0 || before === after) return;
        await i.followUp('🔁 新しいボットに入れ替えます');
        return process.exit(RESTART);
      }
      await bad('🔁 ボットを起動し直します');
      return process.exit(RESTART);
    }
    if (!proj) return;
    const group = i.options.getSubcommandGroup(false),
      sub = i.options.getSubcommand();
    const get = (n, t) =>
      t === 'integer' ? i.options.getInteger(n) : t === 'boolean' ? i.options.getBoolean(n) : i.options.getString(n);
    const { job, args, error } = prepare(proj, group, sub, get, {
      user: i.user.username,
      env: proj.env,
      win: WIN
    });
    if (error) return bad(error);
    if (job.script && !existsSync(path.join(proj.root, scriptPath(proj, job.script))))
      return bad(
        `この PC（${WIN ? 'Windows' : 'Linux・Mac'}）では使えません（${proj.name} に ${scriptPath(proj, job.script)} がありません）`
      );
    if (job.confirm) {
      const id = Math.random().toString(36).slice(2, 10);
      pending.set(id, {
        project: proj,
        job,
        args,
        user: i.user.id,
        exp: Date.now() + 60e3
      });
      return i.reply({
        content: `**${job.title}** をします。よろしいですか？（60秒以内に押してください）`,
        components: [
          new ActionRowBuilder().addComponents(
            new ButtonBuilder()
              .setCustomId('ok:' + id)
              .setLabel((job.button || job.title.replace(/^[^:]*: /, '').replace(/（.*/, '') + 'する').slice(0, 80))
              .setStyle(job.danger || job.role === 'stop' ? ButtonStyle.Danger : ButtonStyle.Primary),
            new ButtonBuilder()
              .setCustomId('no:' + id)
              .setLabel('やめる')
              .setStyle(ButtonStyle.Secondary)
          )
        ],
        flags: MessageFlags.Ephemeral
      });
    }
    return await doJob(i, proj, job, args, false);
  } catch (e) {
    console.error(e);
    const m = {
      content: 'エラーになりました: ' + e.message,
      flags: MessageFlags.Ephemeral
    };
    (i.deferred || i.replied ? i.followUp(m) : i.reply(m)).catch(() => {});
  }
});

// つながりの失敗（ネットが切れた など）。discord.js がつなぎ直すので、ログに出すだけ（受け止めないとボットが止まる）
client.on(Events.Error, e => report('Discord とのつながりでエラーが出ました（つなぎ直します）', e));
client.on(Events.ShardDisconnect, e =>
  console.error(`[${now()}] Discord から切れました（${e?.code ?? '?'}）。つなぎ直します`)
);
client.on(Events.ShardResume, () => console.log(`[${now()}] Discord につなぎ直しました`));

client.login(TOKEN).catch(e => {
  console.error('Discord にログインできません（DISCORD_BOT_TOKEN を確かめてください）:', e.message);
  process.exit(1);
});
