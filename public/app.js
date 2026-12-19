const app = document.querySelector('#app');
const path = location.pathname.replace(/\/$/, '') || '/';
const shop = path === '/loja-2' ? 2 : 1;
const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
const fmt = new Intl.DateTimeFormat('pt-PT', {
  day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Lisbon'
});
const when = date => fmt.format(new Date(date)).replace(', ', ' às ') + ' (hora de Portugal continental)';
const escape = value => String(value ?? '').replace(/[&<>"']/g, char => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
})[char]);

async function api(url, data) {
  const response = await fetch(url, data === undefined ? undefined : {
    method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Roleta-Request': '1' },
    body: JSON.stringify(data)
  });
  const result = await response.json();
  if (!response.ok) throw Object.assign(new Error(result.error), { status: response.status });
  return result;
}

const photoUrl = id => '/brindes/' + encodeURIComponent(id) + '.webp';

function prizePhoto(prize, className) {
  return `<img class="${className}" src="${photoUrl(prize.id)}" alt="" width="160" height="160">`;
}

function wheel(canvas, options, photos) {
  const context = canvas.getContext('2d');
  const center = 400;
  const radius = 387;
  const arc = 2 * Math.PI / (options.length || 1);
  const colors = ['#5947e6', '#1d30ab', '#9165ed', '#2d62d9', '#4332c4', '#1944b9'];
  context.clearRect(0, 0, 800, 800);
  context.fillStyle = '#e1e4ff';
  context.beginPath();
  context.arc(center, center, 400, 0, Math.PI * 2);
  context.fill();

  const photoRadius = Math.min(53, 260 * Math.sin(Math.min(arc / 2, Math.PI / 2)));
  options.forEach(({ id, icon }, index) => {
    const start = index * arc - Math.PI / 2;
    context.beginPath();
    context.moveTo(center, center);
    context.arc(center, center, radius, start, start + arc);
    context.closePath();
    context.fillStyle = colors[index % colors.length];
    context.fill();
    context.strokeStyle = '#ffffff88';
    context.lineWidth = 2;
    context.stroke();

    const angle = start + arc / 2;
    const x = center + Math.cos(angle) * 292;
    const y = center + Math.sin(angle) * 292;
    const photo = photos.get(id);
    if (photo?.complete && photo.naturalWidth) {
      context.save();
      context.beginPath();
      context.arc(x, y, photoRadius, 0, Math.PI * 2);
      context.clip();
      context.fillStyle = '#fff';
      context.fillRect(x - photoRadius, y - photoRadius, photoRadius * 2, photoRadius * 2);
      const scale = photoRadius * 1.7 / Math.max(photo.naturalWidth, photo.naturalHeight);
      const width = photo.naturalWidth * scale;
      const height = photo.naturalHeight * scale;
      context.drawImage(photo, x - width / 2, y - height / 2, width, height);
      context.restore();
    } else {
      context.font = '48px sans-serif';
      context.textAlign = 'center';
      context.textBaseline = 'middle';
      context.fillText(icon, x, y);
    }
  });

  for (let index = 0; index < 48; index++) {
    const angle = index * Math.PI / 24;
    context.beginPath();
    context.arc(center + Math.cos(angle) * 393, center + Math.sin(angle) * 393, 2.5, 0, Math.PI * 2);
    context.fillStyle = '#493ec0';
    context.fill();
  }
}

async function storePage() {
  const endpoint = '/api/lojas/' + shop;
  const initial = await api(endpoint);
  app.innerHTML = `
    <div class="layout">
      <section class="hero" aria-label="Roleta de brindes">
        <span class="hero-title">✦ &nbsp; ROLETA DE ANIVERSÁRIO</span>
        <div class="wheel-wrap" aria-hidden="true">
          <canvas width="800" height="800"></canvas><i class="pointer"></i><span class="wheel-center">✦</span>
        </div>
        <div class="empty-display" hidden aria-hidden="true">150 €</div>
        <p class="hero-note"></p>
        <details class="available"><summary>Ver fotos dos brindes disponíveis</summary><ul class="prize-gallery"></ul></details>
      </section>
      <section class="card">
        <span class="shop">Loja ${shop}</span>
        <div id="entry">
          <h1>Gire a roleta.<br><em>Ganhe um brinde.</em></h1>
          <p class="lede">Celebre os 21 anos da Linha Óptica e participe também no sorteio de um voucher.</p>
          <div class="voucher"><span class="voucher-icon" aria-hidden="true">€</span><div><strong>Voucher de 150 €</strong><small>Sorteio a partir de ${escape(when(initial.drawAt))}</small></div></div>
          <form>
            <label class="field">Nome completo<input name="name" autocomplete="name" maxlength="100" placeholder="O seu nome" required></label>
            <label class="field">WhatsApp<input type="tel" name="phone" autocomplete="tel" maxlength="30" placeholder="+351 912 345 678" required></label>
            <label class="check"><input type="checkbox" name="accepted" required><span>${escape(initial.consent)}</span></label>
            <button type="submit" class="primary full"></button>
            <p class="fine">Uma participação por número em toda a campanha.</p>
          </form>
          <p class="message" role="alert"></p>
        </div>
        <div class="result" aria-live="polite" hidden></div>
      </section>
    </div>`;
  const form = app.querySelector('form');
  const button = form.querySelector('button');
  const canvas = app.querySelector('canvas');
  const message = app.querySelector('.message');
  const resultBox = app.querySelector('.result');
  const gallery = app.querySelector('.prize-gallery');
  const photos = new Map();
  let wheelOptions = [];
  let busy = false;
  let completed = false;
  let retry;

  function display({ prizes, closed }) {
    const hasPrizes = prizes.length > 0;
    app.querySelector('.wheel-wrap').hidden = !hasPrizes;
    app.querySelector('.empty-display').hidden = hasPrizes;
    app.querySelector('.hero-note').textContent = hasPrizes ?
      'Uma volta, um brinde e a oportunidade de ganhar 150 €.' : 'Os brindes desta loja esgotaram.';
    app.querySelector('.available').hidden = !hasPrizes;
    if (prizes.map(item => item.id).join(',') !== wheelOptions.map(item => item.id).join(',')) {
      gallery.innerHTML = prizes.map(prize =>
        `<li>${prizePhoto(prize, 'gallery-photo')}<span>${escape(prize.name)}</span></li>`
      ).join('');
    }
    wheelOptions = prizes;
    if (hasPrizes) wheel(canvas, wheelOptions, photos);
    form.hidden = closed;
    if (closed) message.textContent = 'As inscrições estão encerradas.';
    else if (!hasPrizes) {
      app.querySelector('h1').innerHTML = 'Ainda pode<br><em>ganhar 150 €.</em>';
      app.querySelector('.lede').textContent = 'Inscreva-se no sorteio do voucher de aniversário da Linha Óptica.';
    }
    button.textContent = hasPrizes ? '✦  Girar a roleta' : 'Inscrever-me no sorteio de 150 €';
  }

  display(initial);
  Promise.all(initial.prizes.map(async ({ id }) => {
    const photo = new Image();
    photo.src = photoUrl(id);
    photos.set(id, photo);
    await photo.decode().catch(() => {});
  })).then(() => {
    if (wheelOptions.length) wheel(canvas, wheelOptions, photos);
  });
  if (initial.demo) {
    form.innerHTML = '<button type="submit" class="primary full">✦ Girar a roleta de demonstração</button>' +
      '<p class="fine">Demonstração para revisão. Nenhuma participação é registada.</p>';
    const demoButton = form.querySelector('button');
    form.onsubmit = async event => {
      event.preventDefault();
      if (demoButton.disabled) return;
      demoButton.disabled = true;
      const index = Math.floor(Math.random() * initial.prizes.length);
      const prize = initial.prizes[index];
      if (!reducedMotion.matches) {
        const angle = 360 * (index + .5) / initial.prizes.length;
        canvas.style.transform = 'rotate(' + (1800 - angle) + 'deg)';
        await new Promise(resolve => setTimeout(resolve, 3000));
      }
      resultBox.hidden = false;
      app.querySelector('#entry').hidden = true;
      resultBox.innerHTML = prizePhoto(prize, 'result-photo') +
        '<h2 tabindex="-1">' + escape(prize.name) + '</h2><p class="lede">Resultado de demonstração.</p>' +
        '<button class="secondary" type="button">Voltar ao início</button>';
      resultBox.querySelector('button').onclick = () => location.reload();
      resultBox.querySelector('h2').focus();
    };
    return;
  }
  const refresh = setInterval(async () => {
    if (busy || completed) return;
    try {
      const current = await api(endpoint);
      if (!busy && !completed) display(current);
    } catch { /* The next refresh retries. */ }
  }, 5000);

  form.addEventListener('submit', async event => {
    event.preventDefault();
    if (busy || completed) return;
    const values = new FormData(form);
    const name = values.get('name');
    const phone = values.get('phone');
    if (retry?.name !== name || retry?.phone !== phone) retry = { name, phone, requestId: crypto.randomUUID() };
    busy = true;
    button.disabled = true;
    message.textContent = '';
    try {
      const result = await api(endpoint + '/participar', { ...retry, accepted: values.has('accepted') });
      completed = true;
      clearInterval(refresh);
      if (result.prize && !reducedMotion.matches) {
        display({ prizes: result.options, closed: false });
        const index = result.options.findIndex(item => item.id === result.prize.id);
        const angle = 360 * (index + .5) / result.options.length;
        requestAnimationFrame(() => { canvas.style.transform = 'rotate(' + (1800 - angle) + 'deg)'; });
        await new Promise(resolve => setTimeout(resolve, 3000));
      }
      canvas.style.transition = 'none';
      canvas.style.transform = '';
      display({ prizes: result.remaining, closed: false });
      app.querySelector('#entry').hidden = true;
      resultBox.hidden = false;
      resultBox.innerHTML = `
        ${result.prize ? prizePhoto(result.prize, 'result-photo') : '<div class="result-icon" aria-hidden="true">🎟️</div>'}
        <h2 tabindex="-1">${result.prize ? 'Parabéns!' : 'Inscrição confirmada!'}</h2>
        ${result.prize ? '<p class="lede">O seu brinde é <strong>' + escape(result.prize.name) + '</strong>.</p>' : ''}
        <p class="lede">A sua participação no sorteio do voucher de 150 € ficou registada.</p>
        <button class="secondary" type="button">Voltar ao início</button>`;
      form.reset();
      resultBox.querySelector('button').onclick = () => location.reload();
      resultBox.querySelector('h2').focus();
    } catch (error) {
      message.textContent = error.status ? error.message : 'Não foi possível concluir. Tente novamente.';
    } finally {
      busy = false;
      button.disabled = false;
    }
  });
}

function login() {
  app.innerHTML = `<section class="card center-card"><h1>Área da equipa</h1>
    <p class="lede">Entre para consultar a campanha da Linha Óptica.</p>
    <form><label class="field">Palavra-passe<input name="password" type="password" autocomplete="current-password" required></label>
    <button class="primary">Entrar</button><p class="message" role="alert"></p></form></section>`;
  const form = app.querySelector('form');
  form.onsubmit = async event => {
    event.preventDefault();
    const button = form.querySelector('button');
    button.disabled = true;
    try {
      await api('/api/admin/login', { password: new FormData(form).get('password') });
      await adminPage();
    } catch (error) {
      if (form.isConnected) form.querySelector('.message').textContent = error.message;
    } finally {
      button.disabled = false;
    }
  };
}

function table(headers, rows, empty, actions) {
  if (!rows.length) return '<p class="lede">' + escape(empty) + '</p>';
  return '<div class="table-wrap"><table><thead><tr>' + headers.map(label => '<th scope="col">' + label + '</th>').join('') +
    (actions ? '<th scope="col">Ações</th>' : '') + '</tr></thead><tbody>' +
    rows.map((row, index) => '<tr>' + row.map(value => '<td>' + escape(value) + '</td>').join('') +
      (actions ? '<td>' + actions(index) + '</td>' : '') + '</tr>').join('') +
    '</tbody></table></div>';
}

async function adminPage(selectedShop = '', notice = '') {
  try {
    if (path === '/admin/sorteio') return await drawPage();
    const data = await api('/api/admin/painel');
    const prize = new Map(data.catalog.map(item => [item.id, item.name]));
    const assigned = new Map();
    for (const row of data.participants) {
      if (!row.prize) continue;
      const key = row.shop + ':' + row.prize;
      assigned.set(key, (assigned.get(key) ?? 0) + 1);
    }
    app.innerHTML = `<div class="admin">
      <section class="card"><span class="shop">Linha Óptica</span><h1>Painel da campanha</h1>
        <div class="actions"><a class="primary" href="/admin/sorteio">Abrir sorteio do voucher</a>
        <button class="secondary" id="logout">Sair</button></div>
        <p class="message" role="alert"></p><p class="notice" role="status">${escape(notice)}</p>
        ${data.winner ? '<p>Vencedor do voucher <strong>' + escape(data.winner.name) + '</strong> · ' + escape(data.winner.phone) + '</p>' : ''}
      </section>
      <div class="card"><div class="toolbar"><label for="filter">Filtrar por loja</label>
      <select id="filter"><option value="">Todas as lojas</option><option value="1">Loja 1</option><option value="2">Loja 2</option></select></div>
      <div class="metrics"></div><h2>Participantes</h2><div id="people"></div></div>
      <section class="card"><h2>Estoque de brindes</h2><div id="stock"></div></section>
      ${data.invalidatedDraws?.length ? `<section class="card"><h2>Resultados invalidados do voucher</h2>
        ${table(['Nome', 'Motivo', 'Invalidado em'], data.invalidatedDraws.map(
          result => [result.name, result.reason, when(result.invalidatedAt)]
        ), '')}</section>` : ''}
      <dialog class="participant-dialog" aria-labelledby="participant-dialog-title"></dialog>
    </div>`;
    const filter = app.querySelector('#filter');
    filter.value = selectedShop;
    const peopleTable = app.querySelector('#people');
    const dialog = app.querySelector('.participant-dialog');

    function openParticipant(person, action) {
      const editing = action === 'edit';
      const title = editing ? 'Editar cadastro' : 'Excluir cadastro';
      dialog.innerHTML = `<form>
        <h2 id="participant-dialog-title">${title}</h2>
        ${editing ? `
          <label class="field">Nome completo<input name="name" maxlength="100" required value="${escape(person.name)}"></label>
          <label class="field">WhatsApp<input type="tel" name="phone" maxlength="30" required value="${escape(person.phone)}"></label>`
          : `<p>Ao excluir o cadastro de <strong>${escape(person.name)}</strong>, a pessoa sai da lista do voucher e o número pode participar novamente enquanto a campanha estiver aberta.</p>
          ${person.prize ? '<label class="check"><input type="checkbox" name="returnPrize">Devolver ao estoque o brinde que ficou na loja</label>' : ''}`}
        <p class="message" role="alert"></p>
        <div class="actions">
          <button type="button" class="secondary cancel-participant" autofocus>Cancelar</button>
          <button type="submit" class="primary${editing ? '' : ' danger'}">${editing ? 'Guardar alterações' : 'Excluir cadastro'}</button>
        </div>
      </form>`;
      const form = dialog.querySelector('form');
      const submit = form.querySelector('[type=submit]');
      const cancel = form.querySelector('.cancel-participant');
      const errorText = form.querySelector('.message');
      cancel.onclick = () => dialog.close();
      dialog.oncancel = event => {
        if (submit.disabled) event.preventDefault();
      };
      form.onsubmit = async event => {
        event.preventDefault();
        if (submit.disabled) return;
        const values = new FormData(form);
        submit.disabled = true;
        cancel.disabled = true;
        errorText.textContent = '';
        try {
          await api('/api/admin/participantes/' + encodeURIComponent(person.id), {
            action, name: values.get('name'), phone: values.get('phone'), returnPrize: values.has('returnPrize')
          });
        } catch (error) {
          if (error.status === 401) {
            dialog.close();
            login();
            return;
          }
          errorText.textContent = error.message || 'Tente novamente.';
          submit.disabled = false;
          cancel.disabled = false;
          return;
        }
        dialog.close();
        try {
          await adminPage(filter.value, editing ? 'Cadastro atualizado.' : 'Cadastro excluído.');
        } catch {
          peopleTable.querySelectorAll('button').forEach(button => { button.disabled = true; });
          app.querySelector('.message').textContent = 'Alteração guardada. Recarregue o painel para atualizar a lista.';
        }
      };
      dialog.showModal();
    }

    peopleTable.onclick = event => {
      const control = event.target.closest('button[data-action]');
      if (!control) return;
      const person = data.participants.find(row => row.id === control.dataset.id);
      if (person) openParticipant(person, control.dataset.action);
    };

    function update() {
      const match = row => !filter.value || Number(filter.value) === row.shop;
      const people = data.participants.filter(match);
      const stock = data.stock.filter(match);
      app.querySelector('.metrics').innerHTML = [
        [people.length, 'Inscrições para o voucher'],
        [people.filter(row => row.prize).length, 'Brindes atribuídos'],
        [stock.reduce((sum, row) => sum + row.remaining, 0), 'Brindes disponíveis']
      ].map(([value, name]) => '<div><strong>' + value + '</strong>' + name + '</div>').join('');
      peopleTable.innerHTML = table(['Nome', 'WhatsApp', 'Loja', 'Brinde', 'Aceite registado'],
        people.map(row => [row.name, row.phone, 'Loja ' + row.shop, prize.get(row.prize) ?? 'Só voucher',
          when(row.created_at)]), 'Ainda não há inscrições.', index => {
          const person = people[index];
          const id = escape(person.id);
          const edit = `<button class="secondary small-action" data-id="${id}" data-action="edit">Editar</button>`;
          const remove = `<button class="secondary small-action remove-action" data-id="${id}" data-action="delete">Excluir</button>`;
          return `<div class="actions">${edit}${person.phone === data.winner?.phone ? '' : remove}</div>`;
        });
      app.querySelector('#stock').innerHTML = table(['Loja', 'Brinde', 'Inicial', 'Sorteado', 'Disponível'],
        stock.map(row => ['Loja ' + row.shop, prize.get(row.prize) ?? row.prize, row.initial,
          assigned.get(row.shop + ':' + row.prize) ?? 0, row.remaining]), 'Sem brindes.');
    }
    filter.onchange = update;
    update();
    app.querySelector('#logout').onclick = async () => {
      try {
        await api('/api/admin/logout', {});
        login();
      } catch (error) {
        app.querySelector('.message').textContent = error.message;
      }
    };
  } catch (error) {
    if (error.status === 401) login();
    else throw error;
  }
}

async function drawPage() {
  const data = await api('/api/admin/sorteio');
  app.innerHTML = `<div class="admin"><section class="card draw-screen"><div>
    <span class="hero-title">✦ &nbsp; VOUCHER DE 150 €</span>
    <h1 aria-live="polite">Sorteio de aniversário</h1>
    <p class="lede">Disponível a partir de ${escape(when(data.drawAt))}</p>
    <button class="primary" id="start-draw">Iniciar sorteio</button>
    <p class="message" role="alert"></p>
    </div></section>
    <div class="actions">
      <a class="secondary" href="/admin">Voltar ao painel</a>
      <button class="secondary" id="replace-draw" hidden>Invalidar e sortear novamente</button>
    </div>
    <dialog class="participant-dialog" aria-labelledby="replace-draw-title"><form>
      <h2 id="replace-draw-title">Sortear outro vencedor</h2>
      <p>Indique por que o nome sorteado não é elegível. O resultado anterior fica no histórico e a pessoa é excluída dos próximos sorteios deste voucher.</p>
      <label class="field">Motivo<input name="reason" maxlength="240" required></label>
      <p class="message" role="alert"></p>
      <div class="actions">
        <button class="secondary" type="button" id="cancel-replacement">Cancelar</button>
        <button class="primary danger" type="submit">Confirmar e sortear</button>
      </div>
    </form></dialog>
    </div>`;
  const title = app.querySelector('h1');
  const start = app.querySelector('#start-draw');
  const replace = app.querySelector('#replace-draw');
  const message = app.querySelector('.draw-screen .message');
  const dialog = app.querySelector('dialog');
  const form = dialog.querySelector('form');
  const cancel = form.querySelector('#cancel-replacement');
  const submit = form.querySelector('[type=submit]');
  const dialogMessage = form.querySelector('.message');
  let winnerId = data.winnerId;
  let clock;

  function reveal(result) {
    winnerId = result.winnerId;
    title.textContent = result.winner;
    app.querySelector('.lede').textContent = 'Vencedor do voucher Linha Óptica';
    start.hidden = true;
    replace.hidden = false;
  }

  async function runDraw(body) {
    const result = await api('/api/admin/sorteio', body);
    if (dialog.open) dialog.close();
    start.hidden = true;
    replace.hidden = true;
    title.textContent = 'A sortear…';
    if (!reducedMotion.matches) await new Promise(resolve => setTimeout(resolve, 1550));
    reveal(result);
  }

  cancel.onclick = () => dialog.close();
  dialog.oncancel = event => {
    if (submit.disabled) event.preventDefault();
  };
  replace.onclick = () => {
    form.reset();
    dialogMessage.textContent = '';
    dialog.showModal();
  };
  form.onsubmit = async event => {
    event.preventDefault();
    submit.disabled = true;
    cancel.disabled = true;
    dialogMessage.textContent = '';
    try {
      await runDraw({ replaceWinnerId: winnerId, reason: new FormData(form).get('reason') });
    } catch (error) {
      dialogMessage.textContent = error.message;
    } finally {
      submit.disabled = false;
      cancel.disabled = false;
    }
  };

  if (data.winner) return reveal(data);
  if (data.demo) {
    start.disabled = true;
    message.textContent = 'Demonstração. O sorteio oficial está indisponível.';
    return;
  }
  const unlock = () => {
    start.disabled = Date.now() < new Date(data.drawAt).getTime();
    if (!start.disabled) clearInterval(clock);
  };
  clock = setInterval(unlock, 1000);
  unlock();
  start.onclick = async () => {
    start.disabled = true;
    message.textContent = '';
    try {
      await runDraw({});
    } catch (error) {
      message.textContent = error.message;
      unlock();
    }
  };
}

try {
  if (path.startsWith('/admin')) await adminPage();
  else if (path === '/') {
    app.innerHTML = `<section class="card center-card"><span class="shop">Aniversário Linha Óptica</span>
      <h1>Roleta de <em>aniversário.</em></h1><p class="lede">Abra a roleta da loja onde vai participar.</p>
      <div class="actions"><a class="primary" href="/loja-1">Loja 1</a><a class="secondary" href="/loja-2">Loja 2</a></div></section>`;
  } else await storePage();
} catch (error) {
  app.innerHTML = '<div class="card center-card"><h2>Não foi possível carregar a página.</h2><p role="alert">' +
    escape(error.message) + '</p><a class="secondary" href="' + escape(path) + '">Tentar novamente</a></div>';
}
