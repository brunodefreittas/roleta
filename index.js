import express from 'express';
import { createHash, createHmac, randomInt, timingSafeEqual } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { openDatabase } from './database.js';
import { consent, prizes } from './catalog.js';

const publicDirectory = fileURLToPath(new URL('./public/', import.meta.url));
const pageTemplate = readFileSync(new URL('./public/index.html', import.meta.url), 'utf8');
const production = process.env.VERCEL === '1' || process.env.NODE_ENV === 'production';
const drawDate = new Date(process.env.DRAW_AT ?? '2026-12-20T00:00:00+00:00');
const catalog = new Map(prizes.map(([id, name, icon]) => [id, { id, name, icon }]));
const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function normalizeName(input) {
  const name = typeof input === 'string' ? input.trim().replace(/\s+/g, ' ') : '';
  return name.length <= 100 && /\p{L}/u.test(name) ? name : null;
}

function normalizePhone(input) {
  if (typeof input !== 'string' || !/^\+?[\d\s().-]+$/.test(input)) return null;
  let digits = input.replace(/\D/g, '');
  if (digits.startsWith('00')) digits = digits.slice(2);
  else if (!input.startsWith('+') && digits.length === 9) digits = '351' + digits;
  return /^[1-9]\d{7,14}$/.test(digits) ? '+' + digits : null;
}

function safeEqual(a, b) {
  const digest = value => createHash('sha256').update(value).digest();
  return timingSafeEqual(digest(a), digest(b));
}

export function createApp({
  database,
  drawAt = drawDate,
  password = process.env.ADMIN_PASSWORD ?? (production || process.env.DATABASE_URL ? '' : 'demo-roleta-local'),
  secureCookie = production,
  demo = process.env.ROLETA_DEMO === '1'
} = {}) {
  const app = express();
  let db = database;
  const getDb = () => db ??= openDatabase({ url: process.env.DATABASE_URL, production });
  const sign = value => createHmac('sha256', password).update(value).digest('hex');
  const cookie = (value, lifetime) => 'roleta_admin=' + value +
    '; HttpOnly; SameSite=Strict; Path=/api/admin; Max-Age=' + lifetime + (secureCookie ? '; Secure' : '');
  const date = () => drawAt.toISOString();
  const closed = () => Date.now() >= drawAt.getTime();
  const inventory = async (tx, shop) => {
    const { rows } = await tx.query(
      'SELECT prize FROM inventory WHERE shop=$1 AND remaining>0 ORDER BY prize', [shop]
    );
    return rows.map(({ prize }) => catalog.get(prize));
  };

  const demoStock = prizes.flatMap(([prize, , , first, second]) => [
    { shop: 1, prize, initial: first, remaining: first },
    { shop: 2, prize, initial: second, remaining: second }
  ]);

  app.disable('x-powered-by');
  app.use((req, res, next) => {
    res.set({
      'X-Content-Type-Options': 'nosniff',
      'Referrer-Policy': 'no-referrer',
      'Content-Security-Policy': "default-src 'self'; style-src 'self' 'unsafe-inline'; font-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'"
    });
    next();
  });
  app.use('/api', express.json({ limit: '8kb' }), (req, res, next) => {
    res.set('Cache-Control', 'no-store');
    if (req.method === 'POST' && req.get('X-Roleta-Request') !== '1') {
      return res.status(403).json({ error: 'Pedido inválido.' });
    }
    next();
  });

  app.get('/api/lojas/:shop', async (req, res) => {
    const shop = Number(req.params.shop);
    if (![1, 2].includes(shop)) return res.sendStatus(404);
    const options = demo ? [...catalog.values()] : await inventory(getDb(), shop);
    res.json({ shop, prizes: options, drawAt: date(), closed: !demo && closed(), consent, demo });
  });

  app.post('/api/lojas/:shop/participar', async (req, res) => {
    const shop = Number(req.params.shop);
    if (![1, 2].includes(shop)) return res.sendStatus(404);
    if (demo) return res.status(403).json({ error: 'A demonstração não regista participações.' });
    const { name, phone, accepted, requestId } = req.body ?? {};
    const cleanName = normalizeName(name);
    const cleanPhone = normalizePhone(phone);
    if (!cleanName || !cleanPhone || accepted !== true || typeof requestId !== 'string' || !uuidPattern.test(requestId)) {
      return res.status(400).json({ error: 'Verifique o nome, o número de WhatsApp e o aceite.' });
    }

    const result = await getDb().transaction(async tx => {
      const { rows: [campaign] } = await tx.query('SELECT * FROM campaign WHERE singleton FOR UPDATE');
      const { rows: [existing] } = await tx.query(
        'SELECT shop, prize, request_id, name FROM participants WHERE phone=$1', [cleanPhone]
      );
      const options = await inventory(tx, shop);
      if (existing) {
        if (existing.request_id === requestId && existing.shop === shop && existing.name === cleanName) {
          const prize = catalog.get(existing.prize) ?? null;
          return { prize, options: prize && !options.some(item => item.id === prize.id) ? [...options, prize] : options, remaining: options };
        }
        return { status: 409, error: 'Este WhatsApp já participou na campanha.' };
      }
      if (closed() || campaign.drawn_at) return { status: 409, error: 'As inscrições estão encerradas.' };
      const prize = options.length ? options[randomInt(options.length)] : null;
      if (prize) {
        await tx.query('UPDATE inventory SET remaining=remaining-1 WHERE shop=$1 AND prize=$2', [shop, prize.id]);
      }
      await tx.query(
        'INSERT INTO participants (phone,name,shop,prize,consent,request_id) VALUES ($1,$2,$3,$4,$5,$6)',
        [cleanPhone, cleanName, shop, prize?.id ?? null, consent, requestId]
      );
      return { prize, options, remaining: await inventory(tx, shop) };
    });
    res.status(result.status ?? 200).json(result);
  });

  app.post('/api/admin/login', async (req, res) => {
    if (!password || (secureCookie && password.length < 16)) {
      return res.status(503).json({ error: 'Configure ADMIN_PASSWORD com pelo menos 16 caracteres.' });
    }
    if (typeof req.body?.password !== 'string' || !safeEqual(req.body.password, password)) {
      await delay(500);
      return res.status(401).json({ error: 'Palavra-passe incorreta.' });
    }
    const lifetime = 8 * 60 * 60;
    const expires = String(Date.now() + lifetime * 1000);
    res.set('Set-Cookie', cookie(expires + '.' + sign(expires), lifetime)).json({ ok: true });
  });

  app.use('/api/admin', (req, res, next) => {
    const token = req.headers.cookie?.match(/(?:^|; )roleta_admin=([^;]+)/)?.[1] ?? '';
    const [expires, signature] = token.split('.');
    if (!password || !signature || !(Number(expires) > Date.now()) || !safeEqual(signature, sign(expires))) {
      return res.status(401).json({ error: 'Entre no painel para continuar.' });
    }
    next();
  });

  app.post('/api/admin/logout', (req, res) => res.set('Set-Cookie', cookie('', 0)).json({ ok: true }));

  app.get('/api/admin/painel', async (req, res) => {
    if (demo) return res.json({
      demo, participants: [], stock: demoStock, catalog: [...catalog.values()], drawAt: date()
    });
    const { participants, stock, winner, invalidatedDraws } = await getDb().transaction(async tx => {
      const { rows: [campaign] } = await tx.query(
        'SELECT invalidated_draws FROM campaign WHERE singleton FOR SHARE'
      );
      const participants = (await tx.query(
        'SELECT request_id AS id,name,phone,shop,prize,consent,created_at FROM participants ORDER BY created_at DESC'
      )).rows;
      const stock = (await tx.query('SELECT * FROM inventory ORDER BY shop, prize')).rows;
      const [winner] = (await tx.query(
        'SELECT participants.name, participants.phone, campaign.drawn_at FROM campaign JOIN participants ON phone=winner_phone'
      )).rows;
      return { participants, stock, winner, invalidatedDraws: campaign.invalidated_draws };
    });
    res.json({ participants, stock, winner, invalidatedDraws, catalog: [...catalog.values()], drawAt: date() });
  });

  app.post('/api/admin/participantes/:id', async (req, res) => {
    if (demo) return res.status(403).json({ error: 'A demonstração não altera cadastros.' });
    const { id } = req.params;
    const { action, name, phone, returnPrize } = req.body ?? {};
    if (!uuidPattern.test(id) || !['edit', 'delete'].includes(action)) {
      return res.status(400).json({ error: 'Pedido inválido.' });
    }
    const cleanName = normalizeName(name);
    const cleanPhone = normalizePhone(phone);
    if (action === 'edit' && (!cleanName || !cleanPhone)) {
      return res.status(400).json({ error: 'Verifique o nome e o número de WhatsApp.' });
    }

    const result = await getDb().transaction(async tx => {
      const { rows: [campaign] } = await tx.query('SELECT winner_phone FROM campaign WHERE singleton FOR UPDATE');
      const { rows: [person] } = await tx.query(
        'SELECT phone, shop, prize FROM participants WHERE request_id=$1', [id]
      );
      if (!person) return { status: 404, error: 'Este cadastro já não existe.' };
      const isWinner = campaign.winner_phone === person.phone;

      if (action === 'edit') {
        const { rows: [duplicate] } = await tx.query(
          'SELECT 1 FROM participants WHERE phone=$1 AND request_id<>$2', [cleanPhone, id]
        );
        if (duplicate) return { status: 409, error: 'Este WhatsApp já pertence a outro cadastro.' };
        await tx.query('UPDATE participants SET name=$1, phone=$2 WHERE request_id=$3', [cleanName, cleanPhone, id]);
        if (isWinner && cleanPhone !== person.phone) {
          await tx.query('UPDATE campaign SET winner_phone=$1 WHERE singleton', [cleanPhone]);
        }
        return { ok: true };
      }

      if (isWinner) return { status: 409, error: 'O sorteio do voucher já foi realizado. Edite o cadastro do vencedor para corrigir os dados.' };
      if (returnPrize === true && person.prize) {
        const { rows: [restored] } = await tx.query(
          'UPDATE inventory SET remaining=remaining+1 WHERE shop=$1 AND prize=$2 AND remaining<initial RETURNING prize',
          [person.shop, person.prize]
        );
        if (!restored) return { status: 409, error: 'O estoque deste brinde já está no limite inicial.' };
      }
      await tx.query('DELETE FROM participants WHERE request_id=$1', [id]);
      return { ok: true };
    });
    res.status(result.status ?? 200).json(result);
  });

  const drawInfo = `
    SELECT p.name, p.request_id AS winner_id, c.drawn_at, c.invalidated_draws
    FROM campaign c LEFT JOIN participants p ON p.phone=c.winner_phone WHERE c.singleton
  `;
  app.get('/api/admin/sorteio', async (req, res) => {
    if (demo) return res.json({ demo, winner: null, drawAt: date(), ready: false });
    const { rows: [result] } = await getDb().query(drawInfo);
    res.json({ winner: result.name, winnerId: result.winner_id, drawAt: date(), ready: closed() });
  });

  app.post('/api/admin/sorteio', async (req, res) => {
    if (demo) return res.status(403).json({ error: 'O sorteio oficial está indisponível na demonstração.' });
    if (!closed()) return res.status(409).json({ error: 'O sorteio fica disponível quando as inscrições encerrarem.' });
    const { replaceWinnerId, reason } = req.body ?? {};
    const replacement = replaceWinnerId !== undefined;
    const cleanReason = typeof reason === 'string' ? reason.trim() : '';
    if (replacement && (typeof replaceWinnerId !== 'string' || !uuidPattern.test(replaceWinnerId) ||
        !cleanReason || cleanReason.length > 240)) {
      return res.status(400).json({ error: 'Indique o motivo da invalidação (até 240 caracteres).' });
    }

    const result = await getDb().transaction(async tx => {
      await tx.query('SELECT singleton FROM campaign WHERE singleton FOR UPDATE');
      const { rows: [previous] } = await tx.query(drawInfo);
      if (!replacement && previous.winner_id) return { winner: previous.name, winnerId: previous.winner_id };
      if (replacement && previous.winner_id !== replaceWinnerId) {
        return { error: 'O resultado já mudou. Atualize a página para ver o vencedor registado.' };
      }

      const history = previous.invalidated_draws;
      if (replacement) {
        history.push({ id: previous.winner_id, name: previous.name, drawnAt: previous.drawn_at,
          reason: cleanReason, invalidatedAt: new Date().toISOString() });
      }
      const excluded = new Set(history.map(entry => entry.id));
      const { rows } = await tx.query('SELECT request_id AS id, name, phone FROM participants ORDER BY phone');
      const eligible = rows.filter(person => !excluded.has(person.id));
      if (!eligible.length) return {
        error: replacement ? 'Não há outros participantes elegíveis. O resultado atual foi mantido.' :
          'Ainda não há participantes elegíveis.'
      };

      const selected = eligible[randomInt(eligible.length)];
      await tx.query(
        'UPDATE campaign SET winner_phone=$1, drawn_at=now(), invalidated_draws=$2::jsonb WHERE singleton',
        [selected.phone, JSON.stringify(history)]
      );
      return { winner: selected.name, winnerId: selected.id };
    });
    res.status(result.error ? 409 : 200).json(result);
  });

  app.use('/api', (req, res) => res.status(404).json({ error: 'Pedido desconhecido.' }));
  for (const shop of [1, 2]) {
    const title = 'Roleta Loja ' + shop;
    const page = pageTemplate
      .replace('<title>Roleta de aniversário · Linha Óptica</title>', `<title>${title} · Linha Óptica</title>`)
      .replace('<!-- Metadados do atalho -->', `
        <link rel="manifest" href="/loja-${shop}.webmanifest">
        <link rel="apple-touch-icon" href="/marca/atalho-192.png">
        <meta name="apple-mobile-web-app-title" content="${title}">`);
    app.get('/loja-' + shop, (req, res) => res.type('html').send(page));
  }
  for (const route of ['/', '/admin', '/admin/sorteio']) {
    app.get(route, (req, res) => res.sendFile('index.html', { root: publicDirectory }));
  }
  app.use(express.static(publicDirectory, { index: false }));
  app.use((error, req, res, next) => {
    if (res.headersSent) return next(error);
    if (error.status === 400 || error.status === 413) {
      return res.status(error.status).json({ error: 'Dados inválidos ou demasiado extensos.' });
    }
    const knownDetails = ['Tenant or user not found', 'Authentication credentials are invalid',
      'password authentication failed', 'failed to connect to database'];
    const detail = knownDetails.find(value => error.message?.toLowerCase().includes(value.toLowerCase()));
    console.error('Falha ao processar pedido:', error.code ?? error.message, detail ?? '');
    res.status(503).json({ error: 'Serviço temporariamente indisponível. Tente novamente.' });
  });
  return app;
}

const app = createApp();
export default app;
if (!process.env.VERCEL && process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  app.listen(Number(process.env.PORT ?? 3000), '0.0.0.0', () => console.log('Roleta disponível.'));
}
