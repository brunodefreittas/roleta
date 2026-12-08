import { test } from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { randomUUID } from 'node:crypto';
import { openDatabase } from '../database.js';
import { createApp } from '../index.js';

test('campanha partilhada: estoque, duplicados, inscrição e sorteio', async t => {
  const database = openDatabase({ directory: 'memory://' });
  const drawAt = new Date(Date.now() + 3600000);
  const server = createApp({ database, drawAt, password: 'testing-password' }).listen(0);
  t.after(async () => {
    await new Promise(resolve => server.close(resolve));
    await database.close();
  });
  await once(server, 'listening');
  const base = 'http://127.0.0.1:' + server.address().port;
  let cookie;
  async function call(path, body) {
    const headers = cookie ? { cookie } : {};
    if (body !== undefined) {
      headers['Content-Type'] = 'application/json';
      headers['X-Roleta-Request'] = '1';
    }
    const response = await fetch(base + path, { headers, method: body === undefined ? 'GET' : 'POST',
      body: body === undefined ? undefined : JSON.stringify(body) });
    return { status: response.status, data: await response.json(), cookie: response.headers.get('set-cookie') };
  }
  const participant = (name, phone) => ({ name, phone, accepted: true, requestId: randomUUID() });
  const enter = (shop, body) => call('/api/lojas/' + shop + '/participar', body);
  assert.equal((await call('/api/admin/painel')).status, 401);
  assert.equal((await call('/api/lojas/1')).data.prizes.length, 19);
  const login = await call('/api/admin/login', { password: 'testing-password' });
  assert.equal(login.status, 200);
  cookie = login.cookie.split(';')[0];
  const initial = (await call('/api/admin/painel')).data.stock;
  assert.equal(initial.filter(row => row.shop === 1).reduce((sum, row) => sum + row.remaining, 0), 128);
  assert.equal(initial.filter(row => row.shop === 2).reduce((sum, row) => sum + row.remaining, 0), 66);

  await database.query("UPDATE inventory SET remaining=CASE WHEN prize='mochila' THEN 1 ELSE 0 END WHERE shop=1");
  const invalid = await enter(1, { ...participant('Ana', '912345678'), accepted: false });
  assert.equal(invalid.status, 400);
  const a = participant('Ana', '912345678');
  const b = participant('Bruno', '+351 923 456 789');
  const candidates = await Promise.all([enter(1, a), enter(1, b)]);
  assert.deepEqual(candidates.map(item => item.status), [200, 200]);
  assert.equal(candidates.filter(item => item.data.prize?.id === 'mochila').length, 1);
  assert.equal(candidates.filter(item => item.data.prize === null).length, 1);
  assert.deepEqual((await call('/api/lojas/1')).data.prizes, []);
  assert.equal((await call('/api/lojas/2')).data.prizes.length, 19);
  assert.equal((await enter(2, participant('Ana', '00351912345678'))).status, 409);
  assert.deepEqual((await enter(1, a)).data.prize, candidates[0].data.prize);
  assert.equal((await call('/api/admin/sorteio', {})).status, 409);

  const carla = participant('Carla', '934567890');
  const concurrent = await Promise.all([enter(1, carla), enter(2, carla)]);
  assert.deepEqual(concurrent.map(item => item.status).sort(), [200, 409]);
  drawAt.setTime(Date.now() - 1000);
  assert.equal((await enter(2, participant('Diana', '945678901'))).status, 409);
  const draws = await Promise.all([call('/api/admin/sorteio', {}), call('/api/admin/sorteio', {})]);
  assert.ok(['Ana', 'Bruno', 'Carla'].includes(draws[0].data.winner));
  assert.deepEqual(draws[0].data, draws[1].data);
  assert.deepEqual(Object.keys(draws[0].data), ['winner']);
  const panel = await call('/api/admin/painel');
  assert.equal(panel.data.participants.length, 3);
  assert.equal(panel.data.winner.name, draws[0].data.winner);
  assert.match(panel.data.winner.phone, /^\+351/);
});
