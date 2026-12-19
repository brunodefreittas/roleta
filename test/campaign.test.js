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
  const manage = (id, body) => call('/api/admin/participantes/' + id, body);
  assert.equal((await call('/api/admin/painel')).status, 401);
  assert.equal((await manage(randomUUID(), { action: 'delete' })).status, 401);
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
  const anaId = a.requestId;
  assert.equal((await manage(anaId, { action: 'edit', name: 'Ana', phone: b.phone })).status, 409);
  assert.equal((await manage(anaId, { action: 'edit', name: 'Ana Silva', phone: '901234567' })).status, 200);
  assert.equal((await enter(2, participant('Duplicado', '+351901234567'))).status, 409);
  const adminPanel = (await call('/api/admin/painel')).data;
  const edited = adminPanel.participants.find(row => row.id === anaId);
  assert.equal(edited.name, 'Ana Silva');
  assert.equal(edited.prize, candidates[0].data.prize?.id ?? null);
  const oldPhone = participant('Cadastro temporário', '912345678');
  assert.equal((await enter(2, oldPhone)).status, 200);
  assert.equal((await manage(oldPhone.requestId, { action: 'delete', returnPrize: true })).status, 200);
  assert.equal((await manage(oldPhone.requestId, { action: 'delete', returnPrize: true })).status, 404);
  const updated = (await call('/api/admin/painel')).data;
  assert.deepEqual(updated.stock, adminPanel.stock);
  assert.equal(updated.participants.length, 3);

  drawAt.setTime(Date.now() - 1000);
  assert.equal((await enter(2, participant('Diana', '945678901'))).status, 409);
  const draws = await Promise.all([call('/api/admin/sorteio', {}), call('/api/admin/sorteio', {})]);
  assert.ok(['Ana Silva', 'Bruno', 'Carla'].includes(draws[0].data.winner));
  assert.deepEqual(draws[0].data, draws[1].data);
  assert.deepEqual(Object.keys(draws[0].data), ['winner', 'winnerId']);
  const panel = await call('/api/admin/painel');
  assert.equal(panel.data.participants.length, 3);
  assert.equal(panel.data.winner.name, draws[0].data.winner);
  assert.match(panel.data.winner.phone, /^\+351/);
  const winner = panel.data.participants.find(row => row.phone === panel.data.winner.phone);
  assert.equal((await manage(winner.id, { action: 'delete' })).status, 409);
  assert.equal((await manage(winner.id, { action: 'edit', name: 'Nome corrigido', phone: '902345678' })).status, 200);
  const winnerAfterEdit = await call('/api/admin/sorteio');
  assert.equal(winnerAfterEdit.data.winner, 'Nome corrigido');
  assert.ok(!('phone' in winnerAfterEdit.data));

  const replace = (winnerId, reason) => call('/api/admin/sorteio', { replaceWinnerId: winnerId, reason });
  assert.equal((await replace(winner.id, '   ')).status, 400);
  const retry = await Promise.all([replace(winner.id, 'Cadastro inelegível'), replace(winner.id, 'Cadastro inelegível')]);
  assert.deepEqual(retry.map(response => response.status).sort(), [200, 409]);
  const second = retry.find(response => response.status === 200).data;
  assert.notEqual(second.winnerId, winner.id);
  const third = await replace(second.winnerId, 'Participante fora das condições');
  assert.equal(third.status, 200);
  assert.notEqual(third.data.winnerId, second.winnerId);
  assert.notEqual(third.data.winnerId, winner.id);
  assert.equal((await replace(third.data.winnerId, 'Tentativa sem candidatos')).status, 409);
  const finalPanel = (await call('/api/admin/painel')).data;
  assert.equal(finalPanel.winner.name, third.data.winner);
  assert.deepEqual(finalPanel.invalidatedDraws.map(item => [item.id, item.reason]), [
    [winner.id, 'Cadastro inelegível'], [second.winnerId, 'Participante fora das condições']
  ]);
  assert.equal(finalPanel.participants.length, 3);
});
