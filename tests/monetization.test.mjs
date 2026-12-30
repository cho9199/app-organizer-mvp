import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';

// Exercise the actual UI event handlers. The Play, AdMob and OS boundaries are simulated.
function compile(module, mode = 'internal') {
  const source = readFileSync(new URL('../src/' + module + '.ts', import.meta.url), 'utf8');
  return ts.transpileModule(source.replaceAll('import.meta.env.MODE', JSON.stringify(mode)), {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS }
  }).outputText;
}
const scripts = { internal: compile('main'), production: compile('main', 'production') };
const rules = {};
runInNewContext(compile('monetization'), { exports: rules, Error });

async function openApp({ mode = 'internal', accept = true, pass = false, consent = true, ...override } = {}) {
  const handlers = {}, calls = [], storage = new Map();
  const root = {
    addEventListener: (name, callback) => handlers[name] = callback,
    querySelectorAll: () => []
  };
  const manager = {
    list: async () => ({ apps: ['one','two'].map(packageName => ({ packageName, label: packageName, bytes: 100 })) }),
    addListener: async () => {},
    queueStatus: async () => ({ state: 'idle' }),
    deleteOne: async data => calls.push(['delete', data.packageName]),
    startBatch: async data => calls.push(['batch', ...data.packages])
  };
  const money = {
    installReferrer: async () => ({}),
    consent: async () => ({ canRequestAds: consent }),
    product: async () => ({ price: '₩1,900' }),
    buy: async data => { calls.push(['buy', data.price, data.accountHash]); return { purchaseToken: 'purchase' }; },
    restore: async () => ({ tokens: ['restored'] }),
    reward: async data => { calls.push(['reward', data.internal, data.customData]); return { earned: true }; },
    ...override
  };
  const api = async (path, body) => {
    if (path === '/v1/entitlements/status') return { code: 'TEST', lifetime: pass, qualified: 0 };
    if (path === '/v1/iap/verify') { calls.push(['verify', body.purchaseToken]); return { lifetime: true }; }
    if (path === '/v1/ads/challenge') return { customData: 'ssv' };
    if (path === '/v1/batch/authorize') {
      calls.push(['authorize', body.nonce]);
      if (pass || body.nonce === 'ssv') return { authorized: true };
      throw Error('REWARD_REQUIRED');
    }
    throw Error('Unexpected request ' + path);
  };
  const modules = {
    './bridge': { money, manager },
    './monetization': rules,
    './api': { api, configured: true, accountHash: async () => 'account' },
    './style.css': {}
  };
  let expireToast;
  runInNewContext(scripts[mode], {
    require: name => modules[name], exports: {}, Error,
    document: { querySelector: () => root, addEventListener() {} },
    window: { addEventListener() {}, confirm: () => accept },
    localStorage: { getItem: k => storage.get(k), setItem: (k,v) => storage.set(k,v), removeItem: k => storage.delete(k) },
    setTimeout: (fn, ms) => { if (ms === 4500) expireToast = fn; return 1; },
    clearTimeout() {}, console: { warn() {} }
  });
  await new Promise(setImmediate);
  return {
    calls, html: () => root.innerHTML, expire: () => expireToast(),
    select(...names) { for (const select of names) handlers.change({ target: { checked: true, dataset: { select } } }); },
    click: act => handlers.click({ target: { closest: () => ({ dataset: { act } }) } })
  };
}

test('single removal is free, including without consent', async () => {
  const app = await openApp({ consent: false });
  app.select('one');
  await app.click('batch');
  assert.deepEqual(app.calls, [['delete','one']]);
});

test('demo preview never deletes and its toast expires', async () => {
  const app = await openApp();
  await app.click('demo');
  assert.deepEqual(app.calls, [['reward', true, undefined]]);
  assert.match(app.html(), /삭제한 앱이 없습니다/);
  app.expire();
  assert.doesNotMatch(app.html(), /삭제한 앱이 없습니다/);
});

test('preview failure explains possible VPN filtering once, retry clears the error', async () => {
  let failed = true;
  const app = await openApp({ reward: async () => {
    if (failed) throw Error('AD_LOAD_FAILED_0');
    return { earned: true };
  } });
  await app.click('demo');
  assert.equal(app.html().match(/VPN/g)?.length, 1);
  assert.match(app.html(), /광고 차단/);
  failed = false;
  await app.click('demo');
  assert.doesNotMatch(app.html(), /VPN|광고 코드/);
  assert.match(app.html(), /삭제한 앱이 없습니다/);
  assert.deepEqual(app.calls, []);
});

test('a batch cannot start until the reward is earned, repeated clicks are ignored', async () => {
  let finish;
  const app = await openApp({ reward: () => new Promise(resolve => finish = resolve) });
  app.select('one', 'two');
  const pending = app.click('batch');
  await new Promise(setImmediate);
  assert.match(app.html(), /테스트 광고를 불러오고/);
  await app.click('batch');
  assert.deepEqual(app.calls, [['authorize', undefined]]);
  finish({ earned: true });
  await pending;
  assert.deepEqual(app.calls, [['authorize', undefined], ['batch','one','two']]);
});

for (const [name, options, text] of [
  ['declined', { accept: false }, /정리를 취소했습니다/],
  ['no consent', { consent: false }, /개인정보 설정을 확인해야/],
  ['closed early', { reward: async () => ({ earned: false }) }, /삭제는 시작하지/],
  ['network', { reward: async () => { throw Error('AD_LOAD_FAILED_2'); } }, /광고 코드 2/],
  ['no fill', { reward: async () => { throw Error('AD_LOAD_FAILED_3'); } }, /제공할 광고가 없어요/],
  ['timeout', { reward: async () => { throw Error('AD_LOAD_TIMEOUT'); } }, /광고 응답이 지연/]
]) test('preserve selected apps on ' + name, async () => {
  const app = await openApp(options);
  app.select('one', 'two');
  await app.click('batch');
  assert.deepEqual(app.calls, [['authorize', undefined]]);
  assert.match(app.html(), text);
  assert.match(app.html(), /2개 선택/);
});

test('existing pass skips advertising', async () => {
  const app = await openApp({ pass: true });
  app.select('one', 'two');
  await app.click('batch');
  assert.deepEqual(app.calls, [['authorize',undefined], ['batch','one','two']]);
  assert.doesNotMatch(app.html(), /data-act="buy"/);
});

test('production needs server verification and has no demo option', async () => {
  const app = await openApp({ mode: 'production' });
  assert.doesNotMatch(app.html(), /테스트 광고 보기/);
  app.select('one','two');
  await app.click('batch');
  assert.deepEqual(app.calls, [['authorize',undefined], ['reward',false,'ssv'], ['authorize','ssv'], ['batch','one','two']]);
});

test('missing product can be rechecked, only Play price unlocks checkout, verify purchase and restore', async () => {
  let listed = false;
  const app = await openApp({ product: async () => {
    if (!listed) throw Error('PRODUCT_UNAVAILABLE_3');
    return { price: '₩1,900' };
  } });
  assert.match(app.html(), /상품 다시 확인/);
  assert.match(app.html(), /Google Play에서 광고 제거 상품을 찾지 못했어요/);
  assert.doesNotMatch(app.html(), /data-act="buy"|PRODUCT_UNAVAILABLE|상품 코드|현재 계정/);
  await app.click('buy');
  assert.deepEqual(app.calls, []);
  listed = true;
  await app.click('product');
  assert.match(app.html(), /광고 영구 제거 · ₩1,900/);
  await app.click('buy');
  await app.click('restore');
  assert.deepEqual(app.calls, [['buy','₩1,900','account'], ['verify','purchase'], ['verify','restored']]);
});

test('Play found a product without a matching offer, or the network failed', async () => {
  const app = await openApp({ product: async () => { throw Error('PRODUCT_UNAVAILABLE_4'); } });
  assert.match(app.html(), /구매 옵션이 없어요/);
  assert.doesNotMatch(app.html(), /찾지 못했어요|상품 코드|data-act="buy"/);
  assert.match(rules.monetizationError('BILLING_NETWORK'), /연결이 끊어졌어요/);
});

test('registration retries once and unexpected server responses never unlock deletion', async () => {
  let registrations = 0;
  const register = async () => registrations++;
  await assert.rejects(rules.needsReward(async () => { throw Error('DEVICE_REQUIRED'); }, register), /DEVICE_REQUIRED/);
  assert.equal(registrations, 1);
  await assert.rejects(rules.needsReward(async () => ({ authorized: false }), register), /정리 권한/);
});
