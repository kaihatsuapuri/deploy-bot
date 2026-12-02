// 設定を確かめる・Discord の形にする・入れた値から引数を作る
// Discord につながなくても動く部分だけ（test/ で試す）。書き方は README.md
//
// Discord のコマンドの形
//   /<プロジェクト> <コマンド> [値…]              例: /ridelink update
//   /<プロジェクト> <コマンド> <サブコマンド> [値…] 例: /ridelink user ban
//   /health・/cancel（プロジェクトを選ぶ）・/bot・/help はボットにはじめからある

// ボットにはじめからあるもの（プロジェクトの id には使えない）
export const BUILTIN = {
  health: 'アプリがちゃんと返事をするか確かめる',
  cancel: 'いま動かしているものを途中で止める',
  bot: 'このボットを起動し直す・ボット自身を更新する',
  help: 'できることの一覧'
};
const NAME_RE = /^[a-z0-9_-]{1,32}$/;
const TYPES = ['string', 'integer', 'boolean'];
// サブコマンドは、親の設定（script・limit・confirm など）を受けつぐ
const INHERIT = [
  'script',
  'run',
  'args',
  'winArgs',
  'confirm',
  'write',
  'quiet',
  'limit',
  'role',
  'danger',
  'button',
  'requireEnv'
];
const ROLES = ['update', 'start', 'stop'];
// Discord の決まり: 1つのコマンドの下に置けるのは 25 個まで
const MAX = 25;

// プロジェクトの commands を確かめて、名前 → 設定 の Map にする。まちがいがあれば Error（どこがちがうかの説明つき）
export function loadCommands(list, where = '') {
  const at = s => (where ? `${where} ${s}` : s);
  if (!Array.isArray(list) || !list.length) throw new Error(at('commands がありません'));
  if (list.length > MAX) throw new Error(at(`commands は ${MAX} 個までです（Discord の決まり）`));
  const check = (c, w) => {
    if (!NAME_RE.test(c.name || '')) throw new Error(`${w}: name は小文字の英数字・_・- で 32 文字まで（${c.name}）`);
    if (!c.description) throw new Error(`${w}: description（説明）がありません`);
    if (!c.subcommands && !c.script && !c.run) throw new Error(`${w}: script か run のどちらかを書いてください`);
    if (c.run && !(Array.isArray(c.run) && c.run.length))
      throw new Error(`${w}: run は ["プログラム", "引数", …] か、そのならびで書いてください`);
    if (c.role && !ROLES.includes(c.role)) throw new Error(`${w}: role は ${ROLES.join('・')} のどれか`);
    const seen = new Set();
    for (const o of c.options || []) {
      if (!NAME_RE.test(o.name || '')) throw new Error(`${w} の options: name がまちがっています（${o.name}）`);
      if (seen.has(o.name)) throw new Error(`${w} の options: ${o.name} が2回あります`);
      seen.add(o.name);
      if (!TYPES.includes(o.type || 'string'))
        throw new Error(`${w} の ${o.name}: type は ${TYPES.join('・')} のどれか`);
      if (o.pattern) new RegExp(o.pattern); // 書きまちがいなら、ここで Error
    }
  };
  const map = new Map();
  for (const c of list) {
    check(c, at(c.name));
    if (map.has(c.name)) throw new Error(at(`${c.name} が2回書かれています`));
    if (c.subcommands) {
      if (!c.subcommands.length || c.subcommands.length > MAX)
        throw new Error(at(`${c.name}: subcommands は 1〜${MAX} 個`));
      const subs = c.subcommands.map(s => {
        const x = { ...s };
        for (const k of INHERIT) if (x[k] === undefined && c[k] !== undefined) x[k] = c[k];
        check(x, at(`${c.name} ${s.name}`));
        if (x.subcommands) throw new Error(at(`${c.name} ${s.name}: サブコマンドの中にサブコマンドは書けません`));
        return x;
      });
      map.set(c.name, { ...c, subcommands: subs });
    } else map.set(c.name, c);
  }
  return map;
}

// ボットの設定（projects）を確かめる。readProject(p) → そのプロジェクトの設定（name・healthUrl・commands など）
//   → id → { id, name, path, channel, cfg, commands } の Map
export function loadProjects(cfg, readProject) {
  const list = cfg?.projects;
  if (!Array.isArray(list) || !list.length) throw new Error('projects がありません');
  const map = new Map();
  for (const p of list) {
    if (!NAME_RE.test(p.id || '')) throw new Error(`projects: id は小文字の英数字・_・- で 32 文字まで（${p.id}）`);
    if (BUILTIN[p.id]) throw new Error(`projects: /${p.id} はボットにはじめからあるので、id には使えません`);
    if (map.has(p.id)) throw new Error(`projects: ${p.id} が2回書かれています`);
    if (!p.path) throw new Error(`projects の ${p.id}: path（プロジェクトの場所）がありません`);
    const pc = p.commands ? p : readProject(p);
    map.set(p.id, {
      id: p.id,
      name: p.name || pc.name || p.id,
      path: p.path,
      channel: p.channel ? String(p.channel) : '',
      cfg: pc,
      commands: loadCommands(pc.commands, `/${p.id}`)
    });
  }
  if (map.size > 100 - Object.keys(BUILTIN).length) throw new Error('projects が多すぎます（Discord の決まり）');
  return map;
}

const optionsOf = (b, options = []) => {
  // Discord は「必ず入れるもの」を先に並べる決まり
  for (const o of [...options].sort((a, b) => !!b.required - !!a.required)) {
    const desc = String(o.description || o.name).slice(0, 100);
    const t = o.type || 'string';
    if (t === 'boolean') b.addBooleanOption(x => x.setName(o.name).setDescription(desc).setRequired(!!o.required));
    else if (t === 'integer')
      b.addIntegerOption(x => {
        x.setName(o.name).setDescription(desc).setRequired(!!o.required);
        if (o.min !== undefined) x.setMinValue(o.min);
        if (o.max !== undefined) x.setMaxValue(o.max);
        if (o.choices)
          x.addChoices(
            ...o.choices.map(c => ({
              name: String(c.name),
              value: +c.value
            }))
          );
        return x;
      });
    else
      b.addStringOption(x => {
        x.setName(o.name).setDescription(desc).setRequired(!!o.required);
        if (o.maxLength) x.setMaxLength(o.maxLength);
        if (o.choices)
          x.addChoices(
            ...o.choices.map(c => ({
              name: String(c.name),
              value: String(c.value)
            }))
          );
        return x;
      });
  }
  return b;
};
const short = s => String(s).slice(0, 100);

// Discord に登録する形（JSON）にする。open: チャンネルの人みんなに見せる（DISCORD_ALLOW=channel）
// discord.js はここでだけ読む（ほかの部分は discord.js を入れなくても試せるように）
export async function slashCommands(projects, open = false) {
  const { PermissionFlagsBits, SlashCommandBuilder } = await import('discord.js');
  const choice = [...projects.values()].map(p => ({ name: short(p.name), value: p.id })).slice(0, 25);
  const pick = (b, required) =>
    b.addStringOption(o =>
      o
        .setName('project')
        .setDescription('どのプロジェクトか')
        .setRequired(required)
        .addChoices(...choice)
    );
  const list = [...projects.values()].map(p => {
    const b = new SlashCommandBuilder().setName(p.id).setDescription(short(`${p.name} を動かす`));
    for (const c of p.commands.values()) {
      if (c.subcommands)
        b.addSubcommandGroup(g => {
          g.setName(c.name).setDescription(short(c.description));
          for (const s of c.subcommands)
            g.addSubcommand(x => optionsOf(x.setName(s.name).setDescription(short(s.description)), s.options));
          return g;
        });
      else b.addSubcommand(x => optionsOf(x.setName(c.name).setDescription(short(c.description)), c.options));
    }
    return b;
  });
  list.push(
    pick(new SlashCommandBuilder().setName('health').setDescription(BUILTIN.health), false), // 選ばなければ、このチャンネルのプロジェクト
    pick(new SlashCommandBuilder().setName('cancel').setDescription(BUILTIN.cancel), false),
    new SlashCommandBuilder()
      .setName('bot')
      .setDescription(BUILTIN.bot)
      .addStringOption(o =>
        o
          .setName('action')
          .setDescription('すること（ふつうは起動し直す）')
          .addChoices(
            { name: '起動し直す', value: 'restart' },
            { name: 'ボット自身を更新する（git pull）', value: 'update' }
          )
      ),
    new SlashCommandBuilder().setName('help').setDescription(BUILTIN.help)
  );
  return list.map(c => c.setDefaultMemberPermissions(open ? null : PermissionFlagsBits.Administrator).toJSON());
}

// 入れた値を読んで、決まり（strip・pattern）を確かめる → { values } か { error }
// get(名前, type): Discord で入れた値（入れていなければ null）
export function readOptions(def, get) {
  const values = {};
  for (const o of def.options || []) {
    let v = get(o.name, o.type || 'string');
    if (v === null || v === undefined) v = o.default ?? '';
    v = String(v).trim();
    if (o.strip) v = v.replace(new RegExp(o.strip), '');
    if (v !== '' && o.pattern && !new RegExp(o.pattern).test(v))
      return { error: o.error || `${o.name} の書き方がちがいます` };
    values[o.name] = v;
  }
  return { values };
}

// 文字の中の {…} を値に置きかえる。lookup(名前) → 値（文字）
//   {名前}          値
//   {名前?あり|なし} 値があれば「あり」（$ は値に置きかわる）、なければ「なし」
export const fill = (tpl, lookup) =>
  String(tpl).replace(/\{([@A-Za-z0-9_.-]+?)(\?([^|}]*)\|([^}]*))?\}/g, (_, k, cond, yes, no) => {
    const v = lookup(k);
    if (!cond) return v;
    return v ? yes.replace(/\$/g, v) : no;
  });

// 値を引く: {@user} は押した人の名前、{env.名前} はプロジェクトの .env の値、ほかは入れた値
export const lookupOf = (values, user, env) => k =>
  k === '@user' ? user : k.startsWith('env.') ? String(env[k.slice(4)] ?? '') : String(values[k] ?? '');

// 引数のならびを作る
//   "{名前...}"  空白で区切って、いくつかの引数に分ける
//   { "value": …, "when": { 名前: 値 か [値, …] }, "encode": "base64url" }  条件に合うときだけ・書きかえて渡す
//   空になった引数は渡さない
export function buildArgs(list, values, lookup) {
  const out = [];
  for (const a of list || []) {
    const spec = typeof a === 'object' && a !== null ? a : { value: a };
    if (
      spec.when &&
      !Object.entries(spec.when).every(([k, v]) =>
        []
          .concat(v)
          .map(String)
          .includes(String(values[k] ?? ''))
      )
    )
      continue;
    const spread = /^\{([A-Za-z0-9_-]+)\.\.\.\}$/.exec(String(spec.value));
    if (spread) {
      out.push(
        ...String(values[spread[1]] ?? '')
          .split(/\s+/)
          .filter(Boolean)
      );
      continue;
    }
    let s = fill(spec.value, lookup);
    if (spec.encode === 'base64url') s = Buffer.from(s, 'utf8').toString('base64url');
    if (s !== '') out.push(s);
  }
  return out;
}

// どのコマンドが押されたか（/<プロジェクト> <グループ?> <サブコマンド>）から、動かすもの（job）と引数を決める
//   → { job, args } か { error }
//   job: { title, script か run（[[プログラム, 引数…], …]）, limit, confirm, write, quiet, role, danger, button }
export function prepare(project, group, sub, get, { user = '', env = {}, win = false } = {}) {
  const cmd = project.commands.get(group || sub);
  if (!cmd) return { error: 'そのコマンドはありません' };
  const def = cmd.subcommands ? cmd.subcommands.find(s => s.name === sub) : cmd;
  if (!def) return { error: 'そのコマンドはありません' };
  const { values, error } = readOptions(def, get);
  if (error) return { error };
  for (const k of def.requireEnv || [])
    if (!env[k])
      return {
        error: `${project.name} の .env に ${k} を書いてから、もう一度どうぞ`
      };
  const lookup = lookupOf(values, user, env);
  const job = {
    ...def,
    title: `${project.name}: ` + fill(def.title || (cmd.subcommands ? `${cmd.name} ${def.name}` : def.name), lookup),
    limit: def.limit || 30
  };
  if (def.script) {
    job.script = fill(def.script, lookup);
    if (!/^[A-Za-z0-9_.-]+$/.test(job.script) || job.script.startsWith('.'))
      return { error: `スクリプトの名前がおかしいです（${job.script}）` };
  }
  if (def.run) job.run = (Array.isArray(def.run[0]) ? def.run : [def.run]).map(r => r.map(x => fill(x, lookup)));
  const args = [...buildArgs(def.args, values, lookup), ...(win ? def.winArgs || [] : [])];
  return { job, args };
}

// /help の文
export function helpLines(projects) {
  const out = [];
  for (const p of projects.values()) {
    out.push(`**/${p.id}**（${p.name}）`);
    for (const c of p.commands.values())
      out.push(
        `　\`${c.name}\` ${c.description}` +
          (c.subcommands ? `（${c.subcommands.map(s => s.name).join('・')}）` : '') +
          (c.confirm || c.subcommands?.some(s => s.confirm) ? ' 🔒' : '')
      );
  }
  return out;
}
