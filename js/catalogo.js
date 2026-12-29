/* ══════════════════════════════════════════════════
   CATÁLOGO — fichas de coquetéis lidas ao vivo do controle-gestao-main
   (dbGestao é read-only: esta tela é só consulta, nunca escreve nada.
   Cadastro/edição de coquetéis e fotos continua sempre no Gestão Main —
   aba Fichas / Fotos dos Coquetéis — pra não gerar duplicidade.)

   12-12 (pedido da Juliana): tela simplificada — card = fotos + nome, as
   fotos do mesmo coquetel ficam passando sozinhas (principal fichaFoto_<id>
   + extras fichaFoto_<chave> de f.fotosExtras); tocar no card abre a
   descrição completa (descrição, copo, ingredientes) em janela.
══════════════════════════════════════════════════ */

let _catalogoFichasCache  = [];
let _catalogoInsumosCache = [];
let _catalogoFotoCache     = {}; /* chave da foto -> base64 | null */
let _catalogoCopoFotoCache = {}; /* insumoId -> base64 | null */
let _catalogoFotos         = {}; /* fichaId -> [base64...] já carregadas, na ordem */
let _catalogoExtrasPedidos = {}; /* fichaId -> true (extras já pedidas) */
let _catalogoObserver      = null;
let _catalogoTimer         = null;
let _catalogoTick          = 0;

/* Mesmas categorias que o Gestão Main considera "fora da ficha técnica"
   (copo, material, equipe...) — não entram na lista de ingredientes. */
const CATALOGO_CATS_FORA = ['MATERIAL', 'DESCARTÁVEIS', 'KIT BARTENDER', 'EQUIPE', 'COPOS E TAÇAS'];

/* Fundos suaves dos cards, no estilo pôster (variam por coquetel). */
const CATALOGO_FUNDOS = ['#F3E3DC', '#E9EEDF', '#F5ECD7', '#EFE4E8', '#E6ECEA', '#F4E6D4'];

async function abrirCatalogo() {
  historico.push('tela-catalogo');
  mostrarTela('tela-catalogo', 'Catálogo');
  const busca = document.getElementById('catalogo-busca');
  if (busca) busca.value = '';
  const ordem = document.getElementById('catalogo-ordem');
  if (ordem) ordem.value = 'az';
  await carregarCatalogo();
}

async function carregarCatalogo() {
  const el = document.getElementById('catalogo-lista');
  if (el) el.innerHTML = estadoVazio('Carregando...');

  const [fichas, insumos] = await Promise.all([
    buscarFichasGestao(),
    buscarInsumosGestao(),
  ]);

  const indisponivel = fichas === null || insumos === null;
  const elAviso = document.getElementById('catalogo-status');
  if (elAviso) elAviso.classList.toggle('hidden', !indisponivel);

  // Coquetel pausado no Gestão (feito só para um cliente) não aparece (12-28).
  _catalogoFichasCache  = (fichas || []).filter(f => !f.pausado).sort((a, b) => (a.nome || '').localeCompare(b.nome || '', 'pt-BR'));
  _catalogoInsumosCache = insumos || [];
  _catalogoFotoCache     = {};
  _catalogoCopoFotoCache = {};
  _catalogoFotos         = {};
  _catalogoExtrasPedidos = {};

  _catalogoMontarFiltros();
  renderizarCatalogo();
  _catalogoIniciarTimer();
}

/* ── Filtros de evento e sabor (12-28) ──
   Classificação feita na ficha do Gestão (Regras e Cálculos → Fichas):
   f.sabores (perfil de sabor) e f.eventos (nomes do Cadastro de Tipos de
   Evento). Só aparecem as opções que algum coquetel tem. */
const CATALOGO_SABORES = ['Cítrico', 'Adocicado', 'Amargo', 'Frutado', 'Refrescante', 'Herbal', 'Picante', 'Cremoso', 'Forte', 'Sem álcool'];
let _catalogoSabor = '';

function _catalogoMontarFiltros() {
  const sab = {}, ev = {};
  _catalogoFichasCache.forEach(f => {
    (f.sabores || []).forEach(s => { sab[s] = 1; });
    (f.eventos || []).forEach(e => { ev[e] = 1; });
  });
  const sel = document.getElementById('catalogo-evento');
  if (sel) {
    const atual = sel.value;
    const nomes = Object.keys(ev).sort((a, b) => a.localeCompare(b, 'pt-BR'));
    sel.innerHTML = '<option value="">Todos os eventos</option>' +
      nomes.map(n => `<option value="${_escHtml(n)}"${n === atual ? ' selected' : ''}>${_escHtml(n)}</option>`).join('');
    sel.style.display = nomes.length ? '' : 'none';
  }
  const lista = CATALOGO_SABORES.filter(s => sab[s]).concat(Object.keys(sab).filter(s => CATALOGO_SABORES.indexOf(s) === -1));
  if (_catalogoSabor && lista.indexOf(_catalogoSabor) === -1) _catalogoSabor = '';
  const box = document.getElementById('catalogo-sabores');
  if (box) {
    box.innerHTML = lista.length
      ? [''].concat(lista).map(s => `<button type="button" class="catalogo-sabor${s === _catalogoSabor ? ' ativo' : ''}" onclick="escolherSaborCatalogo(this.dataset.s)" data-s="${_escHtml(s)}">${s ? _escHtml(s) : 'Todos os sabores'}</button>`).join('')
      : '';
  }
}

function escolherSaborCatalogo(s) {
  _catalogoSabor = s || '';
  document.querySelectorAll('#catalogo-sabores .catalogo-sabor').forEach(b => b.classList.toggle('ativo', (b.dataset.s || '') === _catalogoSabor));
  renderizarCatalogo();
}

function filtrarCatalogo() {
  renderizarCatalogo();
}

/* Ingredientes de uma ficha, no mesmo formato que a Ficha Técnica do Gestão
   Main usa (medida + nome) — ver _ftItemEhIngrediente/_ftLinhasIngredientes
   em controle-gestao-main/js/fichaTecnica.js. */
function _catalogoIngredientes(f) {
  return (f.itens || [])
    .filter(i => {
      if (i.foraFT === true)  return false;
      if (i.foraFT === false) return true;
      return CATALOGO_CATS_FORA.indexOf((i.cat || '').toUpperCase()) === -1;
    })
    .map(i => {
      let med = '';
      const q = parseFloat(i.qtd);
      if (i.qtd != null && i.qtd !== '' && !isNaN(q)) {
        med = q + ((i.un && i.un !== '—') ? ' ' + i.un : '');
      }
      return { nome: i.nome, med };
    });
}

function _catalogoFundo(f) {
  const s = String(f.id || f.nome || '');
  let h = 0;
  for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) >>> 0;
  return CATALOGO_FUNDOS[h % CATALOGO_FUNDOS.length];
}

/* Quando entrou a foto mais nova do coquetel: f.fotoEm (foto principal,
   gravado pelo Gestão Main desde 12-14) ou a hora que vai na chave das
   extras (fichaFoto_<id>_<Date.now()>). Foto principal antiga não tem
   data — esses ficam no fim, em A-Z. */
function _catalogoFotoEm(f) {
  let t = Number(f.fotoEm) || 0;
  (Array.isArray(f.fotosExtras) ? f.fotosExtras : []).forEach(k => {
    const m = /_(\d{12,})$/.exec(String(k));
    if (m) t = Math.max(t, Number(m[1]));
  });
  return t;
}

/* Uma busca só: acha pelo nome do coquetel, variantes ou por um ingrediente. */
function renderizarCatalogo() {
  const el = document.getElementById('catalogo-lista');
  if (!el) return;

  const termo = normalizarNomeItem(document.getElementById('catalogo-busca')?.value || '');

  const evento = document.getElementById('catalogo-evento')?.value || '';
  const lista = _catalogoFichasCache.filter(f => {
    if (evento && (f.eventos || []).indexOf(evento) === -1) return false;
    if (_catalogoSabor && (f.sabores || []).indexOf(_catalogoSabor) === -1) return false;
    if (!termo) return true;
    const alvo = normalizarNomeItem(f.nome) + '_' + normalizarNomeItem(f.variantes || '') + '_' +
      _catalogoIngredientes(f).map(i => normalizarNomeItem(i.nome)).join('_');
    return alvo.indexOf(termo) !== -1;
  });

  if (document.getElementById('catalogo-ordem')?.value === 'recentes') {
    lista.sort((a, b) => _catalogoFotoEm(b) - _catalogoFotoEm(a)); /* sort estável: empate segue A-Z */
  }

  if (!lista.length) {
    el.innerHTML = estadoVazio(
      _catalogoFichasCache.length
        ? 'Nenhum coquetel encontrado com esses filtros.'
        : 'Nenhum coquetel cadastrado ainda no Gestão.'
    );
    return;
  }

  el.innerHTML = lista.map(f => htmlCardCatalogo(f)).join('');

  /* Fotos já carregadas (filtro redesenhou) voltam na hora. */
  lista.forEach(f => (_catalogoFotos[f.id] || []).forEach(b64 => _catalogoPorSlide('catalogo-slides-' + f.id, b64)));

  /* Foto principal: carrega por fora do dbGestao, sem travar a lista. */
  lista.forEach(f => {
    if (_catalogoFotos[f.id]) return;
    _catalogoFotos[f.id] = [];
    _catalogoCarregarFotoPrincipal(f).then(b64 => {
      if (b64) _catalogoAdicionarFoto(f.id, b64, true);
    });
  });

  /* Fotos extras: só quando o card aparece na tela (cada foto é 1 doc). */
  if (_catalogoObserver) _catalogoObserver.disconnect();
  if ('IntersectionObserver' in window) {
    _catalogoObserver = new IntersectionObserver(entradas => {
      entradas.forEach(en => {
        if (!en.isIntersecting) return;
        _catalogoObserver.unobserve(en.target);
        _catalogoCarregarExtras(en.target.dataset.id);
      });
    }, { rootMargin: '200px' });
    el.querySelectorAll('.catalogo-card').forEach(c => _catalogoObserver.observe(c));
  } else {
    lista.forEach(f => _catalogoCarregarExtras(f.id));
  }
}

function htmlCardCatalogo(f) {
  return `
    <div class="catalogo-card" data-id="${_escHtml(f.id)}" onclick="abrirDetalheCatalogo('${_escHtml(f.id)}')" style="background:${_catalogoFundo(f)}">
      <div class="catalogo-card-nome">${_escHtml(f.nome)}</div>
      <div class="catalogo-card-foto">
        <div id="catalogo-slides-${_escHtml(f.id)}" class="catalogo-slides"></div>
        <div class="catalogo-card-foto-vazia">sem foto</div>
      </div>
    </div>
  `;
}

/* Põe a foto como mais um slide do carrossel (se ainda não estiver). */
function _catalogoPorSlide(idCaixa, b64) {
  const caixa = document.getElementById(idCaixa);
  if (!caixa) return;
  const ja = Array.prototype.some.call(caixa.children, im => im.getAttribute('src') === b64);
  if (ja) return;
  const img = document.createElement('img');
  img.src = b64;
  img.alt = '';
  if (!caixa.children.length) img.classList.add('ativa');
  caixa.appendChild(img);
  caixa.parentElement.classList.add('tem-foto');
  _catalogoAtualizarPontos(caixa);
}

function _catalogoAdicionarFoto(fichaId, b64, principal) {
  const arr = _catalogoFotos[fichaId] || (_catalogoFotos[fichaId] = []);
  if (arr.indexOf(b64) !== -1) return;
  if (principal) arr.unshift(b64); else arr.push(b64);
  _catalogoPorSlide('catalogo-slides-' + fichaId, b64);
  if (_catalogoDetalheId === fichaId) _catalogoPorSlide('catalogo-detalhe-slides', b64);
}

/* Foto do coquetel pronto (fichaFoto_<id>, anexada no Gestão Main); sem foto
   própria, cai na foto do copo (mesmo insumo/foto que a Ficha Técnica de lá
   usa — insumoFoto_<id> da categoria COPOS E TAÇAS, casado pelo NOME salvo
   em f.copo). */
async function _catalogoCarregarFotoPrincipal(f) {
  let b64 = await _catalogoBuscarFoto(f.id);

  if (!b64 && f.copo && !(f.fotosExtras || []).length) {
    const insumo = _catalogoInsumosCache.find(i => (i.nome || '').toUpperCase() === (f.copo || '').toUpperCase());
    if (insumo) {
      if (!_catalogoCopoFotoCache.hasOwnProperty(insumo.id)) {
        _catalogoCopoFotoCache[insumo.id] = await buscarFotoInsumoGestao(insumo.id);
      }
      b64 = _catalogoCopoFotoCache[insumo.id];
    }
  }
  return b64 || null;
}

async function _catalogoBuscarFoto(chave) {
  if (_catalogoFotoCache.hasOwnProperty(chave)) return _catalogoFotoCache[chave];
  const b64 = await buscarFotoFichaGestao(chave);
  _catalogoFotoCache[chave] = b64 || null;
  return _catalogoFotoCache[chave];
}

/* Extras (fichaFoto_<chave> listadas em f.fotosExtras), uma por vez. */
async function _catalogoCarregarExtras(fichaId) {
  if (!fichaId || _catalogoExtrasPedidos[fichaId]) return;
  _catalogoExtrasPedidos[fichaId] = true;
  const f = _catalogoFichasCache.find(x => x.id === fichaId);
  const extras = (f && Array.isArray(f.fotosExtras)) ? f.fotosExtras : [];
  for (const chave of extras) {
    const b64 = await _catalogoBuscarFoto(chave);
    if (b64) _catalogoAdicionarFoto(fichaId, b64, false);
  }
}

/* ── Carrossel: troca de foto sozinha ── */
function _catalogoMostrarSlide(caixa, idx) {
  const imgs = caixa.children;
  if (!imgs.length) return;
  const n = ((idx % imgs.length) + imgs.length) % imgs.length;
  Array.prototype.forEach.call(imgs, (im, i) => im.classList.toggle('ativa', i === n));
  caixa.dataset.atual = n;
  _catalogoAtualizarPontos(caixa);
}

function _catalogoAvancar(caixa, passo) {
  _catalogoMostrarSlide(caixa, (parseInt(caixa.dataset.atual, 10) || 0) + passo);
}

function _catalogoAtualizarPontos(caixa) {
  const pontos = document.getElementById(caixa.id + '-pontos');
  if (!pontos) return;
  const n = caixa.children.length;
  const atual = parseInt(caixa.dataset.atual, 10) || 0;
  pontos.innerHTML = n > 1
    ? Array.from({ length: n }, (_, i) =>
        `<span class="${i === atual ? 'ativo' : ''}" onclick="event.stopPropagation();_catalogoMostrarSlide(document.getElementById('${caixa.id}'),${i});_catalogoDetalhePausa=2"></span>`).join('')
    : '';
}

let _catalogoDetalhePausa = 0;

/* Um relógio só pra tela toda; cada card troca num momento diferente pra
   não virarem todos juntos. */
function _catalogoIniciarTimer() {
  if (_catalogoTimer) return;
  _catalogoTimer = setInterval(() => {
    const tela = document.getElementById('tela-catalogo');
    if (!tela || tela.classList.contains('hidden') || document.hidden) return;
    _catalogoTick++;

    const det = document.getElementById('catalogo-detalhe-slides');
    if (det) {
      if (_catalogoDetalhePausa > 0) _catalogoDetalhePausa--;
      else if (_catalogoTick % 3 === 0 && det.children.length > 1) _catalogoAvancar(det, 1);
      return; /* janela aberta: cards de trás ficam parados */
    }

    document.querySelectorAll('#catalogo-lista .catalogo-slides').forEach((caixa, i) => {
      if (caixa.children.length > 1 && (_catalogoTick + i) % 3 === 0) _catalogoAvancar(caixa, 1);
    });
  }, 1200);
}

/* ── Janela com a descrição do coquetel ── */
let _catalogoDetalheId = null;

function abrirDetalheCatalogo(fichaId) {
  const f = _catalogoFichasCache.find(x => x.id === fichaId);
  if (!f) return;
  fecharDetalheCatalogo();
  _catalogoDetalheId = fichaId;
  _catalogoCarregarExtras(fichaId);

  const ingredientes = _catalogoIngredientes(f);
  const ingrHtml = ingredientes.length
    ? ingredientes.map(i => `<div><span class="catalogo-det-ingr-nome">${_escHtml(i.nome)}</span>${i.med ? ` <span class="catalogo-det-ingr-med">${_escHtml(i.med)}</span>` : ''}</div>`).join('')
    : '<div class="catalogo-det-vazio">Sem ingredientes cadastrados</div>';

  const fundo = document.createElement('div');
  fundo.className = 'catalogo-detalhe-fundo';
  fundo.onclick = e => { if (e.target === fundo) fecharDetalheCatalogo(true); };
  fundo.innerHTML = `
    <div class="catalogo-detalhe" style="background:${_catalogoFundo(f)}">
      <button type="button" class="catalogo-detalhe-fechar" onclick="fecharDetalheCatalogo(true)">Fechar</button>
      <div class="catalogo-det-nome">${_escHtml(f.nome)}</div>
      ${f.variantes ? `<div class="catalogo-det-variantes">${_escHtml(f.variantes)}</div>` : ''}
      <div class="catalogo-det-foto">
        <div id="catalogo-detalhe-slides" class="catalogo-slides"></div>
        <div class="catalogo-card-foto-vazia">sem foto</div>
      </div>
      <div id="catalogo-detalhe-slides-pontos" class="catalogo-pontos"></div>
      <div class="catalogo-det-corpo">
        ${(f.descricaoCatalogo || f.descricao) ? `<div class="catalogo-det-desc">${_escHtml(f.descricaoCatalogo || f.descricao)}</div>` : ''}
        ${(f.sabores || []).length ? `<div class="catalogo-det-copo"><span>Sabor</span> ${_escHtml(f.sabores.join(', '))}</div>` : ''}
        ${f.copo ? `<div class="catalogo-det-copo"><span>Copo</span> ${_escHtml(f.copo)}</div>` : ''}
        <div class="catalogo-det-label">Ingredientes</div>
        <div class="catalogo-det-ingr">${ingrHtml}</div>
      </div>
    </div>`;
  document.body.appendChild(fundo);
  document.body.style.overflow = 'hidden';

  (_catalogoFotos[fichaId] || []).forEach(b64 => _catalogoPorSlide('catalogo-detalhe-slides', b64));

  /* Arrastar pro lado troca a foto */
  const area = fundo.querySelector('.catalogo-det-foto');
  let x0 = null;
  area.addEventListener('touchstart', e => { x0 = e.touches[0].clientX; }, { passive: true });
  area.addEventListener('touchend', e => {
    if (x0 === null) return;
    const dx = e.changedTouches[0].clientX - x0;
    x0 = null;
    if (Math.abs(dx) > 40) {
      _catalogoAvancar(document.getElementById('catalogo-detalhe-slides'), dx < 0 ? 1 : -1);
      _catalogoDetalhePausa = 3;
    }
  });
  area.addEventListener('click', () => {
    _catalogoAvancar(document.getElementById('catalogo-detalhe-slides'), 1);
    _catalogoDetalhePausa = 3;
  });

  /* Voltar do celular fecha só a janela (ver popstate em app.js). */
  if (typeof _armarVoltarCelular === 'function') _armarVoltarCelular('tela-catalogo');
}

function fecharDetalheCatalogo() {
  document.querySelectorAll('.catalogo-detalhe-fundo').forEach(el => el.remove());
  document.body.style.overflow = '';
  _catalogoDetalheId = null;
}

document.addEventListener('keydown', e => {
  if (e.key === 'Escape' && _catalogoDetalheId) fecharDetalheCatalogo();
});
