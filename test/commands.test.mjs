// node --test test/（discord.js を入れていなくても動く）
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { buildArgs, fill, loadCommands, loadProjects, prepare } from '../commands.mjs';

const read = f => JSON.parse(readFileSync(new URL(f, import.meta.url), 'utf8'));
const projects = loadProjects(
  {
    projects: [
      { id: 'ridelink', path: '/x/ridelink' },
      { id: 'shift', path: '/x/shift' },
      {
        id: 'mini',
        name: 'ちいさい',
        path: '/x/mini',
        commands: read('../examples/project.bot.config.json').commands
      }
    ]
  },
  p => read(`../examples/${p.id === 'ridelink' ? 'ridelink' : 'shift-kanri-app'}.bot.config.json`)
);
const b64 = s => Buffer.from(s, 'utf8').toString('base64url');
// /<project> <group?> <sub> を押したときの結果。vals: 入れた値（入れていないものは null）
const go = (id, group, sub, vals = {}, opt = {}) => {
  const r = prepare(projects.get(id), group, sub, n => vals[n] ?? null, {
    user: 'taro',
    env: { BOT_ADMIN: 'boss' },
    ...opt
  });
  return r.error
    ? { error: r.error }
    : {
        script: r.job.script,
        run: r.job.run,
        args: r.args,
        title: r.job.title,
        confirm: !!r.job.confirm,
        quiet: !!r.job.quiet
      };
};

test('プロジェクト: 名前・コマンドを読む', () => {
  assert.deepEqual([...projects.keys()], ['ridelink', 'shift', 'mini']);
  assert.equal(projects.get('ridelink').name, 'Ride Link'); // プロジェクトの設定の name
  assert.equal(projects.get('mini').name, 'ちいさい'); // ボットの設定の name が優先
  assert.equal(projects.get('shift').commands.size, 7);
});

test('Ride Link: 前のボットと同じスクリプト・引数を作る', () => {
  assert.deepEqual(go('ridelink', null, 'status').args, []);
  assert.equal(go('ridelink', null, 'status').quiet, true);
  assert.deepEqual(go('ridelink', null, 'update'), {
    script: 'update',
    run: undefined,
    args: [],
    title: 'Ride Link: 更新（GitHub から最新を取って起動）',
    confirm: true,
    quiet: false
  });
  assert.deepEqual(go('ridelink', null, 'update', {}, { win: true }).args, ['nopause']);
  assert.deepEqual(go('ridelink', null, 'logs').args, ['app', '30m']);
  assert.deepEqual(go('ridelink', null, 'logs', { service: 'db', since: '2h' }).args, ['db', '2h']);
  assert.ok(go('ridelink', null, 'logs', { since: '2 hours' }).error);
  assert.deepEqual(go('ridelink', null, 'mailtest', { to: 'a@example.com' }).args, ['a@example.com']);
  assert.ok(go('ridelink', null, 'mailtest', { to: 'a@b;rm' }).error);
  assert.deepEqual(go('ridelink', null, 'monitor', { action: 'on' }).args, []);
  assert.deepEqual(go('ridelink', null, 'monitor', { action: 'stop' }).args, ['stop']);
  assert.deepEqual(go('ridelink', null, 'voice', { speakers: '3 2  8' }).args, ['3', '2', '8']);
  assert.ok(go('ridelink', null, 'voice', { speakers: '3; ls' }).error);
  assert.deepEqual(
    go('ridelink', null, 'schedule', {
      what: 'backup',
      action: 'on',
      time: '3:30'
    }).script,
    'backup-schedule'
  );
  assert.deepEqual(
    go('ridelink', null, 'schedule', {
      what: 'backup',
      action: 'on',
      time: '3:30',
      freq: 'daily'
    }).args,
    ['on', '3:30']
  );
  assert.deepEqual(
    go('ridelink', null, 'schedule', {
      what: 'places',
      action: 'on',
      freq: 'daily',
      time: '4:00'
    }).args,
    ['on', 'daily', '4:00']
  );
  assert.deepEqual(
    go('ridelink', null, 'schedule', {
      what: 'places',
      action: 'status',
      time: '4:00'
    }).args,
    ['status']
  );
  // ユーザーの操作（サブコマンドのグループ）
  assert.deepEqual(go('ridelink', 'user', 'info', { id: '@kaze' }).args, ['info', 'kaze']);
  assert.equal(go('ridelink', 'user', 'info', { id: 'kaze' }).quiet, true);
  const ban = go('ridelink', 'user', 'ban', { id: 'kaze', reason: 'spam' });
  assert.deepEqual(ban.args, ['ban', 'kaze', '0', b64('（taro）spam'), '--b64', '--by', 'boss']);
  assert.equal(ban.title, 'Ride Link: @kaze: 利用停止（無期限）');
  assert.equal(ban.confirm, true);
  assert.equal(
    go('ridelink', 'user', 'ban', { id: 'kaze', reason: 'x', hours: 24 }).title,
    'Ride Link: @kaze: 24時間の凍結'
  );
  assert.deepEqual(go('ridelink', 'user', 'unban', { id: 'kaze' }).args, [
    'unban',
    'kaze',
    b64('（taro）'),
    '--b64',
    '--by',
    'boss'
  ]);
  assert.deepEqual(go('ridelink', 'user', 'warn', { id: 'kaze', reason: 'x' }).args.slice(0, 3), ['warn', 'kaze', '1']);
  assert.deepEqual(go('ridelink', 'user', 'verify', { id: 'kaze' }).args, ['verify', 'kaze', '--by', 'boss']);
  assert.ok(go('ridelink', 'user', 'ban', { id: 'ka ze', reason: 'x' }).error);
  // BOT_ADMIN（プロジェクトの .env）がなければ、info 以外は動かさない
  assert.ok(go('ridelink', 'user', 'ban', { id: 'kaze', reason: 'x' }, { env: {} }).error);
  assert.ok(!go('ridelink', 'user', 'info', { id: 'kaze' }, { env: {} }).error);
});

test('シフト管理・お手本: run', () => {
  assert.deepEqual(go('shift', null, 'logs', {}).args, ['30m', 'shift']);
  assert.deepEqual(go('shift', null, 'logs', { since: '2h', service: 'tunnel' }).args, ['2h', 'tunnel']);
  assert.ok(go('shift', null, 'logs', { service: 'a b' }).error);
  assert.deepEqual(go('shift', null, 'backup').run, [
    ['docker', 'compose', 'exec', '-T', 'shift', 'node', 'scripts/backup.cjs']
  ]);
  const up = go('mini', null, 'update');
  assert.deepEqual(up.run, [
    ['git', 'pull', '--ff-only'],
    ['docker', 'compose', 'up', '-d', '--build', '--remove-orphans']
  ]);
  assert.equal(up.title, 'ちいさい: 更新');
  assert.deepEqual(go('mini', null, 'logs', { since: '2h' }).args, ['2h']);
});

test('引数の書き方', () => {
  const look = k => ({ a: 'x', b: '' })[k] ?? '';
  assert.equal(fill('{a?[$]|none}-{b?[$]|none}', look), '[x]-none');
  assert.deepEqual(
    buildArgs(
      ['{a}', '{b}', { value: 'y', when: { a: ['x', 'z'] } }, { value: 'n', when: { a: 'q' } }],
      { a: 'x', b: '' },
      look
    ),
    ['x', 'y']
  );
});

test('設定のまちがいは、どこがちがうかを知らせる', () => {
  const bad = (l, re) => assert.throws(() => loadCommands(l), re);
  bad([], /commands がありません/);
  bad([{ name: 'Help!', description: 'x', script: 'a' }], /name/);
  bad([{ name: 'a', description: 'x' }], /script か run/);
  bad([{ name: 'a', description: 'x', script: 'a', role: 'boom' }], /role/);
  bad([
    {
      name: 'a',
      description: 'x',
      script: 'a',
      options: [{ name: 'p', pattern: '(' }]
    }
  ]);
  bad(
    [
      {
        name: 'a',
        description: 'x',
        subcommands: [{ name: 'b', description: 'y', subcommands: [] }]
      }
    ],
    /script か run|サブコマンドの中/
  );
  const badP = (cfg, re) =>
    assert.throws(
      () =>
        loadProjects(cfg, () => ({
          commands: [{ name: 'a', description: 'x', script: 'a' }]
        })),
      re
    );
  badP({}, /projects がありません/);
  badP({ projects: [{ id: 'help', path: '/x' }] }, /はじめからある/);
  badP(
    {
      projects: [
        { id: 'a', path: '/x' },
        { id: 'a', path: '/y' }
      ]
    },
    /2回/
  );
  badP({ projects: [{ id: 'a' }] }, /path/);
  // スクリプトの名前に入れた値を使うときも、道すじは作れない
  const p = loadProjects(
    {
      projects: [
        {
          id: 'p',
          path: '/x',
          commands: [
            {
              name: 'a',
              description: 'x',
              script: '{w}',
              options: [{ name: 'w' }]
            }
          ]
        }
      ]
    },
    null
  );
  assert.ok(prepare(p.get('p'), null, 'a', () => '../etc').error);
});
