/* ============================================================
   APP.JS — Lógica de UI, navegação e fluxos
   ============================================================ */

/* ── Estado global ── */
let usuarioAtual      = null;
let festaAtual        = null;
let unsubFestas       = null;
let unsubFesta        = null;
let unsubEstoque      = null;   /* listener de estoque, vivo por toda a sessão (ver garantirListenerEstoque) */
let _estoquePronto    = null;   /* Promise resolvida no 1º snapshot do estoque */
let filtroAtualCEO    = 'todas';
let filtroAtualCoord  = 'conferencia';
let filtroData        = null;
let todasFestasCache  = [];
let _festasCarregadas = false;  /* false até a lista de festas chegar (servidor ou cópia do aparelho com dados) */
const _htmlCarregandoFestas = () => estadoVazio(navigator.onLine === false
  ? 'Carregando as festas guardadas neste aparelho...'
  : 'Carregando festas... (internet lenta pode demorar alguns segundos)');
let roleAtivo         = null;   /* papel ativo quando usuário tem múltiplos papéis */
let festaEditandoId   = null;   /* id da festa em edição */
let linkConferenciaPendente = null; /* { festaId } quando um link de Conferência válido foi aberto */

let timers    = {};
let intervalos= {};

/* ── Aviso de versão nova ──
   Com vários aparelhos na mesma festa, um celular com o sistema aberto
   desde antes de uma atualização continuava na versão velha (Juliana,
   10-12: marcações de um coordenador não apareciam pro outro). De tempos
   em tempos compara o app.js?v= do site com o desta página; se mudou,
   mostra uma faixa pra atualizar. */
const _VERSAO_APP = ((document.currentScript && document.currentScript.src) || '').match(/app\.js\?v=(\d+)/)?.[1] || null;
async function _checarVersaoNova() {
  if (!_VERSAO_APP || navigator.onLine === false) return;
  try {
    const html = await (await fetch('index.html?_=' + Date.now(), { cache: 'no-store' })).text();
    const nova = html.match(/js\/app\.js\?v=(\d+)/)?.[1];
    if (!nova || nova === _VERSAO_APP || document.getElementById('aviso-versao-nova')) return;
    const el = document.createElement('div');
    el.id = 'aviso-versao-nova';
    el.style.cssText = 'position:fixed;left:12px;right:12px;top:12px;z-index:10000;padding:12px 14px;border-radius:8px;'
      + 'background:#B91C1C;color:#fff;font-size:14px;font-weight:700;text-align:center;cursor:pointer;box-shadow:0 2px 10px rgba(0,0,0,.25)';
    el.textContent = 'Saiu uma versão nova do sistema. Toque aqui para atualizar (nada do que você já salvou se perde).';
    el.onclick = () => location.reload();
    document.body.appendChild(el);
  } catch (_) {}
}
setInterval(_checarVersaoNova, 60 * 1000);
document.addEventListener('visibilitychange', () => { if (!document.hidden) _checarVersaoNova(); });
window.addEventListener('load', () => setTimeout(_checarVersaoNova, 8000));

let abaConfAtual       = 'aconferir';   /* 'aconferir' | 'conferido' */
let abaEstoqueAtual    = 'sintetico';
let abaProducaoAtual   = 'sintetico';
let ordemProducaoAtual = 'categoria';   /* 'categoria' | 'prioridade' */
let estoqueCache       = {};
let comprasCache       = [];
let _abaCompras        = 'alertas';
let _solicitarContext  = null;
let _receberContext    = null;
let _buscaFestas       = '';
let _buscaUsuarios     = '';
let _buscaEstoque          = '';
let _estoqueFiltroCategoria = '';
let _estoqueOrdem          = 'az';   /* 'az' | 'maior' | 'menor' (por qtd em estoque) */
let _histContagemCache     = [];     /* registros do histórico já carregados (p/ busca/ordenação sem re-buscar) */
let _buscaCompras      = '';
let _usuariosCache     = [];
let itemConfigsCache   = {};   /* nomeKey → config */
let categoriasCache    = [];   /* [{id, nome, nomeKey, ordem}] */
let _comprarContext    = null;
let _itemConfigEditId  = null;
let _categoriaEditId   = null;
let _modoSelecaoCadastro = false;
let _itensSelecionados   = new Set();
let _buscaCadastro       = '';
let _filtroCadastroCat   = '';

let _buscaEquipe         = '';
let _equipeRosterCache   = null;  /* elenco do controle-gestao (null = indisponível) */
let _equipeEscalasCache  = null;  /* escalações do controle-gestao (null = indisponível) */
let _equipeContratosCache= null;  /* contratos do controle-gestao (para vínculo manual) */
let _equipeFestasCache   = [];
let _vinculoEquipeFestaId= null;  /* festa em edição no modal de vínculo manual */

let _mapaPrecoInsumoGestao     = null;   /* nomeBaseKey → custoReposicao, lido do controle-gestao-main */
let _insumosGestaoIndisponivel = false;  /* true = última tentativa de leitura falhou/projeto fora do ar */

let fotosCache = { separacao: [], conferencia: [], retorno: [], consumo: [], galpao: [], reposicao: [], confItens: {} };
let modoGrupoSep = 'categoria'; /* 'nenhum' | 'categoria' | 'setor' */
let _tvClockTimer      = null;
let _tvScrollTimers    = [];
let _tvScrollState     = {};
let _tvScrollDelay     = null;
let _tvRefreshTimer    = null;

/* ══════════════════════════════════════════════════
   PAINEL TV
══════════════════════════════════════════════════ */

function _tvPararAutoScroll() {
  _tvScrollTimers.forEach(clearInterval);
  _tvScrollTimers = [];
  if (_tvScrollDelay) { clearTimeout(_tvScrollDelay); _tvScrollDelay = null; }
}

function _tvIniciarAutoScroll() {
  _tvPararAutoScroll();
  const IDS = ['tv-agenda', 'tv-separando', 'tv-producao'];
  IDS.forEach(id => {
    const el = document.getElementById(id);
    if (!el) return;

    /* Só faz loop se o conteúdo ultrapassar a altura visível */
    const alturaOriginal = el.scrollHeight;
    if (alturaOriginal <= el.clientHeight + 10) return;

    /* Duplica o conteúdo para loop contínuo sem salto */
    el.innerHTML = el.innerHTML + el.innerHTML;
    el.scrollTop = 0;

    const timer = setInterval(() => {
      el.scrollTop += 1;
      /* Quando chega na metade (fim da 1ª cópia), volta silenciosamente */
      if (el.scrollTop >= alturaOriginal) {
        el.scrollTop -= alturaOriginal;
      }
    }, 35); // ~28px/s
    _tvScrollTimers.push(timer);
  });
}

function carregarTV() {
  pararListeners();
  _tvPararAutoScroll();
  _tvArmarFullscreenNoPrimeiroToque();

  if (_tvClockTimer) clearInterval(_tvClockTimer);
  _tvAtualizarRelogio();
  _tvClockTimer = setInterval(_tvAtualizarRelogio, 1000);

  const carregarDadosTV = () => {
    Promise.all([listarItemConfigs(), listarCategorias(), garantirListenerEstoque(), listarCompras()]).then(([cfgs, cats, , compras]) => {
      itemConfigsCache = {};
      cfgs.forEach(c => { itemConfigsCache[c.nomeKey] = c; });
      categoriasCache = cats;
      comprasCache    = compras;
      if (todasFestasCache.length) renderizarPainelTV(todasFestasCache);
    }).catch(e => console.error('TV configs:', e));
  };
  carregarDadosTV();

  /* Atualização automática de 15 em 15min — o painel roda sem ninguém
     tocar, então não pode depender de alguém apertar F5. Recarrega só os
     dados (não a página), pra não perder a tela cheia. */
  if (_tvRefreshTimer) clearInterval(_tvRefreshTimer);
  _tvRefreshTimer = setInterval(carregarDadosTV, 15 * 60 * 1000);

  unsubFestas = escutarFestas({}, festas => {
    todasFestasCache = festas;
    renderizarPainelTV(festas);
  });
}

function _tvAtualizarRelogio() {
  const rel = document.getElementById('tv-relogio');
  const dat = document.getElementById('tv-data');
  if (!rel) return;
  const DIAS  = ['Domingo','Segunda','Terça','Quarta','Quinta','Sexta','Sábado'];
  const MESES = ['Janeiro','Fevereiro','Março','Abril','Maio','Junho','Julho','Agosto','Setembro','Outubro','Novembro','Dezembro'];
  const agora = new Date();
  rel.textContent = agora.toLocaleTimeString('pt-BR', { hour:'2-digit', minute:'2-digit', second:'2-digit' });
  if (dat) dat.textContent = `${DIAS[agora.getDay()]}, ${agora.getDate()} de ${MESES[agora.getMonth()]}`;
}

function toggleFullscreen() {
  if (!document.fullscreenElement) {
    document.documentElement.requestFullscreen().catch(() => {});
  } else {
    document.exitFullscreen();
  }
}

document.addEventListener('fullscreenchange', () => {
  const btn = document.getElementById('tv-btn-fs');
  if (!btn) return;
  btn.textContent = document.fullscreenElement ? 'Sair da Tela Cheia' : 'Tela Cheia';
});

/* Navegador bloqueia tela cheia automática sem nenhuma interação — não tem
   como pular isso via JS. Isso aqui pega o primeiro toque/clique/tecla
   depois que o painel TV abre e já entra em tela cheia nesse instante, pra
   não precisar ninguém procurar o botão. Só dispara uma vez. */
let _tvFullscreenArmado = false;
function _tvArmarFullscreenNoPrimeiroToque() {
  if (_tvFullscreenArmado || document.fullscreenElement) return;
  _tvFullscreenArmado = true;
  const ativar = () => {
    if (!document.fullscreenElement) document.documentElement.requestFullscreen().catch(() => {});
    document.removeEventListener('click', ativar);
    document.removeEventListener('touchstart', ativar);
    document.removeEventListener('keydown', ativar);
    _tvFullscreenArmado = false;
  };
  document.addEventListener('click', ativar, { once: true });
  document.addEventListener('touchstart', ativar, { once: true });
  document.addEventListener('keydown', ativar, { once: true });
}

function renderizarPainelTV(festas) {
  const hojeKey  = normalizarData(new Date());
  const hojeDate = new Date(); hojeDate.setHours(0, 0, 0, 0);

  /* Semana de calendário (segunda a domingo) que contém hoje — Agenda,
     Produção e Em Separação na TV mostram só o que cai dentro dela, pra
     não misturar eventos de semanas futuras no painel do dia a dia. */
  const diaSemana     = hojeDate.getDay(); // 0=domingo .. 6=sábado
  const diffSegunda   = diaSemana === 0 ? -6 : 1 - diaSemana;
  const inicioSemana  = new Date(hojeDate); inicioSemana.setDate(hojeDate.getDate() + diffSegunda);
  const fimSemana     = new Date(inicioSemana); fimSemana.setDate(inicioSemana.getDate() + 6);

  const separando     = festas.filter(f => {
    if (f.status !== 'separando') return false;
    const fd = toDate(f.data); fd.setHours(0, 0, 0, 0);
    return fd >= hojeDate && fd <= fimSemana;
  });
  const agendadasHoje = festas.filter(f => f.status === 'agendada' && normalizarData(f.data) === hojeKey);
  const proximas = festas
    .filter(f => {
      if (f.status !== 'agendada') return false;
      const fd = toDate(f.data); fd.setHours(0, 0, 0, 0);
      return fd > hojeDate && fd <= fimSemana;
    })
    .sort((a, b) => toDate(a.data) - toDate(b.data));

  /* Produção e Compras da TV = mesmo cálculo da tela inicial (Produção da
     Semana / Compras Pendentes) — antes a TV escondia item de produção com
     estoque suficiente e, em compras, mostrava alerta de estoque mínimo em
     vez do que falta pras festas (pedido da Juliana em 10-08). */
  const festasSemana = festas.filter(f => {
    if (!_festaAindaVaiSair(f)) return false;
    const fd = toDate(f.data);
    if (isNaN(fd)) return false;
    fd.setHours(0, 0, 0, 0);
    return fd >= inicioSemana && fd <= fimSemana;
  });
  const producao = _agregarPendentesSeparacao(festasSemana)
    .filter(item => buscarConfigItem(item.nomeKey)?.eProducao === true);

  _tvRenderSeparando(separando);
  _tvRenderProducao(producao);
  _tvRenderAgenda(agendadasHoje, proximas, hojeKey);

  /* Reinicia o auto-scroll após o DOM atualizar */
  if (_tvScrollDelay) clearTimeout(_tvScrollDelay);
  _tvScrollDelay = setTimeout(_tvIniciarAutoScroll, 400);
}

function _tvRenderSeparando(separando) {
  const titulo = document.getElementById('tv-sep-titulo');
  if (titulo) titulo.textContent = `EM SEPARAÇÃO (${separando.length})`;

  const el = document.getElementById('tv-separando');
  if (!el) return;

  if (!separando.length) {
    el.innerHTML = '<div class="tv-vazio">Nenhuma festa em separação agora</div>';
    return;
  }

  el.innerHTML = separando.map(f => {
    const todosItens = (f.itens || []).filter(it => deveExibirNaSeparacao(it));
    const total      = todosItens.length;
    const sepCount   = todosItens.filter(it => it.separado).length;
    const pendentes  = todosItens.filter(it => !it.separado && standByInfo(it, f.data) === null);
    const pct        = total > 0 ? Math.round((sepCount / total) * 100) : 0;
    const completo   = pct === 100;

    const MAX_SHOW = 8;
    const mostrar  = pendentes.slice(0, MAX_SHOW);
    const resto    = pendentes.length - MAX_SHOW;

    return `
      <div class="tv-festa-card">
        <div class="tv-festa-nome">${_escHtml(f.nome)}</div>
        <div class="tv-festa-meta">${_escHtml(f.cliente)}${f.hora ? ' · ' + _escHtml(f.hora) : ''}${_infoEventoTexto(f) ? ' · ' + _infoEventoTexto(f) : ''}</div>
        ${f.colaborador ? `<div><span class="tv-separador-badge">${_escHtml(f.colaborador)}</span></div>` : ''}
        <div class="tv-progresso-barra-wrap">
          <div class="tv-progresso-barra${completo ? ' completo' : ''}" style="width:${pct}%"></div>
        </div>
        <div class="tv-progresso-label">${sepCount} de ${total} itens separados — ${pct}%</div>
        ${pendentes.length > 0 ? `
          <div class="tv-pendentes-titulo">Pendentes (${pendentes.length}):</div>
          <ul class="tv-pendentes-lista">
            ${mostrar.map(it => `<li>${_escHtml(nomeBasDisplay(it.nome))} — ${it.qtdNecessaria} ${_escHtml(it.unidade || 'un')}</li>`).join('')}
            ${resto > 0 ? `<li style="color:#475569;font-size:11px">... e mais ${resto} itens</li>` : ''}
          </ul>
        ` : `<div class="tv-tudo-separado">Todos os itens separados</div>`}
      </div>
    `;
  }).join('');
}

function _tvRenderProducao(producao) {
  const el = document.getElementById('tv-producao');
  if (!el) return;

  const compraDe = nomeKey => {
    const baseKey = nomeBaseKey(nomeKey);
    return comprasCache.find(c =>
      (c.nomeKey === nomeKey || c.nomeKey === baseKey) &&
      (c.status === 'pendente' || c.status === 'pedido'));
  };

  /* Produção: só o que ainda falta (o estoque não cobre) — na TV item já
     coberto não aparece (pedido da Juliana em 10-08). */
  const itens = producao.map(p => {
    const est    = estoqueDoItem(p.nomeKey);
    const qtdEst = est?.qtd || 0;
    const unEst  = unidadeEstoqueDoItem(p.nomeKey, est, p.unidade);
    const pct    = p.totalBase > 0 ? Math.min(100, Math.round((qtdEst / p.totalBase) * 100)) : 100;
    const falta  = Math.max(0, p.totalBase - qtdEst);
    return { ...p, qtdEst, unEst, pct, falta };
  }).filter(p => p.falta > 0).sort((a, b) => b.falta - a.falta);

  /* Compras: o que as festas ainda não separadas precisam e o estoque não
     cobre — mesma lista do card Compras Pendentes da tela inicial. */
  const compras = _itensFaltandoParaFestas()
    .sort((a, b) => (compraDe(a.nomeKey) ? 1 : 0) - (compraDe(b.nomeKey) ? 1 : 0) || b.falta - a.falta);

  if (!itens.length && !compras.length) {
    el.innerHTML = '<div class="tv-vazio">Nenhum item pendente de produção ou compra</div>';
    return;
  }

  const renderFalta = (nome, nomeKey, falta, unidade, detalhe, pct) => {
    const compra = compraDe(nomeKey);
    if (compra) {
      const statusLabel = compra.status === 'pedido' ? 'Pedido feito' : 'Compra solicitada';
      return `
        <div class="tv-prod-item tv-prod-aguardando">
          <div class="tv-prod-item-topo">
            <div class="tv-prod-nome">${_escHtml(nome)}</div>
            <div style="text-align:right">
              <div class="tv-prod-falta-num" style="color:#1d4ed8">${compra.qtdSolicitada}</div>
              <div class="tv-prod-falta-label" style="color:#1d4ed8">${_escHtml(unidade)} a chegar</div>
            </div>
          </div>
          <div class="tv-prod-detalhe">${detalhe} &nbsp;|&nbsp; Falta: ${falta}</div>
          <div class="tv-prod-aguardando-label">${statusLabel} — aguardando chegada</div>
          <div class="tv-prod-barra-wrap"><div class="tv-prod-barra-fill tv-prod-barra-aguardando" style="width:${Math.max(4, pct)}%"></div></div>
        </div>`;
    }
    return `
      <div class="tv-prod-item tv-prod-falta">
        <div class="tv-prod-item-topo">
          <div class="tv-prod-nome">${_escHtml(nome)}</div>
          <div style="text-align:right">
            <div class="tv-prod-falta-num">${falta}</div>
            <div class="tv-prod-falta-label">${_escHtml(unidade)} falta</div>
          </div>
        </div>
        <div class="tv-prod-detalhe">${detalhe}</div>
        <div class="tv-prod-barra-wrap"><div class="tv-prod-barra-fill deficit" style="width:${Math.max(4, pct)}%"></div></div>
      </div>`;
  };

  const renderProducao = p => {
    if (p.falta > 0) {
      return renderFalta(nomeBasDisplay(p.nome), p.nomeKey, p.falta, p.unEst,
        `Estoque: ${p.qtdEst} ${_escHtml(p.unEst)} / precisa ${p.total} ${_escHtml(p.unidade)}`, p.pct);
    }
    return `
      <div class="tv-prod-item">
        <div class="tv-prod-item-topo">
          <div class="tv-prod-nome">${_escHtml(nomeBasDisplay(p.nome))}</div>
          <div style="text-align:right">
            <div class="tv-prod-qty">${p.qtdEst}</div>
            <div class="tv-prod-ok-label">${_escHtml(p.unEst)} em estoque</div>
          </div>
        </div>
        <div class="tv-prod-detalhe">Precisa: ${p.total} ${_escHtml(p.unidade)}</div>
        <div class="tv-prod-barra-wrap"><div class="tv-prod-barra-fill" style="width:100%"></div></div>
      </div>`;
  };

  const htmlProducao = `
    <div class="tv-prod-grupo">
      <div class="tv-prod-grupo-header">Produção pendente (${itens.length})</div>
      ${itens.length ? itens.map(renderProducao).join('') : '<div class="tv-vazio">Nenhuma produção pendente nessa semana</div>'}
    </div>`;

  const htmlCompras = `
    <div class="tv-prod-grupo">
      <div class="tv-prod-grupo-header">Compras pendentes (${compras.length})</div>
      ${compras.length
        ? compras.map(c => renderFalta(c.nome, c.nomeKey, c.falta, c.unidade, 'Falta para as festas da semana', c.pct)).join('')
        : '<div class="tv-vazio">Nenhum item faltando para as festas da semana</div>'}
    </div>`;

  el.innerHTML = htmlProducao + htmlCompras;
}

function _tvRenderEstoque(producao) {
  const el = document.getElementById('tv-estoque');
  if (!el) return;

  if (!producao.length) {
    el.innerHTML = '<div class="tv-vazio">Sem itens de produção</div>';
    return;
  }

  const itens = producao.map(p => {
    const baseKey = nomeBaseKey(p.nomeKey || normalizarNomeItem(p.nome));
    const est     = estoqueCache[baseKey] || estoqueCache[p.nomeKey] || {};
    const qtdEst  = est.qtd || 0;
    const falta   = p.total - qtdEst;
    return { ...p, qtdEst, falta };
  }).sort((a, b) => b.falta - a.falta);

  const comFalta = itens.filter(p => p.falta > 0);
  const okItems  = itens.filter(p => p.falta <= 0);

  const renderItem = (p) => {
    if (p.falta > 0) {
      return `
        <div class="tv-est-item">
          <div class="tv-est-nome">${_escHtml(p.nome)}</div>
          <div class="tv-est-nums">
            <span>Pedido: <strong>${p.total}</strong></span>
            <span>Estoque: <strong>${p.qtdEst}</strong></span>
          </div>
          <div style="display:flex;align-items:baseline;gap:4px">
            <div class="tv-est-produzir">${p.falta}</div>
            <div class="tv-est-produzir-label">${_escHtml(p.unidade)} a produzir</div>
          </div>
        </div>`;
    }
    return `
      <div class="tv-est-item" style="border-left-color:#15803d;background:#F0FDF4">
        <div class="tv-est-nome">${_escHtml(p.nome)}</div>
        <div class="tv-est-nums">
          <span>Pedido: <strong>${p.total}</strong></span>
          <span>Estoque: <strong>${p.qtdEst}</strong></span>
        </div>
        <div class="tv-est-ok">OK</div>
      </div>`;
  };

  el.innerHTML = (comFalta.length ? `<div class="tv-secao-titulo">FALTAM (${comFalta.length})</div>` + comFalta.map(renderItem).join('') : '')
               + (okItems.length  ? `<div class="tv-secao-titulo">OK (${okItems.length})</div>`      + okItems.map(renderItem).join('')  : '');
}

function _tvRenderAgenda(agendadasHoje, proximas, hojeKey) {
  const el = document.getElementById('tv-agenda');
  if (!el) return;

  let html = '';

  if (agendadasHoje.length) {
    html += `<div class="tv-secao-titulo">Hoje (${agendadasHoje.length})</div>`;
    html += agendadasHoje.map(f => {
      const total = (f.itens || []).filter(it => deveExibirNaSeparacao(it)).length;
      return `
        <div class="tv-agenda-item hoje">
          <span class="tv-agenda-badge hoje">HOJE${f.hora ? ' · ' + _escHtml(f.hora) : ''}</span>
          <div class="tv-agenda-nome">${_escHtml(f.nome)}</div>
          <div class="tv-agenda-meta">${_escHtml(f.cliente)} · ${total} itens${_infoEventoTexto(f) ? ' · ' + _infoEventoTexto(f) : ''}</div>
        </div>
      `;
    }).join('');
  }

  if (proximas.length) {
    const amanhaDate = new Date(); amanhaDate.setDate(amanhaDate.getDate() + 1);
    const amanhaKey  = normalizarData(amanhaDate);
    html += `<div class="tv-secao-titulo">Próximas</div>`;
    html += proximas.map(f => {
      const fKey     = normalizarData(f.data);
      const isAmanha = fKey === amanhaKey;
      return `
        <div class="tv-agenda-item">
          <span class="tv-agenda-badge ${isAmanha ? 'amanha' : 'futuro'}">${isAmanha ? 'AMANHÃ' : formatarData(f.data)}</span>
          <div class="tv-agenda-nome">${_escHtml(f.nome)}</div>
          <div class="tv-agenda-meta">${_escHtml(f.cliente)}${f.hora ? ' · ' + _escHtml(f.hora) : ''}${_infoEventoTexto(f) ? ' · ' + _infoEventoTexto(f) : ''}</div>
        </div>
      `;
    }).join('');
  }

  if (!html) html = '<div class="tv-vazio">Nenhuma festa agendada</div>';
  el.innerHTML = html;
}

/* ══════════════════════════════════════════════════
   INICIALIZAÇÃO
══════════════════════════════════════════════════ */

document.addEventListener('DOMContentLoaded', async () => {
  await authReady;

  /* Remove senha eventualmente salva por versões antigas do app */
  localStorage.removeItem('rc_senha');

  /* Restaurar nome de usuário salvo (a senha nunca é persistida) */
  const savedNome = localStorage.getItem('rc_nome');
  if (savedNome) {
    document.getElementById('login-nome').value    = savedNome;
    document.getElementById('login-lembrar').checked = true;
  }

  const params = new URLSearchParams(window.location.search);

  /* Link da festa: ?conf=<token>. Quem já entra com senha neste aparelho
     (Lembrar) vai direto pra festa; os demais dizem nome e função. */
  const confToken = params.get('conf');
  if (confToken) {
    try {
      const link = await buscarLinkConferencia(confToken);
      const contaSalva = localStorage.getItem('rc_auto_login') === '1' && !!(await _perfilDaSessao());
      if (!link || link.cancelado) {
        toast('Link inválido ou cancelado. Peça um novo ao responsável.', 'erro');
      } else if (!contaSalva && await _retomarConvidado(link.festaId)) {
        _limparLinkDoEndereco();
        return;
      } else if (!link.expiraEm || link.expiraEm.toMillis() < Date.now()) {
        toast('Este link expirou. Peça um novo ao responsável.', 'erro');
      } else if (link.tipo === 'equipe' && !contaSalva) {
        abrirEntrarFesta(link.festaId, confToken);
        return;
      } else {
        linkConferenciaPendente = { festaId: link.festaId };
        try { sessionStorage.setItem('rc_link_conf', link.festaId); } catch (_) {}
        document.getElementById('login-aviso-link').classList.remove('hidden');
      }
      /* O link é usado UMA vez: tira o ?conf= do endereço. Senão cada
         atualização da página (por 24h) reabria a festa em vez da tela
         inicial (Juliana, 10-07). O acesso do coordenador à festa já fica
         salvo na conta (festaLinkAtivaId) — o card dela segue no início. */
      _limparLinkDoEndereco();
    } catch (e) {
      console.error('Erro ao validar link de conferência:', e);
    }
  } else {
    /* Atualizou a página antes de terminar o login: o link ainda vale */
    try {
      const pend = sessionStorage.getItem('rc_link_conf');
      if (pend) {
        linkConferenciaPendente = { festaId: pend };
        document.getElementById('login-aviso-link').classList.remove('hidden');
      }
    } catch (_) {}
  }

  /* Auto-login: se este aparelho já tem uma sessão real salva e a pessoa
     marcou "Lembrar" no último login, entra direto — sem passar pela tela
     de login. Qualquer falha aqui cai no fluxo normal (mostra o login). */
  if (await _tentarAutoLogin()) return;

  /* Celular que já entrou por link: volta pra festa sem pedir nada */
  if (await _retomarConvidado()) return;

  mostrarTela('tela-login');
});

function _limparLinkDoEndereco() {
  const params = new URLSearchParams(location.search);
  params.delete('conf');
  history.replaceState(null, '', location.pathname + (params.toString() ? '?' + params : '') + location.hash);
}

/* Perfil da conta logada neste aparelho, conferido no SERVIDOR: a cópia
   guardada no celular ainda mostrava usuário já excluído (Juliana, 01-01).
   Só sem internet vale a cópia. Excluído ou bloqueado: encerra a sessão. */
async function _perfilDaSessao() {
  const authUser = firebase.auth().currentUser;
  if (!authUser || authUser.isAnonymous) return null;
  const ref = db.collection('usuarios').doc(authUser.uid);
  let doc;
  try {
    if (navigator.onLine === false) throw new Error('offline');
    doc = await Promise.race([
      ref.get({ source: 'server' }),
      new Promise((_, rej) => setTimeout(() => rej(new Error('demorou')), 8000)),
    ]);
  } catch (e) {
    if (e.code === 'permission-denied') doc = null;
    else doc = await ref.get({ source: 'cache' });
  }
  if (!doc || !doc.exists || doc.data().ativo === false) {
    localStorage.removeItem('rc_auto_login');
    await firebase.auth().signOut().catch(() => {});
    return null;
  }
  const u = { id: authUser.uid, ...doc.data() };
  if (!u.roles) u.roles = [u.role];
  return u;
}

/* Sistema aberto: se o CEO excluir ou bloquear a conta, sai na hora */
let _unsubPerfil = null;
function _vigiarPerfil(uid) {
  if (_unsubPerfil) _unsubPerfil();
  _unsubPerfil = db.collection('usuarios').doc(uid).onSnapshot(d => {
    if (d.metadata.fromCache || usuarioAtual?.id !== uid) return;
    if (d.exists && d.data().ativo !== false) return;
    logout();
    toast('Seu acesso foi encerrado pela administração.', 'aviso');
  }, e => console.warn('Perfil:', e.code || e));
}

async function _tentarAutoLogin() {
  try {
    if (localStorage.getItem('rc_auto_login') !== '1') return false;
    const u = await _perfilDaSessao();
    if (!u) return false;
    usuarioAtual = u;
    roleAtivo    = null;
    const hdr = document.getElementById('header-usuario');
    if (hdr) hdr.textContent = u.nome;
    roteamentoPosLogin(u);
    return true;
  } catch (e) {
    console.error('Auto-login falhou, indo pro login normal:', e);
    return false;
  }
}

/* ══════════════════════════════════════════════════
   NAVEGAÇÃO
══════════════════════════════════════════════════ */

let historico = [];

function mostrarTela(id, subtitulo = '') {
  document.body.classList.toggle('sou-adm', souCeo());   /* mostra o que é .so-adm */
  fecharMenuLateral();
  document.querySelectorAll('.tela').forEach(t => t.classList.add('hidden'));
  document.getElementById(id).classList.remove('hidden');

  const header  = document.getElementById('header');
  const btnBack = document.getElementById('btn-back');
  const sub     = document.getElementById('header-subtitulo');

  const telasAuth      = ['tela-login', 'tela-entrar-festa', 'tela-tv'];
  const telasPrincipais= ['tela-inicial'];

  if (telasAuth.includes(id)) {
    header.classList.add('hidden');
  } else {
    header.classList.remove('hidden');
    sub.textContent = subtitulo;
    if (telasPrincipais.includes(id)) {
      btnBack.classList.add('hidden');
    } else {
      btnBack.classList.remove('hidden');
    }
  }

  /* Botão Início: visível em qualquer tela autenticada, exceto o próprio hub */
  const btnInicio = document.getElementById('btn-inicio');
  if (btnInicio) {
    if (!telasAuth.includes(id) && id !== 'tela-inicial') {
      btnInicio.classList.remove('hidden');
    } else {
      btnInicio.classList.add('hidden');
    }
  }

  window.scrollTo(0, 0);
  _armarVoltarCelular(id);
}

/* Botão voltar do celular: antes saía do app / ia pro início. Agora, fora
   da tela inicial, fica uma "entrada" no histórico do navegador; o voltar
   do celular consome essa entrada e faz o mesmo que o Voltar do app
   (Juliana, 12-01). */
const _TELAS_SEM_VOLTAR = ['tela-inicial', 'tela-login', 'tela-entrar-festa', 'tela-tv'];
function _armarVoltarCelular(id) {
  if (_TELAS_SEM_VOLTAR.includes(id) || history.state?.rcVoltar) return;
  try { history.pushState({ rcVoltar: 1 }, '', location.href); } catch (_) {}
}
function _telaVisivel() {
  return document.querySelector('.tela:not(.hidden)')?.id || null;
}
window.addEventListener('popstate', () => {
  /* foto ampliada / menu lateral abertos: o voltar só fecha eles */
  const foto = document.querySelector('.foto-ampliada-fundo, .catalogo-detalhe-fundo');
  if (foto || document.body.classList.contains('menu-lateral-aberto')) {
    if (foto) { if (foto.classList.contains('catalogo-detalhe-fundo')) fecharDetalheCatalogo(); else foto.remove(); }
    fecharMenuLateral();
    _armarVoltarCelular(_telaVisivel());
    return;
  }
  const tela = _telaVisivel();
  if (tela && !_TELAS_SEM_VOLTAR.includes(tela)) goBack();
});

function navegar(id, subtitulo = '') {
  historico.push(id);
  mostrarTela(id, subtitulo);
}

function goBack() {
  /* Ao sair da edição (cancelar), libera o separador */
  const atual = _telaVisivel() || historico[historico.length - 1];
  if (atual === 'tela-editar-festa' && festaEditandoId) {
    atualizarFesta(festaEditandoId, { editandoAgora: null }).catch(() => {});
  }

  /* Várias telas abrem com historico = [tela de onde veio] sem empilhar a
     própria tela — aí o pop tirava a tela anterior e o Voltar caía no
     início. Só tira do topo se o topo for a tela que está aberta. */
  if (historico[historico.length - 1] === atual) historico.pop();
  const anterior = historico[historico.length - 1];
  if (anterior) {
    if (anterior === 'tela-lista-festas') {
      mostrarTela('tela-lista-festas', subtituloListaFestas());
      if (!unsubFestas) carregarCEO(); else atualizarVisaoCEO();
    } else {
      mostrarTela(anterior);
      if (anterior === 'tela-ceo')                  { if (!unsubFestas) carregarCEO(); else atualizarVisaoCEO(); }
      if (anterior === 'tela-colaborador')          carregarColab();
      if (anterior === 'tela-coordenador')          carregarCoord(filtroAtualCoord);
      if (anterior === 'tela-usuarios')             carregarUsuarios();
      if (anterior === 'tela-historico-contagem')   abrirHistoricoContagem();
      if (anterior === 'tela-inicial') {
        if (papelAtual() === 'coordenador') abrirHomeCoordenador(); else renderizarInicio(papelAtual());
      }
      if (anterior === 'tela-agenda-meses')         renderizarAgendaMeses();
      if (anterior === 'tela-agenda-datas')         renderizarAgendaDatas(_agendaMesSelecionado);
      if (anterior === 'tela-equipe')               carregarEquipe();
      /* Voltar de Editar Festa (ou outra tela de festa única) pra Detalhe:
         o listener da festa ficou "preso" na tela anterior (ex.: Editar
         Festa), então o Detalhe fica mostrando dados antigos até isso
         religar. Reabre o listener já apontando pro render certo. */
      /* Voltar da Folha de Fechamento/Conferência aberta pelo Galpão: religa
         o listener do galpão (a folha parou os listeners). */
      if (anterior === 'tela-galpao' && festaAtual?.id) {
        pararListeners();
        unsubFesta = escutarFesta(festaAtual.id, festa => {
          festaAtual = festa;
          renderizarGalpao(festa);
        });
      }
      if (anterior === 'tela-detalhe' && festaAtual?.id) {
        pararListeners();
        unsubFesta = escutarFesta(festaAtual.id, festa => {
          festaAtual = festa;
          renderizarDetalhe(festa);
        });
      }
    }
  } else {
    irParaPrincipal();
  }
}

/* Papel (perfil) em uso no momento, considerando múltiplos papéis */
function papelAtual() {
  const roles = usuarioAtual?.roles || [usuarioAtual?.role || ''];
  return roles.includes('ceo') ? 'ceo' : (roleAtivo || roles[0]);
}

function souCeo() {
  return !!(usuarioAtual?.roles?.includes('ceo') || usuarioAtual?.role === 'ceo');
}

function irParaPrincipal() {
  historico = [];
  pararListeners();
  if (!usuarioAtual) { mostrarTela('tela-login'); return; }

  const papel = papelAtual();

  if (papel === 'tv') {
    mostrarTela('tela-tv');
    carregarTV();
    return;
  }

  historico = ['tela-inicial'];
  mostrarTela('tela-inicial');

  if (papel === 'coordenador') {
    abrirHomeCoordenador();
    return;
  }

  renderizarInicio(papel);

  /* Pré-carrega os dados da tela principal de cada papel (alertas, badges) */
  if (papel === 'ceo') carregarCEO();
  else                 carregarColab();
}

/* ══════════════════════════════════════════════════
   TELA INICIAL — HUB DE CARDS (pós-login)
══════════════════════════════════════════════════ */

function abrirMenuLateral()  { document.body.classList.add('menu-lateral-aberto'); }
function fecharMenuLateral() { document.body.classList.remove('menu-lateral-aberto'); }

function renderizarInicio(papel) {
  const el = document.getElementById('inicio-conteudo');
  if (!el) return;
  const nome = (usuarioAtual?.nome || '').split(' ')[0] || '';
  const saudacao = `<div class="inicio-saudacao">Olá${nome ? ', ' + nome : ''}!</div>`;
  const hojeFmt  = new Date().toLocaleDateString('pt-BR', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });

  const navCeo = `
    <div class="inicio-nav-secao-label">Principal</div>
    <div class="inicio-nav">
      <div class="inicio-nav-item" onclick="irInicioProducao()">Produção</div>
      <div class="inicio-nav-item" onclick="irInicioAgenda()">Agenda</div>
      <div class="inicio-nav-item" onclick="historico=['tela-inicial']; abrirEquipe()">Equipe</div>
      <div class="inicio-nav-item" onclick="historico=['tela-inicial']; abrirCatalogo()">Catálogo</div>
      <div class="inicio-nav-item" onclick="historico=['tela-inicial']; abrirEstoque()">Estoque</div>
      <div class="inicio-nav-item" onclick="historico=['tela-inicial']; abrirListaCompras()">
        Compras &amp; Lista
        <span id="badge-compras" class="inicio-nav-badge hidden"></span>
      </div>
      <div class="inicio-nav-item" onclick="historico=['tela-inicial']; abrirPainelTV()">Painel TV</div>
    </div>
    <div class="inicio-nav-secao-label">Administrativo</div>
    <div class="inicio-nav">
      <div class="inicio-nav-item" onclick="historico=['tela-inicial']; abrirRelatorio()">Relatórios</div>
      <div class="inicio-nav-item" onclick="historico=['tela-inicial']; abrirAnalise()">Análise</div>
      <div class="inicio-nav-item" onclick="historico=['tela-inicial']; abrirCadastroItens()">Cadastro</div>
      <div class="inicio-nav-item" onclick="historico=['tela-inicial']; abrirUsuarios()">Usuários</div>
    </div>
  `;

  /* separador, colaborador ou qualquer outro papel não-CEO */
  const navColab = `
    <div class="inicio-nav-secao-label">Principal</div>
    <div class="inicio-nav">
      <div class="inicio-nav-item" onclick="irInicioColab()">Festas para Separar</div>
      <div class="inicio-nav-item" onclick="historico=['tela-inicial']; abrirInventario()">Inventário</div>
      <div class="inicio-nav-item" onclick="historico=['tela-inicial']; abrirEntradaMercadoria()">Entrada de Mercadoria</div>
      <div class="inicio-nav-item" onclick="historico=['tela-inicial']; abrirEstoque()">Controle de Estoque</div>
      <div class="inicio-nav-item" onclick="historico=['tela-inicial']; abrirRegistrarProducao()">Registrar Produção</div>
    </div>
  `;

  /* No celular o menu vira gaveta lateral (botão de 3 pontos) — Juliana,
     10-12: com o menu na tela ficava informação demais */
  fecharMenuLateral();
  el.innerHTML = `
    <div class="inicio-topo">
      <button class="btn-menu-lateral" onclick="abrirMenuLateral()" aria-label="Abrir menu">⋮</button>
      ${saudacao}
    </div>
    <div class="inicio-data-hoje">${hojeFmt.charAt(0).toUpperCase() + hojeFmt.slice(1)}</div>
    <div class="menu-lateral-fundo" onclick="fecharMenuLateral()"></div>
    <div class="inicio-layout">
      <div class="inicio-nav-col" onclick="if (event.target.closest('.inicio-nav-item')) fecharMenuLateral()">
        <div class="menu-lateral-cabecalho">
          <span>Menu</span>
          <button class="menu-lateral-fechar" onclick="fecharMenuLateral()">Fechar</button>
        </div>
        ${papel === 'ceo' ? navCeo : navColab}
      </div>
      <div class="inicio-dash-col">
        <div class="dash-stats-row" id="dash-stats"></div>
        ${papel === 'ceo' ? '<div class="dash-card hidden" id="dash-divergencias"></div>' : ''}
        <div class="dash-card" id="dash-producao-semana"></div>
        <div class="dash-card" id="dash-compras-pendentes"></div>
      </div>
    </div>
  `;
  renderizarDashboardInicio();
  if (papel === 'ceo') _ajustarFestasNoEstoqueAuto();
}

/* Festa não mexe no saldo (v139). Lançamentos de festa antigos que ainda
   descontam, ou de festas já excluídas, são acertados sozinhos ao abrir o
   início do CEO — uma vez por sessão (pedido da Juliana em 10-07: não
   queria depender de achar o botão em Movimentações). */
let _ajusteFestasEstoqueFeito = false;
async function _ajustarFestasNoEstoqueAuto() {
  if (_ajusteFestasEstoqueFeito) return;
  _ajusteFestasEstoqueFeito = true;
  try {
    const por = (usuarioAtual?.nome || '—') + ' (ajuste automático)';
    const tirados = await tirarMovsFestaDoSaldo(por);
    let excluidos = 0;
    for (const r of await listarMovsDeFestasExcluidas()) {
      try { await excluirMovimentacaoEstoque(r.id, por + ' — festa excluída'); excluidos++; }
      catch (e) { console.error('Ajuste automático —', r.nome, e); }
    }
    if (tirados || excluidos) {
      toast(`Estoque acertado: ${tirados + excluidos} lançamento(s) de festa deixaram de mexer no saldo.`, 'sucesso');
    }
  } catch (e) {
    console.error('Ajuste automático de festas no estoque:', e);
    toast('Não consegui acertar o estoque das festas: ' + (e?.message || e), 'erro');
    _ajusteFestasEstoqueFeito = false;
  }
}

/* Dashboard da tela inicial do CEO: tiras de números + produção da semana
   (segunda a domingo que contém hoje — mesmo recorte de "semana" usado no
   Painel TV) + itens que faltam pras festas ativas. Usa dados já em cache
   por carregarCEO() (todasFestasCache/itemConfigsCache/estoqueCache), sem
   buscar nada novo. */
function renderizarDashboardInicio() {
  const hoje = new Date(); hoje.setHours(0, 0, 0, 0);
  const hojeKey = normalizarData(hoje);
  const diaSemana    = hoje.getDay();
  const diffSegunda  = diaSemana === 0 ? -6 : 1 - diaSemana;
  const inicioSemana = new Date(hoje); inicioSemana.setDate(hoje.getDate() + diffSegunda);
  const fimSemana    = new Date(inicioSemana); fimSemana.setDate(inicioSemana.getDate() + 6);

  const festasHoje = todasFestasCache.filter(f => festaAtiva(f) && normalizarData(f.data) === hojeKey);
  const festasSemana = todasFestasCache.filter(f => {
    if (!_festaAindaVaiSair(f)) return false;
    const fd = toDate(f.data);
    if (isNaN(fd)) return false;
    fd.setHours(0, 0, 0, 0);
    return fd >= inicioSemana && fd <= fimSemana;
  });

  const itensProducao = _agregarPendentesSeparacao(festasSemana)
    .filter(item => buscarConfigItem(item.nomeKey)?.eProducao === true)
    .sort((a, b) => b.total - a.total);

  const itensCompra = _itensFaltandoParaFestas();

  /* o número "Festas na Semana" continua contando todas as da semana */
  const festasDaSemana = todasFestasCache.filter(f => {
    if (!festaAtiva(f)) return false;
    const fd = toDate(f.data);
    if (isNaN(fd)) return false;
    fd.setHours(0, 0, 0, 0);
    return fd >= inicioSemana && fd <= fimSemana;
  });
  renderizarDashStats({ festasHoje, festasSemana: festasDaSemana, itensProducao, itensCompra });
  renderizarDashProducaoSemana(festasSemana, itensProducao);
  renderizarDashComprasPendentes(itensCompra);
  renderizarDashDivergencias();
}

/* Divergências da conferência (só CEO): o coordenador conta uma vez, sem
   recontagem e sem saber se bateu; o que não bateu com o separado aparece
   aqui até o CEO marcar "Visto" (Juliana, 10-11) ou a festa passar. */
function renderizarDashDivergencias() {
  const el = document.getElementById('dash-divergencias');
  if (!el) return;
  /* festa que já passou sai do card (Juliana, 10-12) */
  const hoje = new Date(); hoje.setHours(0, 0, 0, 0);
  const festas = todasFestasCache
    .filter(f => (f.divergencias || []).length && !f.divergenciasVistas && f.status !== 'cancelada')
    .filter(f => { const d = toDate(f.data); return isNaN(d) || d >= hoje; })
    .sort((a, b) => toDate(b.conferenciaFim || b.data) - toDate(a.conferenciaFim || a.data));
  el.classList.toggle('hidden', !festas.length);
  if (!festas.length) { el.innerHTML = ''; return; }

  const linhaItem = d => {
    const dif = (Number(d.conferido) || 0) - (Number(d.separado) || 0);
    const un = d.unidade || '';
    return `
      <div class="dash-bar-row">
        <div class="dash-bar-cabecalho dash-div-linha">
          <span class="dash-bar-nome">${_escHtml(nomeBasDisplay(d.item))}</span>
          <span class="dash-bar-val" style="color:${dif < 0 ? 'var(--vermelho)' : 'var(--amarelo)'}">
            separado ${_fmtQtd(Number(d.separado) || 0)} · conferido ${_fmtQtd(Number(d.conferido) || 0)} ${_escHtml(un)}
            (${dif < 0 ? 'faltou' : 'sobrou'} ${_fmtQtd(Math.abs(dif))})
          </span>
        </div>
      </div>`;
  };

  el.innerHTML = `
    <div class="dash-card-header">
      <div>
        <div class="dash-card-titulo" style="color:var(--vermelho)">Divergências na Conferência</div>
        <div class="dash-card-sub">${festas.length} festa${festas.length !== 1 ? 's' : ''} com item que não bateu com o separado</div>
      </div>
    </div>
    <div class="dash-card-scroll">
      ${festas.map(f => `
        <div style="border-top:1px solid #E5E7EB;padding:8px 0">
          <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap">
            <div>
              <strong>${_escHtml(f.nome)}</strong>
              <div class="dash-card-sub">${formatarData(f.data)}${f.coordenador ? ' · conferida por ' + _escHtml(f.coordenador) : ''}${f.conferenciaFim ? ' em ' + formatarDataHora(f.conferenciaFim) : ''}</div>
            </div>
            <div style="display:flex;gap:8px">
              <button class="btn-secundario btn-sm" onclick="historico=['tela-inicial']; abrirDetalheFesta('${f.id}')">Abrir festa</button>
              <button class="btn-secundario btn-sm" onclick="marcarDivergenciasVistas('${f.id}')">Visto</button>
            </div>
          </div>
          ${f.divergencias.map(linhaItem).join('')}
        </div>`).join('')}
    </div>`;
}

async function marcarDivergenciasVistas(festaId) {
  try {
    await atualizarFesta(festaId, { divergenciasVistas: true, divergenciasVistasPor: usuarioAtual?.nome || '', divergenciasVistasEm: new Date() });
    toast('Divergências marcadas como vistas.', 'sucesso');
  } catch (e) {
    console.error(e);
    toast('Não foi possível marcar como visto.', 'erro');
  }
}

/* O que falta comprar é o que as festas ainda não separadas (agendada ou
   separando) precisam e o estoque atual não cobre — não tem relação com
   "estoque mínimo" (esse é outro alerta, da aba Alertas de Compras &
   Lista). Mesmo cálculo usado no Controle de Estoque (htmlEstoqueSintetico
   — diff = estoque atual - total pedido pelas festas), pra bater o número
   aqui com o de lá. Ver feedback da Juliana em 09-16: compras pendentes é
   "por festa", não por mínimo. */
/* Festa que ainda vai sair do galpão: agendada/separando e data de hoje em
   diante. Festa que já passou ou já está em conferência não entra em
   Produção nem em Compras (Juliana, 10-12). */
function _festaAindaVaiSair(f) {
  if (f.status !== 'agendada' && f.status !== 'separando') return false;
  const d = toDate(f.data);
  if (isNaN(d)) return true;
  const hoje = new Date(); hoje.setHours(0, 0, 0, 0);
  d.setHours(0, 0, 0, 0);
  return d >= hoje;
}

/* Só as festas desta semana (segunda a domingo), igual à Produção da
   Semana — contar todas as festas futuras inflava a lista (Juliana, 10-28). */
function _festaDestaSemana(f) {
  const d = toDate(f.data);
  if (isNaN(d)) return false;
  d.setHours(0, 0, 0, 0);
  const hoje = new Date(); hoje.setHours(0, 0, 0, 0);
  const dia  = hoje.getDay();
  const inicio = new Date(hoje); inicio.setDate(hoje.getDate() + (dia === 0 ? -6 : 1 - dia));
  const fim    = new Date(inicio); fim.setDate(inicio.getDate() + 6);
  return d >= inicio && d <= fim;
}

/* Início (Produção da Semana / Compras Pendentes): item já separado não
   está mais pendente e sai do card (Juliana, 12-01). O separado já saiu
   fisicamente da prateleira — o estoque contado não tem mais ele, então
   não desconta nada a mais (12-01: descontar "reservado" fazia copo já
   separado aparecer como faltando). */
function _agregarPendentesSeparacao(festas) {
  return agregarItensFestas(festas.map(f => ({ ...f, itens: (f.itens || []).filter(it => !it.separado) })));
}
function _estoqueLivre(est) {
  return est?.qtd || 0;
}
/* Quanto ainda falta separar (unidade solta) — é isso que o estoque precisa cobrir */
function _aSepararBase(item) {
  return Math.max(0, (item.totalBase || 0) - (item.separadoBase || 0));
}

function _itensFaltandoParaFestas() {
  const festasRelevantes = todasFestasCache.filter(f => _festaAindaVaiSair(f) && _festaDestaSemana(f));
  /* Item de produção não é compra — ele aparece só em Produção da Semana
     (pedido da Juliana em 10-07: os dois cards repetiam o mesmo item). */
  return _agregarPendentesSeparacao(festasRelevantes)
    .filter(item => {
      const cfg = buscarConfigItem(item.nomeKey);
      return cfg?.eProducao !== true && deveExibirNaListaCompras(cfg);
    })
    .map(item => {
      const est     = estoqueDoItem(item.nomeKey);
      const qtdEst  = _estoqueLivre(est, item);
      const unidade = unidadeEstoqueDoItem(item.nomeKey, est, item.unidade);
      const diff    = qtdEst - item.totalBase;
      const pct     = item.totalBase > 0 ? Math.min(100, Math.round((qtdEst / item.totalBase) * 100)) : 100;
      return { nomeKey: item.nomeKey, nome: item.nome, unidade, falta: diff < 0 ? -diff : 0, pct };
    })
    .filter(x => x.falta > 0)
    .sort((a, b) => b.falta - a.falta);
}

function renderizarDashStats({ festasHoje, festasSemana, itensProducao, itensCompra }) {
  const el = document.getElementById('dash-stats');
  if (!el) return;

  const tiles = [
    { label: 'Festas Hoje',       valor: festasHoje.length,   sub: festasHoje.length === 1 ? '1 festa' : `${festasHoje.length} festas` },
    { label: 'Festas na Semana',  valor: festasSemana.length, sub: 'segunda a domingo' },
    { label: 'Itens de Produção', valor: itensProducao.length, sub: 'a produzir na semana' },
    { label: 'Itens em Falta',    valor: itensCompra.length,  sub: 'faltam para a semana', alerta: itensCompra.length > 0 },
  ];

  el.innerHTML = tiles.map(t => `
    <div class="dash-stat-tile">
      <div class="dash-stat-label">${t.label}</div>
      <div class="dash-stat-valor${t.alerta ? ' alerta' : ''}">${t.valor}</div>
      <div class="dash-stat-sub">${t.sub}</div>
    </div>
  `).join('');
}

function renderizarDashProducaoSemana(festasSemana, itens) {
  const el = document.getElementById('dash-producao-semana');
  if (!el) return;

  const sub = `${festasSemana.length} festa${festasSemana.length !== 1 ? 's' : ''} esta semana`;
  const header = `
    <div class="dash-card-header">
      <div>
        <div class="dash-card-titulo">Produção da Semana</div>
        <div class="dash-card-sub">${sub}</div>
      </div>
      <button class="dash-card-link" onclick="irInicioProducao()">Ver tudo</button>
    </div>
  `;

  if (!itens.length) {
    el.innerHTML = header + `<div class="dash-empty">Nenhum item de produção pendente nessa semana.</div>`;
    return;
  }

  /* Mostra TODOS os itens (rola dentro do card) — cortar numa "top N" já
     escondeu item de produção real por baixo de "+ N itens" (ver feedback
     da Juliana em 09-16).
     A barra é cobertura de estoque (quanto do necessário já está pronto),
     igual ao resto do sistema (Estoque, Compras Pendentes) — antes era só
     o tamanho desse item comparado ao maior item da lista, o que fazia um
     item com estoque de sobra (ex.: Mix Aurora: precisa 6, tem 13) parecer
     "faltando" só por pedir menos que outro item da lista (ver feedback da
     Juliana em 09-16). */
  /* Pendentes (estoque não cobre) em cima, em vermelho; os que já estão
     cobertos descem e ficam verdes (pedido da Juliana em 10-07). */
  const linhas = itens.map(item => {
    const est    = estoqueDoItem(item.nomeKey);
    const qtdEst = _estoqueLivre(est, item);
    return {
      item, qtdEst,
      unEst: unidadeEstoqueDoItem(item.nomeKey, est, item.unidade),
      pct:   item.totalBase > 0 ? Math.min(100, Math.round((qtdEst / item.totalBase) * 100)) : 100,
      falta: qtdEst < item.totalBase,
    };
  }).sort((a, b) => (b.falta - a.falta) || (a.pct - b.pct));

  el.innerHTML = header
    + `<div class="dash-card-scroll">`
    + linhas.map(({ item, qtdEst, unEst, pct, falta }) => `
        <div class="dash-bar-row">
          <div class="dash-bar-cabecalho">
            <span class="dash-bar-nome">${_escHtml(nomeBasDisplay(item.nome))}</span>
            <span class="dash-bar-val">${qtdEst} ${unEst} / ${item.total} ${item.unidade}</span>
          </div>
          <div class="dash-bar-track"><div class="dash-bar-fill ${falta ? 'alerta' : 'ok'}" style="width:${Math.max(4, pct)}%"></div></div>
        </div>`).join('')
    + `</div>`;
}

function renderizarDashComprasPendentes(urgentes) {
  const el = document.getElementById('dash-compras-pendentes');
  if (!el) return;

  const header = `
    <div class="dash-card-header">
      <div>
        <div class="dash-card-titulo">Compras Pendentes</div>
        <div class="dash-card-sub">${urgentes.length} item${urgentes.length !== 1 ? 's' : ''} faltando para as festas da semana</div>
      </div>
      <button class="dash-card-link" onclick="historico=['tela-inicial']; abrirEstoque()">Ver tudo</button>
    </div>
  `;

  if (!urgentes.length) {
    el.innerHTML = header + `<div class="dash-empty">Nenhum item faltando para as festas da semana.</div>`;
    return;
  }

  /* Mostra TODOS os itens (rola dentro do card) — mesma razão da Produção
     da Semana acima: cortar numa "top N" escondia item urgente. */
  el.innerHTML = header
    + `<div class="dash-card-scroll">`
    + urgentes.map(a => `
        <div class="dash-bar-row">
          <div class="dash-bar-cabecalho">
            <span class="dash-bar-nome">${_escHtml(a.nome)}</span>
            <span class="dash-bar-val">falta ${a.falta} ${a.unidade}</span>
          </div>
          <div class="dash-bar-track"><div class="dash-bar-fill alerta" style="width:${Math.max(4, a.pct)}%"></div></div>
        </div>
      `).join('')
    + `</div>`;
}

/* ══════════════════════════════════════════════════
   HOME DO COORDENADOR — acesso só à festa recebida por link (não
   navega lista de todas as festas; ver feedback da Juliana em 08-11).
══════════════════════════════════════════════════ */

function abrirHomeCoordenador() {
  /* Limpa qualquer conteúdo de uma tela/papel anterior (ex.: cards do CEO)
     que possa ter ficado no DOM — evita mostrá-lo por engano enquanto o
     snapshot da festa (abaixo) ainda não respondeu. */
  const elInicio = document.getElementById('inicio-conteudo');
  if (elInicio) elInicio.innerHTML = '';

  const festaId = usuarioAtual?.festaLinkAtivaId;
  if (!festaId) {
    renderizarHomeCoordenador(null);
    return;
  }
  unsubFesta = escutarFestaOuNula(festaId, festa => {
    if (!festa || !festaAtiva(festa)) {
      _limparAcessoCoordenador();
      renderizarHomeCoordenador(null);
      return;
    }
    renderizarHomeCoordenador(festa);
  }, e => {
    if (e.code === 'permission-denied' && usuarioAtual?.convidado) renderizarHomeCoordenador(null);
  });
}

async function _limparAcessoCoordenador() {
  if (!usuarioAtual) return;
  usuarioAtual.festaLinkAtivaId = null;
  if (usuarioAtual.convidado) return;
  try { await limparFestaLinkAtiva(usuarioAtual.id); } catch (e) { console.error('Erro ao limpar acesso da festa:', e); }
}

function renderizarHomeCoordenador(festa) {
  const el = document.getElementById('inicio-conteudo');
  if (!el) return;
  const nome = (usuarioAtual?.nome || '').split(' ')[0] || '';
  const saudacao = `<div class="inicio-saudacao">Olá${nome ? ', ' + nome : ''}!</div>`;

  if (!festa) {
    el.innerHTML = `${saudacao}${estadoVazio(usuarioAtual?.convidado
      ? 'Seu acesso a esta festa terminou. Para outra festa, abra o link que você receber.'
      : 'Solicite o link da festa ao administrador para ter acesso.')}`;
    return;
  }

  festaAtual = festa;   /* usado pelo card da Folha de Conferência */
  /* Galpão não é etapa do coordenador: depois do retorno o card da festa
     some e ficam só as duas folhas em PDF (Juliana, 10-07) */
  /* separando: a conferência abre mesmo com a separação não finalizada no
     sistema (11-28: o "Finalizar Separação" não chegou no servidor e o
     coordenador ficou sem conseguir concluir) */
  const ACAO_ETAPA = { separando: 'abrirConferencia', conferencia: 'abrirConferencia', festa: 'avancarParaRetorno', retorno: 'abrirRetorno' };
  const finaliza = podeFinalizarEtapa();
  const funcao = festa.status === 'festa' && !finaliza ? null : ACAO_ETAPA[festa.status];
  const etapaEncerrada = ['galpao', 'concluida'].includes(festa.status);
  const subCard = festa.status === 'festa' ? (finaliza ? 'Festa encerrada? Iniciar retorno' : 'Em festa — o coordenador inicia o retorno')
    : festa.status === 'separando' ? 'Conferência (separação ainda não finalizada)'
    : funcao ? (STATUS_LABELS[festa.status] || festa.status) : 'Aguardando — ' + (STATUS_LABELS[festa.status] || festa.status);

  el.innerHTML = `
    ${saudacao}
    <div class="inicio-grid">
      ${etapaEncerrada ? '' : `
      <div class="inicio-card${funcao ? '' : ' inicio-card-desabilitado'}"
        ${funcao ? `onclick="${funcao}('${festa.id}')"` : ''}>
        <div class="inicio-card-nome">${_escHtml(festa.nome)}</div>
        <div class="inicio-card-sub">${subCard}</div>
      </div>
      <div class="inicio-card" onclick="prepararFestaOffline('${festa.id}')">
        <div class="inicio-card-nome">Preparar para usar sem internet</div>
        <div class="inicio-card-sub">${_txtPreparadoAqui(festa.id) || 'Faça antes de sair do galpão, com internet'}</div>
      </div>`}
      ${festa.status === 'festa' ? `
      <div class="inicio-card" onclick="historico=['tela-inicial']; abrirReposicao('${festa.id}')">
        <div class="inicio-card-nome">Registrar reposição</div>
        <div class="inicio-card-sub">Chegou mais material durante a festa — registre com foto</div>
      </div>` : ''}
      ${usuarioAtual?.convidado && !etapaEncerrada ? `
      <div class="inicio-card" onclick="trocarFuncaoFesta()">
        <div class="inicio-card-nome">Trocar nome ou função</div>
        <div class="inicio-card-sub">${_escHtml(usuarioAtual.nome)} — ${FUNCOES_FESTA[usuarioAtual.funcao]}</div>
      </div>` : ''}
      ${finaliza && ['festa', 'retorno', 'galpao', 'concluida'].includes(festa.status) ? `
      <div class="inicio-card" onclick="historico=['tela-inicial']; abrirFolhaConferencia(festaAtual, true)">
        <div class="inicio-card-nome">Folha de Conferência (PDF)</div>
        <div class="inicio-card-sub">${_escHtml(festa.nome)} — gerar de novo e enviar no grupo</div>
      </div>` : ''}
      ${etapaEncerrada && !finaliza ? estadoVazio('O retorno desta festa já foi finalizado. Obrigado!') : ''}
      ${finaliza && ['galpao', 'concluida'].includes(festa.status) ? `
      <div class="inicio-card" onclick="historico=['tela-inicial']; abrirRelatorioRetorno(festaAtual, true)">
        <div class="inicio-card-nome">Folha de Fechamento (PDF)</div>
        <div class="inicio-card-sub">${_escHtml(festa.nome)} — inicial, reposição, consumo e retorno</div>
      </div>` : ''}
    </div>
  `;
}

function abrirPainelTV() {
  historico = ['tela-inicial'];
  mostrarTela('tela-tv');
  carregarTV();
}

function irInicioProducao() {
  historico = ['tela-inicial'];
  navegar('tela-ceo');
  if (!unsubFestas) carregarCEO(); else atualizarVisaoCEO();
}

function irInicioAgenda() {
  historico = ['tela-inicial'];
  navegar('tela-agenda-meses', 'Agenda');
  if (!unsubFestas) carregarCEO();
  renderizarAgendaMeses();
}

function irAgendaTodas() {
  filtroData     = null;
  filtroAtualCEO = 'todas';
  document.querySelectorAll('#ceo-tabs .tab').forEach(b => b.classList.remove('ativo'));
  const todasTab = document.querySelector('#ceo-tabs .tab[data-filtro="todas"]');
  if (todasTab) todasTab.classList.add('ativo');
  navegar('tela-lista-festas', subtituloListaFestas());
  if (!unsubFestas) carregarCEO(); else atualizarVisaoCEO();
}

let _agendaMesSelecionado = null;
const MESES_NOME_COMPLETO = ['Janeiro','Fevereiro','Março','Abril','Maio','Junho','Julho','Agosto','Setembro','Outubro','Novembro','Dezembro'];

function renderizarAgendaMeses() {
  const el = document.getElementById('agenda-meses-conteudo');
  if (!el) return;

  const porMes = {};
  todasFestasCache.filter(f => f.status !== 'cancelada').forEach(f => {
    const key = normalizarData(f.data);
    if (!key) return;
    const mesKey = key.slice(0, 7);
    porMes[mesKey] = (porMes[mesKey] || 0) + 1;
  });

  const meses   = Object.keys(porMes).sort();
  const hojeMes = normalizarData(new Date()).slice(0, 7);

  if (!meses.length) {
    el.innerHTML = _festasCarregadas ? estadoVazio('Nenhuma festa cadastrada.') : _htmlCarregandoFestas();
    return;
  }

  el.innerHTML = meses.map(m => {
    const [ano, mesNum] = m.split('-');
    const nome  = MESES_NOME_COMPLETO[parseInt(mesNum, 10) - 1];
    const qtd   = porMes[m];
    const atual = m === hojeMes;
    return `
      <div class="agenda-mes-card${atual ? ' atual' : ''}" onclick="abrirAgendaMes('${m}')">
        <div class="agenda-mes-nome">${nome}</div>
        <div class="agenda-mes-ano">${ano}</div>
        <div class="agenda-mes-qtd">${qtd} festa${qtd !== 1 ? 's' : ''}</div>
      </div>
    `;
  }).join('');
}

function abrirAgendaMes(mesKey) {
  _agendaMesSelecionado = mesKey;
  const [ano, mesNum] = mesKey.split('-');
  const subtitulo = `${MESES_NOME_COMPLETO[parseInt(mesNum, 10) - 1]} ${ano}`;
  navegar('tela-agenda-datas', subtitulo);
  renderizarAgendaDatas(mesKey);
}

function renderizarAgendaDatas(mesKey) {
  const el = document.getElementById('agenda-datas-conteudo');
  if (!el || !mesKey) return;

  const porDia = {};
  todasFestasCache.filter(f => f.status !== 'cancelada').forEach(f => {
    const key = normalizarData(f.data);
    if (!key || !key.startsWith(mesKey)) return;
    porDia[key] = (porDia[key] || 0) + 1;
  });

  const dias     = Object.keys(porDia).sort();
  const hojeKey  = normalizarData(new Date());
  const MESES    = ['Jan','Fev','Mar','Abr','Mai','Jun','Jul','Ago','Set','Out','Nov','Dez'];
  const DIAS_SEM = ['Dom','Seg','Ter','Qua','Qui','Sex','Sáb'];

  if (!dias.length) {
    el.innerHTML = _festasCarregadas ? estadoVazio('Nenhuma festa neste mês.') : _htmlCarregandoFestas();
    return;
  }

  el.innerHTML = dias.map(d => {
    const dt   = new Date(d + 'T12:00:00');
    const num  = String(dt.getDate()).padStart(2, '0');
    const mes  = MESES[dt.getMonth()];
    const sem  = DIAS_SEM[dt.getDay()];
    const qtd  = porDia[d];
    const isHj = d === hojeKey;
    return `
      <div class="agenda-data-card${isHj ? ' hoje' : ''}" onclick="abrirDataAgenda('${d}')">
        <div class="agenda-data-dia">${num}</div>
        <div class="agenda-data-mes">${mes}</div>
        <div class="agenda-data-sem">${sem}</div>
        <div class="agenda-data-qtd">${qtd} festa${qtd !== 1 ? 's' : ''}</div>
        ${isHj ? '<div class="agenda-data-hoje-label">Hoje</div>' : ''}
      </div>
    `;
  }).join('');
}

function abrirDataAgenda(dia) {
  filtroData     = dia;
  filtroAtualCEO = 'todas';
  document.querySelectorAll('#ceo-tabs .tab').forEach(b => b.classList.remove('ativo'));
  const todasTab = document.querySelector('#ceo-tabs .tab[data-filtro="todas"]');
  if (todasTab) todasTab.classList.add('ativo');
  navegar('tela-lista-festas', subtituloListaFestas());
  if (!unsubFestas) carregarCEO(); else atualizarVisaoCEO();
}

function irInicioCoord(status) {
  historico = ['tela-inicial'];
  navegar('tela-coordenador');
  document.querySelectorAll('#tela-coordenador .tab').forEach(b => b.classList.remove('ativo'));
  const btn = document.querySelector(`#tela-coordenador .tab[data-status="${status}"]`);
  if (btn) btn.classList.add('ativo');
  carregarCoord(status);
}

function irInicioColab() {
  historico = ['tela-inicial'];
  navegar('tela-colaborador');
  carregarColab();
}

function pararListeners() {
  if (unsubFestas) { unsubFestas(); unsubFestas = null; }
  if (unsubFesta)  { unsubFesta();  unsubFesta  = null; }
  _tvPararAutoScroll();
  /* unsubEstoque NÃO para aqui de propósito — ao contrário de festas (que é
     por tela), o listener de estoque fica vivo a sessão toda (ver
     garantirListenerEstoque), porque quase toda tela precisa dele. Só é
     desligado no logout(). */
}

/* Garante que o listener de estoque esteja ativo e devolve uma Promise que
   resolve assim que o 1º snapshot chegar (na prática, só espera de verdade
   na primeira chamada da sessão — nas seguintes já está pronto). Chamar em
   toda tela que precisa do estoque em vez de buscarEstoque(), pra nunca
   mais reler a coleção inteira a cada abertura de tela. */
function garantirListenerEstoque() {
  if (!_estoquePronto) {
    _estoquePronto = new Promise(resolve => {
      unsubEstoque = escutarEstoque(mapa => {
        estoqueCache = mapa;
        resolve();
        _onEstoqueAtualizado();
      });
    });
  }
  return _estoquePronto;
}

/* Roda a cada snapshot do estoque, não só no primeiro — sem isso, uma
   contagem registrada em outro aparelho (ou pelo próprio separador na tela
   de Inventário) só aparecia em Compras & Lista/Estoque depois de sair e
   voltar pra tela (feedback da Juliana em 09-16: painel de compras não
   atualizava em tempo real). Cada render* abaixo já se protege sozinho se
   o elemento da tela não existir (tela fechada), então é seguro chamar
   sempre, não só na tela que estiver aberta no momento. */
function _onEstoqueAtualizado() {
  renderizarDashboardInicio();
  atualizarBadgeCompras();
  renderizarCompras();
  renderizarProducaoCEO();
  renderizarEstoque(todasFestasCache, estoqueCache);
}

/* ══════════════════════════════════════════════════
   LOGIN
══════════════════════════════════════════════════ */

async function doLogin() {
  const nome  = document.getElementById('login-nome').value.trim();
  const senha = document.getElementById('login-senha').value;
  const erro  = document.getElementById('login-erro');
  const btn   = document.getElementById('btn-entrar');

  if (!nome || !senha) {
    erro.textContent = 'Preencha nome e senha.';
    erro.classList.remove('hidden');
    return;
  }

  btn.disabled    = true;
  btn.textContent = 'Verificando...';
  erro.classList.add('hidden');

  try {
    const usuario = await autenticarUsuario(nome, senha);

    if (!usuario) {
      erro.textContent = 'Usuário ou senha incorretos.';
      erro.classList.remove('hidden');
      btn.disabled    = false;
      btn.textContent = 'Entrar';
      return;
    }

    usuarioAtual = usuario;
    roleAtivo    = null;
    document.getElementById('header-usuario').textContent = usuario.nome;

    /* "Lembrar": guarda o nome de usuário E liga o auto-login neste aparelho
       (entrar direto na próxima vez, sem a tela de login). A senha nunca é
       persistida — quem restaura a sessão é o próprio Firebase Auth. */
    if (document.getElementById('login-lembrar').checked) {
      localStorage.setItem('rc_nome', nome);
      localStorage.setItem('rc_auto_login', '1');
    } else {
      localStorage.removeItem('rc_nome');
      localStorage.removeItem('rc_auto_login');
    }
    document.getElementById('login-senha').value = '';

    /* Senha legada com menos de 6 caracteres: força a troca antes de entrar
       (ver _senhaFirebase em firestore.js — hoje só "completa por dentro"
       senhas curtas, nunca força a pessoa a definir uma de verdade). */
    if (senha.length < 6) {
      abrirModalTrocarSenha({
        obrigatoria: true,
        senhaAtual: senha,
        aoConcluir: () => roteamentoPosLogin(usuario),
      });
    } else {
      roteamentoPosLogin(usuario);
    }

  } catch (e) {
    console.error(e);
    erro.textContent = e.code === 'usuario/bloqueado'
      ? 'Seu acesso está bloqueado. Fale com a administração.'
      : 'Erro de conexão. Tente novamente.';
    erro.classList.remove('hidden');
  } finally {
    btn.disabled    = false;
    btn.textContent = 'Entrar';
  }
}

/* CEO sempre vai direto ao painel; outros com múltiplos papéis vêem o seletor */
function roteamentoPosLogin(usuario) {
  _vigiarPerfil(usuario.id);
  garantirListenerEstoque(); /* dispara em background — não trava o roteamento esperando */

  if (linkConferenciaPendente) {
    const { festaId } = linkConferenciaPendente;
    linkConferenciaPendente = null;
    try { sessionStorage.removeItem('rc_link_conf'); } catch (_) {}
    const rolesLink = usuario.roles || [usuario.role];
    if (rolesLink.includes('coordenador') || rolesLink.includes('ceo')) {
      if (!rolesLink.includes('ceo')) {
        roleAtivo = 'coordenador';
        usuario.festaLinkAtivaId = festaId;
        salvarFestaLinkAtiva(usuario.id, festaId).catch(e => console.error('Erro ao salvar acesso da festa:', e));
      }
      abrirConferencia(festaId);
      return;
    }
    toast('Esta conta não tem permissão de coordenador para usar este link.', 'erro');
    /* segue para o roteamento normal abaixo */
  }

  const roles = usuario.roles || [usuario.role];
  if (!roles.includes('ceo') && roles.length > 1) {
    mostrarTela('tela-roles');
    document.getElementById('roles-boas-vindas').textContent =
      `Bem-vindo(a), ${usuario.nome}. Selecione como deseja acessar agora.`;
    renderizarRolePicker(roles);
  } else {
    irParaPrincipal();
  }
}

/* ══════════════════════════════════════════════════
   ENTRAR NA FESTA PELO LINK (Juliana, 01/2027)
   A equipe da festa não tem login: abre o link, diz nome e função e só
   enxerga aquela festa. Todos conferem; só o Coordenador finaliza a
   conferência e o retorno (as regras do Firestore também cobram isso).
   O link precisa ser aberto em 24h; depois de entrar, o celular segue com
   acesso até o fim da festa ou até o CEO cancelar o link.
══════════════════════════════════════════════════ */
const FUNCOES_FESTA = { coordenador: 'Coordenador', bartender: 'Bartender', copeiro: 'Copeiro', barback: 'Barback' };
let _entrarFesta = null;   /* { festaId, token } do link aberto */

function podeFinalizarEtapa() {
  return !usuarioAtual?.convidado || usuarioAtual.funcao === 'coordenador';
}

function abrirEntrarFesta(festaId, token, atual) {
  _entrarFesta = { festaId, token };
  document.getElementById('ef-entrar-nome').value   = atual?.nome || '';
  document.getElementById('ef-entrar-funcao').value = atual?.funcao || '';
  document.getElementById('ef-entrar-erro').classList.add('hidden');
  document.getElementById('ef-entrar-senha').classList.toggle('hidden', !!atual);
  mostrarTela('tela-entrar-festa');
}

/* Errou a função ou passou a coordenação pra outra pessoa */
function trocarFuncaoFesta() {
  const u = usuarioAtual;
  if (!u?.convidado) return;
  pararListeners();
  abrirEntrarFesta(u.festaLinkAtivaId, u.linkToken, u);
}

/* Abriu o link mas tem conta com senha */
function entrarFestaComSenha() {
  if (_entrarFesta) {
    linkConferenciaPendente = { festaId: _entrarFesta.festaId };
    try { sessionStorage.setItem('rc_link_conf', _entrarFesta.festaId); } catch (_) {}
    document.getElementById('login-aviso-link').classList.remove('hidden');
  }
  _limparLinkDoEndereco();
  mostrarTela('tela-login');
}

async function confirmarEntrarFesta() {
  const nome   = document.getElementById('ef-entrar-nome').value.trim().replace(/\s+/g, ' ');
  const funcao = document.getElementById('ef-entrar-funcao').value;
  const erro   = document.getElementById('ef-entrar-erro');
  const btn    = document.getElementById('btn-entrar-festa');
  const mostrarErro = msg => { erro.textContent = msg; erro.classList.remove('hidden'); };
  erro.classList.add('hidden');

  if (!_entrarFesta) return mostrarErro('Abra de novo o link que você recebeu.');
  if (nome.split(' ').length < 2 || nome.length > 80) return mostrarErro('Informe seu nome e sobrenome.');
  if (!FUNCOES_FESTA[funcao]) return mostrarErro('Escolha a sua função.');
  if (navigator.onLine === false) return mostrarErro('Sem internet. Para entrar é preciso estar com internet.');

  btn.disabled = true;
  btn.textContent = 'Entrando...';
  try {
    const { festaId, token } = _entrarFesta;
    const r = await registrarAcessoFesta(festaId, token, nome, funcao);
    _limparLinkDoEndereco();
    _iniciarConvidado(r.id, festaId, { token, nome, funcao }, r.festa);
  } catch (e) {
    console.error('Entrar na festa:', e);
    mostrarErro(e.code === 'permission-denied'
      ? 'Este link não vale mais. Peça um novo ao responsável.'
      : e.code === 'not-found' ? 'Festa não encontrada. Peça um novo link ao responsável.'
      : 'Não consegui entrar. Confira a internet e tente de novo.');
  } finally {
    btn.disabled = false;
    btn.textContent = 'Entrar na festa';
  }
}

function _iniciarConvidado(uid, festaId, entrada, festa) {
  usuarioAtual = {
    id: uid, nome: entrada.nome, role: 'coordenador', roles: ['coordenador'],
    convidado: true, funcao: entrada.funcao, linkToken: entrada.token, festaLinkAtivaId: festaId,
  };
  roleAtivo = 'coordenador';
  document.getElementById('header-usuario').textContent = `${entrada.nome} · ${FUNCOES_FESTA[entrada.funcao]}`;
  document.body.classList.add('convidado-festa');
  document.body.classList.toggle('sem-finalizar', !podeFinalizarEtapa());
  if (['separando', 'conferencia'].includes(festa?.status)) abrirConferencia(festaId);
  else irParaPrincipal();
}

/* Reabriu o sistema neste celular: continua na festa (funciona sem internet) */
async function _retomarConvidado(festaId) {
  try {
    const acesso  = await buscarMeuAcessoFesta();
    const id      = festaId || acesso?.atual;
    const entrada = acesso?.festas?.[id];
    if (!entrada) return false;
    const festa = await buscarFestaPorId(id);   /* link cancelado: as regras recusam */
    if (!festa || !festaAtiva(festa)) return false;
    _iniciarConvidado(acesso.id, id, entrada, null);
    return true;
  } catch (e) {
    console.warn('Acesso por link não retomado:', e.code || e);
    return false;
  }
}

const ROLE_NOMES = { separador: 'Separador', coordenador: 'Coordenador', ceo: 'CEO / Administrador', tv: 'Painel TV' };

function renderizarRolePicker(roles) {
  document.getElementById('roles-opcoes').innerHTML = roles.map(r => `
    <div class="role-card" onclick="escolherRole('${r}')">
      <span>${ROLE_NOMES[r] || r}</span>
      <span class="role-card-seta">&#8250;</span>
    </div>
  `).join('');
}

function escolherRole(role) {
  roleAtivo = role;
  irParaPrincipal();
}

async function logout() {
  /* Entrou por link: o que ainda não subiu está preso a este acesso */
  if (usuarioAtual?.convidado) {
    const fotos = await listarFilaFotos().catch(() => []);
    if (navigator.onLine === false || fotos.length || (window._gravacoesEmAberto || new Map()).size) {
      toast('Ainda há dados deste celular para enviar. Espere com internet antes de sair.', 'aviso');
      return;
    }
    if (!confirm('Sair desta festa neste celular? Para voltar, será preciso abrir o link de novo.')) return;
  }
  document.body.classList.remove('convidado-festa', 'sem-finalizar');
  if (_unsubPerfil) { _unsubPerfil(); _unsubPerfil = null; }
  pararListeners();
  pararTimers();
  if (unsubEstoque)    { unsubEstoque();  unsubEstoque = null; }
  _estoquePronto = null;
  if (_tvClockTimer)   { clearInterval(_tvClockTimer);   _tvClockTimer   = null; }
  if (_tvRefreshTimer) { clearInterval(_tvRefreshTimer); _tvRefreshTimer = null; }
  firebase.auth().signOut().catch(() => {});
  /* Logout explícito desliga o auto-login neste aparelho (o nome fica salvo
     só pra pré-preencher o campo). */
  localStorage.removeItem('rc_auto_login');
  usuarioAtual = null;
  festaAtual   = null;
  fotosCache   = { separacao: [], conferencia: [], retorno: [], consumo: [], galpao: [], reposicao: [], confItens: {} };
  historico    = [];
  document.getElementById('login-nome').value  = '';
  document.getElementById('login-senha').value = '';
  document.getElementById('login-erro').classList.add('hidden');
  mostrarTela('tela-login');
}

/* ══════════════════════════════════════════════════
   TROCAR SENHA (autoatendimento)
══════════════════════════════════════════════════ */

/* Modo obrigatório: acionado a partir do login quando a senha atual tem
   menos de 6 caracteres (ver doLogin em app.js). Nesse modo o campo "senha
   atual" fica oculto e pré-preenchido (a pessoa acabou de digitá-la no
   login), não dá pra cancelar nem fechar clicando fora, e só ao salvar com
   sucesso o fluxo de roteamento pós-login (aoConcluir) é retomado. */
let _trocaSenhaObrigatoria = false;
let _trocaSenhaCallback    = null;

function abrirModalTrocarSenha(opts = {}) {
  if (!usuarioAtual) return;
  _trocaSenhaObrigatoria = !!opts.obrigatoria;
  _trocaSenhaCallback    = opts.aoConcluir || null;

  document.getElementById('ts-senha-atual').value    = opts.senhaAtual || '';
  document.getElementById('ts-senha-nova').value      = '';
  document.getElementById('ts-senha-confirma').value  = '';
  document.getElementById('ts-erro').classList.add('hidden');
  document.getElementById('ts-titulo').textContent =
    _trocaSenhaObrigatoria ? 'Defina uma nova senha' : 'Trocar minha senha';
  document.getElementById('ts-aviso-obrigatorio').classList.toggle('hidden', !_trocaSenhaObrigatoria);
  document.getElementById('ts-campo-atual').classList.toggle('hidden', _trocaSenhaObrigatoria);
  document.getElementById('btn-ts-cancelar').classList.toggle('hidden', _trocaSenhaObrigatoria);
  document.getElementById('modal-trocar-senha').classList.remove('hidden');
}

function fecharModalTrocarSenha(force) {
  if (_trocaSenhaObrigatoria && !force) return;
  document.getElementById('modal-trocar-senha').classList.add('hidden');
}

async function confirmarTrocarSenha() {
  const atual    = document.getElementById('ts-senha-atual').value;
  const nova     = document.getElementById('ts-senha-nova').value;
  const confirma = document.getElementById('ts-senha-confirma').value;
  const erro     = document.getElementById('ts-erro');
  const btn      = document.getElementById('btn-ts-salvar');

  const mostrarErro = msg => { erro.textContent = msg; erro.classList.remove('hidden'); };
  erro.classList.add('hidden');

  if (!atual || !nova)     return mostrarErro('Preencha todos os campos.');
  if (nova.length < 6)     return mostrarErro('A nova senha deve ter ao menos 6 caracteres.');
  if (nova !== confirma)   return mostrarErro('As senhas não coincidem.');

  btn.disabled    = true;
  btn.textContent = 'Salvando...';

  try {
    await trocarSenhaUsuarioAtual(atual, nova);
    fecharModalTrocarSenha(true);
    toast('Senha alterada com sucesso.', 'sucesso');
    if (_trocaSenhaObrigatoria) {
      const callback = _trocaSenhaCallback;
      _trocaSenhaObrigatoria = false;
      _trocaSenhaCallback    = null;
      if (callback) callback();
    }
  } catch (e) {
    const CODIGOS_SENHA_ATUAL_INCORRETA = [
      'auth/wrong-password', 'auth/invalid-credential', 'auth/invalid-login-credentials',
    ];
    if (CODIGOS_SENHA_ATUAL_INCORRETA.includes(e.code)) {
      mostrarErro('Senha atual incorreta.');
    } else {
      console.error(e);
      mostrarErro('Erro ao trocar senha. Tente novamente.');
    }
  } finally {
    btn.disabled    = false;
    btn.textContent = 'Salvar nova senha';
  }
}

/* ══════════════════════════════════════════════════
   CEO — DASHBOARD
══════════════════════════════════════════════════ */

async function carregarCEO() {
  pararListeners();

  garantirListenerEstoque();
  /* Só busca de novo se ainda não tem nada em cache nesta sessão — evita
     reler item_config/categorias inteiros a cada navegação. */
  if (!Object.keys(itemConfigsCache).length) {
    try {
      const [configs, cats] = await Promise.all([
        listarItemConfigs(), listarCategorias(),
      ]);
      itemConfigsCache = {};
      configs.forEach(c => { itemConfigsCache[c.nomeKey] = c; });
      categoriasCache = cats;
    } catch(e) { console.error('Erro ao carregar dados iniciais:', e); }
  }

  /* Cross-project (controle-gestao-main): cria festas a partir dos Contratos
     e carrega elenco/escalação pra mostrar resumo de equipe nos cards. Roda
     em paralelo, sem bloquear a tela — nunca derruba o app se o outro
     projeto estiver indisponível (mesma disciplina da aba Equipe). */
  sincronizarFestasDeContratos();
  carregarCachesEquipeParaCards();

  unsubFestas = escutarFestas({}, (festas, aindaCarregando) => {
    todasFestasCache = festas;
    _festasCarregadas = !aindaCarregando;
    renderizarStatsCEO(festas);
    renderizarProducaoCEO();
    atualizarBadgeCompras();
    renderizarDashboardInicio();
    if (!document.getElementById('tela-lista-festas')?.classList.contains('hidden')) atualizarVisaoCEO();
    if (!document.getElementById('tela-agenda-meses').classList.contains('hidden')) renderizarAgendaMeses();
    if (!document.getElementById('tela-agenda-datas').classList.contains('hidden')) renderizarAgendaDatas(_agendaMesSelecionado);
  });
}

function renderizarStatsCEO(festas) {
  renderizarTiraData(festas);
  renderizarAlertaHoje(festas, 'alerta-hoje-ceo');
}

/* ═══════════════════════════════════════════════════════════
   ALERTA — Festas hoje com itens pendentes de separação
═══════════════════════════════════════════════════════════ */

function renderizarAlertaHoje(festas, containerId) {
  const el = document.getElementById(containerId);
  if (!el) return;

  const hojeKey = normalizarData(new Date());

  /* Festas cuja data é HOJE e que ainda estão em separação pendente */
  const festasHoje = festas.filter(f => {
    const fKey = normalizarData(f.data);
    return fKey === hojeKey && (f.status === 'agendada' || f.status === 'separando');
  });

  /* Festas atrasadas (data passada, ainda não separadas) */
  const hoje = new Date();
  hoje.setHours(0, 0, 0, 0);
  const festasAtrasadas = festas.filter(f => {
    if (normalizarData(f.data) === hojeKey) return false;
    const fd = toDate(f.data);
    fd.setHours(0, 0, 0, 0);
    return fd < hoje && (f.status === 'agendada' || f.status === 'separando');
  });

  const urgentes = [...festasHoje, ...festasAtrasadas];
  if (!urgentes.length) {
    el.innerHTML = '';
    atualizarMenuBadge(0);
    return;
  }

  /* Contar itens pendentes por festa — excluindo itens ocultos da separação */
  const itens = urgentes.map(f => {
    const visiveis   = (f.itens || []).filter(it => deveExibirNaSeparacao(it));
    const totalItens = visiveis.length;
    const pendentes  = visiveis.filter(it => !it.separado).length;
    const atrasada   = normalizarData(f.data) !== hojeKey;
    return { f, totalItens, pendentes, atrasada };
  });

  const totalPendentes = itens.reduce((s, x) => s + x.pendentes, 0);
  atualizarMenuBadge(totalPendentes);

  const titulo = festasHoje.length === 1
    ? `1 Festa hoje — itens a separar!`
    : festasHoje.length > 1
      ? `${festasHoje.length} Festas hoje — itens a separar!`
      : `${festasAtrasadas.length} Festa(s) atrasada(s) pendente(s)!`;

  el.innerHTML = `
    <div class="alerta-hoje">
      <div class="alerta-hoje-titulo">
        <span>${titulo}</span>
      </div>
      <div class="alerta-hoje-lista">
        ${itens.map(({ f, totalItens, pendentes, atrasada }) => {
          const dataFmt = formatarData(f.data);
          const sub     = atrasada ? `Atrasada — ${dataFmt}` : formatarData(f.data);
          const btnLabel = pendentes === 0 ? 'Ver Festa' : 'Ir Separar';
          const btnClass = pendentes === 0 ? 'alerta-hoje-btn concluida' : 'alerta-hoje-btn';
          const badgeClass = pendentes === 0 ? 'alerta-hoje-badge zero' : 'alerta-hoje-badge';
          const badgeLabel = pendentes === 0
            ? 'Separado'
            : `${pendentes} de ${totalItens} pendente${pendentes !== 1 ? 's' : ''}`;
          return `
            <div class="alerta-hoje-item">
              <div class="alerta-hoje-info">
                <div class="alerta-hoje-nome">${_escHtml(f.nome || f.tipo || 'Festa')}</div>
                <div class="alerta-hoje-sub">${sub}${f.hora ? ' · ' + _escHtml(f.hora) : ''}</div>
              </div>
              <span class="${badgeClass}">${badgeLabel}</span>
              <button class="${btnClass}" onclick="abrirSeparacao('${f.id}')">${btnLabel}</button>
            </div>
          `;
        }).join('')}
      </div>
    </div>
  `;
}

function atualizarMenuBadge(total) {
  const badge = document.getElementById('menu-badge');
  if (!badge) return;
  if (total > 0) {
    badge.textContent = total > 99 ? '99+' : total;
    badge.classList.remove('hidden');
  } else {
    badge.classList.add('hidden');
  }
}

/* ── Filtro de período da Lista de Produção ──
   _prodPeriodoDe / _prodPeriodoAte são 'YYYY-MM-DD' ou null. Null/null =
   "Tudo" = todas as festas ativas a partir de hoje (comportamento antigo). */
let _prodPeriodoDe  = null;
let _prodPeriodoAte = null;

function setProducaoPeriodo() {
  _prodPeriodoDe  = document.getElementById('prod-periodo-de')?.value  || null;
  _prodPeriodoAte = document.getElementById('prod-periodo-ate')?.value || null;
  /* mexeu nas datas à mão → nenhum preset fica marcado (a não ser que bata) */
  document.querySelectorAll('#producao-periodo-presets .tab').forEach(b => b.classList.remove('ativo'));
  if (!_prodPeriodoDe && !_prodPeriodoAte) {
    const t = document.querySelector('#producao-periodo-presets .tab[data-preset="tudo"]');
    if (t) t.classList.add('ativo');
  }
  renderizarProducaoCEO();
}

function presetProducaoPeriodo(preset, btn) {
  const hoje = new Date(); hoje.setHours(0, 0, 0, 0);
  const fmt  = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

  if (preset === 'tudo') {
    _prodPeriodoDe = null; _prodPeriodoAte = null;
  } else if (preset === '7d') {
    const ate = new Date(hoje); ate.setDate(ate.getDate() + 6);
    _prodPeriodoDe = fmt(hoje); _prodPeriodoAte = fmt(ate);
  } else if (preset === 'mes') {
    const ate = new Date(hoje.getFullYear(), hoje.getMonth() + 1, 0);
    _prodPeriodoDe = fmt(hoje); _prodPeriodoAte = fmt(ate);
  } else if (preset === 'prox') {
    const de  = new Date(hoje.getFullYear(), hoje.getMonth() + 1, 1);
    const ate = new Date(hoje.getFullYear(), hoje.getMonth() + 2, 0);
    _prodPeriodoDe = fmt(de); _prodPeriodoAte = fmt(ate);
  }

  const elDe = document.getElementById('prod-periodo-de');
  const elAte = document.getElementById('prod-periodo-ate');
  if (elDe)  elDe.value  = _prodPeriodoDe  || '';
  if (elAte) elAte.value = _prodPeriodoAte || '';

  document.querySelectorAll('#producao-periodo-presets .tab').forEach(b => b.classList.remove('ativo'));
  if (btn) btn.classList.add('ativo');

  renderizarProducaoCEO();
}

/* Aplica filtro de status + filtro de data + busca e re-renderiza a lista */
function atualizarVisaoCEO() {
  const porStatus = filtroAtualCEO === 'todas'
    ? todasFestasCache
    : todasFestasCache.filter(f => f.status === filtroAtualCEO);

  const porData = filtroData
    ? porStatus.filter(f => normalizarData(f.data) === filtroData)
    : porStatus;

  const busca = _buscaFestas.toLowerCase().trim();
  const lista = busca
    ? porData.filter(f =>
        (f.nome   || '').toLowerCase().includes(busca) ||
        (f.cliente || '').toLowerCase().includes(busca))
    : porData;

  document.getElementById('ceo-lista').innerHTML = lista.length
    ? lista.map(f => htmlCardFesta(f, 'ceo')).join('')
    : _festasCarregadas ? estadoVazio('Nenhuma festa encontrada.') : _htmlCarregandoFestas();
}

function filtrarFestas(valor) {
  _buscaFestas = valor;
  atualizarVisaoCEO();
}

function filtrarCEO(filtro, btn) {
  filtroAtualCEO = filtro;
  filtroData     = null;  /* reset do filtro de data ao trocar de aba */
  document.querySelectorAll('#ceo-tabs .tab').forEach(b => b.classList.remove('ativo'));
  btn.classList.add('ativo');
  atualizarVisaoCEO();
}

/* ── Tira de datas ── */
function normalizarData(val) {
  if (!val) return '';
  const d = toDate(val);
  if (isNaN(d)) return '';
  return `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`;
}

function renderizarTiraData(festas) {
  const el = document.getElementById('tira-datas');
  if (!el) return;

  const contagemPorDia = {};
  festas.filter(f => f.status !== 'cancelada').forEach(f => {
    const key = normalizarData(f.data);
    if (key) contagemPorDia[key] = (contagemPorDia[key] || 0) + 1;
  });

  const dias = Object.keys(contagemPorDia).sort();

  if (!dias.length) {
    el.innerHTML = '';
    return;
  }

  const hojeKey = normalizarData(new Date());
  const DIAS_SEMANA = ['Dom','Seg','Ter','Qua','Qui','Sex','Sáb'];
  const MESES = ['Jan','Fev','Mar','Abr','Mai','Jun','Jul','Ago','Set','Out','Nov','Dez'];

  el.innerHTML = `
    <button class="data-btn-todas ${!filtroData ? 'ativo' : ''}"
      onclick="filtrarPorData(null, this)">Todas</button>

    ${dias.map(d => {
      const dt     = new Date(d + 'T12:00:00');
      const num    = String(dt.getDate()).padStart(2,'0');
      const mes    = MESES[dt.getMonth()];
      const sem    = DIAS_SEMANA[dt.getDay()];
      const qtd    = contagemPorDia[d];
      const isHoje = d === hojeKey;
      const isAtivo= d === filtroData;

      return `
        <button class="data-btn ${isAtivo ? 'ativo' : ''} ${isHoje ? 'hoje' : ''}"
          onclick="filtrarPorData('${d}', this)">
          ${qtd > 0 ? `<span class="data-btn-cnt">${qtd}</span>` : ''}
          <span class="data-btn-num">${num}</span>
          <span class="data-btn-mes">${mes}</span>
          <span class="data-btn-sem">${sem}</span>
        </button>
      `;
    }).join('')}
  `;
}

function subtituloListaFestas() {
  if (!filtroData) return 'Todas as Festas';
  const MESES = ['Jan','Fev','Mar','Abr','Mai','Jun','Jul','Ago','Set','Out','Nov','Dez'];
  const DIAS  = ['Dom','Seg','Ter','Qua','Qui','Sex','Sáb'];
  const dt = new Date(filtroData + 'T12:00:00');
  return `${dt.getDate()} ${MESES[dt.getMonth()]} — ${DIAS[dt.getDay()]}`;
}

function filtrarPorData(dia, btn) {
  filtroData      = dia;
  filtroAtualCEO  = 'todas';

  /* Atualizar visual da tira */
  document.querySelectorAll('#tira-datas .data-btn, #tira-datas .data-btn-todas')
    .forEach(b => b.classList.remove('ativo'));
  if (btn) btn.classList.add('ativo');

  /* Resetar tabs da lista */
  document.querySelectorAll('#ceo-tabs .tab').forEach(b => b.classList.remove('ativo'));
  const todasTab = document.querySelector('#ceo-tabs .tab[data-filtro="todas"]');
  if (todasTab) todasTab.classList.add('ativo');

  /* Navegar para a tela de lista */
  historico = ['tela-ceo'];
  navegar('tela-lista-festas', subtituloListaFestas());
  atualizarVisaoCEO();
}

/* ══════════════════════════════════════════════════
   COLABORADOR
══════════════════════════════════════════════════ */

async function carregarColab() {
  pararListeners();
  garantirListenerEstoque();
  /* Mesmo cache de configs/categorias do CEO — o dashboard da tela inicial
     (Produção da Semana / Compras Pendentes) precisa disso também no
     acesso do separador. */
  if (!Object.keys(itemConfigsCache).length) {
    try {
      const [configs, cats] = await Promise.all([listarItemConfigs(), listarCategorias()]);
      itemConfigsCache = {};
      configs.forEach(c => { itemConfigsCache[c.nomeKey] = c; });
      categoriasCache = cats;
    } catch(e) { console.error('Erro ao carregar dados iniciais:', e); }
  }

  /* Escuta todas as festas e filtra no cliente para agendada + separando */
  unsubFestas = escutarFestas({}, (festas, aindaCarregando) => {
    todasFestasCache = festas;
    _festasCarregadas = !aindaCarregando;
    const visiveis = festas
      .filter(f => f.status === 'agendada' || f.status === 'separando')
      .sort((a, b) => toDate(a.data) - toDate(b.data));
    const el = document.getElementById('colab-lista');
    el.innerHTML = visiveis.length
      ? visiveis.map(f => htmlCardFesta(f, 'colaborador')).join('')
      : aindaCarregando ? _htmlCarregandoFestas() : estadoVazio('Nenhuma festa aguardando separação no momento.');
    renderizarAlertaHoje(festas, 'alerta-hoje-colab');
    /* renderizarProducaoCEO()/atualizarBadgeCompras() só mexem em elementos
       da tela Lista de Produção / menu do CEO — inofensivo aqui, e garante
       que essa tela venha atualizada se o separador navegar até ela pelo
       "Ver tudo" do dashboard. */
    renderizarProducaoCEO();
    atualizarBadgeCompras();
    renderizarDashboardInicio();
  });
}

async function abrirSeparacao(id) {
  pararListeners();
  fotosCache.separacao = [];
  document.getElementById('preview-sep').innerHTML = '';
  document.getElementById('sep-obs').value = '';
  pararTimers();

  /* Voltar leva pra tela de onde abriu (lista de festas, Detalhe...) */
  const deOnde = _telaVisivel();
  if (deOnde && deOnde !== 'tela-separacao' && deOnde !== 'tela-inicial') {
    if (historico[historico.length - 1] !== deOnde) historico.push(deOnde);
  } else if (deOnde !== 'tela-separacao') {
    historico = ['tela-inicial', 'tela-colaborador'];
  }
  mostrarTela('tela-separacao', 'Separação');

  /* Configs e categorias (filtro de separação e stand-by). Relê SEMPRE ao
     abrir a festa: antes só lia se estivesse vazio, e o item marcado como
     Refrig. no Cadastro com o app já aberto continuava aparecendo pra
     separar em vez de ir pro Stand-by (Juliana, 12-03). Com cache já
     preenchido abre na hora e atualiza a tela quando a releitura chega. */
  const _recarregarCfgsSep = Promise.all([listarItemConfigs(), listarCategorias()])
    .then(([cfgs, cats]) => {
      const novo = {};
      cfgs.forEach(c => { novo[c.nomeKey] = c; });
      itemConfigsCache = novo;
      categoriasCache = cats;
      return true;
    })
    .catch(e => { console.error('Erro ao carregar configs de item:', e); return false; });
  if (!Object.keys(itemConfigsCache).length) {
    await _recarregarCfgsSep;
  } else {
    _recarregarCfgsSep.then(ok => {
      if (ok && festaAtual?.id === id && festaAtual.status !== 'agendada'
          && _telaVisivel() === 'tela-separacao') renderizarSeparacao(festaAtual);
    });
  }

  unsubFesta = escutarFesta(id, festa => {
    festaAtual = festa;
    if (festa.status === 'agendada') {
      renderizarIniciarSeparacao(festa);
    } else {
      renderizarSeparacao(festa);
    }
  });

  /* "Valor da carga" é só pro CEO — carrega os preços em paralelo e
     re-renderiza quando chegar (a tela já apareceu com o resto pronto). */
  if (souCeo()) {
    carregarPrecosGestao().then(() => {
      if (festaAtual && festaAtual.status !== 'agendada') renderizarSeparacao(festaAtual);
    });
  }
}

function renderizarIniciarSeparacao(festa) {
  document.getElementById('sep-info').innerHTML = htmlInfoFesta(festa);
  document.getElementById('sep-itens').innerHTML = `
    <div class="card-iniciar-sep" onclick="confirmarInicioSeparacao()">
      <div class="card-iniciar-sep-icone">▶</div>
      <div class="card-iniciar-sep-texto">Iniciar Separação</div>
    </div>
  `;
  /* Ocultar tudo que não deve aparecer antes de iniciar */
  document.querySelector('.sep-agrupamento-bar').style.display = 'none';
  document.getElementById('sep-fotos-section').style.display  = 'none';
  document.getElementById('sep-obs-section').style.display    = 'none';
}

async function confirmarInicioSeparacao() {
  if (!festaAtual) return;
  try {
    await iniciarSeparacao(festaAtual.id, usuarioAtual.nome);
    /* Reexibir seções ocultadas */
    document.querySelector('.sep-agrupamento-bar').style.display = '';
    document.getElementById('sep-fotos-section').style.display  = '';
    document.getElementById('sep-obs-section').style.display    = '';
    /* O listener do escutarFesta vai re-renderizar automaticamente com status 'separando' */
  } catch (e) {
    console.error(e);
    toast('Erro ao iniciar separacao.', 'erro');
  }
}

function renderizarSeparacao(festa) {
  document.getElementById('sep-info').innerHTML = htmlInfoFesta(festa) + (souCeo() ? htmlValorCarga(festa) : '') + htmlLinkConferenciaBtn(festa);

  /* Bloquear separador enquanto admin edita quantidades */
  if (festa.editandoAgora) {
    document.getElementById('sep-itens').innerHTML = `
      <div class="aviso-editando">
        <strong>${_escHtml(festa.editandoAgora)} está editando as quantidades</strong>
        <p>Aguarde enquanto o administrador finaliza as alterações. A tela será atualizada automaticamente.</p>
      </div>
    `;
    return;
  }

  /* Aviso "Quantidades alteradas pelo administrador" removido a pedido da
     Juliana (2026-08-27) — poluía a tela do separador. O histórico de
     alterações continua salvo em festa.alteracoes, só não é mais exibido aqui. */
  const avisoHTML = '';

  const itens = festa.itens || [];
  if (!itens.length) {
    document.getElementById('sep-itens').innerHTML = avisoHTML + estadoVazio('Nenhum item cadastrado nesta festa.');
    return;
  }

  const tab          = window._tabSep || 'pendente';
  const todos        = itens.map((item, i) => ({ ...item, _i: i }));
  const ocultos      = todos.filter(it => !deveExibirNaSeparacao(it));
  const comIdx       = todos.filter(it =>  deveExibirNaSeparacao(it));
  const separados    = comIdx.filter(it =>  it.separado);
  const naoSeparados = comIdx.filter(it => !it.separado);
  const standBy      = naoSeparados.filter(it => standByInfo(it, festa.data) !== null);
  const pendentes    = naoSeparados.filter(it => standByInfo(it, festa.data) === null);

  /* Preservar texto da busca em re-renders automáticos */
  const buscaAtual = document.getElementById('busca-sep-input')?.value || '';

  const standByProd  = standBy.filter(it => standByInfo(it, festa.data)?.tipo === 'producao');
  const standByFrig  = standBy.filter(it => standByInfo(it, festa.data)?.tipo === 'refrigerado');

  const htmlStandBy = standBy.length ? `
    <div class="standby-section">
      ${standByProd.length ? `
        <div class="standby-section-titulo">Produção — Separar no dia do evento</div>
        ${standByProd.map(it => {
          const info = standByInfo(it, festa.data);
          return `
            <div class="item-standby-card producao-bloqueada">
              <span class="item-standby-icone" style="display:none"></span>
              <div class="item-standby-corpo">
                <div class="item-standby-nome">${_escHtml(it.nome)}</div>
                <div class="item-standby-msg">${_escHtml(info.msg)} &mdash; Qtd: <strong>${it.qtdNecessaria}</strong> ${_escHtml(it.unidade || 'un')}</div>
              </div>
            </div>
          `;
        }).join('')}
      ` : ''}
      ${standByFrig.length ? `
        <div class="standby-section-titulo">Refrigerados — Stand-by</div>
        ${standByFrig.map(it => {
          const info = standByInfo(it, festa.data);
          return `
            <div class="item-standby-card">
              <span class="item-standby-icone" style="display:none"></span>
              <div class="item-standby-corpo">
                <div class="item-standby-nome">${_escHtml(it.nome)}</div>
                <div class="item-standby-msg">${_escHtml(info.msg)} &mdash; Qtd: <strong>${it.qtdNecessaria}</strong> ${_escHtml(it.unidade || 'un')}</div>
              </div>
            </div>
          `;
        }).join('')}
      ` : ''}
    </div>
  ` : '';

  const avisoOcultos = ocultos.length
    ? `<div style="background:#F9FAFB;border:1px dashed #D1D5DB;border-radius:6px;padding:8px 12px;margin-bottom:8px;font-size:12px;color:#6B7280;">
        ${ocultos.length} item(s) oculto(s) da separação (Equipe / Coquetéis): ${_escHtml(ocultos.map(i=>i.nome).join(', '))}
       </div>`
    : '';

  document.getElementById('sep-itens').innerHTML = avisoHTML + avisoOcultos + `
    <div class="busca-sep-wrap">
      <input type="search" id="busca-sep-input" class="busca-sep"
        placeholder="Pesquisar item..."
        oninput="filtrarItensSep(this.value)"
        value="${buscaAtual.replace(/"/g, '&quot;')}" />
    </div>
    <div class="sep-add-item-wrap" style="margin-bottom:10px">
      <button class="btn-secundario btn-sm" onclick="toggleAddItemSep()">&#43; Item não listado</button>
      <div id="sep-add-item-form" class="hidden" style="margin-top:8px;display:flex;gap:8px;align-items:flex-end;flex-wrap:wrap">
        <div style="flex:2;min-width:160px">
          <label style="font-size:12px;color:var(--cinza-600)">Item cadastrado</label>
          <input type="text" id="sep-add-input" list="sep-add-datalist" placeholder="Buscar item..." autocomplete="off" style="width:100%" />
          <datalist id="sep-add-datalist"></datalist>
        </div>
        <div style="width:90px">
          <label style="font-size:12px;color:var(--cinza-600)">Qtd.</label>
          <input type="number" id="sep-add-qtd" min="0" placeholder="0" style="width:100%" />
        </div>
        <button class="btn-primario btn-sm" onclick="adicionarItemSeparacao()">Adicionar</button>
      </div>
    </div>
    <button class="btn-confirmar btn-full" style="margin:10px 0" onclick="concluirSeparacao()">Finalizar Separação</button>
    <div class="sep-tabs">
      <button class="sep-tab ${tab === 'pendente' ? 'ativo' : ''}" onclick="mudarTabSep('pendente')">
        Pendente <span class="sep-badge">${pendentes.length}</span>
      </button>
      <button class="sep-tab ${tab === 'separado' ? 'ativo' : ''}" onclick="mudarTabSep('separado')">
        Separado <span class="sep-badge sep-badge-ok">${separados.length}</span>
      </button>
    </div>
    <div id="sep-lista-pendente" ${tab !== 'pendente' ? 'class="hidden"' : ''}>
      ${pendentes.length
        ? htmlItensPorGrupo(pendentes, 'pendente')
        : '<p class="vazio-sep">Todos os itens foram separados.</p>'}
      ${tab === 'pendente' ? htmlStandBy : ''}
    </div>
    <div id="sep-lista-separado" ${tab !== 'separado' ? 'class="hidden"' : ''}>
      ${separados.length
        ? htmlItensPorGrupo(separados, 'separado')
        : '<p class="vazio-sep">Nenhum item separado ainda.</p>'}
    </div>
  `;

  if (buscaAtual) filtrarItensSep(buscaAtual);
  carregarFotosItensSep();
}

function toggleAddItemSep() {
  const form = document.getElementById('sep-add-item-form');
  if (!form) return;
  const abrindo = form.classList.contains('hidden');
  form.classList.toggle('hidden');
  if (abrindo) popularSelectAddItemSep();
}

function popularSelectAddItemSep() {
  const datalist = document.getElementById('sep-add-datalist');
  if (!datalist || !festaAtual) return;

  const itens = festaAtual.itens || [];
  const keysJaNaFesta = new Set(itens.map(it => nomeBaseKey(normalizarNomeItem(it.nome))));

  const disponiveis = Object.values(itemConfigsCache)
    .filter(c => !keysJaNaFesta.has(nomeBaseKey(c.nomeKey || normalizarNomeItem(c.nome))))
    .sort((a, b) => a.nome.localeCompare(b.nome, 'pt-BR'));

  datalist.innerHTML = disponiveis.map(c => `<option value="${_esc(c.nome)}">`).join('');
}

async function adicionarItemSeparacao() {
  if (!festaAtual) return;
  const input = document.getElementById('sep-add-input');
  const cfg   = _resolverItemCatalogoPorNome(input?.value);
  if (!cfg) return toast('Selecione um item valido da lista do cadastro.', 'erro');

  const itens = (festaAtual.itens || []).map(it => ({ ...it }));
  const chaveNova = nomeBaseKey(normalizarNomeItem(cfg.nome));
  if (itens.some(it => nomeBaseKey(normalizarNomeItem(it.nome)) === chaveNova)) {
    return toast('Este item ja esta na lista da festa.', 'erro');
  }

  const qtdInput = document.getElementById('sep-add-qtd');
  const qtd      = parseFloat(qtdInput?.value) || 0;
  if (qtd <= 0) return toast('Informe uma quantidade.', 'erro');

  itens.push({
    id:            `item-novo-${Date.now()}`,
    nome:          cfg.nome,
    qtdNecessaria: qtd,
    unidade:       cfg.unidade || 'un',
    separado:      false,
    qtdSeparada:   0,
    qtdConferida:  0,
    qtdRetorno:    0,
    qtdGalpao:     0,
    qtdDanificada: 0,
  });

  try {
    await atualizarFesta(festaAtual.id, { itens });
    toast(`${cfg.nome} adicionado a lista.`, 'sucesso');
    /* O listener do escutarFesta vai re-renderizar automaticamente */
  } catch (e) {
    console.error(e);
    toast('Erro ao adicionar item.', 'erro');
  }
}

function htmlBadgeForn(item) {
  const forn = item.fornecimento || extrairFornDoNome(item.nome);
  if (!forn) return '';
  const cls = ['consignado','cliente','romero','reserva','proprio','terceiro'].includes(forn)
    ? `forn-card-${forn}` : 'forn-card-default';
  return `<div class="forn-card ${cls}"><span class="forn-card-label">Fornecimento</span><span class="forn-card-valor">${_escHtml(forn)}</span></div>`;
}

function htmlItemPendente(item, i) {
  const cfg = buscarConfigItem(normalizarNomeItem(item.nome));
  const locParts = [cfg?.setor, cfg?.prateleira].filter(Boolean);
  const locHtml  = locParts.length
    ? `<div class="item-localizacao">${_escHtml(locParts.join(' / '))}</div>`
    : '';
  const badgeForn = htmlBadgeForn(item);
  /* Quantidade que o separador já mexeu (- / + / digitou) sobrevive à tela
     se redesenhar quando outro item é separado (Juliana, 12-01) */
  const qtdTela = _qtdEditadaSep(i) ?? item.qtdNecessaria;
  return `
    <div class="item-pend-card">
      ${htmlFotoItemSep(item)}
      <div class="item-pend-esquerda">
        <div class="item-pend-info">
          <div class="item-nome">
            ${_escHtml(nomeBasDisplay(item.nome))}
            <button class="btn-editar-nome" title="Substituir / editar nome" onclick="editarNomeItem(${i})">Editar</button>
            <button class="btn-editar-nome" title="Remover item da festa" onclick="removerItemFesta(${i})">Remover</button>
          </div>
          ${badgeForn || ''}
          <div class="item-sub" id="qty-total-${i}">${htmlTotalItemSep(item, qtdTela)}</div>
          ${locHtml}
        </div>
        <div class="item-pend-acoes">
          <div class="qty-ajuste-wrap">
            <button class="btn-qty" onclick="ajustarQty(${i},-1)">&#8722;</button>
            <input type="number" id="qty-ajuste-${i}" class="qty-ajuste"
              value="${qtdTela}" min="0" oninput="qtdSepDigitada(${i})" />
            <button class="btn-qty" onclick="ajustarQty(${i},1)">&#43;</button>
          </div>
        </div>
      </div>
      <button class="btn-separar"
        onpointerdown="iniciarHoldSepara(this,${i})"
        onpointerup="cancelarHoldSepara(this)"
        onpointercancel="cancelarHoldSepara(this)"
        onpointerleave="cancelarHoldSepara(this)">Separar</button>
    </div>
  `;
}

function htmlItemSeparado(item, i) {
  const badgeForn = htmlBadgeForn(item);
  const parcial   = (item.qtdSeparada ?? 0) < (item.qtdNecessaria ?? 0);
  return `
    <div class="item-sep-card${parcial ? ' item-sep-parcial' : ''}">
      ${htmlFotoItemSep(item)}
      <div class="item-pend-info">
        <div class="item-nome">${_escHtml(nomeBasDisplay(item.nome))}</div>
        ${badgeForn || ''}
        <div class="item-sub">
          Separado: <strong>${item.qtdSeparada}</strong> de <strong>${item.qtdNecessaria}</strong> ${_escHtml(item.unidade || 'un')}${htmlConversaoUnidades(item.nome, item.qtdSeparada ?? item.qtdNecessaria)}
          ${parcial ? `<span class="badge-parcial">Parcial</span>` : ''}
        </div>
      </div>
      <button class="btn-desfazer" onclick="desfazerItem(${i})">Desfazer</button>
    </div>
  `;
}

function mudarTabSep(tab) {
  window._tabSep = tab;
  if (festaAtual) renderizarSeparacao(festaAtual);
}

function trocarModoGrupoSep(modo, btn) {
  modoGrupoSep = modo;
  document.querySelectorAll('.sep-agrup-tab').forEach(b => b.classList.remove('ativo'));
  if (btn) btn.classList.add('ativo');
  if (festaAtual) renderizarSeparacao(festaAtual);
}

/* Agrupa array de itens por campo de config (grupo ou setor); preserva ordem das categorias */
function htmlItensPorGrupo(itens, tipo) {
  if (modoGrupoSep === 'nenhum') {
    return itens.map(it => tipo === 'pendente'
      ? htmlItemPendente(it, it._i)
      : htmlItemSeparado(it, it._i)
    ).join('');
  }

  const campo = modoGrupoSep === 'setor' ? 'setor' : 'grupo';

  /* Montar grupos preservando a ordem das categorias */
  const gruposOrdem = [];
  const gruposMap   = {};
  itens.forEach(it => {
    const cfg = buscarConfigItem(normalizarNomeItem(it.nome));
    /* Prioridade: 1) config.grupo/setor  2) item.categoria (backfill/PDF)  3) fallback */
    let nome = (cfg && cfg[campo])
      || (campo === 'grupo' ? (it.categoria || 'Sem Categoria') : 'Sem Setor');
    if (!gruposMap[nome]) {
      gruposMap[nome] = [];
      gruposOrdem.push(nome);
    }
    gruposMap[nome].push(it);
  });

  /* Ordenar pelo índice de categoria (se modo categoria) */
  if (modoGrupoSep === 'categoria') {
    gruposOrdem.sort((a, b) => {
      const oa = categoriasCache.find(c => c.nome === a)?.ordem ?? 999;
      const ob = categoriasCache.find(c => c.nome === b)?.ordem ?? 999;
      return oa - ob;
    });
  }

  return gruposOrdem.map(nome => {
    const lista = gruposMap[nome];
    const html  = lista.map(it => tipo === 'pendente'
      ? htmlItemPendente(it, it._i)
      : htmlItemSeparado(it, it._i)
    ).join('');
    return `
      <div class="sep-grupo-header">
        <span class="sep-grupo-nome">${_escHtml(nome)}</span>
        <span class="sep-grupo-badge">${lista.length} ${lista.length !== 1 ? 'itens' : 'item'}</span>
      </div>
      ${html}
    `;
  }).join('');
}

function ajustarQty(i, delta) {
  const input = document.getElementById(`qty-ajuste-${i}`);
  if (!input) return;
  input.value = Math.max(0, (parseFloat(input.value) || 0) + delta);
  qtdSepDigitada(i);
}

/* Quantidade a separar editada na tela, por festa + índice do item.
   O "total" do card acompanha o que está no campo (ex.: 5 cx -> 4 cx
   mostra "4 (= 96 un)" e o pedido original ao lado). */
const _qtdSepEditada = {};
/* chave pelo nome (não pelo índice): remover um item da festa muda os índices */
function _chaveQtdSep(i) {
  const item = festaAtual?.itens?.[i];
  return item ? `${festaAtual.id}:${item.nome}` : null;
}
function _qtdEditadaSep(i) {
  const chave = _chaveQtdSep(i);
  const v = chave ? _qtdSepEditada[chave] : undefined;
  return v === undefined ? null : v;
}
function qtdSepDigitada(i) {
  const input = document.getElementById(`qty-ajuste-${i}`);
  const item  = festaAtual?.itens?.[i];
  if (!input || !item) return;
  const v = parseFloat(input.value);
  const chave = _chaveQtdSep(i);
  if (isNaN(v) || v === item.qtdNecessaria) delete _qtdSepEditada[chave];
  else _qtdSepEditada[chave] = v;
  const el = document.getElementById(`qty-total-${i}`);
  if (el) el.innerHTML = htmlTotalItemSep(item, isNaN(v) ? item.qtdNecessaria : v);
}
function htmlTotalItemSep(item, qtd) {
  const un = _escHtml(item.unidade || 'un');
  const mudou = qtd !== item.qtdNecessaria;
  return `${un} &mdash; ${mudou ? 'separar' : 'total'}: <strong>${qtd}</strong>${htmlConversaoUnidades(item.nome, qtd)}`
    + (mudou ? ` <span class="qty-pedido-orig">(pedido: ${item.qtdNecessaria})</span>` : '');
}

/* ── Foto do item na Separação ──
   Vem do Cadastro de Insumos da Gestão (dados/insumoFoto_<id>, a mesma do
   Catálogo) — cadastrar/trocar foto continua só lá. Busca uma vez por
   sessão e guarda na memória; sem foto fica só o quadro vazio. */
let _sepInsumoIdPorChave = null;   /* nomeBaseKey -> id do insumo na Gestão */
let _sepInsumoIdsCarregando = null;
const _sepFotoPorInsumo = {};      /* id -> base64 | null (null = sem foto) */
const _sepFotoBuscando  = {};

function _chaveFotoSep(item) { return nomeBaseKey(normalizarNomeItem(item.nome)); }

function htmlFotoItemSep(item) {
  const chave = _chaveFotoSep(item);
  const id    = _sepInsumoIdPorChave?.[chave];
  const foto  = id ? _sepFotoPorInsumo[id] : null;
  return `<div class="item-sep-foto" data-foto-chave="${_esc(chave)}"${foto ? ` onclick="ampliarFotoItemSep(this)"` : ''}>`
    + (foto ? `<img src="${foto}" alt="" loading="lazy">` : '<span>sem foto</span>')
    + `</div>`;
}

async function carregarFotosItensSep() {
  if (!_sepInsumoIdPorChave) {
    if (!_sepInsumoIdsCarregando) {
      _sepInsumoIdsCarregando = buscarInsumosGestao().then(insumos => {
        if (insumos === null) { _sepInsumoIdsCarregando = null; return; } /* tenta de novo depois */
        const mapa = {};
        insumos.forEach(ins => {
          if (!ins?.id) return;
          [ins.nome, ...(ins.aliases || [])].forEach(n => {
            if (!n) return;
            const k = nomeBaseKey(normalizarNomeItem(n));
            if (k && !(k in mapa)) mapa[k] = ins.id;
          });
        });
        _sepInsumoIdPorChave = mapa;
      });
    }
    await _sepInsumoIdsCarregando;
    if (!_sepInsumoIdPorChave) return;
  }
  document.querySelectorAll('#sep-itens .item-sep-foto').forEach(el => {
    const id = _sepInsumoIdPorChave[el.dataset.fotoChave];
    if (!id) return;
    if (id in _sepFotoPorInsumo) { _pintarFotoSep(el, _sepFotoPorInsumo[id]); return; }
    if (!_sepFotoBuscando[id]) {
      _sepFotoBuscando[id] = buscarFotoInsumoGestao(id).then(b64 => {
        _sepFotoPorInsumo[id] = b64 || null;
        delete _sepFotoBuscando[id];
      });
    }
    _sepFotoBuscando[id].then(() => {
      document.querySelectorAll(`#sep-itens .item-sep-foto[data-foto-chave="${CSS.escape(el.dataset.fotoChave)}"]`)
        .forEach(e => _pintarFotoSep(e, _sepFotoPorInsumo[id]));
    });
  });
}

function _pintarFotoSep(el, foto) {
  if (!foto || el.querySelector('img')) return;
  el.innerHTML = `<img src="${foto}" alt="">`;
  el.setAttribute('onclick', 'ampliarFotoItemSep(this)');
}

function ampliarFotoItemSep(el) {
  const img = el.querySelector('img');
  if (!img) return;
  const fundo = document.createElement('div');
  fundo.className = 'foto-ampliada-fundo';
  fundo.onclick = () => fundo.remove();
  fundo.innerHTML = `<img src="${img.src}" alt=""><div class="foto-ampliada-fechar">Toque para fechar</div>`;
  document.body.appendChild(fundo);
}

/* ── Hold-to-confirm no botão Separar ── */
let _holdTimer = null;

function iniciarHoldSepara(btn, i) {
  btn.classList.add('hold-progress');
  _holdTimer = setTimeout(() => {
    _holdTimer = null;
    btn.classList.remove('hold-progress');
    separarItem(i);
  }, 1000);
}

function cancelarHoldSepara(btn) {
  if (_holdTimer) { clearTimeout(_holdTimer); _holdTimer = null; }
  btn.classList.remove('hold-progress');
}

async function separarItem(i) {
  if (!festaAtual) return;
  const itens = (festaAtual.itens || []).map(it => ({ ...it }));
  const lida  = parseFloat(document.getElementById(`qty-ajuste-${i}`)?.value);
  const qtd   = isNaN(lida) ? itens[i].qtdNecessaria : lida;
  delete _qtdSepEditada[_chaveQtdSep(i)];
  itens[i]    = {
    ...itens[i],
    separado:    true,
    qtdSeparada: qtd,
    separadoPor: usuarioAtual?.nome || null,
    separadoEm:  new Date(),
  };

  const ehPrimeiro = !festaAtual.primeiroItemEm &&
    itens.filter((it, idx) => idx !== i && it.separado).length === 0;

  try {
    await marcarItemSeparado(festaAtual.id, itens, ehPrimeiro);
  } catch (e) {
    console.error(e);
    toast('Erro ao salvar item. Tente novamente.', 'erro');
  }
}

async function desfazerItem(i) {
  if (!festaAtual) return;
  const itens = (festaAtual.itens || []).map(it => ({ ...it }));
  itens[i]    = { ...itens[i], separado: false, qtdSeparada: undefined, separadoPor: undefined, separadoEm: undefined };
  try {
    await marcarItemSeparado(festaAtual.id, itens, false);
  } catch (e) {
    toast('Erro ao desfazer.', 'erro');
  }
}

async function concluirSeparacao() {
  if (!festaAtual) return;

  const itens      = festaAtual.itens || [];
  /* Itens em stand-by e itens ocultos da separação (equipe/coquetéis) não bloqueiam a conclusão */
  const pendentes  = itens.filter(it =>
    !it.separado &&
    standByInfo(it, festaAtual.data) === null &&
    deveExibirNaSeparacao(it)
  );
  if (pendentes.length > 0) {
    toast(`Ainda há ${pendentes.length} item(ns) pendente(s). Separe todos antes de finalizar.`, 'erro');
    window._tabSep = 'pendente';
    renderizarSeparacao(festaAtual);
    return;
  }

  /* Aviso de separações parciais */
  const parciais = itens.filter(it =>
    it.separado && (it.qtdSeparada ?? 0) < (it.qtdNecessaria ?? 0)
  );
  if (parciais.length > 0) {
    const lista = parciais.map(it =>
      `• ${nomeBasDisplay(it.nome)}: ${it.qtdSeparada}/${it.qtdNecessaria} ${it.unidade || 'un'}`
    ).join('\n');
    if (!confirm(`${parciais.length} item(ns) com separação parcial:\n\n${lista}\n\nDeseja finalizar mesmo assim?`)) return;
  }

  const btn = document.querySelector('#sep-itens .btn-confirmar');
  if (btn) { btn.disabled = true; btn.textContent = 'Salvando...'; }

  try {
    const fotos = await _fotosEtapa(fotosCache.separacao, 'separacao', 'fotosSeparacao');

    await concluirEtapa(festaAtual.id, 'separacao', {
      itens,
      obsSeparacao:   document.getElementById('sep-obs').value,
      ...fotos.patch,
      colaborador:    usuarioAtual.nome,
    });
    if (fotos.naFila) toast(`${fotos.naFila} foto(s) ficaram guardadas no aparelho e sobem quando tiver internet.`, 'aviso');

    window._tabSep = 'pendente';
    toast('Separacao finalizada. Festa enviada para Conferencia.', 'sucesso');
    setTimeout(() => irParaPrincipal(), 1600);

  } catch (e) {
    console.error(e);
    toast('Erro ao salvar. Tente novamente.', 'erro');
    if (btn) { btn.disabled = false; btn.textContent = 'Finalizar Separação'; }
  }
}

/* ── Timers ── */
function toggleTimer(i) {
  const btn  = document.getElementById(`btn-timer-${i}`);
  const disp = document.getElementById(`timer-${i}`);

  if (intervalos[i]) {
    clearInterval(intervalos[i]);
    intervalos[i] = null;
    btn.textContent = 'Iniciar';
    btn.className   = 'btn-timer timer-iniciar';
  } else {
    if (!timers[i]) timers[i] = 0;
    const inicio = Date.now() - timers[i] * 1000;
    intervalos[i] = setInterval(() => {
      timers[i] = Math.floor((Date.now() - inicio) / 1000);
      disp.textContent = formatarTempo(timers[i]);
    }, 1000);
    btn.textContent = 'Parar';
    btn.className   = 'btn-timer timer-parar';
  }
}

function formatarTempo(s) {
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const seg = s % 60;
  return [h, m, seg].map(v => String(v).padStart(2, '0')).join(':');
}

function formatarDataHora(val) {
  if (!val) return '—';
  return toDate(val).toLocaleString('pt-BR', { day:'2-digit', month:'2-digit', hour:'2-digit', minute:'2-digit' });
}

function formatarHora(val) {
  if (!val) return '';
  return toDate(val).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
}

function formatarDuracao(inicio, fim) {
  const seg = Math.max(0, Math.floor((( fim ? toDate(fim) : new Date()) - toDate(inicio)) / 1000));
  const h   = Math.floor(seg / 3600);
  const m   = Math.floor((seg % 3600) / 60);
  if (h > 0) return `${h}h ${m}min`;
  if (m > 0) return `${m}min`;
  return `${seg}s`;
}

async function mudarStatusFesta(id, novoStatus) {
  const label = STATUS_LABELS[novoStatus] || novoStatus;

  if (novoStatus === 'agendada') {
    if (!confirm('Retornar para "Agendada" vai apagar TODOS os dados de separação, conferência e retorno desta festa. Deseja continuar?')) return;
    try {
      const itensReset = (festaAtual?.itens || []).map(it => ({
        id:            it.id,
        nome:          it.nome,
        categoria:     it.categoria     || '',
        fornecimento:  it.fornecimento  || '',
        qtdNecessaria: it.qtdNecessaria || 0,
        unidade:       it.unidade       || 'un',
        separado:      false,
        qtdSeparada:   0,
        qtdConferida:  0,
        qtdRetorno:    0,
        qtdGalpao:     0,
        qtdDanificada: 0,
      }));
      await resetarParaAgendada(id, itensReset);
      toast(`Festa retornada para "${label}" e dados de processo apagados.`, 'sucesso');
    } catch(e) {
      console.error(e);
      toast('Erro ao resetar festa.', 'erro');
    }
    return;
  }

  if (novoStatus === 'cancelada') {
    if (!confirm('Marcar esta festa como Cancelada? Ela sai da Agenda, Produção, Separação, Estoque e Compras — mas continua no histórico (aba "Canceladas").')) return;
  }

  try {
    /* statusManualEm: troca feita à mão — as regras só deixam a etapa voltar
       pra trás assim (gravação velha que chega atrasada é recusada) */
    await atualizarFesta(id, { status: novoStatus, statusManualEm: firebase.firestore.FieldValue.serverTimestamp() });
    toast(`Status alterado para "${label}".`, 'sucesso');
  } catch(e) {
    console.error(e);
    toast('Erro ao alterar status.', 'erro');
    if (festaAtual) renderizarDetalhe(festaAtual);
  }
}

function filtrarItensSep(q) {
  const termo = q.trim().toLowerCase();
  document.querySelectorAll('.item-pend-card, .item-sep-card').forEach(card => {
    const nome = card.querySelector('.item-nome')?.textContent.toLowerCase() || '';
    card.style.display = (!termo || nome.includes(termo)) ? '' : 'none';
  });
}

function pararTimers() {
  Object.values(intervalos).forEach(clearInterval);
  timers    = {};
  intervalos= {};
}

/* ══════════════════════════════════════════════════
   COORDENADOR
══════════════════════════════════════════════════ */

function carregarCoord(status) {
  pararListeners();
  filtroAtualCoord = status;
  unsubFestas = escutarFestas({ status }, (festas, aindaCarregando) => {
    /* Coordenador só vê festas ativas (data de hoje em diante) — festas com
       data passada, esquecidas numa etapa, ficam só para o CEO resolver. */
    const hojeKey = normalizarData(new Date());
    const ativas  = festas.filter(f => normalizarData(f.data) >= hojeKey);
    const el = document.getElementById('coord-lista');
    el.innerHTML = ativas.length
      ? ativas.map(f => htmlCardFesta(f, 'coordenador')).join('')
      : aindaCarregando ? _htmlCarregandoFestas() : estadoVazio('Nenhuma festa nesta etapa.');
  });
}

function filtrarCoord(status, btn) {
  document.querySelectorAll('#tela-coordenador .tab').forEach(b => b.classList.remove('ativo'));
  btn.classList.add('ativo');
  carregarCoord(status);
}

/* Retorna a tela-lista do papel ativo (CEO → tela-ceo, coord → tela-inicial,
   já que o coordenador não navega mais lista de festas) */
function telaListaAtual() {
  const roles = usuarioAtual?.roles || [usuarioAtual?.role || ''];
  return roles.includes('ceo') ? 'tela-ceo' : 'tela-inicial';
}

/* ── CONFERÊNCIA ── */
async function abrirConferencia(id) {
  pararListeners();
  fotosCache.conferencia = [];
  fotosCache.confItens   = {};
  document.getElementById('preview-conf').innerHTML = '';
  document.getElementById('conf-obs').value = '';
  const btnConcluir = document.getElementById('btn-conf-concluir');
  if (btnConcluir) { btnConcluir.disabled = false; btnConcluir.textContent = 'Confirmar Conferência — Liberar para Festa'; }

  historico = [telaListaAtual()];
  mostrarTela('tela-conferencia', 'Conferência de Chegada');

  /* Recarrega o Cadastro sempre (quais itens exigem foto / ficam fora da
     conferência) — com cache de sessão, desligar "Conferir" no Cadastro só
     valia depois de sair e entrar de novo. */
  /* Sinal fraco (11-28): se o Cadastro já está na memória, abre na hora e
     atualiza em segundo plano; só espera quando ainda não tem nada. */
  const recarregarCadastro = async () => {
    try {
      const [cfgs, cats] = await Promise.all([listarItemConfigs(), listarCategorias()]);
      itemConfigsCache = {};
      cfgs.forEach(c => { itemConfigsCache[c.nomeKey] = c; });
      categoriasCache = cats;
    } catch(e) { console.error('Erro ao carregar configs:', e); }
  };
  if (Object.keys(itemConfigsCache).length) {
    recarregarCadastro().then(() => {
      if (festaAtual?.id === id && !document.getElementById('tela-conferencia').classList.contains('hidden')) {
        _renderSemFecharTeclado('tela-conferencia', () => renderizarConferencia(festaAtual));
      }
    });
  } else {
    await recarregarCadastro();
  }

  let primeira = true;
  unsubFesta = escutarFesta(id, festa => {
    /* Conferência já feita (ex.: coordenador abriu de novo o link da festa
       no fim do evento): vai pra etapa certa em vez de mostrar a conferência
       — antes ficava preso nela e o "Confirmar" dizia "já foi concluída",
       sem caminho pro retorno (Juliana, 11-21). */
    if (primeira) {
      primeira = false;
      if (['festa', 'retorno', 'galpao', 'concluida'].includes(festa.status)) {
        _abrirFestaNaEtapaCerta(festa);
        return;
      }
    }
    if (!podeFinalizarEtapa() && !['separando', 'conferencia'].includes(festa.status)) {
      toast('O coordenador finalizou a conferência.', 'sucesso');
      irParaPrincipal();
      return;
    }
    festaAtual = _festaConfMesclada(festa);
    _renderSemFecharTeclado('tela-conferencia', () => renderizarConferencia(festaAtual));
  });
}

function _abrirFestaNaEtapaCerta(festa) {
  pararListeners();
  if (festa.status === 'retorno') { abrirRetorno(festa.id); return; }
  if (papelAtual() === 'coordenador') {
    if (festa.status === 'festa') toast(podeFinalizarEtapa()
      ? 'A conferência desta festa já foi feita. Quando a festa encerrar, toque em "Iniciar retorno".'
      : 'A conferência desta festa já foi feita.', 'info');
    irParaPrincipal();
    return;
  }
  abrirDetalheFesta(festa.id);
}

/* Redesenhar a tela enquanto a pessoa digita recria o campo e o celular
   fecha o teclado (Juliana, 10-07: a cada número digitado o teclado sumia —
   o salvamento automático dispara a atualização da festa). Enquanto houver
   um campo de digitação com foco na tela, adia; redesenha quando ela tocar
   fora (o que já foi digitado continua no campo e já foi salvo). */
const _rendersAdiados = {};
const _digitandoEm = telaId => {
  const a = document.activeElement;
  return !!(a && ['INPUT', 'TEXTAREA', 'SELECT'].includes(a.tagName) && a.type !== 'file' && a.closest('#' + telaId));
};
function _renderSemFecharTeclado(telaId, render) {
  if (_digitandoEm(telaId)) { _rendersAdiados[telaId] = render; return; }
  _rendersAdiados[telaId] = null;
  render();
}
function _rodarRendersAdiados() {
  Object.keys(_rendersAdiados).forEach(telaId => {
    const r = _rendersAdiados[telaId];
    if (r && !_digitandoEm(telaId)) { _rendersAdiados[telaId] = null; r(); }
  });
}
document.addEventListener('focusout', () => setTimeout(_rodarRendersAdiados, 250));
setInterval(_rodarRendersAdiados, 1000);   /* garantia, caso o "saiu do campo" não dispare */

/* Foto do item na conferência: item.fotoConferencia (enviada na hora) ou
   festa.fotosItensConf[chave] (veio da fila de fotos offline — 'pendente'
   enquanto está guardada no aparelho esperando internet). */
const _chaveFotoItem = (item, idx) => normalizarNomeItem(item?.nome) || `item_${idx}`;
function _fotoItemConf(festa, item, idx) {
  const porItem = festa?.fotosItensConf?.[_chaveFotoItem(item, idx)];
  if (porItem && porItem !== 'pendente') return porItem;
  return item?.fotoConferencia || porItem || null;
}

function htmlCardConfItem(item, ri, conferido) {
  const cfg       = buscarConfigItemPorNome(item.nome);
  const exigeFoto = !!cfg?.exigeFoto;
  const fotoSalva = _fotoItemConf(festaAtual, item, ri);
  const pendente  = fotoSalva === 'pendente';
  const temFoto   = !!(fotosCache.confItens[ri] || fotoSalva);
  const fotoAreaHtml = exigeFoto ? `
    <div class="item-foto-area${temFoto ? ' ok' : ''}" id="conf-foto-area-${ri}">
      <div class="item-foto-preview">
        ${fotosCache.confItens[ri]
          ? `<img src="${URL.createObjectURL(fotosCache.confItens[ri])}" alt="foto">`
          : fotoSalva && !pendente
            ? `<img src="${_urlMini(fotoSalva)}" alt="foto">`
            : `<div class="item-foto-placeholder"></div>`}
      </div>
      <div class="item-foto-label">
        <div class="item-foto-label-titulo${temFoto ? ' ok' : ''}">${pendente ? 'Foto salva no aparelho' : temFoto ? 'Foto anexada' : 'Foto obrigatória'}</div>
        <div class="item-foto-label-desc">${pendente ? 'Envia sozinha quando tiver internet' : temFoto ? 'Toque para trocar' : 'Este item exige registro fotográfico'}</div>
      </div>
      <input type="file" id="conf-foto-input-${ri}" accept="image/*" capture="environment" style="display:none"
        onchange="onFotoItemConf(${ri}, this)" />
      <button class="btn-foto-item${temFoto ? ' ok' : ''}"
        onclick="document.getElementById('conf-foto-input-${ri}').click()">
        ${temFoto ? 'OK' : 'Anexar'}
      </button>
    </div>
  ` : '';

  /* Contagem cega: só o CEO vê se a quantidade bate com o separado. O
     coordenador não recebe retorno nenhum enquanto digita (senão dava pra ir
     chutando até acertar); a comparação só acontece ao confirmar a
     conferência, e os itens divergentes voltam UMA vez para recontagem. */
  const ceo        = souCeo();
  /* Item ainda não contado: campo VAZIO. Todo item nasce com qtdConferida 0
     e esse 0 aparecia no campo e entrava na conclusão como contado
     (11-28). Só mostra número se alguém contou (salvo ou marcado). */
  const salvoConf  = festaAtual?.contagensConf?.[_chaveFotoItem(item, ri)]?.qtd;
  const temContagem = conferido || (salvoConf !== undefined && salvoConf !== null);
  const confVal    = temContagem ? item.qtdConferida : undefined;
  const sepVal     = item.qtdSeparada || 0;
  /* Sem recontagem desde 10-11 — o coordenador conta uma vez só */
  const recontarPendente = false;
  const travado = false;
  const msgInicial = ceo && !item.origemCoordenador
    ? ((confVal !== undefined && confVal !== null)
        ? (confVal > sepVal
            ? `<span class="msg-item msg-alerta">Quantidade acima do separado</span>`
            : confVal < sepVal
              ? `<span class="msg-item msg-erro">Quantidade abaixo do separado</span>`
              : '')
        : '')
      + (item.contagem1 !== undefined
          ? `<div class="item-sub">Quantidade inicial: <strong>${item.contagem1}</strong>${item.recontagem !== undefined ? ` · Recontagem: <strong>${item.recontagem}</strong>` : ' · aguardando recontagem'}</div>`
          : '')
    : (recontarPendente
        ? `<span class="msg-item msg-alerta">Recontar este item — conte de novo com atenção, esta é a contagem final</span>`
        : '');

  return `
    <div class="item-row">
      <div class="item-topo">
        <div>
          <div class="item-nome">
            ${_escHtml(nomeBasDisplay(item.nome))}
            <button class="btn-editar-nome" title="Editar nome" onclick="editarNomeItem(${ri})">Editar</button>
          </div>
          ${htmlBadgeForn(item) || ''}
          ${item.marca ? `<div class="item-sub">Marca: <strong>${_escHtml(item.marca)}</strong></div>` : ''}
          ${item.origemCoordenador ? `<div class="item-sub">Incluído na festa${item.incluidoPor ? ` por <strong>${_escHtml(item.incluidoPor)}</strong>` : ''}</div>` : ''}
          ${souCeo() && item.separado && item.qtdSeparada !== undefined ? `
            <div class="item-sub">
              Separado: <strong>${item.qtdSeparada} ${_escHtml(item.unidade || 'un')}</strong>${item.separadoPor ? ` por <strong>${_escHtml(item.separadoPor)}</strong>` : ''}${item.separadoEm ? ` às ${formatarHora(item.separadoEm)}` : ''}
            </div>
          ` : ''}
        </div>
      </div>
      <div class="item-entrada">
        <label>Quantidade conferida:</label>
        <input type="number" class="qty-input" id="conf-qty-${ri}"
          value="${confVal !== undefined && confVal !== null ? confVal : ''}"
          min="0" placeholder="0"${travado ? ' disabled' : ''}
          ${ceo ? `oninput="checarConf(${ri}, ${sepVal})"` : ''}
          onchange="salvarQtdConf(${ri})" />
        <span class="item-unidade">${_escHtml(item.unidade || 'un')}</span>
      </div>
      <div id="conf-msg-${ri}">${msgInicial}</div>
      ${fotoAreaHtml}
      ${travado
        ? `<div class="item-sub">Contagem registrada</div>`
        : conferido
          ? `<button class="btn-desfazer" onclick="reabrirItemConf(${ri})">↺ Reabrir</button>`
          : `<button class="btn-confirmar btn-sm" onclick="marcarItemConferido(${ri})">Marcar como Conferido</button>`}
    </div>
  `;
}

function renderizarConferencia(festa) {
  const avisoSepHtml = (festa.status === 'agendada' || festa.status === 'separando')
    ? `<div class="alerta-divergencia" style="margin-top:10px">A separação desta festa ainda não foi finalizada no sistema. Pode conferir normalmente — o administrador é avisado.</div>`
    : '';
  document.getElementById('conf-info').innerHTML = htmlInfoFesta(festa) + htmlLinkConferenciaBtn(festa)
    + avisoSepHtml + _htmlPrepararOffline(festa);

  /* Item com "Conferir" desligado no Cadastro não aparece pra ninguém —
     antes o CEO via todos e o Bar Back aparecia na conferência dela mesmo
     desligado (Juliana, 10-07). A conclusão já trata esses itens
     (qtdConferida = qtdSeparada). */
  const foraDaConf = item => buscarConfigItemPorNome(item.nome)?.conferirCoord === false;
  const ocultos = (festa.itens || []).filter(foraDaConf);
  const visiveis = (festa.itens || []).filter(item => !foraDaConf(item))
    .map((item) => ({ item, ri: (festa.itens || []).indexOf(item) }));

  /* Item só é considerado "conferido" depois que o coordenador de fato salva uma
     quantidade (marcado por conferidoEm); qtdConferida sozinha não serve porque
     itens novos já nascem com qtdConferida:0 (ver criarFesta / duplicarFesta). */
  const pendentes  = visiveis.filter(({ item }) => item.conferidoEm === undefined);
  const conferidos = visiveis.filter(({ item }) => item.conferidoEm !== undefined);

  const buscaHtml = _htmlBuscaECategorias('conf', visiveis);

  const tabsHtml = `
    <div class="filtros-tabs" id="conf-tabs">
      <button class="tab${abaConfAtual === 'aconferir' ? ' ativo' : ''}"
        onclick="trocarAbaConf('aconferir', this)">A Conferir (${pendentes.length})</button>
      <button class="tab${abaConfAtual === 'conferido' ? ' ativo' : ''}"
        onclick="trocarAbaConf('conferido', this)">Conferido (${conferidos.length})</button>
    </div>
  `;

  const avisoRecontagemHtml = '';

  const pendentesHtml = pendentes.length
    ? _htmlPorCategoria(pendentes, ({ item, ri }) => htmlCardConfItem(item, ri, false))
    : estadoVazio('Nenhum item pendente de conferência.');

  const conferidosHtml = conferidos.length
    ? _htmlPorCategoria(conferidos, ({ item, ri }) => htmlCardConfItem(item, ri, true))
    : estadoVazio('Nenhum item conferido ainda.');

  const avisoOcultosHtml = (souCeo() && ocultos.length)
    ? `<p style="font-size:12px;color:var(--cinza-500);margin:0 0 8px">Fora da conferência (desligado no Cadastro): ${ocultos.map(it => _escHtml(nomeBasDisplay(it.nome))).join(', ')}</p>`
    : '';

  document.getElementById('conf-itens').innerHTML = `
    ${avisoRecontagemHtml}
    ${avisoOcultosHtml}
    ${buscaHtml}
    ${tabsHtml}
    <div id="conf-lista-aconferir" class="${abaConfAtual === 'aconferir' ? '' : 'hidden'}">${pendentesHtml}</div>
    <div id="conf-lista-conferido" class="${abaConfAtual === 'conferido' ? '' : 'hidden'}">${conferidosHtml}</div>
  `;

  _aplicarFiltroLista('conf');
}

/* ── Busca + categoria nas listas da Conferência e do Retorno (Juliana, 11-02) ──
   Itens agrupados por categoria do Cadastro (na ordem da tela Categorias) e
   botões pra mostrar só uma categoria (Copos, Destilados...) — conferir por
   setor fica mais rápido. ctx: 'conf' (chegada) ou 'ret' (retorno). */
const _filtroCatLista = {};
const _catDoItemLista = item => buscarConfigItemPorNome(item.nome)?.grupo || item.categoria || 'Sem categoria';
const _ordemCatLista = (a, b) =>
  (categoriasCache.find(c => c.nome === a)?.ordem ?? 999) - (categoriasCache.find(c => c.nome === b)?.ordem ?? 999)
  || a.localeCompare(b, 'pt-BR');

function _htmlPorCategoria(lista, render) {
  const grupos = {};
  lista.forEach(x => { const c = _catDoItemLista(x.item); (grupos[c] = grupos[c] || []).push(x); });
  return Object.keys(grupos).sort(_ordemCatLista).map(c => `
    <div class="lista-cat-grupo" data-cat="${_escHtml(c)}">
      <div class="sep-grupo-header">
        <span class="sep-grupo-nome">${_escHtml(c)}</span>
        <span class="sep-grupo-badge">${grupos[c].length} ${grupos[c].length !== 1 ? 'itens' : 'item'}</span>
      </div>
      ${grupos[c].map(render).join('')}
    </div>`).join('');
}

function _htmlBuscaECategorias(ctx, lista) {
  const busca = document.getElementById(`busca-${ctx}-input`)?.value || '';
  const cats = [...new Set(lista.map(x => _catDoItemLista(x.item)))].sort(_ordemCatLista);
  if (_filtroCatLista[ctx] && !cats.includes(_filtroCatLista[ctx])) _filtroCatLista[ctx] = '';
  const sel = _filtroCatLista[ctx] || '';
  const chip = (c, rot) => `<button class="tab${sel === c ? ' ativo' : ''}" data-cat="${_escHtml(c)}"
    onclick="_escolherCatLista('${ctx}', this)">${_escHtml(rot)}</button>`;
  return `
    <div class="busca-sep-wrap">
      <input type="search" id="busca-${ctx}-input" class="busca-sep" placeholder="Pesquisar item..."
        oninput="_aplicarFiltroLista('${ctx}')" value="${_escHtml(busca)}" />
    </div>
    ${cats.length > 1 ? `<div class="filtros-tabs" id="cats-${ctx}" style="flex-wrap:wrap;margin-bottom:10px">
      ${chip('', 'Todas')}${cats.map(c => chip(c, c)).join('')}
    </div>` : ''}`;
}

function _escolherCatLista(ctx, btn) {
  _filtroCatLista[ctx] = btn.dataset.cat || '';
  document.querySelectorAll(`#cats-${ctx} .tab`).forEach(b => b.classList.toggle('ativo', b === btn));
  _aplicarFiltroLista(ctx);
}

function _aplicarFiltroLista(ctx) {
  const cont = document.getElementById(ctx === 'conf' ? 'conf-itens' : 'ret-itens');
  if (!cont) return;
  const termo = (document.getElementById(`busca-${ctx}-input`)?.value || '').trim().toLowerCase();
  const cat = _filtroCatLista[ctx] || '';
  cont.querySelectorAll('.lista-cat-grupo').forEach(g => {
    const okCat = !cat || g.dataset.cat === cat;
    let algum = false;
    g.querySelectorAll('.item-row').forEach(card => {
      const nome = card.querySelector('.item-nome')?.textContent.toLowerCase() || '';
      const ok = okCat && (!termo || nome.includes(termo));
      card.style.display = ok ? '' : 'none';
      if (ok) algum = true;
    });
    g.style.display = algum ? '' : 'none';
  });
}

function trocarAbaConf(aba, btn) {
  abaConfAtual = aba;
  document.querySelectorAll('#conf-tabs .tab').forEach(b => b.classList.remove('ativo'));
  if (btn) btn.classList.add('ativo');
  document.getElementById('conf-lista-aconferir')?.classList.toggle('hidden', aba !== 'aconferir');
  document.getElementById('conf-lista-conferido')?.classList.toggle('hidden', aba !== 'conferido');
}

function filtrarItensConf(q) {
  const termo = q.trim().toLowerCase();
  document.querySelectorAll('#conf-itens .item-row').forEach(card => {
    const nome = card.querySelector('.item-nome')?.textContent.toLowerCase() || '';
    card.style.display = (!termo || nome.includes(termo)) ? '' : 'none';
  });
}

/* ── Conferência com mais de um coordenador (Juliana, 10-12) ──
   Cada item conferido grava SÓ ele, em festa.contagensConf.<chave> =
   { qtd, ok, por, em } (e a foto em festa.fotosItensConf.<chave>) — antes
   cada toque regravava a lista inteira de itens com o que estava no
   celular de quem tocou, e dois coordenadores ao mesmo tempo apagavam o
   item um do outro. A tela e a conclusão usam a festa "mesclada": itens
   com o que está salvo no contagensConf por cima. */
function _festaConfMesclada(festa) {
  const mapa = festa?.contagensConf || {};
  if (!Object.keys(mapa).length) return festa;
  const itens = (festa.itens || []).map((it, i) => {
    const c = mapa[_chaveFotoItem(it, i)];
    if (!c) return it;
    const out = { ...it };
    if (c.qtd !== undefined && c.qtd !== null) out.qtdConferida = c.qtd;
    if (c.ok === true)  { out.conferidoEm = c.em || out.conferidoEm || new Date(); out.conferidoPor = c.por || out.conferidoPor; }
    if (c.ok === false) { delete out.conferidoEm; }
    return out;
  });
  return { ...festa, itens };
}

async function _gravarContagemConf(idx, campos, fotoUrl) {
  const item = festaAtual?.itens?.[idx];
  if (!item) return;
  const chave = _chaveFotoItem(item, idx);
  const patch = {};
  Object.entries(campos || {}).forEach(([k, v]) => { patch[`contagensConf.${chave}.${k}`] = v; });
  if (fotoUrl) patch[`fotosItensConf.${chave}`] = fotoUrl;
  /* local já reflete (o retorno do banco chega depois) */
  const mapa = { ...(festaAtual.contagensConf || {}), [chave]: { ...((festaAtual.contagensConf || {})[chave] || {}), ...(campos || {}) } };
  festaAtual = _festaConfMesclada({ ...festaAtual, contagensConf: mapa,
    ...(fotoUrl ? { fotosItensConf: { ...(festaAtual.fotosItensConf || {}), [chave]: fotoUrl } } : {}) });
  await atualizarFesta(festaAtual.id, patch);
}

/* ══════════════════════════════════════════════════
   PREPARAR PARA USAR SEM INTERNET (Juliana, 11-28)
   Evento em fazenda sem sinal nenhum: o coordenador toca em "Preparar"
   ainda no galpão, com internet. Baixa pro aparelho tudo que conferência
   e retorno usam (festa, Cadastro, categorias, o próprio perfil pro login
   automático, dados da Gestão do cabeçalho da folha, fotos já tiradas) e
   avisa o CEO (festa.preparadoOffline.<uid>). Depois disso tudo funciona
   sem sinal e sobe sozinho quando o celular pegar internet.
══════════════════════════════════════════════════ */
function _txtPreparadoAqui(festaId) {
  try {
    const t = +localStorage.getItem('rc_prep_' + festaId);
    if (t) return 'Pronto neste aparelho desde ' + formatarDataHora(new Date(t));
  } catch (_) {}
  return '';
}

function _htmlPrepararOffline(festa, visaoCeo) {
  const prep = Object.values(festa.preparadoOffline || {});
  const quem = prep.length
    ? 'Celulares preparados: ' + prep.map(p => `${_escHtml(p.nome || '?')}${p.em ? ' (' + formatarDataHora(p.em) + ')' : ''}`).join(', ')
    : 'Nenhum celular preparou esta festa ainda.';
  const aqui = _txtPreparadoAqui(festa.id);
  return `
    <div class="importar-or-box" style="margin-top:10px">
      <div>
        <div class="importar-or-titulo">Usar sem internet</div>
        <div class="importar-or-desc">${aqui ? '<strong>' + aqui + '.</strong> ' : ''}Toque em Preparar antes de sair do galpão, com internet: o celular baixa a festa, o Cadastro e as fotos para fazer conferência e retorno sem sinal.${visaoCeo ? '<br>' + quem : ''}</div>
      </div>
      <button class="btn-secundario btn-sm" onclick="prepararFestaOffline('${festa.id}')">Preparar</button>
    </div>`;
}

function _caixaPreparo(html, fim) {
  let el = document.getElementById('caixa-preparo-offline');
  if (!el) {
    el = document.createElement('div');
    el.id = 'caixa-preparo-offline';
    el.style.cssText = 'position:fixed;inset:0;z-index:10001;background:rgba(0,0,0,.45);display:flex;align-items:center;justify-content:center;padding:16px';
    document.body.appendChild(el);
  }
  el.innerHTML = `
    <div style="background:var(--branco,#fff);color:var(--texto,#222);border-radius:10px;max-width:440px;width:100%;padding:18px;max-height:85vh;overflow:auto">
      <h3 style="margin:0 0 10px">Preparar para usar sem internet</h3>
      ${html}
      ${fim ? `<button class="btn-primario btn-full" style="margin-top:14px" onclick="document.getElementById('caixa-preparo-offline').remove()">OK</button>` : ''}
    </div>`;
}

async function prepararFestaOffline(id) {
  if (navigator.onLine === false) {
    toast('Sem internet agora. Prepare com internet (wi-fi do galpão), antes de sair.', 'erro');
    return;
  }
  const linhas = [];
  const desenhar = (fim, extra = '') => _caixaPreparo(
    linhas.map(l => `<div style="margin:4px 0"><strong style="color:${l.ok ? 'var(--verde,#2f7d32)' : 'var(--vermelho,#b91c1c)'}">${l.ok ? 'OK' : 'Faltou'}</strong> — ${l.t}</div>`).join('')
    + (fim ? extra : '<div style="margin-top:8px;color:var(--cinza-500,#777)">Baixando... não feche esta tela.</div>'), fim);
  const marcar = (ok, t) => { linhas.push({ ok, t }); desenhar(false); };
  const comLimite = (p, ms = 30000) => Promise.race([p, new Promise((_, rej) => setTimeout(() => rej(new Error('demorou')), ms))]);
  desenhar(false);

  try { await navigator.storage?.persist?.(); } catch (_) {}

  /* 1) festa (vai pra cópia do aparelho) */
  let festa = null;
  try {
    const d = await comLimite(db.collection('festas').doc(id).get({ source: 'server' }));
    festa = d.exists ? { id: d.id, ...d.data() } : null;
    marcar(!!festa, festa ? `Festa e itens (${(festa.itens || []).length})` : 'Festa não encontrada');
  } catch (e) { marcar(false, 'Festa — o servidor não respondeu. Tente de novo com internet melhor.'); }

  /* 2) Cadastro e categorias */
  try {
    const s = await comLimite(db.collection('item_config').get({ source: 'server' }));
    marcar(true, `Cadastro de itens (${s.size})`);
  } catch (e) { marcar(false, 'Cadastro de itens'); }
  try {
    await comLimite(db.collection('categorias').get({ source: 'server' }));
    marcar(true, 'Categorias');
  } catch (e) { marcar(false, 'Categorias'); }
  try {
    const [cfgs, cats] = await Promise.all([listarItemConfigs(), listarCategorias()]);
    itemConfigsCache = {};
    cfgs.forEach(c => { itemConfigsCache[c.nomeKey] = c; });
    categoriasCache = cats;
  } catch (_) {}

  /* 3) próprio perfil — o login automático sem internet lê dele */
  try {
    const uid = firebase.auth().currentUser?.uid;
    const convidado = !!usuarioAtual?.convidado;
    if (uid) await comLimite(db.collection(convidado ? 'acessos_festa' : 'usuarios').doc(uid).get({ source: 'server' }));
    const lembrar = convidado || (() => { try { return localStorage.getItem('rc_auto_login') === '1'; } catch (_) { return false; } })();
    marcar(lembrar, lembrar ? 'Login guardado neste aparelho'
      : 'Login: este aparelho não está com "Lembrar" marcado — sem internet não vai conseguir entrar. Saia, entre de novo marcando "Lembrar" e prepare outra vez.');
  } catch (e) { marcar(false, 'Perfil do usuário'); }

  /* 4) cabeçalho da folha (dados da Gestão) */
  if (festa) {
    try {
      if (!usuarioAtual?.convidado) localStorage.removeItem('rc_gestao_festa_' + id);
      await _completarFestaComGestao(festa);
      marcar(!!festa.dadosFolha || !!localStorage.getItem('rc_gestao_festa_' + id), 'Dados do evento para o cabeçalho das folhas');
    } catch (_) { marcar(false, 'Dados do evento para o cabeçalho das folhas'); }
  }

  /* 5) fotos já tiradas (aparecem na tela e nas folhas em PDF) */
  if (festa) {
    const urls = new Set();
    const add = u => { if (typeof u === 'string' && u.startsWith('http')) urls.add(u); };
    Object.values(festa.fotosItensConf || {}).forEach(add);
    Object.values(festa.fotosItensRet || {}).forEach(add);
    (festa.itens || []).forEach(it => add(it.fotoConferencia));
    ['fotosSeparacao', 'fotosConferencia', 'fotosConsumo', 'fotosRetorno'].forEach(c => (festa[c] || []).forEach(add));
    Object.values(festa.fotosReposicao || {}).forEach(l => (Array.isArray(l) ? l : []).forEach(add));
    const tamanhos = [400, 600, 1000];
    const pedidos = [];
    urls.forEach(u => tamanhos.forEach(w => pedidos.push(_urlMini(u, w))));
    let baixadas = 0;
    for (let i = 0; i < pedidos.length; i += 4) {
      const res = await Promise.allSettled(pedidos.slice(i, i + 4).map(u => comLimite(fetch(u).then(r => { if (!r.ok) throw new Error(r.status); return r.blob(); }), 30000)));
      baixadas += res.filter(r => r.status === 'fulfilled').length;
    }
    const semSW = !navigator.serviceWorker?.controller;
    if (!urls.size) marcar(true, 'Fotos: nenhuma foto nesta festa ainda');
    else marcar(!semSW && baixadas === pedidos.length,
      semSW ? 'Fotos: este navegador não está guardando arquivos — abra pelo ícone instalado ou pelo Safari/Chrome'
            : `Fotos já tiradas (${urls.size})${baixadas < pedidos.length ? ' — algumas não baixaram, tente de novo' : ''}`);
  }

  /* 6) arquivos do sistema (tela e gerador de PDF) */
  try {
    await Promise.all(['./', './index.html', './manifest.json', './icons/folha-logo-topo.png', './icons/folha-logo-rodape.png']
      .map(u => comLimite(fetch(u, { cache: 'reload' }), 20000)));
    const pdfOk = typeof window.jspdf !== 'undefined';
    marcar(pdfOk && !!navigator.serviceWorker?.controller, pdfOk ? 'Telas e gerador de PDF' : 'Gerador de PDF não carregou — recarregue a página e prepare de novo');
  } catch (_) { marcar(false, 'Telas do sistema'); }

  const tudoOk = linhas.every(l => l.ok);
  if (festa && tudoOk) {
    try { localStorage.setItem('rc_prep_' + id, String(Date.now())); } catch (_) {}
    const uid = firebase.auth().currentUser?.uid;
    if (uid) {
      atualizarFesta(id, { [`preparadoOffline.${uid}`]: { nome: usuarioAtual?.nome || '', em: firebase.firestore.FieldValue.serverTimestamp() } })
        .catch(e => console.warn('Aviso de preparado:', e));
    }
  }
  /* Por link o acesso vale só neste navegador: o ícone instalado (iPhone)
     abriria sem ele */
  const instalado = usuarioAtual?.convidado || window.matchMedia?.('(display-mode: standalone)')?.matches || navigator.standalone === true;
  desenhar(true,
    `<div style="margin-top:12px;padding:10px;border-radius:8px;background:${tudoOk ? 'var(--verde-claro,#e8f5e9)' : 'var(--amarelo-claro,#fff4e5)'}">
      <strong>${tudoOk ? 'Pronto para usar sem internet.' : 'Ainda não está pronto — veja o que faltou e tente de novo com internet.'}</strong>
      ${tudoOk ? '<br>' + (usuarioAtual?.convidado ? 'No evento, use este mesmo navegador e, se puder, não feche esta página.' : 'No evento, abra o sistema pelo mesmo caminho de sempre (de preferência o ícone na tela inicial).') + ' Tudo que fizer fica salvo no celular e sobe sozinho quando pegar internet.' : ''}
    </div>
    ${instalado ? '' : `<div style="margin-top:10px;font-size:13px">Recomendado: instale o sistema na tela inicial para o celular não apagar o que está guardado.<br>iPhone: Safari, botão Compartilhar, "Adicionar à Tela de Início".<br>Android: Chrome, menu, "Instalar app".</div>`}`);
  if (festaAtual?.id === id) {
    const home = document.getElementById('inicio-conteudo');
    if (home && papelAtual() === 'coordenador' && !document.getElementById('tela-inicial')?.classList.contains('hidden')) renderizarHomeCoordenador(festaAtual);
  }
}

/* Grava um campo de um item específico da festa no Firestore sem perder o resto,
   mantendo festaAtual local em sincronia (evita perder dados já salvos ao atualizar a página) */
async function persistirItemFesta(idx, patch) {
  if (!festaAtual) return;
  const itens = (festaAtual.itens || []).map((it, i) => i === idx ? { ...it, ...patch } : it);
  festaAtual = { ...festaAtual, itens };
  await atualizarFesta(festaAtual.id, { itens });
}

/* Salva a quantidade conferida assim que o coordenador sai do campo,
   para não perder o valor caso a página seja atualizada antes de concluir.
   Não marca o item como conferido — isso só acontece ao clicar no botão
   "Marcar como Conferido" (marcarItemConferido), para o item não migrar de
   aba sozinho apenas por o usuário ter tocado no campo. */
async function salvarQtdConf(idx) {
  if (!festaAtual) return;
  const bruto = (document.getElementById(`conf-qty-${idx}`)?.value || '').trim();
  if (bruto === '') return;   /* campo vazio não grava 0 */
  try {
    await _gravarContagemConf(idx, { qtd: parseFloat(bruto) || 0 });
  } catch (e) {
    console.error('Erro ao salvar quantidade conferida:', e);
    toast('Não foi possível salvar a quantidade. Verifique a conexão.', 'erro');
  }
}

/* Confirma a conferência do item — move-o de "A Conferir" para "Conferido" */
async function marcarItemConferido(idx) {
  if (!festaAtual) return;
  const item  = festaAtual.itens?.[idx];
  const input = document.getElementById(`conf-qty-${idx}`);
  const bruto = (input?.value || '').trim();
  /* Campo vazio não vira "0 conferido" — um toque sem querer no botão
     mandava o item pra Conferido com 0 (Juliana, 10-07). Zero de verdade:
     digitar 0. */
  if (bruto === '') {
    toast('Digite a quantidade conferida antes de marcar (se não tem nenhum, digite 0).', 'aviso');
    input?.focus();
    return;
  }
  const val   = parseFloat(bruto) || 0;
  try {
    await _gravarContagemConf(idx, { qtd: val, ok: true, em: new Date(), por: usuarioAtual?.nome || '' });
  } catch (e) {
    console.error('Erro ao marcar item como conferido:', e);
    toast('Não foi possível confirmar a conferência. Verifique a conexão.', 'erro');
  }
}

/* Desfaz a confirmação — devolve o item para "A Conferir" */
async function reabrirItemConf(idx) {
  if (!festaAtual) return;
  try {
    await _gravarContagemConf(idx, { ok: false });
  } catch (e) {
    console.error('Erro ao reabrir item:', e);
    toast('Não foi possível reabrir o item. Verifique a conexão.', 'erro');
  }
}

/* Captura foto por item na conferência — envia para o Firebase imediatamente,
   para não depender do botão final e não perder a foto se algo der errado depois */
async function onFotoItemConf(idx, input) {
  if (!input.files[0]) return;
  const file = input.files[0];
  fotosCache.confItens[idx] = file;

  const area = document.getElementById(`conf-foto-area-${idx}`);
  if (!area) return;
  area.classList.add('ok');
  area.querySelector('.item-foto-preview').innerHTML =
    `<img src="${URL.createObjectURL(file)}" alt="foto">`;
  const titulo = area.querySelector('.item-foto-label-titulo');
  const desc   = area.querySelector('.item-foto-label-desc');
  const btn    = area.querySelector('.btn-foto-item');
  titulo.className = 'item-foto-label-titulo ok';
  titulo.textContent = 'Enviando...';
  desc.textContent   = 'Salvando foto...';
  btn.className = 'btn-foto-item ok';
  btn.textContent = 'Enviando...';

  try {
    if (navigator.onLine === false) throw new Error('offline');
    const urls = await uploadFotos([file], festaAtual.id, `conf_item_${idx}`);
    await _gravarContagemConf(idx, null, urls[0]);
    fotosCache.confItens[idx] = null; /* já persistida, não precisa reenviar no final */
    titulo.textContent = 'Foto anexada';
    desc.textContent   = 'Toque para trocar';
    btn.textContent   = 'OK';
  } catch (e) {
    /* Sem internet / falha de envio: a foto fica guardada no aparelho e sobe
       sozinha depois — nunca é descartada. */
    console.warn('Foto do item vai pra fila:', e);
    try {
      await _guardarFotoItemConf(idx, file);
      titulo.textContent = 'Foto salva no aparelho';
      desc.textContent   = 'Envia sozinha quando tiver internet';
      btn.textContent    = 'OK';
    } catch (e2) {
      console.error('Erro ao guardar foto do item:', e2);
      toast('Não foi possível guardar a foto. Tente novamente.', 'erro');
      titulo.className   = 'item-foto-label-titulo';
      titulo.textContent = 'Foto obrigatória';
      desc.textContent   = 'Falha ao salvar — toque para tentar novamente';
      area.classList.remove('ok');
      btn.className   = 'btn-foto-item';
      btn.textContent = 'Anexar';
    }
  }
}

/* Fotos gerais de uma etapa (separação/conferência/retorno/galpão): envia o
   que der, o resto vai pra fila de fotos. arrayUnion (não sobrescreve) pra a
   foto que subir depois pela fila somar com as enviadas agora, em qualquer
   ordem. */
/* Concluir etapa nunca espera foto subir (11-28: com sinal fraco ficava em
   "Salvando..." e parecia travado): as fotos vão direto pra fila do
   aparelho, que envia em segundo plano logo depois da conclusão. As folhas
   em PDF já leem as fotos da fila. */
async function _fotosEtapa(files, pasta, campo) {
  if (!files.filter(Boolean).length) return { patch: {}, urls: [], naFila: 0 };
  try {
    const { urls } = await enviarFotosOuGuardar(files, festaAtual.id, pasta, campo, true);
    setTimeout(() => processarFilaFotos().catch(() => {}), 1500);
    return { patch: urls.length ? { [campo]: firebase.firestore.FieldValue.arrayUnion(...urls) } : {}, urls, naFila: 0 };
  } catch (e) {
    console.error(`Fotos (${pasta}):`, e);
    toast('Não foi possível enviar nem guardar as fotos. O resto foi salvo — tire as fotos de novo.', 'erro');
    return { patch: {}, urls: [], naFila: 0 };
  }
}

/* Marca a foto do item como pendente na festa (todos veem "salva no
   aparelho") e põe o arquivo na fila de fotos. Nessa ordem: a fila só
   grava a URL depois, então ela nunca é sobrescrita pelo "pendente". */
async function _guardarFotoItemConf(idx, file) {
  const item  = festaAtual.itens?.[idx];
  const chave = _chaveFotoItem(item, idx);
  festaAtual = { ...festaAtual, fotosItensConf: { ...(festaAtual.fotosItensConf || {}), [chave]: 'pendente' } };
  await atualizarFesta(festaAtual.id, { [`fotosItensConf.${chave}`]: 'pendente' });
  await guardarFotoNaFila(file, festaAtual.id, `conf_item_${idx}`, { tipo: 'item', chave });
  fotosCache.confItens[idx] = null; /* já está na fila, não reenviar no final */
}

/* Edição rápida de nome de item (coordenador e separador) */
async function editarNomeItem(idx) {
  if (!festaAtual) return;
  const item = festaAtual.itens[idx];
  if (!item) return;
  const novoNome = prompt(`Alterar nome do item:\n"${item.nome}"\n\nNovo nome:`, item.nome);
  if (!novoNome || novoNome.trim() === item.nome) return;
  const novosItens = festaAtual.itens.map((it, i) =>
    i === idx ? { ...it, nome: novoNome.trim() } : it
  );
  try {
    await atualizarFesta(festaAtual.id, { itens: novosItens });
    toast('Nome atualizado.', 'sucesso');
  } catch(e) {
    console.error(e);
    toast('Erro ao atualizar nome.', 'erro');
  }
}

/* Remove um item ainda pendente da lista da festa (ex.: trocar um item —
   remove o antigo aqui e adiciona o novo pelo "+ Item não listado"). */
async function removerItemFesta(idx) {
  if (!festaAtual) return;
  const item = festaAtual.itens[idx];
  if (!item) return;
  if (!confirm(`Remover "${nomeBasDisplay(item.nome)}" da lista desta festa?`)) return;
  const novosItens = festaAtual.itens.filter((it, i) => i !== idx);
  try {
    await atualizarFesta(festaAtual.id, { itens: novosItens });
    toast('Item removido da festa.', 'sucesso');
  } catch(e) {
    console.error(e);
    toast('Erro ao remover item.', 'erro');
  }
}

function checarConf(i, separado) {
  const val = parseFloat(document.getElementById(`conf-qty-${i}`).value) || 0;
  const el  = document.getElementById(`conf-msg-${i}`);
  if (val === separado) {
    el.innerHTML = '';
  } else if (val > separado) {
    el.innerHTML = `<span class="msg-item msg-alerta">Quantidade acima do separado</span>`;
  } else {
    el.innerHTML = `<span class="msg-item msg-erro">Quantidade abaixo do separado</span>`;
  }
  atualizarBoxDivConf();
}

function atualizarBoxDivConf() {
  const itens = festaAtual?.itens || [];
  const divs  = itens.map((item, i) => {
    const cfg = buscarConfigItemPorNome(item.nome);
    if (cfg && cfg.conferirCoord === false) return null;
    const val = parseFloat(document.getElementById(`conf-qty-${i}`)?.value) || 0;
    const sep = item.qtdSeparada || 0;
    return val !== sep ? { item: item.nome, separado: sep, conferido: val } : null;
  }).filter(Boolean);

  const box   = document.getElementById('conf-div-box');
  const lista = document.getElementById('conf-div-lista');

  if (divs.length) {
    box.classList.remove('hidden');
    lista.innerHTML = divs.map(d =>
      `<div class="div-linha">${_escHtml(d.item)}: separado ${d.separado}, conferido ${d.conferido}</div>`
    ).join('');
  } else {
    box.classList.add('hidden');
  }
}

/* ── Coordenador inclui item na festa (Juliana, 10-31) ──
   Ex.: bebidas que o cliente trouxe, com marcas fora do Cadastro. Entra em
   festa.itens via arrayUnion (não regrava a lista — outro coordenador pode
   estar conferindo ao mesmo tempo) já conferido, com a quantidade que
   chegou; segue pro retorno (consumo), Folha de Fechamento e folhas de
   imprimir. Não gera divergência nem lançamento de estoque. */
function abrirIncluirItemCoord() {
  if (!festaAtual) return;
  ['inc-nome', 'inc-marca', 'inc-qtd'].forEach(id => { document.getElementById(id).value = ''; });
  document.getElementById('inc-forn').value = 'cliente';
  document.getElementById('inc-un').value = 'garrafa';
  const nomes = new Set(Object.values(itemConfigsCache).map(c => nomeBasDisplay(c.nome)).filter(Boolean));
  document.getElementById('inc-itens-datalist').innerHTML =
    [...nomes].sort((a, b) => a.localeCompare(b, 'pt-BR')).map(n => `<option value="${_escHtml(n)}">`).join('');
  document.getElementById('modal-incluir-item').classList.remove('hidden');
  setTimeout(() => document.getElementById('inc-nome').focus(), 50);
}

function fecharIncluirItemCoord() {
  document.getElementById('modal-incluir-item').classList.add('hidden');
}

async function salvarIncluirItemCoord() {
  if (!festaAtual) return;
  const nomeBase = document.getElementById('inc-nome').value.trim().toUpperCase();
  const marca    = document.getElementById('inc-marca').value.trim();
  const qtd      = parseFloat(String(document.getElementById('inc-qtd').value).replace(',', '.'));
  const forn     = document.getElementById('inc-forn').value;
  const unidade  = document.getElementById('inc-un').value || 'un';
  if (!nomeBase) return toast('Informe a bebida / item.', 'erro');
  if (!(qtd > 0)) return toast('Informe a quantidade que chegou.', 'erro');

  /* o nome é a chave do item na conferência/retorno: duas bebidas iguais de
     marcas diferentes (ex.: 2 vodkas do cliente) viram itens separados */
  const usados = new Set((festaAtual.itens || []).map(it => normalizarNomeItem(it.nome)));
  let nome = nomeBase;
  if (usados.has(normalizarNomeItem(nome)) && marca) nome = `${nomeBase} - ${marca.toUpperCase()}`;
  for (let n = 2; usados.has(normalizarNomeItem(nome)); n++) nome = `${nomeBase} ${n}`;

  const agora = new Date();
  const por = usuarioAtual?.nome || '';
  const novo = {
    nome, unidade, marca,
    ...(forn ? { fornecimento: forn } : {}),
    qtdNecessaria: 0, qtdSeparada: 0, qtdConferida: qtd,
    conferidoEm: agora, conferidoPor: por,
    origemCoordenador: true, incluidoPor: por, incluidoEm: agora,
  };
  fecharIncluirItemCoord();
  try {
    /* sem internet a gravação fica pendente e sobe sozinha; a tela já
       atualiza pelo listener */
    atualizarFesta(festaAtual.id, { itens: ARR_UNION(novo) })
      .catch(e => { console.error('Incluir item:', e); toast('Não foi possível incluir o item. Tente de novo.', 'erro'); });
    toast(`${nome}${marca ? ' (' + marca + ')' : ''} incluído na festa.`, 'sucesso');
  } catch (e) {
    console.error('Incluir item:', e);
    toast('Não foi possível incluir o item. Tente de novo.', 'erro');
  }
}

async function concluirConferencia() {
  if (!podeFinalizarEtapa()) { toast('Só o coordenador finaliza.', 'aviso'); return; }
  if (!festaAtual) return;
  const btn = document.getElementById('btn-conf-concluir');

  /* Foto obrigatória por item: avisa mas não bloqueia a liberação da festa
     (bloqueio temporariamente desativado — TODO: revisar este processo). */
  const semFoto = (festaAtual.itens || []).filter((item, i) => {
    const cfg = buscarConfigItemPorNome(item.nome);
    if (cfg && cfg.conferirCoord === false) return false;
    return cfg?.exigeFoto && !fotosCache.confItens[i] && !_fotoItemConf(festaAtual, item, i);
  });
  if (semFoto.length) {
    toast(`Aviso: foto pendente em: ${semFoto.map(i => i.nome).join(', ')}. Liberando mesmo assim.`, 'aviso');
  }
  /* Sem recontagem (Juliana, 10-11): a festa é liberada com a contagem do
     coordenador, que continua sem saber se bateu; as divergências aparecem
     pro CEO na tela inicial (card "Divergências na conferência"). */

  /* Situação da festa: servidor se responder rápido, senão a cópia do
     aparelho (sem internet a conferência é concluída mesmo assim e sobe
     depois — pedido da Juliana, 11-28: o campo não pode parar por internet).
     Concluída 2x em aparelhos diferentes: as regras do Firestore só aceitam
     a PRIMEIRA conclusão que chegar (ver firestore.rules). */
  if (btn.disabled) return;   /* toque duplo */
  const liberarBtn = () => { btn.disabled = false; btn.textContent = 'Confirmar Conferência — Liberar para Festa'; };
  btn.disabled    = true;
  btn.textContent = 'Verificando...';
  let atual = null;
  try { atual = await buscarFestaPorId(festaAtual.id); } catch (e) { console.warn('Leitura da festa ao concluir:', e); }
  const base = atual || festaAtual;
  if (['festa', 'retorno', 'galpao', 'concluida', 'cancelada'].includes(base.status)) {
    liberarBtn();
    toast(base.coordenador && base.status !== 'cancelada'
      ? `A conferência desta festa já foi concluída por ${base.coordenador}${base.conferenciaFim ? ' em ' + formatarDataHora(base.conferenciaFim) : ''}. Nada foi alterado.`
      : `Esta festa está em "${STATUS_LABELS[base.status] || base.status}" — a conferência não foi gravada. Avise o administrador.`, 'aviso');
    return;
  }
  /* Festa ainda em Agendada/Separando (o "Finalizar Separação" não chegou
     no servidor — 11-28): a conferência vale, e fica marcado pro CEO */
  const separacaoNaoFinalizada = base.status !== 'conferencia';
  /* Quantidades de TODOS os coordenadores (salvas item a item) */
  festaAtual = _festaConfMesclada(base);

  /* Itens sem contagem: avisa antes (não trava). Eles NÃO entram como 0 —
     ficam marcados "não conferido" pro CEO (antes o 0 de fábrica do item
     entrava como contado, 11-28) */
  const foraDaConf = it => buscarConfigItemPorNome(it.nome)?.conferirCoord === false;
  const salvoDe = (it, i) => festaAtual.contagensConf?.[_chaveFotoItem(it, i)]?.qtd;
  const brutoDe = i => (document.getElementById(`conf-qty-${i}`)?.value || '').trim();
  const semContagem = (it, i) => !foraDaConf(it) && !it.origemReposicao
    && (salvoDe(it, i) === undefined || salvoDe(it, i) === null)
    && brutoDe(i) === '' && it.conferidoEm === undefined;
  const faltam = (festaAtual.itens || []).filter(semContagem);
  if (faltam.length) {
    const lista = faltam.slice(0, 15).map(it => '- ' + nomeBasDisplay(it.nome)).join('\n') + (faltam.length > 15 ? '\n...' : '');
    if (!confirm(`Ainda há ${faltam.length} item(ns) sem contagem:\n\n${lista}\n\nConfirmar a conferência mesmo assim? Esses itens ficam registrados como NÃO CONFERIDOS.`)) {
      liberarBtn();
      return;
    }
  }

  btn.textContent = 'Salvando...';

  try {
    /* Fotos de item tiradas nesta tela e ainda não enviadas: direto pra fila
       do aparelho (a conclusão nunca espera foto subir) */
    const falhasFoto = [];
    let fotosNaFila = 0;
    for (const [k, fotoFile] of Object.entries(fotosCache.confItens || {})) {
      if (!fotoFile) continue;
      try { await _guardarFotoItemConf(+k, fotoFile); fotosNaFila++; }
      catch (e2) { console.error(e2); falhasFoto.push(festaAtual.itens?.[+k]?.nome || 'item'); }
    }

    const itens = (festaAtual.itens || []).map((item, i) => {
      if (foraDaConf(item)) return { ...item, qtdConferida: item.qtdSeparada || 0 };
      /* Vale o que está salvo (de qualquer coordenador); o campo da tela só
         entra se esse item ainda não tem contagem salva */
      const salvo = salvoDe(item, i);
      const bruto = brutoDe(i);
      let qtdConferida;
      if (salvo !== undefined && salvo !== null) qtdConferida = salvo;
      else if (bruto !== '') qtdConferida = parseFloat(bruto.replace(',', '.')) || 0;
      else if (item.conferidoEm !== undefined || item.origemReposicao) qtdConferida = _qtdInicialConf(item);
      else return { ...item, qtdConferida: item.qtdSeparada || 0, naoConferido: true };
      const { naoConferido, ...resto } = item;
      return { ...resto, qtdConferida,
        conferidoPor: item.conferidoPor || usuarioAtual?.nome || '', conferidoEm: item.conferidoEm || new Date() };
    });

    /* Se algum item obrigatório continua sem foto após a tentativa, avisa mas
       não bloqueia (bloqueio temporariamente desativado — TODO: revisar). */
    const aindaSemFoto = itens.filter((item) => {
      const cfg = buscarConfigItemPorNome(item.nome);
      if (cfg && cfg.conferirCoord === false) return false;
      return cfg?.exigeFoto && !_fotoItemConf(festaAtual, item, itens.indexOf(item));
    });
    if (aindaSemFoto.length) {
      toast(`Aviso: falha ao enviar foto de: ${aindaSemFoto.map(i => i.nome).join(', ')}. Liberando mesmo assim.`, 'aviso');
    }

    const divergencias = itens
      .filter(it => {
        const cfg = buscarConfigItemPorNome(it.nome);
        if (cfg && cfg.conferirCoord === false) return false;
        if (it.origemCoordenador) return false;   /* incluído na hora, não foi separado */
        if (it.naoConferido) return false;        /* vai na lista própria (itensNaoConferidos) */
        return it.qtdConferida !== (it.qtdSeparada || 0);
      })
      .map(it => ({
        item: it.nome, separado: it.qtdSeparada || 0, conferido: it.qtdConferida, unidade: it.unidade || 'un',
        ...(it.contagem1 !== undefined ? { contagem1: it.contagem1 } : {}),
      }));

    /* Toda recontagem fica registrada — inclusive as que "acertaram" na 2ª vez,
       que é justamente o caso que o admin precisa olhar */
    const recontagens = itens
      .filter(it => it.contagem1 !== undefined)
      .map(it => ({
        item: it.nome, separado: it.qtdSeparada || 0,
        contagem1: it.contagem1, recontagem: it.recontagem !== undefined ? it.recontagem : it.qtdConferida,
      }));

    const fotosGerais = await _fotosEtapa(fotosCache.conferencia, 'conferencia', 'fotosConferencia');
    fotosNaFila += fotosGerais.naFila;

    if (falhasFoto.length) {
      toast(`Aviso: não foi possível guardar a foto de "${falhasFoto.join(', ')}", mas o restante da conferência foi salvo.`, 'aviso');
    }

    const itensNaoConferidos = itens.filter(it => it.naoConferido)
      .map(it => ({ item: it.nome, separado: it.qtdSeparada || 0, unidade: it.unidade || 'un' }));

    await concluirEtapa(festaAtual.id, 'conferencia', {
      itens,
      divergencias,
      recontagens,
      itensNaoConferidos,
      ...(separacaoNaoFinalizada ? { separacaoNaoFinalizada: true } : {}),
      conferidaSemInternet: navigator.onLine === false,
      obsConferencia:   document.getElementById('conf-obs').value,
      ...fotosGerais.patch,
      coordenador:      usuarioAtual.nome,
    });
    if (fotosNaFila) toast(`${fotosNaFila} foto(s) ficaram guardadas no aparelho e sobem quando tiver internet.`, 'aviso');

    /* Registra no histórico o que saiu pra festa (informativo — não mexe no
       saldo). Não trava a conclusão se falhar. */
    _baixarEstoqueDaFesta({ ...festaAtual, estoqueBaixado: festaAtual.estoqueBaixado }, itens)
      .catch(e => console.error('Registro de saída da festa:', e));

    /* Coordenador não fica sabendo se divergiu — isso vai pro CEO */
    if (souCeo()) {
      toast(divergencias.length
        ? `Conferência concluída com ${divergencias.length} divergência(s). Festa liberada.`
        : 'Conferência concluída sem divergências. Festa liberada.', divergencias.length ? 'aviso' : 'sucesso');
    } else {
      toast(navigator.onLine === false
        ? 'Conferência concluída e salva neste aparelho. Sobe sozinha quando tiver internet — envie o PDF no grupo.'
        : 'Conferência concluída. Festa liberada.', 'sucesso');
    }

    /* Folha de Conferência em PDF já pronta pra enviar no grupo (Juliana,
       10-07). Tenta abrir o compartilhar na hora; se o celular bloquear
       (passou tempo desde o toque), fica o botão "Enviar PDF no grupo". */
    abrirFolhaConferencia({
      ...festaAtual, itens, divergencias, recontagens,
      obsConferencia: document.getElementById('conf-obs').value,
      coordenador: usuarioAtual.nome, conferenciaFim: new Date(),
      fotosConferencia: [...(festaAtual.fotosConferencia || []), ...(fotosGerais.urls || [])],
    });
    compartilharFolhaConferencia({ automatico: true });

  } catch (e) {
    console.error(e);
    toast('Erro ao salvar. Tente novamente.', 'erro');
    btn.disabled    = false;
    btn.textContent = 'Confirmar Conferência — Liberar para Festa';
  }
}

/* ══════════════════════════════════════════════════
   FOLHA DE CONFERÊNCIA (chegada) — PDF pro grupo
   Gerada ao concluir a conferência: só os itens e a quantidade inicial
   conferida (sem separado/divergência — vai pro grupo). Cabeçalho
   completado com a Produção da Gestão. PDF feito no aparelho (jsPDF),
   funciona sem internet.
══════════════════════════════════════════════════ */
let _folhaConfAtual = null;
let _folhaConfPronta = Promise.resolve();

/* Só o que foi conferido — sem "separado" nem divergência: a folha vai pro
   grupo e o conferente não deve saber o que divergiu (contagem cega). A
   investigação de divergência fica com o CEO (Juliana, 10-07). */
/* Mesmos itens que o coordenador vê na conferência: fora os desligados no
   Cadastro ("Conferir" off) e os que entraram depois por reposição. Exige o
   Cadastro carregado (ver _garantirItemConfigs) — sem ele, nenhum item era
   reconhecido como desligado e a folha saía com tudo. */
function _dadosFolhaConferencia(festa) {
  return (festa.itens || []).map((it, i) => ({ it, i }))
    .filter(({ it }) => !it.origemReposicao && buscarConfigItemPorNome(it.nome)?.conferirCoord !== false)
    .map(({ it, i }) => ({ i, nome: nomeBasDisplay(it.nome), un: it.unidade || 'un', qtd: _qtdInicialConf(it) }));
}

/* Quantidade inicial do item — a mesma nas Folhas de Conferência e de
   Fechamento. Antes a de Conferência lia só qtdConferida e, quando ela
   vinha vazia (item que passou pela recontagem), saía 0 pro coordenador
   enquanto a de Fechamento mostrava número (Juliana, 10-11). */
function _qtdInicialConf(it) {
  const num = v => v !== undefined && v !== null && v !== '';
  if (num(it.recontagem))   return Number(it.recontagem) || 0;
  if (num(it.qtdConferida)) return Number(it.qtdConferida) || 0;
  if (num(it.contagem1))    return Number(it.contagem1) || 0;
  return Number(it.qtdSeparada) || 0;
}

async function _garantirItemConfigs() {
  if (Object.keys(itemConfigsCache).length) return;
  try {
    const [cfgs, cats] = await Promise.all([listarItemConfigs(), listarCategorias()]);
    itemConfigsCache = {};
    cfgs.forEach(c => { itemConfigsCache[c.nomeKey] = c; });
    categoriasCache = cats;
  } catch (e) { console.error('Erro ao carregar o Cadastro:', e); }
}

/* Cabeçalho: só as linhas que têm informação */
function _infoFolhaConferencia(festa) {
  return [
    ['Cliente', festa.cliente],
    ['Data', festa.data ? formatarData(festa.data) : ''],
    ['Evento', festa.tipoEvento],
    ['Nº proposta', festa.contrato],
    ['Local', festa.local],
    ['Hora início', festa.hora],
    ['Convidados', festa.convidados != null && festa.convidados !== '' ? String(festa.convidados) : ''],
    ['Coordenador', festa.coordenador],
    ['Conferida em', festa.conferenciaFim ? formatarDataHora(festa.conferenciaFim) : ''],
  ].filter(([, v]) => v !== undefined && v !== null && String(v).trim() !== '');
}

/* A festa importada da Gestão só traz nome/cliente/data/hora/local/
   convidados — tipo de evento e nº da proposta ficam na Produção de lá.
   Completa o que faltar (sem gravar nada; sem internet, segue sem). */
/* Os dados completados ficam guardados no aparelho (por festa): sem
   internet, ou com a Gestão demorando, a folha usa a cópia guardada —
   antes o PDF ficava esperando a Gestão responder (11-28). */
const _CAMPOS_GESTAO_FOLHA = ['cliente', 'tipoEvento', 'contrato', 'local', 'hora', 'horaFim', 'convidados', 'valorHoraExtra'];
function _camposFolhaDe(festa) {
  const g = {};
  _CAMPOS_GESTAO_FOLHA.forEach(k => { if (festa[k] !== undefined && festa[k] !== null) g[k] = festa[k]; });
  return g;
}
function _gestaoGuardada(festa) {
  try {
    /* dadosFolha: gravado na festa quando o CEO gera o link, porque quem
       entra por link não lê a Gestão */
    const g = festa.dadosFolha || JSON.parse(localStorage.getItem('rc_gestao_festa_' + festa.id) || 'null');
    if (!g) return festa;
    const comp = { ...festa };
    _CAMPOS_GESTAO_FOLHA.forEach(k => {
      const vazio = comp[k] === undefined || comp[k] === null || String(comp[k]).trim() === '';
      if (vazio && g[k] !== undefined && g[k] !== null) comp[k] = g[k];
    });
    return comp;
  } catch (_) { return festa; }
}
async function _completarFestaComGestao(festa) {
  if (navigator.onLine === false || usuarioAtual?.convidado) return _gestaoGuardada(festa);
  try {
    const comp = await Promise.race([
      _completarFestaComGestaoRede(festa),
      new Promise((_, rej) => setTimeout(() => rej(new Error('Gestão demorou')), 6000)),
    ]);
    try {
      localStorage.setItem('rc_gestao_festa_' + festa.id, JSON.stringify(_camposFolhaDe(comp)));
    } catch (_) {}
    return comp;
  } catch (e) {
    console.warn('Gestão indisponível, usando a cópia guardada:', e);
    return _gestaoGuardada(festa);
  }
}

async function _completarFestaComGestaoRede(festa) {
  try {
    const seps = await buscarSeparacoesGestao();
    if (!seps || !seps.length) return festa;
    const chave = _chaveMatchEvento(festa.nome, festa.data);
    const sep = seps.find(s => festa.origemFolhaGestao && s.id === festa.origemFolhaGestao)
      || seps.find(s => _chaveMatchEvento(s.evento || s.cliente, s.data) === chave);
    if (!sep) return festa;
    const prods = sep.producaoId ? await buscarProducoesGestao() : null;
    const p = (prods || []).find(x => x.id === sep.producaoId) || {};
    const vazio = v => v === undefined || v === null || String(v).trim() === '';
    const comp = { ...festa };
    const preencher = (campo, ...valores) => {
      if (!vazio(comp[campo])) return;
      const v = valores.find(x => !vazio(x));
      if (v !== undefined) comp[campo] = v;
    };
    preencher('cliente', p.cliente, sep.cliente);
    preencher('tipoEvento', p.tipo);
    preencher('contrato', p.proposta);
    preencher('local', p.local, sep.local);
    preencher('hora', p.hrInicio, sep.hrInicio);
    preencher('horaFim', p.hrFim, sep.hrFim);
    preencher('convidados', p.convidados, sep.convidados);
    preencher('valorHoraExtra', p.horaExtra);
    return comp;
  } catch (e) {
    console.warn('Completar folha com dados da Gestão:', e);
    return festa;
  }
}

/* Fotos da conferência: a de cada item vai DENTRO do bloco dele, embaixo
   da quantidade (igual à Folha de Fechamento — Juliana, 10-11); as gerais
   ficam no fim. As que ainda estão na fila do aparelho (sem internet)
   entram direto do arquivo guardado. */
async function _fotosDaConferencia(festa) {
  const porItem = {};
  const gerais = [];
  (festa.itens || []).forEach((it, i) => {
    const u = _fotoItemConf(festa, it, i);
    if (u && u !== 'pendente') porItem[i] = { legenda: nomeBasDisplay(it.nome), url: u };
  });
  (festa.fotosConferencia || []).forEach(u => gerais.push({ legenda: 'Foto geral da conferência', url: u }));
  try {
    (await listarFilaFotos())
      .filter(f => f.festaId === festa.id && (f.pasta === 'conferencia' || String(f.pasta).startsWith('conf_item_')))
      .forEach(f => {
        const blob = new Blob([f.dados], { type: f.tipoArquivo });
        if (f.destino?.tipo === 'item') {
          const i = (festa.itens || []).findIndex((x, k) => _chaveFotoItem(x, k) === f.destino.chave);
          if (i >= 0) { porItem[i] = { legenda: nomeBasDisplay(festa.itens[i].nome), blob }; return; }
        }
        gerais.push({ legenda: 'Foto geral da conferência', blob });
      });
  } catch (_) {}
  return { porItem, gerais };
}

/* Foto reduzida (máx. 1000px, JPEG) pra caber no PDF sem pesar */
/* Miniatura do Cloudinary (a foto original do celular tem vários MB —
   carregar dezenas delas deixava as telas e o PDF lentos; Juliana, 10-12) */
function _urlMini(u, w = 400) {
  return typeof u === 'string' && u.includes('/image/upload/') ? u.replace('/image/upload/', `/image/upload/w_${w},q_70,c_limit/`) : u;
}

async function _prepararImagemPdf(foto, proporcao) {
  const MAX = proporcao ? 600 : 1000;
  let blob = foto.blob;
  if (!blob) {
    const url = _urlMini(foto.url, MAX);
    blob = await Promise.race([
      fetch(url).then(r => { if (!r.ok) throw new Error('HTTP ' + r.status); return r.blob(); }),
      new Promise((_, rej) => setTimeout(() => rej(new Error('timeout')), 12000)),
    ]);
  }
  const objUrl = URL.createObjectURL(blob);
  try {
    const img = await new Promise((res, rej) => { const im = new Image(); im.onload = () => res(im); im.onerror = rej; im.src = objUrl; });
    /* proporcao (largura/altura): corta o centro da foto nesse formato —
       assim todas saem do mesmo tamanho no PDF */
    let sx = 0, sy = 0, sw = img.naturalWidth, sh = img.naturalHeight;
    if (proporcao) {
      if (sw / sh > proporcao) { const nw = sh * proporcao; sx = (sw - nw) / 2; sw = nw; }
      else { const nh = sw / proporcao; sy = (sh - nh) / 2; sh = nh; }
    }
    const k = Math.min(1, MAX / Math.max(sw, sh));
    const c = document.createElement('canvas');
    c.width = Math.max(1, Math.round(sw * k));
    c.height = Math.max(1, Math.round(sh * k));
    c.getContext('2d').drawImage(img, sx, sy, sw, sh, 0, 0, c.width, c.height);
    return { data: c.toDataURL('image/jpeg', 0.75), w: c.width, h: c.height };
  } finally { URL.revokeObjectURL(objUrl); }
}

let _folhaPdf = null;   /* Promise<Blob> já preparado — o toque em "Enviar" compartilha na hora */

function abrirFolhaConferencia(festa, voltarParaDetalhe) {
  pararListeners();
  /* Sempre com as contagens dos coordenadores (contagensConf) — aberta pelo
     Detalhe ela lia só itens[].qtdConferida e saiu tudo 0 (11-28) */
  festa = _festaConfMesclada(festa);
  _folhaConfAtual = festa;
  if (voltarParaDetalhe) {
    festaAtual = festa;
    historico.push('tela-folha-conferencia');
  } else {
    historico = [telaListaAtual()];
  }
  mostrarTela('tela-folha-conferencia', 'Folha de Conferência');
  document.getElementById('folhaconf-content').innerHTML = '<div class="estado-vazio"><p>Montando a folha...</p></div>';
  _folhaConfPronta = _garantirItemConfigs().then(() => {
    if (_folhaConfAtual === festa) _renderFolhaConferencia(festa);
    return _completarFestaComGestao(festa);
  }).then(comp => {
    if (_folhaConfAtual !== festa) return;
    _folhaConfAtual = comp;
    _renderFolhaConferencia(comp);
  });
  _folhaPdf = _folhaConfPronta.then(() => _gerarPdfFolhaConferencia(_folhaConfAtual));
  _folhaImgs = _folhaPdf.then(b => _pdfParaImagens(b, _nomeArquivoFolhaConf(_folhaConfAtual).replace(/.pdf$/, '')));
  _folhaImgs.catch(e => console.error('Imagens da conferência:', e));
  _folhaPdf.catch(e => console.error('PDF da conferência:', e));
}

/* Mesmo desenho da Folha de Fechamento (bloco por item com Inicial |
   Reposição | Consumo | Quebras | Retorno), só com a Inicial e a foto dela
   preenchidas — o resto fica em branco (Juliana, 10-11). */
function _renderFolhaConferencia(festa) {
  _renderFolhaFechamento(festa, true);
}

function _nomeArquivoFolhaConf(festa) {
  const limpo = String(festa.cliente || festa.nome || 'festa').replace(/[\\/:*?"<>|]+/g, ' ').trim().slice(0, 60);
  const d = festa.data ? toDate(festa.data) : new Date();
  const dia = !isNaN(d) ? `${String(d.getDate()).padStart(2, '0')}-${String(d.getMonth() + 1).padStart(2, '0')}` : '';
  return `Conferencia - ${limpo}${dia ? ' - ' + dia : ''}.pdf`;
}

async function _gerarPdfFolhaConferencia(festa) {
  return _gerarPdfFolhaFechamento(festa, true);
}

/* Fotos em grade (2 por linha, legenda embaixo) a partir de y; devolve o y final */
function _pdfGradeFotos(doc, imagens, y, M, LARG, titulo = 'Fotos') {
  if (!imagens.length) return y;
  const COL = (LARG - 6) / 2, ALT_MAX = 80, LEG = 6;
  /* título não fica sozinho no pé da página: precisa caber a 1ª linha de fotos */
  if (y + 5 + ALT_MAX + LEG > PDF_RODAPE_LIVRE) { doc.addPage(); y = 16; }
  doc.setFont('helvetica', 'bold'); doc.setFontSize(11); doc.setTextColor(0);
  doc.text(`${titulo} (${imagens.length})`, M, y); y += 5;
  for (let i = 0; i < imagens.length; i += 2) {
    const par = imagens.slice(i, i + 2).map(img => {
      if (img.erro) return { ...img, wmm: COL, hmm: 10 };
      const k = Math.min(COL / img.w, ALT_MAX / img.h);
      return { ...img, wmm: img.w * k, hmm: img.h * k };
    });
    const altLinha = Math.max(...par.map(p => p.hmm)) + LEG;
    if (y + altLinha > PDF_RODAPE_LIVRE) { doc.addPage(); y = 16; }
    par.forEach((p, j) => {
      const x = M + j * (COL + 6);
      doc.setFont('helvetica', 'normal'); doc.setFontSize(8.5);
      if (p.erro) { doc.setTextColor(150); doc.text('foto não carregou (sem internet?)', x, y + 5); }
      else doc.addImage(p.data, 'JPEG', x + (COL - p.wmm) / 2, y, p.wmm, p.hmm);
      doc.setTextColor(60);
      doc.text(doc.splitTextToSize(p.legenda, COL)[0], x + COL / 2, y + p.hmm + 4, { align: 'center' });
    });
    y += altLinha + 4;
  }
  doc.setTextColor(0);
  return y;
}

/* ── Papel timbrado das folhas em PDF (modelo da Juliana, 10-07) ──
   Logo verde "romero." no canto superior esquerdo + quadro com os dados
   do evento ao lado (CLIENTE | DATA, EVENTO | CONTRATO, ...), e a marca
   "romero. coquetéis exclusivos" no rodapé de todas as páginas.
   Imagens tiradas do MODELO FECHAMENTO.docx (icons/folha-logo-*.png). */
const PDF_RODAPE_LIVRE = 266;   /* conteúdo não passa daqui (rodapé com a logo) */
let _timbradoImgs = null;
function _carregarTimbrado() {
  if (!_timbradoImgs) {
    const ler = url => fetch(url).then(r => { if (!r.ok) throw new Error(url); return r.blob(); })
      .then(b => new Promise((res, rej) => { const fr = new FileReader(); fr.onload = () => res(fr.result); fr.onerror = rej; fr.readAsDataURL(b); }))
      .then(data => new Promise(res => { const im = new Image(); im.onload = () => res({ data, w: im.naturalWidth, h: im.naturalHeight }); im.onerror = () => res(null); im.src = data; }))
      .catch(e => { console.warn('Timbrado:', e); return null; });
    _timbradoImgs = Promise.all([ler('icons/folha-logo-topo.png'), ler('icons/folha-logo-rodape.png')])
      .then(([topo, rodape]) => ({ topo, rodape }));
  }
  return _timbradoImgs;
}

const _maiusc = v => (v === undefined || v === null ? '' : String(v)).toUpperCase();
const _horaFolha = h => _maiusc(h).replace(':', 'H');

/* Quadro do cabeçalho: lista de linhas, cada linha 1 ou 2 campos [rótulo, valor] */
function _linhasCabecalhoFolha(festa, tipo) {
  const hora = [festa.hora && _horaFolha(festa.hora), festa.horaFim && _horaFolha(festa.horaFim)].filter(Boolean).join(' ÀS ');
  const linhas = [
    [['CLIENTE', festa.cliente], ['DATA', festa.data ? formatarData(festa.data) : '']],
    [['EVENTO', festa.tipoEvento], ['CONTRATO', festa.contrato]],
    [['LOCAL', festa.local]],
    [['HORA INÍCIO', hora]],
  ];
  if (tipo === 'fechamento') {
    const horaExtra = festa.horaExtra === 'sim'
      ? 'SIM' + (festa.horaExtraHoras ? ` — ${_fmtQtd(Number(festa.horaExtraHoras)).replace('.', ',')}H` : '')
      : festa.horaExtra === 'nao' ? 'NÃO' : '';
    linhas.push([['CONVIDADOS PORTARIA', festa.convidadosPortaria], ['HORA EXTRA', horaExtra]]);
    linhas.push([['COORDENADOR', festa.coordenador], ['RETORNO EM', festa.retornoFim ? formatarDataHora(festa.retornoFim) : '']]);
  } else {
    linhas.push([['CONVIDADOS', festa.convidados], ['COORDENADOR', festa.coordenador]]);
    linhas.push([['CONFERIDA EM', festa.conferenciaFim ? formatarDataHora(festa.conferenciaFim) : '']]);
  }
  return linhas;
}

/* Desenha logo + quadro + título; devolve o y onde o conteúdo começa */
async function _pdfCabecalhoTimbrado(doc, festa, tipo, titulo) {
  const { topo } = await _carregarTimbrado();
  const M = 14, Y0 = 12, LOGO_W = 30;
  let xQuadro = M;
  let altLogo = 0;
  if (topo) {
    altLogo = LOGO_W * topo.h / topo.w;
    doc.addImage(topo.data, 'PNG', M - 4, Y0 - 4, LOGO_W, altLogo, 'logoTopo', 'FAST');
    xQuadro = M - 4 + LOGO_W + 2;
  }
  const larg = 210 - M - xQuadro, ALT = 6.6, DIV = 0.6;
  const linhas = _linhasCabecalhoFolha(festa, tipo);
  doc.setDrawColor(0); doc.setLineWidth(0.25); doc.setTextColor(0);
  doc.setFontSize(8.5);
  linhas.forEach((campos, i) => {
    const y = Y0 + i * ALT;
    doc.rect(xQuadro, y, larg, ALT);
    campos.forEach(([rot, val], j) => {
      const x = xQuadro + (j === 0 ? 0 : larg * DIV);
      const w = campos.length === 1 ? larg : (j === 0 ? larg * DIV : larg * (1 - DIV));
      const txt = `${rot}: ${_maiusc(val)}`;
      doc.setFont('helvetica', 'normal');
      doc.text(doc.splitTextToSize(txt, w - 3)[0] || '', x + 1.5, y + ALT - 2);
    });
  });
  let y = Math.max(Y0 + linhas.length * ALT, Y0 - 4 + altLogo * 0.83) + 7;
  doc.setFont('helvetica', 'bold'); doc.setFontSize(13); doc.setTextColor(43, 59, 42);
  doc.text(titulo, M, y);
  doc.setTextColor(0);
  return y + 5;
}

/* Rodapé de todas as páginas: logo à direita + nome da festa e página */
async function _pdfRodapeTimbrado(doc, festa) {
  const { rodape } = await _carregarTimbrado();
  const n = doc.getNumberOfPages();
  for (let p = 1; p <= n; p++) {
    doc.setPage(p);
    if (rodape) {
      const w = 30, h = w * rodape.h / rodape.w;
      doc.addImage(rodape.data, 'PNG', 210 - 14 - w, 297 - 8 - h, w, h, 'logoRodape', 'FAST');
    }
    doc.setFont('helvetica', 'normal'); doc.setFontSize(8); doc.setTextColor(110);
    doc.text(`${festa.nome || ''} · página ${p} de ${n}`, 14, 287);
    doc.setTextColor(0);
  }
}

function _baixarBlob(blob, nome) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url; a.download = nome;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
}

/* automatico: chamado logo após concluir — se o celular bloquear o
   compartilhar (exige toque recente) ou não suportar, não faz nada além de
   avisar; o botão da tela resolve. */
/* Compartilha um PDF já em preparo (Promise<Blob>): abre o compartilhar do
   celular (WhatsApp); no computador baixa. Usado pelas Folhas de
   Conferência e de Fechamento. */
async function _compartilharPdf(pdfPromise, nome, opts = {}) {
  const pronto = await Promise.race([pdfPromise.then(() => true, () => true), new Promise(r => setTimeout(() => r(false), 400))]);
  if (!pronto && !opts.automatico) toast('Preparando o PDF com as fotos...', 'info');
  let blob;
  try { blob = await pdfPromise; }
  catch (e) { toast('Não foi possível gerar o PDF.', 'erro'); return; }
  const file = new File([blob], nome, { type: 'application/pdf' });
  if (navigator.canShare && navigator.canShare({ files: [file] })) {
    try {
      await navigator.share({ files: [file], title: nome.replace(/\.pdf$/, '') });
      return;
    } catch (e) {
      if (e.name === 'AbortError') return;
      /* Celular só abre o compartilhar logo após um toque: se o PDF demorou
         (fotos), o toque "venceu" — agora já está pronto, é só tocar de novo. */
      if (e.name === 'NotAllowedError') { toast('PDF pronto — toque em "Enviar PDF no grupo" de novo.', 'info'); return; }
      if (opts.automatico) return;
      console.error('Compartilhar PDF:', e);
    }
  } else if (opts.automatico) {
    return;   /* computador: fica o botão (baixa o PDF) */
  }
  _baixarBlob(blob, nome);
  toast('PDF baixado — anexe no grupo do WhatsApp.', 'info');
}

/* ── Folha como IMAGEM (Juliana, 10-12: nem todo celular abre PDF) ──
   Cada página do PDF vira uma foto JPEG (mesmo visual), gerada no
   aparelho com o PDF.js que o app já carrega. Fica pronta em segundo plano
   assim que o PDF fica pronto — o compartilhar do celular só abre logo
   depois de um toque, então não dá pra esperar a conversão no toque. */
async function _pdfParaImagens(blob, nomeBase) {
  const pdf = await pdfjsLib.getDocument({ data: await blob.arrayBuffer() }).promise;
  const arquivos = [];
  for (let p = 1; p <= pdf.numPages; p++) {
    const pagina = await pdf.getPage(p);
    const vp = pagina.getViewport({ scale: 2 });
    const c = document.createElement('canvas');
    c.width = Math.round(vp.width); c.height = Math.round(vp.height);
    const ctx = c.getContext('2d');
    ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, c.width, c.height);
    await pagina.render({ canvasContext: ctx, viewport: vp }).promise;
    const img = await new Promise(res => c.toBlob(res, 'image/jpeg', 0.85));
    const sufixo = pdf.numPages > 1 ? ` - pagina ${p}` : '';
    arquivos.push(new File([img], `${nomeBase}${sufixo}.jpg`, { type: 'image/jpeg' }));
  }
  return arquivos;
}

async function _compartilharImagens(imgsPromise, nomeBase) {
  const pronto = await Promise.race([imgsPromise.then(() => true, () => true), new Promise(r => setTimeout(() => r(false), 400))]);
  if (!pronto) toast('Preparando as imagens...', 'info');
  let arquivos;
  try { arquivos = await imgsPromise; }
  catch (e) { console.error('Folha em imagem:', e); toast('Não foi possível gerar as imagens.', 'erro'); return; }
  if (navigator.canShare && navigator.canShare({ files: arquivos })) {
    try {
      await navigator.share({ files: arquivos, title: nomeBase });
      return;
    } catch (e) {
      if (e.name === 'AbortError') return;
      if (e.name === 'NotAllowedError') { toast('Imagens prontas — toque em "Enviar como imagem" de novo.', 'info'); return; }
      console.error('Compartilhar imagens:', e);
    }
  }
  arquivos.forEach((f, i) => setTimeout(() => _baixarBlob(f, f.name), i * 400));
  toast(`${arquivos.length} imagem(ns) baixada(s) — anexe no grupo do WhatsApp.`, 'info');
}

let _folhaImgs = null, _fechImgs = null;
async function compartilharFolhaConferenciaImagem() {
  if (!_folhaConfAtual || !_folhaPdf) return;
  if (!_folhaImgs) _folhaImgs = _folhaPdf.then(b => _pdfParaImagens(b, _nomeArquivoFolhaConf(_folhaConfAtual).replace(/.pdf$/, '')));
  return _compartilharImagens(_folhaImgs, _nomeArquivoFolhaConf(_folhaConfAtual).replace(/.pdf$/, ''));
}
async function compartilharFolhaFechamentoImagem() {
  if (!_fechAtual || !_fechPdf) return;
  if (!_fechImgs) _fechImgs = _fechPdf.then(b => _pdfParaImagens(b, _nomeArquivoFolhaFech(_fechAtual).replace(/.pdf$/, '')));
  return _compartilharImagens(_fechImgs, _nomeArquivoFolhaFech(_fechAtual).replace(/.pdf$/, ''));
}

async function compartilharFolhaConferencia(opts = {}) {
  if (!_folhaConfAtual || !_folhaPdf) return;
  await _folhaConfPronta.catch(() => {});
  return _compartilharPdf(_folhaPdf, _nomeArquivoFolhaConf(_folhaConfAtual), opts);
}

/* ── RETORNO ── */
function abrirRetorno(id) {
  pararListeners();
  fotosCache.retorno = [];
  fotosCache.consumo = [];
  abaRetAtual = 'aconferir';
  document.getElementById('preview-ret').innerHTML = '';
  document.getElementById('preview-cons').innerHTML = '';
  document.getElementById('ret-obs').value = '';
  document.getElementById('ret-conv-portaria').value = '';
  document.getElementById('ret-hora-extra').value = '';
  document.getElementById('ret-hora-extra-qtd').value = '';
  document.getElementById('ret-hora-extra-qtd-box').classList.add('hidden');

  historico = [telaListaAtual()];
  mostrarTela('tela-retorno', 'Registro de Retorno');

  /* Cadastro carregado antes: o retorno mostra só os itens da conferência
     ("Conferir" desligado fica de fora) */
  _garantirItemConfigs().then(() => {
    let primeira = true;
    unsubFesta = escutarFesta(id, festa => {
      festaAtual = _festaConfMesclada(festa);   /* "enviado" = contagem da conferência */
      if (primeira) { primeira = false; _preencherRascunhoRetornoGeral(festa); }
      else if (!podeFinalizarEtapa() && festa.status !== 'retorno') {
        toast('O coordenador finalizou o retorno.', 'sucesso');
        irParaPrincipal();
        return;
      }
      _renderSemFecharTeclado('tela-retorno', () => renderizarRetorno(festaAtual));
    });
  });
}

/* ── Rascunho do retorno ──
   Tudo que o coordenador preenche vai sendo salvo na festa
   (festa.rascunhoRetorno) enquanto digita — atualizar a página ou fechar o
   app no meio não perde nada (Juliana, 10-07: perdeu quantidades e fotos
   ao atualizar). Por item: rascunhoRetorno.<chave> = { cons, dan, marca };
   gerais: rascunhoRetorno._geral. Apagado ao confirmar o retorno. */
const _timersRascRet = {};
/* Campo a campo (não o objeto inteiro), pra não apagar o "ok" do item */
function _patchRascunhoRetornoItem(i) {
  const item = festaAtual?.itens?.[i];
  if (!item) return null;
  const v = id => document.getElementById(id)?.value ?? '';
  const base = `rascunhoRetorno.${_chaveFotoItem(item, i)}`;
  return { [`${base}.cons`]: v(`ret-cons-${i}`), [`${base}.dan`]: v(`ret-dan-${i}`), [`${base}.marca`]: v(`ret-marca-${i}`) };
}
const _pendRascRet = {};   /* itens com digitação ainda não salva */
function _salvarRascunhoRetornoItem(i) {
  clearTimeout(_timersRascRet[i]);
  _pendRascRet[i] = true;
  _timersRascRet[i] = setTimeout(() => _gravarRascunhoRetornoItem(i), 600);
}
function _gravarRascunhoRetornoItem(i) {
  clearTimeout(_timersRascRet[i]);
  delete _pendRascRet[i];
  const patch = _patchRascunhoRetornoItem(i);
  if (!patch) return Promise.resolve();
  return atualizarFesta(festaAtual.id, patch).catch(e => console.error('Rascunho do retorno:', e));
}

let abaRetAtual = 'aconferir';   /* 'aconferir' | 'conferido' */
function trocarAbaRet(aba, btn) {
  abaRetAtual = aba;
  document.querySelectorAll('#ret-tabs .tab').forEach(b => b.classList.remove('ativo'));
  if (btn) btn.classList.add('ativo');
  document.getElementById('ret-lista-aconferir')?.classList.toggle('hidden', aba !== 'aconferir');
  document.getElementById('ret-lista-conferido')?.classList.toggle('hidden', aba !== 'conferido');
}

/* Marca/desmarca o item como conferido no retorno — move de aba */
async function marcarItemRetorno(i, ok) {
  const item = festaAtual?.itens?.[i];
  if (!item) return;
  if (ok) {
    const cons = document.getElementById(`ret-cons-${i}`);
    if (cons && cons.value.trim() === '') {
      toast('Digite o consumido antes de marcar (se não consumiu nada, digite 0).', 'aviso');
      cons.focus();
      return;
    }
  }
  clearTimeout(_timersRascRet[i]);
  delete _pendRascRet[i];
  const patch = _patchRascunhoRetornoItem(i);
  patch[`rascunhoRetorno.${_chaveFotoItem(item, i)}.ok`] = ok;
  if (ok) {
    patch[`rascunhoRetorno.${_chaveFotoItem(item, i)}.por`] = usuarioAtual?.nome || '';
    patch[`rascunhoRetorno.${_chaveFotoItem(item, i)}.em`]  = new Date();
  }
  try { await atualizarFesta(festaAtual.id, patch); }
  catch (e) {
    console.error('Marcar item do retorno:', e);
    toast('Não foi possível salvar. Verifique a conexão.', 'erro');
  }
}

function _salvarRascunhoRetornoGeral() {
  clearTimeout(_timersRascRet._geral);
  _timersRascRet._geral = setTimeout(() => {
    if (!festaAtual) return;
    const v = id => document.getElementById(id)?.value ?? '';
    atualizarFesta(festaAtual.id, {
      'rascunhoRetorno._geral': { portaria: v('ret-conv-portaria'), horaExtra: v('ret-hora-extra'), horas: v('ret-hora-extra-qtd'), obs: v('ret-obs') },
    }).catch(e => console.error('Rascunho do retorno:', e));
  }, 600);
}

function _preencherRascunhoRetornoGeral(festa) {
  const g = festa.rascunhoRetorno?._geral;
  if (!g) return;
  const set = (id, v) => { const el = document.getElementById(id); if (el && v != null) el.value = v; };
  set('ret-conv-portaria', g.portaria);
  set('ret-hora-extra', g.horaExtra);
  set('ret-hora-extra-qtd', g.horas);
  set('ret-obs', g.obs);
  document.getElementById('ret-hora-extra-qtd-box').classList.toggle('hidden', g.horaExtra !== 'sim');
}

/* Fotos gerais do retorno sobem na hora (ou vão pra fila), não só ao
   confirmar — senão atualizar a página no meio perdia as fotos. */
const _fotosGeraisRetNaFila = { consumo: 0, retorno: 0 };
async function _enviarFotosGeraisRetorno(tipo, files, inicio) {
  const festa = festaAtual;
  if (!festa) return;
  const campo = tipo === 'consumo' ? 'fotosConsumo' : 'fotosRetorno';
  try {
    const { urls, naFila } = await enviarFotosOuGuardar(files, festa.id, tipo, campo);
    if (urls.length) await atualizarFesta(festa.id, { [campo]: firebase.firestore.FieldValue.arrayUnion(...urls) });
    files.forEach((_, j) => { fotosCache[tipo][inicio + j] = null; });   /* já salvas — não reenviar ao confirmar */
    _fotosGeraisRetNaFila[tipo] += naFila;
    const prev = document.getElementById(`preview-${TIPO_PARA_ID[tipo]}`);
    if (prev) prev.innerHTML = '';
    if (festaAtual) renderizarRetorno(festaAtual);
  } catch (e) {
    console.error('Fotos gerais do retorno (ficam pra enviar ao confirmar):', e);
  }
}

function _htmlFotosGeraisSalvasRet(festa, tipo) {
  const urls = (tipo === 'consumo' ? festa.fotosConsumo : festa.fotosRetorno) || [];
  const fila = _fotosGeraisRetNaFila[tipo];
  if (!urls.length && !fila) return '';
  return `
    ${urls.length ? `<div class="grade-fotos">${urls.map(u => `<img src="${_urlMini(u)}" class="foto-thumb" loading="lazy" onclick="window.open('${u}','_blank')">`).join('')}</div>` : ''}
    ${fila ? `<div style="font-size:12px;color:#B45309;margin-top:4px">${fila} foto(s) guardada(s) no aparelho — sobem quando tiver internet</div>` : ''}`;
}

/* Itens que entram no retorno: os conferidos na chegada + os que vieram por
   reposição. Desligados no Cadastro ("Conferir" off, ex. Bar Back) ficam
   fora — voltam inteiros (qtdRetorno = enviado) ao concluir. */
const _itemNoRetorno = item => item.origemReposicao || buscarConfigItemPorNome(item.nome)?.conferirCoord !== false;

/* "Unidades por Caixa/Embalagem" do Cadastro (ex: 1 cx de copo = 15 un) —
   0 quando o item não tem embalagem cadastrada (já é vendido/contado solto). */
function _fatorEmbalagemItem(nomeItem) {
  const cfg = buscarConfigItem(normalizarNomeItem(nomeItem));
  return Number(cfg?.unidadesPorEmbalagem) || 0;
}

/* Quebra sempre em unidade solta quando o item tem embalagem cadastrada —
   uma caixa fechada não quebra, quem quebra é o copo avulso — senão fica
   na mesma unidade do item (comportamento de antes, sem mudança). */
function _unidadeQuebraItem(nomeItem, unidadeNativa) {
  return _fatorEmbalagemItem(nomeItem) ? 'un' : (unidadeNativa || 'un');
}

/* Calcula o que retorna pro galpão, na unidade NATIVA do item (a mesma de
   "Enviado"/"Consumido", ex: caixa). Quando o item tem fator de embalagem,
   soma tudo em unidade solta antes de subtrair a quebra (que já vem em un)
   e só então converte a diferença de volta pra caixa — senão "5 cx − 3 un"
   dava conta errada. Sem fator, é a subtração direta de sempre. */
function _calcularRetornoNativo(enviado, consumido, danificadoUn, fator) {
  if (fator > 0) {
    const retornoUn = (enviado * fator) - (consumido * fator) - danificadoUn;
    return Math.max(0, retornoUn / fator);
  }
  return Math.max(0, enviado - consumido - danificadoUn);
}

/* Foto de item no retorno (itens com "Exige foto" no Cadastro, igual à
   conferência): uma do consumo e uma do retorno. Ficam em
   festa.fotosItensRet["<chave>__consumo" | "<chave>__retorno"] — campo
   próprio (não o array itens), 'pendente' enquanto está na fila do aparelho. */
const _chaveFotoRet = (item, idx, tipo) => `${_chaveFotoItem(item, idx)}__${tipo}`;
const _fotosRetSessao = {};   /* chave -> File, só pra mostrar a prévia na sessão */

function _htmlFotoItemRet(festa, item, i, tipo, titulo) {
  const k = _chaveFotoRet(item, i, tipo);
  const salva = festa.fotosItensRet?.[k];
  const pendente = salva === 'pendente';
  const local = _fotosRetSessao[k];
  const tem = !!(local || salva);
  return `
    <div class="item-foto-area${tem ? ' ok' : ''}" style="margin-top:8px">
      <div class="item-foto-preview">
        ${local ? `<img src="${URL.createObjectURL(local)}" alt="foto">`
          : salva && !pendente ? `<img src="${_urlMini(salva)}" alt="foto">` : `<div class="item-foto-placeholder"></div>`}
      </div>
      <div class="item-foto-label">
        <div class="item-foto-label-titulo${tem ? ' ok' : ''}">${pendente ? `${titulo} salva no aparelho` : tem ? `${titulo} anexada` : `${titulo} obrigatória`}</div>
        <div class="item-foto-label-desc">${pendente ? 'Envia sozinha quando tiver internet' : tem ? 'Toque para trocar' : 'Este item exige registro fotográfico'}</div>
      </div>
      <input type="file" id="ret-foto-${tipo}-${i}" accept="image/*" capture="environment" style="display:none"
        onchange="onFotoItemRet(${i}, '${tipo}', this)" />
      <button class="btn-foto-item${tem ? ' ok' : ''}" onclick="document.getElementById('ret-foto-${tipo}-${i}').click()">${tem ? 'OK' : 'Anexar'}</button>
    </div>`;
}

async function onFotoItemRet(idx, tipo, input) {
  const file = input.files?.[0];
  if (!file || !festaAtual) return;
  const item = festaAtual.itens?.[idx];
  const k = _chaveFotoRet(item, idx, tipo);
  _fotosRetSessao[k] = file;
  renderizarRetorno(festaAtual);
  try {
    if (navigator.onLine === false) throw new Error('offline');
    const url = await _uploadCloudinary(file, festaAtual.id, `ret_${tipo}_${idx}`);
    await atualizarFesta(festaAtual.id, { [`fotosItensRet.${k}`]: url });
  } catch (e) {
    console.warn('Foto do retorno vai pra fila:', e);
    try {
      await atualizarFesta(festaAtual.id, { [`fotosItensRet.${k}`]: 'pendente' });
      await guardarFotoNaFila(file, festaAtual.id, `ret_${tipo}_${idx}`, { tipo: 'item', campo: 'fotosItensRet', chave: k });
    } catch (e2) {
      console.error('Erro ao guardar foto do retorno:', e2);
      delete _fotosRetSessao[k];
      toast('Não foi possível guardar a foto. Tente novamente.', 'erro');
      renderizarRetorno(festaAtual);
    }
  }
}

function renderizarRetorno(festa) {
  document.getElementById('ret-info').innerHTML = htmlInfoFesta(festa) + htmlLinkConferenciaBtn(festa);

  /* A tela é redesenhada a cada atualização da festa (ex.: foto anexada) —
     guarda o que já foi digitado pra não apagar. */
  const digitado = {};
  document.querySelectorAll('#ret-itens input[id^="ret-cons-"], #ret-itens input[id^="ret-dan-"], #ret-itens input[id^="ret-marca-"]')
    .forEach(el => { digitado[el.id] = el.value; });
  const rasc = festa.rascunhoRetorno || {};
  const val = (id, padrao, i, campo) => {
    if (id in digitado && (i === undefined || _pendRascRet[i])) return digitado[id];
    const r = i !== undefined ? rasc[_chaveFotoItem(festa.itens[i], i)] : null;
    return r && r[campo] !== undefined && r[campo] !== '' ? r[campo] : padrao;
  };

  const noRetorno = (festa.itens || []).map((item, i) => ({ item, i })).filter(({ item }) => _itemNoRetorno(item));

  /* Abas A Conferir / Conferido, igual à conferência de chegada (Juliana,
     10-12: no retorno ficava tudo junto e não dava pra saber o que faltava).
     "Conferido" fica no rascunho (rascunhoRetorno.<chave>.ok). As duas
     listas ficam na tela (só uma visível) — a conclusão lê todos os campos. */
  const okItem = ({ item, i }) => !!rasc[_chaveFotoItem(item, i)]?.ok;
  const pendentesRet  = noRetorno.filter(x => !okItem(x));
  const conferidosRet = noRetorno.filter(okItem);

  const cardRet = ({ item, i }, conferido) => {
    const cfg       = buscarConfigItemPorNome(item.nome);
    const badgeForn = htmlBadgeForn(item);
    const enviado   = _qtdEnviadaItem(item);
    const unidade   = item.unidade || 'un';
    const fator     = _fatorEmbalagemItem(item.nome);
    const unQuebra  = _unidadeQuebraItem(item.nome, unidade);
    const consumido = val(`ret-cons-${i}`, item.qtdConsumida !== undefined ? item.qtdConsumida : '', i, 'cons');
    const quebras   = val(`ret-dan-${i}`, item.qtdDanificada || 0, i, 'dan');
    const retorno   = _calcularRetornoNativo(enviado, parseFloat(consumido) || 0, parseFloat(quebras) || 0, fator);
    const forn = item.fornecimento || extrairFornDoNome(item.nome);
    const mostrarMarca = forn === 'cliente' || forn === 'consignado';
    const copo = _ehCopoItem(item);   /* copo não é consumido, só quebra (em un) */
    return `
    <div class="item-row">
      <div class="item-topo">
        <div>
          <div class="item-nome">${_escHtml(nomeBasDisplay(item.nome))}</div>
          ${badgeForn || ''}
          <div class="item-sub">Enviado: <strong>${enviado}</strong> ${_escHtml(unidade)}${htmlConversaoUnidades(item.nome, enviado)}${item.qtdReposta ? ` <span style="color:#1D4ED8">(inclui ${_fmtQtd(item.qtdReposta)} de reposição)</span>` : ''}</div>
        </div>
      </div>
      ${mostrarMarca ? `
      <div class="item-entrada" style="margin-bottom:8px">
        <label>Marca:</label>
        <input type="text" class="qty-input" id="ret-marca-${i}"
          value="${_escHtml(val(`ret-marca-${i}`, item.marca || '', i, 'marca'))}" placeholder="Ex: Hendricks" style="width:auto;flex:1"
          oninput="_salvarRascunhoRetornoItem(${i})" />
      </div>` : ''}
      ${copo ? '' : `
      <div class="item-entrada" style="margin-bottom:8px">
        <label>Consumido:</label>
        <input type="number" class="qty-input" id="ret-cons-${i}"
          value="${_escHtml(String(consumido))}"
          min="0" placeholder="0" oninput="calcularRetornoItem(${i}, ${enviado}, '${_esc(unidade)}', ${fator})" />
        <span class="item-unidade">${_escHtml(unidade)}</span>
      </div>`}
      <div class="item-entrada">
        <label>${copo ? 'Quebras' : 'Quebras / Danificado'}:</label>
        <input type="number" class="qty-input" id="ret-dan-${i}"
          value="${_escHtml(String(quebras))}"
          min="0" placeholder="0" style="width:70px" oninput="calcularRetornoItem(${i}, ${enviado}, '${_esc(unidade)}', ${fator})" />
        <span class="item-unidade">${_escHtml(unQuebra)}</span>
      </div>
      ${cfg?.exigeFoto ? `<div id="ret-foto-box-consumo-${i}" class="${(parseFloat(consumido) || 0) + (parseFloat(quebras) || 0) > 0 || _temFotoRet(festa, item, i, 'consumo') ? '' : 'hidden'}">${_htmlFotoItemRet(festa, item, i, 'consumo', copo ? 'Foto das quebras' : 'Foto do consumo')}</div>` : ''}
      <div class="item-sub" style="margin-top:10px;padding:8px 10px;background:#F0FDF4;border-radius:6px;font-size:14px">
        Retorna pro galpão: <strong id="ret-ret-${i}">${_escHtml(_txtQtdRetorno(retorno, unidade, fator))}</strong>
      </div>
      ${cfg?.exigeFoto ? `<div id="ret-foto-box-retorno-${i}" class="${retorno > 0 || _temFotoRet(festa, item, i, 'retorno') ? '' : 'hidden'}">${_htmlFotoItemRet(festa, item, i, 'retorno', 'Foto do retorno')}</div>` : ''}
      ${conferido
        ? `<button class="btn-desfazer" onclick="marcarItemRetorno(${i}, false)">↺ Reabrir</button>`
        : `<button class="btn-confirmar btn-sm" onclick="marcarItemRetorno(${i}, true)">Marcar como Conferido</button>`}
    </div>
  `;
  };

  const buscaRetHtml = _htmlBuscaECategorias('ret', noRetorno);
  document.getElementById('ret-itens').innerHTML = noRetorno.length ? `
    ${buscaRetHtml}
    <div class="filtros-tabs" id="ret-tabs">
      <button class="tab${abaRetAtual === 'aconferir' ? ' ativo' : ''}"
        onclick="trocarAbaRet('aconferir', this)">A Conferir (${pendentesRet.length})</button>
      <button class="tab${abaRetAtual === 'conferido' ? ' ativo' : ''}"
        onclick="trocarAbaRet('conferido', this)">Conferido (${conferidosRet.length})</button>
    </div>
    <div id="ret-lista-aconferir" class="${abaRetAtual === 'aconferir' ? '' : 'hidden'}">
      ${_htmlPorCategoria(pendentesRet, x => cardRet(x, false)) || estadoVazio('Todos os itens foram conferidos.')}
    </div>
    <div id="ret-lista-conferido" class="${abaRetAtual === 'conferido' ? '' : 'hidden'}">
      ${_htmlPorCategoria(conferidosRet, x => cardRet(x, true)) || estadoVazio('Nenhum item conferido ainda.')}
    </div>` : estadoVazio('Nenhum item.');
  _aplicarFiltroLista('ret');

  const salvasCons = document.getElementById('ret-fotos-salvas-cons');
  if (salvasCons) salvasCons.innerHTML = _htmlFotosGeraisSalvasRet(festa, 'consumo');
  const salvasRet = document.getElementById('ret-fotos-salvas-ret');
  if (salvasRet) salvasRet.innerHTML = _htmlFotosGeraisSalvasRet(festa, 'retorno');
}

const _temFotoRet = (festa, item, i, tipo) =>
  !!(festa.fotosItensRet?.[_chaveFotoRet(item, i, tipo)] || _fotosRetSessao[_chaveFotoRet(item, i, tipo)]);

/* Copo (categoria com "copo" no Cadastro): no retorno não tem consumo,
   só quebra */
function _ehCopoItem(item) {
  return _categoriaNormItem(item).includes('copo');
}

/* Retorno com a conversão quando o item tem caixa cadastrada: a quebra é
   em unidade, então mostra em un + quantas caixas fechadas e soltas
   (ex.: "147 un (= 9 cx e 12 un)"). Sem caixa, "8 un". */
function _txtQtdRetorno(qtdNativa, unidade, fator) {
  if (!(fator > 0)) return `${_fmtQtd(qtdNativa)} ${unidade}`;
  const un = Math.round(qtdNativa * fator * 10) / 10;
  const cx = Math.floor(un / fator);
  const soltas = Math.round((un - cx * fator) * 10) / 10;
  return `${_fmtQtd(un)} un (= ${cx} ${unidade}${soltas ? ` e ${_fmtQtd(soltas)} un` : ''})`;
}

/* Quanto foi pra festa: conferido na chegada (ou separado) + reposições
   feitas durante a festa. Base do retorno e da Folha de Fechamento. */
function _qtdEnviadaItem(item) {
  return (item.qtdConferida || item.qtdSeparada || 0) + (item.qtdReposta || 0);
}

/* ══════════════════════════════════════════════════
   REPOSIÇÃO DURANTE A FESTA (Juliana, 10-07)
   Chegou mais material no meio da festa: registra o que entrou + fotos.
   • item.qtdReposta soma no "enviado" (retorno/Folha de Fechamento);
     item que não estava na festa entra na lista com qtdReposta.
   • festa.reposicoes.<id> guarda o registro (quando, quem, itens, obs) e
     festa.fotosReposicao.<id> as fotos — campos por id, gravados sem
     regravar a festa inteira (funciona offline; fotos pela fila).
   • Estoque: lançamento informativo de saída (festa não mexe no saldo).
══════════════════════════════════════════════════ */
function abrirReposicao(id) {
  pararListeners();
  fotosCache.reposicao = [];
  document.getElementById('preview-rep').innerHTML = '';
  document.getElementById('rep-obs').value = '';
  document.getElementById('rep-itens-lista').innerHTML = '';
  historico.push('tela-reposicao');
  mostrarTela('tela-reposicao', 'Reposição na Festa');

  let primeira = true;
  unsubFesta = escutarFesta(id, async festa => {
    festaAtual = festa;
    document.getElementById('rep-info').innerHTML = htmlInfoFesta(festa);
    if (!primeira) return;
    primeira = false;
    if (!Object.keys(itemConfigsCache).length) {
      try { (await listarItemConfigs()).forEach(c => { itemConfigsCache[c.nomeKey] = c; }); } catch (_) {}
    }
    const nomes = new Set([
      ...(festa.itens || []).map(it => nomeBasDisplay(it.nome)),
      ...Object.values(itemConfigsCache).map(c => c.nome),
    ]);
    document.getElementById('rep-itens-datalist').innerHTML =
      [...nomes].filter(Boolean).sort((a, b) => a.localeCompare(b, 'pt-BR')).map(n => `<option value="${_escHtml(n)}">`).join('');
    _repAddLinha();
  });
}

function _repAddLinha() {
  const row = document.createElement('div');
  row.className = 'item-criar-row';
  row.innerHTML = `
    <input type="text"   class="rep-item-nome" list="rep-itens-datalist" placeholder="Item" />
    <input type="number" class="rep-item-qtd"  min="0" step="any" placeholder="Qtd" />
    <button class="btn-del-item" onclick="this.closest('.item-criar-row').remove()">x</button>
  `;
  document.getElementById('rep-itens-lista').appendChild(row);
  row.querySelector('.rep-item-nome').focus();
}

/* Índice do item na festa com o mesmo nome (exato, base ou mesmo item do
   Cadastro), ou -1 */
function _idxItemFestaPorNome(itens, nome) {
  const key = normalizarNomeItem(nome);
  let i = itens.findIndex(it => normalizarNomeItem(it.nome) === key);
  if (i >= 0) return i;
  i = itens.findIndex(it => nomeBaseKey(normalizarNomeItem(it.nome)) === nomeBaseKey(key));
  if (i >= 0) return i;
  const cfg = buscarConfigItemPorNome(nome);
  if (!cfg) return -1;
  return itens.findIndex(it => buscarConfigItemPorNome(it.nome)?.nomeKey === cfg.nomeKey);
}

async function confirmarReposicao() {
  if (!festaAtual) return;
  const linhas = [...document.querySelectorAll('#rep-itens-lista .item-criar-row')].map(r => ({
    nome: r.querySelector('.rep-item-nome').value.trim(),
    qtd:  parseFloat(r.querySelector('.rep-item-qtd').value) || 0,
  })).filter(l => l.nome && l.qtd > 0);
  if (!linhas.length) return toast('Informe pelo menos um item com quantidade.', 'erro');

  const btn = document.getElementById('btn-rep-confirmar');
  if (btn) { btn.disabled = true; btn.textContent = 'Registrando...'; }

  try {
    const festa = festaAtual;
    const repId = 'rep_' + Date.now();
    const itens = (festa.itens || []).map(it => ({ ...it }));
    const registrados = linhas.map(l => {
      const i = _idxItemFestaPorNome(itens, l.nome);
      if (i >= 0) {
        itens[i].qtdReposta = (itens[i].qtdReposta || 0) + l.qtd;
        return { nome: itens[i].nome, unidade: itens[i].unidade || 'un', qtd: l.qtd };
      }
      const cfg = buscarConfigItemPorNome(l.nome);
      const novo = {
        nome: cfg?.nome || l.nome, unidade: cfg?.unidade || 'un',
        qtdSeparada: 0, qtdConferida: 0, qtdReposta: l.qtd, origemReposicao: true,
      };
      itens.push(novo);
      return { nome: novo.nome, unidade: novo.unidade, qtd: l.qtd };
    });

    const fotos = await _fotosEtapa(fotosCache.reposicao, `reposicao_${repId}`, `fotosReposicao.${repId}`);

    await atualizarFesta(festa.id, {
      itens,
      [`reposicoes.${repId}`]: {
        em: new Date(), por: usuarioAtual?.nome || '—', itens: registrados,
        obs: document.getElementById('rep-obs').value.trim(),
      },
      ...fotos.patch,
    });

    registrados.forEach(r => {
      const ref = _movEstoqueRefsDoItem(r.nome);
      registrarMovInformativaEstoque({
        ...ref, tipo: 'saida', motivo: 'evento', qtd: qtdEmUnidadeBase(r.nome, r.qtd),
        festaId: festa.id, festaNome: festa.nome, obs: 'reposição durante a festa',
        por: usuarioAtual?.nome || '—',
      }).catch(e => console.error('Registro de estoque da reposição:', e));
    });

    toast(`Reposição registrada: ${registrados.length} item(ns).`
      + (fotos.naFila ? ` ${fotos.naFila} foto(s) guardadas no aparelho, sobem quando tiver internet.` : ''), 'sucesso');
    fotosCache.reposicao = [];
    goBack();
  } catch (e) {
    console.error('Reposição:', e);
    toast('Erro ao registrar a reposição. Tente de novo.', 'erro');
    if (btn) { btn.disabled = false; btn.textContent = 'Registrar reposição'; }
  }
}

/* Bloco "Reposições" do detalhe da festa */
function htmlReposicoesFesta(festa) {
  const reps = Object.entries(festa.reposicoes || {})
    .map(([id, r]) => ({ id, ...r }))
    .sort((a, b) => (toDate(a.em)?.getTime() || 0) - (toDate(b.em)?.getTime() || 0));
  if (!reps.length) return '';
  return `
    <div class="detalhe-card"><h3>Reposições durante a festa (${reps.length})</h3>
      ${reps.map(r => {
        const fotos = festa.fotosReposicao?.[r.id] || [];
        return `<div style="padding:8px 0;border-bottom:1px solid #F3F4F6">
          <div style="font-size:12px;color:var(--cinza-500)">${formatarDataHora(r.em)} · ${_escHtml(r.por || '—')}</div>
          ${(r.itens || []).map(it => `<div class="detalhe-linha"><span>${_escHtml(nomeBasDisplay(it.nome))}</span><span>+${_fmtQtd(it.qtd)} ${_escHtml(it.unidade || 'un')}</span></div>`).join('')}
          ${r.obs ? `<div style="font-size:12px;margin-top:4px">${_escHtml(r.obs)}</div>` : ''}
          ${fotos.length ? `<div class="grade-fotos" style="margin-top:6px">${fotos.map(u => `<img src="${_urlMini(u)}" class="foto-thumb" loading="lazy" onclick="window.open('${u}','_blank')">`).join('')}</div>` : ''}
        </div>`;
      }).join('')}
    </div>`;
}

function _fmtQtd(v) {
  return Number.isInteger(v) ? String(v) : v.toFixed(2).replace(/\.?0+$/, '');
}

function calcularRetornoItem(i, enviado, unidade, fator) {
  const consumido  = parseFloat(document.getElementById(`ret-cons-${i}`)?.value) || 0;
  const danificado = parseFloat(document.getElementById(`ret-dan-${i}`)?.value) || 0;
  const retorno = _calcularRetornoNativo(enviado, consumido, danificado, fator || 0);
  const el = document.getElementById(`ret-ret-${i}`);
  if (el) el.textContent = _txtQtdRetorno(retorno, unidade, fator);
  /* Foto só do que existe: 100% consumido não tem retorno pra fotografar;
     nada consumido/quebrado não tem consumo pra fotografar */
  const item = festaAtual?.itens?.[i];
  document.getElementById(`ret-foto-box-retorno-${i}`)?.classList.toggle('hidden', !(retorno > 0) && !(item && _temFotoRet(festaAtual, item, i, 'retorno')));
  document.getElementById(`ret-foto-box-consumo-${i}`)?.classList.toggle('hidden', !(consumido + danificado > 0) && !(item && _temFotoRet(festaAtual, item, i, 'consumo')));
  _salvarRascunhoRetornoItem(i);
}

/* Quais fotos do retorno se aplicam ao item, pelo que foi digitado */
function _fotosRetAplicaveis(item, i) {
  const consumido  = parseFloat(document.getElementById(`ret-cons-${i}`)?.value) || 0;
  const danificado = parseFloat(document.getElementById(`ret-dan-${i}`)?.value) || 0;
  const retorno = _calcularRetornoNativo(_qtdEnviadaItem(item), consumido, danificado, _fatorEmbalagemItem(item.nome));
  return [consumido + danificado > 0 && 'consumo', retorno > 0 && 'retorno'].filter(Boolean);
}

async function concluirRetorno() {
  if (!podeFinalizarEtapa()) { toast('Só o coordenador finaliza.', 'aviso'); return; }
  if (!festaAtual) return;
  await Promise.all(Object.keys(_pendRascRet).map(i => _gravarRascunhoRetornoItem(+i)));
  /* Retorno concluído em outro aparelho: não grava de novo por cima */
  try {
    const atual = await buscarFestaPorId(festaAtual.id);
    if (atual && atual.status !== 'retorno') {
      toast('Este retorno já foi concluído em outro aparelho. Nada foi alterado.', 'aviso');
      return;
    }
    if (atual) festaAtual = atual;
  } catch (e) { console.warn('Checagem do retorno já concluído:', e); }
  /* Itens ainda em "A Conferir": avisa antes de fechar (não trava) */
  const rascRet = festaAtual.rascunhoRetorno || {};
  const faltamRet = (festaAtual.itens || []).filter((it, i) => _itemNoRetorno(it) && !rascRet[_chaveFotoItem(it, i)]?.ok);
  if (faltamRet.length) {
    const lista = faltamRet.slice(0, 15).map(it => '- ' + nomeBasDisplay(it.nome)).join('\n') + (faltamRet.length > 15 ? '\n...' : '');
    if (!confirm(`Ainda faltam ${faltamRet.length} item(ns) sem marcar como conferido:\n\n${lista}\n\nConfirmar o retorno mesmo assim?`)) return;
  }
  const btn = document.getElementById('btn-ret-concluir');
  btn.disabled    = true;
  btn.textContent = 'Salvando...';

  let salvo = false;
  try {
    const itens = (festaAtual.itens || []).map((item, i) => {
      const enviado    = _qtdEnviadaItem(item);
      /* Vale o salvo no rascunho (qualquer coordenador); a tela só se o
         item não tem nada salvo */
      const rItem = rascRet[_chaveFotoItem(item, i)] || {};
      const doSalvo = (campo, idEl) => {
        const v = rItem[campo];
        return v !== undefined && v !== null && String(v).trim() !== '' ? String(v) : (document.getElementById(idEl)?.value ?? '');
      };
      const consumido  = parseFloat(doSalvo('cons', `ret-cons-${i}`)) || 0;
      const danificado = parseFloat(doSalvo('dan', `ret-dan-${i}`)) || 0;
      const fator      = _fatorEmbalagemItem(item.nome);
      const retorno    = _calcularRetornoNativo(enviado, consumido, danificado, fator);
      const temMarca   = !!document.getElementById(`ret-marca-${i}`) || rItem.marca;
      const marca      = temMarca ? doSalvo('marca', `ret-marca-${i}`).trim() : (item.marca || '');
      return { ...item, qtdConsumida: consumido, qtdDanificada: danificado, qtdRetorno: retorno, marca,
        retornoConferidoPor: (rItem.ok && rItem.por) || usuarioAtual?.nome || '',
        retornoConferidoEm:  (rItem.ok && rItem.em) || new Date() };
    });

    const convPortariaVal = parseFloat(document.getElementById('ret-conv-portaria').value);
    const horaExtra       = document.getElementById('ret-hora-extra').value || null;
    const horasExtraVal   = parseFloat(String(document.getElementById('ret-hora-extra-qtd').value).replace(',', '.'));
    if (horaExtra === 'sim' && !(horasExtraVal > 0)) {
      toast('Informe quantas horas extras.', 'erro');
      document.getElementById('ret-hora-extra-qtd').focus();
      btn.disabled = false; btn.textContent = 'Confirmar Retorno — Enviar para Galpão';
      return;
    }

    /* Foto obrigatória por item: avisa, não bloqueia (igual à conferência) */
    const semFotoRet = (festaAtual.itens || []).filter((item, i) =>
      _itemNoRetorno(item) && buscarConfigItemPorNome(item.nome)?.exigeFoto
      && _fotosRetAplicaveis(item, i).some(t => !festaAtual.fotosItensRet?.[_chaveFotoRet(item, i, t)] && !_fotosRetSessao[_chaveFotoRet(item, i, t)]));
    if (semFotoRet.length) {
      toast(`Aviso: foto pendente em: ${semFotoRet.map(it => nomeBasDisplay(it.nome)).join(', ')}. Salvando mesmo assim.`, 'aviso');
    }

    const fotosCons = await _fotosEtapa(fotosCache.consumo, 'consumo', 'fotosConsumo');
    const fotos     = await _fotosEtapa(fotosCache.retorno, 'retorno', 'fotosRetorno');
    const naFila    = fotosCons.naFila + fotos.naFila;
    if (naFila) toast(`${naFila} foto(s) ficaram guardadas no aparelho e sobem quando tiver internet.`, 'aviso');

    const patchRetorno = {
      itens,
      obsRetorno:         document.getElementById('ret-obs').value,
      ...fotosCons.patch,
      ...fotos.patch,
      convidadosPortaria: isNaN(convPortariaVal) ? null : convPortariaVal,
      horaExtra,
      horaExtraHoras:     horaExtra === 'sim' ? horasExtraVal : null,
      rascunhoRetorno:    firebase.firestore.FieldValue.delete(),
    };

    await concluirEtapa(festaAtual.id, 'retorno', patchRetorno);
    salvo = true;

    /* Registra no histórico o que voltou da festa (informativo). */
    try { await _retornarEstoqueDaFesta(festaAtual, itens); }
    catch (e) { console.error('Registro de retorno da festa:', e); }

    toast('Retorno registrado. Festa enviada para o Galpao.', 'sucesso');
    /* Folha de Fechamento: já salvou — erro aqui não pode virar "Erro ao
       salvar" (a pessoa tentava de novo e via "já concluído") */
    try {
      const festaFolha = { ...festaAtual, ...patchRetorno, retornoFim: new Date(),
        fotosRetorno: [...(festaAtual.fotosRetorno || []), ...fotos.urls],
        fotosConsumo: [...(festaAtual.fotosConsumo || []), ...fotosCons.urls] };
      delete festaFolha.rascunhoRetorno;   /* no patch é FieldValue.delete(), não dado */
      abrirRelatorioRetorno(festaFolha);
      compartilharFolhaFechamento({ automatico: true })?.catch?.(e => console.error('Compartilhar Folha de Fechamento:', e));
    } catch (e) {
      console.error('Folha de Fechamento:', e);
      toast('Retorno salvo, mas a Folha de Fechamento não abriu: ' + _msgErro(e) + '. Abra pelo Detalhe da Festa.', 'aviso');
    }

  } catch (e) {
    console.error('Concluir retorno:', e);
    if (salvo) return;
    toast('Erro ao salvar o retorno: ' + _msgErro(e), 'erro');
    btn.disabled    = false;
    btn.textContent = 'Confirmar Retorno — Enviar para Galpão';
  }
}

/* Texto do erro pra mostrar na tela (a pessoa manda o print) */
function _msgErro(e) {
  const m = (e && (e.message || e.code)) || String(e || 'erro desconhecido');
  return m.length > 160 ? m.slice(0, 160) + '...' : m;
}

/* ── FOLHA DE FECHAMENTO ── categoria normalizada do item (Cadastro) */
function _categoriaNormItem(item) {
  const cfg = buscarConfigItemPorNome(item.nome);
  return normalizarNomeItem(cfg?.grupo || item.categoria || '');
}

/* ── Folha do Coordenador x Folha do Cliente (Juliana, 10-28) ──
   O modelo de papel separa em duas folhas:
   - Coordenador: Bebidas Romero + Fechamento interno (insumos)
   - Cliente: Bebidas cliente / consignadas + Copos e decoração + hora extra
   Copo/decoração pela categoria do Cadastro; bebida pelo fornecimento
   (sufixo do nome ou campo) ou, sem ele, por categoria de bebida. */
const _GRUPOS_FOLHA = [
  { id: 'romero',     folha: 'coord',   titulo: 'Bebidas Romero' },
  { id: 'insumos',    folha: 'coord',   titulo: 'Fechamento interno' },
  { id: 'cliente',    folha: 'cliente', titulo: 'Bebidas cliente' },
  { id: 'consignado', folha: 'cliente', titulo: 'Bebidas consignadas' },
  { id: 'copos',      folha: 'cliente', titulo: 'Copos e decoração' },
];
const _FOLHAS_TITULO = { coord: 'Folha do Coordenador', cliente: 'Folha do Cliente' };

function _grupoFolhaItem(item) {
  const cat = _categoriaNormItem(item);
  if (cat.includes('copo') || cat.includes('decor')) return 'copos';
  const forn = item.fornecimento || extrairFornDoNome(item.nome);
  if (forn === 'cliente' || forn === 'terceiro') return 'cliente';
  if (forn === 'consignado') return 'consignado';
  if (forn) return 'romero';
  if (/destilad|bebida|vinho|espumante|cerveja|licor|aperitiv/.test(cat) && !/nao_alcoo|sem_alcoo/.test(cat)) return 'romero';
  return 'insumos';
}

/* Linhas (com .item) → [{ folha, grupos: [{ id, titulo, linhas }] }],
   só os grupos/folhas que têm linha */
function _secoesFolha(linhas) {
  return ['coord', 'cliente'].map(folha => ({
    folha,
    grupos: _GRUPOS_FOLHA.filter(g => g.folha === folha)
      .map(g => ({ ...g, linhas: linhas.filter(l => _grupoFolhaItem(l.item) === g.id) }))
      .filter(g => g.linhas.length),
  })).filter(s => s.grupos.length);
}

function _txtHoraExtraFolha(festa) {
  return festa.horaExtra === 'sim'
    ? 'Sim' + (festa.horaExtraHoras ? ` — ${_fmtQtd(Number(festa.horaExtraHoras)).replace('.', ',')} hora(s)` : '')
    : festa.horaExtra === 'nao' ? 'Não' : 'Não informado';
}

/* ══════════════════════════════════════════════════
   FOLHAS PARA IMPRIMIR (papel) — Juliana, 10-28
   Prévia no formato do modelo de papel (Folha do Coordenador e Folha do
   Cliente), pra imprimir e preencher à mão quando não usar o sistema.
══════════════════════════════════════════════════ */
let _fimpFesta = null;
let _fimpPreencher = false;

/* Abre de qualquer tela da festa (Detalhe, Separação, Conferência, Retorno,
   Galpão) sem desligar o listener dela: o Voltar só reexibe a tela de
   antes, com o que já estava digitado (fotos/contagens da conferência). */
function abrirFolhasImprimir(festa) {
  if (!souCeo()) return;   /* só o administrador (Juliana, 01-02) */
  if (!festa) return;
  _fimpFesta = festa;
  const atual = document.querySelector('.tela:not(.hidden)')?.id;
  if (atual && atual !== 'tela-folhas-imprimir' && historico[historico.length - 1] !== atual) historico.push(atual);
  historico.push('tela-folhas-imprimir');
  mostrarTela('tela-folhas-imprimir', 'Folhas para imprimir');
  const chk = document.getElementById('fimp-preencher');
  if (chk) chk.checked = _fimpPreencher;
  document.getElementById('fimp-content').innerHTML = '<div class="estado-vazio"><p>Montando as folhas...</p></div>';
  _garantirItemConfigs().then(() => {
    if (_fimpFesta === festa) _renderFolhasImprimir();
    return _completarFestaComGestao(festa);
  }).then(comp => {
    if (_fimpFesta !== festa) return;
    _fimpFesta = comp;
    _renderFolhasImprimir();
  });
}

function trocarPreencherFolhasImprimir(v) {
  _fimpPreencher = !!v;
  _renderFolhasImprimir();
}

/* Edição da folha antes de imprimir (não grava nada — vale só pra essa impressão) */
function fimpRemover(btn, seletor) {
  btn.closest(seletor)?.remove();
}

function fimpAdicionarLinha(btn) {
  const tabela = btn.closest('.fimp-bloco')?.querySelector('.fimp-tabela');
  if (!tabela) return;
  const nCols = tabela.rows[0].cells.length;
  const tr = tabela.insertRow(-1);
  for (let k = 0; k < nCols; k++) {
    const td = tr.insertCell(-1);
    if (k === 0) td.innerHTML = '<button class="fimp-x no-print" contenteditable="false" title="Remover linha" onclick="fimpRemover(this,\'tr\')">&times;</button>';
  }
}

function recarregarFolhasImprimir() {
  _renderFolhasImprimir();
}

/* Word (Juliana, 10-31): .doc em MHTML (HTML + logo embutido), que o Word
   abre e deixa editar. Parte da folha como está na tela, já com as edições;
   flex (que o Word não entende) vira tabela e as linhas de escrever viram
   sublinhado. */
async function baixarFolhasWord() {
  const fonte = document.getElementById('fimp-content');
  if (!fonte || !_fimpFesta || !fonte.querySelector('.fimp-pagina')) return;
  let logoB64 = '', logoAlt = 120;
  try {
    const blob = await (await fetch('icons/folha-logo-topo.png')).blob();
    /* o Word ignora o CSS da imagem: largura E altura vão no próprio <img> */
    try { const bmp = await createImageBitmap(blob); logoAlt = Math.round(96 * bmp.height / bmp.width); } catch (_) {}
    const buf = await blob.arrayBuffer();
    const bytes = new Uint8Array(buf);
    let bin = '';
    for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
    logoB64 = btoa(bin).replace(/.{76}/g, '$&\r\n');
  } catch (e) { console.warn('Logo fora do Word:', e); }

  const clone = fonte.cloneNode(true);
  clone.querySelectorAll('.no-print, .fimp-x').forEach(n => n.remove());
  clone.querySelectorAll('[contenteditable]').forEach(n => n.removeAttribute('contenteditable'));
  const sub = n => '_'.repeat(n);
  clone.querySelectorAll('.fimp-topo').forEach(t => {
    const quadro = t.querySelector('.fimp-quadro');
    t.outerHTML = `<table style="width:100%;border-collapse:collapse;margin-bottom:18pt"><tr>
      <td style="width:85pt;vertical-align:top;border:none">${logoB64 ? `<img src="logo.png" width="96" height="${logoAlt}">` : ''}</td>
      <td style="vertical-align:top;border:none">${quadro ? quadro.outerHTML : ''}</td></tr></table>`;
  });
  clone.querySelectorAll('.fimp-obs').forEach(o => {
    const rot = o.querySelector('strong');
    o.outerHTML = `<p style="margin:14pt 0 0">${rot ? `<b>${rot.textContent}</b>` : ''}${sub(rot ? 70 : 85)}</p>`;
  });
  clone.querySelectorAll('.fimp-he .fimp-linha').forEach(l => { l.outerHTML = sub(30); });
  clone.querySelectorAll('.fimp-assinaturas').forEach(a => {
    const nomes = [...a.children].map(d => d.textContent.trim());
    a.outerHTML = `<table style="width:100%;margin-top:40pt"><tr>${nomes.map(n =>
      `<td style="border:none;text-align:center;font-weight:bold">${sub(32)}<br>${n}</td>`).join('')}</tr></table>`;
  });
  const paginas = [...clone.querySelectorAll('.fimp-pagina')].map(p => p.innerHTML);

  const html = `<html xmlns:o="urn:schemas-microsoft-com:office:office" xmlns:w="urn:schemas-microsoft-com:office:word" xmlns="http://www.w3.org/TR/REC-html40">
<head><meta charset="utf-8"><title>Folhas</title>
<!--[if gte mso 9]><xml><w:WordDocument><w:View>Print</w:View></w:WordDocument></xml><![endif]-->
<style>
@page Section1 { size: 21cm 29.7cm; margin: 1.5cm; }
div.Section1 { page: Section1; }
body { font-family: Calibri, Arial, sans-serif; font-size: 10pt; }
table { border-collapse: collapse; }
.fimp-quadro { width: 100%; }
.fimp-quadro td { border: 1px solid #000; padding: 2pt 4pt; font-size: 10pt; }
.fimp-titulo { text-align: center; font-weight: bold; font-size: 10pt; margin: 14pt 0 6pt; }
.fimp-tabela { width: 100%; }
.fimp-tabela th, .fimp-tabela td { border: 1px solid #000; padding: 1pt 4pt; font-size: 9pt; text-align: center; }
.fimp-he { margin-top: 16pt; }
.fimp-he-op { margin: 3pt 0 0 40pt; font-weight: bold; }
</style></head>
<body><div class="Section1">
${paginas.join('<p style="page-break-before:always;margin:0;font-size:1pt;line-height:1pt">&nbsp;</p>')}
</div></body></html>`;

  const B = '----=_FolhasRomero';
  const partes = [
    'MIME-Version: 1.0',
    `Content-Type: multipart/related; boundary="${B}"; type="text/html"`,
    '',
    `--${B}`,
    'Content-Type: text/html; charset="utf-8"',
    'Content-Transfer-Encoding: 8bit',
    'Content-Location: file:///C:/folhas.htm',
    '',
    html,
  ];
  if (logoB64) partes.push('', `--${B}`, 'Content-Type: image/png', 'Content-Transfer-Encoding: base64',
    'Content-Location: file:///C:/logo.png', '', logoB64);
  partes.push('', `--${B}--`, '');
  const nome = _nomeArquivoFolhaConf(_fimpFesta).replace(/^Conferencia - /, 'Folhas - ').replace(/\.pdf$/, '.doc');
  /* o Word só abre o MHTML com quebra de linha CRLF em tudo */
  _baixarBlob(new Blob([partes.join('\n').replace(/\r?\n/g, '\r\n')], { type: 'application/msword' }), nome);
}

function _renderFolhasImprimir() {
  const festa = _fimpFesta;
  const el = document.getElementById('fimp-content');
  if (!festa || !el) return;
  const e = v => _escHtml(_maiusc(v));
  /* hortifruti não entra na folha de papel (Juliana, 10-28) */
  const itens = (festa.itens || [])
    .filter(it => !it.origemReposicao && buscarConfigItemPorNome(it.nome)?.conferirCoord !== false
      && !_categoriaNormItem(it).includes('hortifrut'))
    .map(it => {
      const qtd = _qtdInicialConf(it) || Number(it.qtdNecessaria) || 0;
      return {
        item: it,
        nome: nomeBasDisplay(it.nome),
        marca: it.marca || '',
        inicial: _fimpPreencher && qtd ? `${_fmtQtd(qtd)} ${it.unidade || 'un'}` : '',
      };
    });
  const doGrupo = id => itens.filter(l => _grupoFolhaItem(l.item) === id);

  const hora = [festa.hora && _horaFolha(festa.hora), festa.horaFim && _horaFolha(festa.horaFim)].filter(Boolean).join(' ÀS ');
  const cabecalho = `
    <div class="fimp-topo">
      <img class="fimp-logo" src="icons/folha-logo-topo.png" alt="">
      <table class="fimp-quadro">
        <tr><td>CLIENTE: ${e(festa.cliente)}</td><td>DATA: ${e(festa.data ? formatarData(festa.data) : '')}</td></tr>
        <tr><td>EVENTO: ${e(festa.tipoEvento)}</td><td>CONTRATO: ${e(festa.contrato)}</td></tr>
        <tr><td colspan="2">LOCAL: ${e(festa.local)}</td></tr>
        <tr><td colspan="2">HORA INÍCIO: ${e(hora)}</td></tr>
        <tr><td>CONVIDADOS PORTARIA: ${e(festa.convidados)}</td><td>CONVIDADOS FINAL: ${e(festa.convidadosPortaria)}</td></tr>
      </table>
    </div>`;

  /* tabela vazia ganha linhas em branco pra escrever à mão; botões de
     remover/adicionar linha e remover tabela só na tela (no-print) */
  const xLinha = '<button class="fimp-x no-print" contenteditable="false" title="Remover linha" onclick="fimpRemover(this,\'tr\')">&times;</button>';
  const tabela = (titulo, cols, linhas, celulas) => `
    <div class="fimp-bloco">
    <div class="fimp-titulo">${_escHtml(titulo.toUpperCase())}</div>
    <table class="fimp-tabela">
      <tr>${cols.map(c => `<th>${_escHtml(c)}</th>`).join('')}</tr>
      ${(linhas.length ? linhas.map(celulas) : [0, 1, 2].map(() => cols.map(() => '')))
        .map(cs => `<tr>${cs.map((c, k) => `<td>${k === 0 ? xLinha : ''}${_escHtml(_maiusc(c))}</td>`).join('')}</tr>`).join('')}
    </table>
    <div class="fimp-acoes no-print" contenteditable="false">
      <button class="btn-secundario btn-sm" onclick="fimpAdicionarLinha(this)">+ Linha</button>
      <button class="btn-secundario btn-sm" onclick="fimpRemover(this,'.fimp-bloco')">Remover tabela</button>
    </div>
    </div>`;
  const bebidas = l => [l.nome, l.marca, l.inicial, ''];
  const obs = `
    <div class="fimp-obs"><strong>OBSERVAÇÕES:</strong><span class="fimp-linha"></span></div>
    <div class="fimp-obs"><span class="fimp-linha"></span></div>`;

  const consignadas = doGrupo('consignado');
  const doCliente   = doGrupo('cliente');
  const marca = v => festa.horaExtra === v ? '&#9679;' : '&#9675;';
  const valorHE = festa.valorHoraExtra ? ` (VALOR DE CADA HORA EXTRA R$ ${_escHtml(String(festa.valorHoraExtra).replace(/^R\$\s*/, ''))})` : '';

  el.innerHTML = `
    <div class="fimp-pagina" contenteditable="true" spellcheck="false">
      ${cabecalho}
      ${tabela('Bebidas Romero', ['BEBIDAS', 'MARCAS', 'QUANTIDADE INICIAL', 'CONSUMO'], doGrupo('romero'), bebidas)}
      ${tabela('Fechamento interno', ['PRODUTO', 'QUANTIDADE INICIAL', 'CONSUMO', 'RETORNO'], doGrupo('insumos'), l => [l.nome, l.inicial, '', ''])}
      ${obs}
      <div class="fimp-assinaturas"><div><span class="fimp-linha"></span>Assinatura Coordenação</div></div>
    </div>
    <div class="fimp-pagina" contenteditable="true" spellcheck="false">
      ${cabecalho}
      ${doCliente.length ? tabela('Bebidas cliente', ['BEBIDAS', 'MARCAS', 'QUANTIDADE INICIAL', 'CONSUMO'], doCliente, bebidas) : ''}
      ${consignadas.length ? tabela('Bebidas consignadas', ['BEBIDAS', 'MARCAS', 'QUANTIDADE INICIAL', 'CONSUMO'], consignadas, bebidas) : ''}
      ${tabela('Copos e decoração', ['MODELO', 'QUANTIDADE INICIAL', 'QUEBRAS'], doGrupo('copos'), l => [l.nome, l.inicial, ''])}
      <div class="fimp-he">
        <strong>O EVENTO TEVE HORA EXTRA?</strong>
        <div class="fimp-he-op">${marca('nao')} NÃO</div>
        <div class="fimp-he-op">${marca('sim')} SIM${festa.horaExtra === 'sim' && festa.horaExtraHoras ? ` — ${_escHtml(_fmtQtd(Number(festa.horaExtraHoras)).replace('.', ','))} HORA(S)` : ''}</div>
        <div style="margin-top:14px"><strong>HORA EXTRA${valorHE}:</strong><span class="fimp-linha"></span></div>
      </div>
      ${obs}
      <div class="fimp-assinaturas">
        <div><span class="fimp-linha"></span>Assinatura Coordenação</div>
        <div><span class="fimp-linha"></span>Assinatura Cerimonial / Cliente</div>
      </div>
    </div>`;
}

/* Folha de Fechamento (PDF pro grupo, depois do retorno): os mesmos itens
   que o coordenador confere (+ reposição), com quantidade inicial,
   reposição, consumo, quebras e retorno; fotos de consumo e de retorno
   (dos itens e gerais). Cabeçalho igual à Folha de Conferência + convidados
   na portaria e hora extra (Juliana, 10-07). */
let _fechAtual = null;
let _fechPronta = Promise.resolve();
let _fechPdf = null;

function _dadosFolhaFechamento(festa) {
  return (festa.itens || []).map((item, i) => ({ item, i })).filter(({ item }) => _itemNoRetorno(item)).map(({ item, i }) => {
    const un = item.unidade || 'un';
    const copo = _ehCopoItem(item);
    const fator = _fatorEmbalagemItem(item.nome);
    const retorno = item.qtdRetorno !== undefined ? item.qtdRetorno
      : _calcularRetornoNativo(_qtdEnviadaItem(item), Number(item.qtdConsumida) || 0, item.qtdDanificada || 0, fator);
    return {
      i, item,
      nome: nomeBasDisplay(item.nome) + (item.marca ? ` (${item.marca})` : ''),
      inicial:  `${_fmtQtd(item.origemReposicao ? 0 : _qtdInicialConf(item))} ${un}`,
      reposta:  `${_fmtQtd(Number(item.qtdReposta) || 0)} ${un}`,
      consumo:  `${_fmtQtd(copo ? 0 : (Number(item.qtdConsumida) || 0))} ${un}`,
      quebras:  `${_fmtQtd(Number(item.qtdDanificada) || 0)} ${_unidadeQuebraItem(item.nome, un)}`,
      retorno:  _txtQtdRetorno(retorno, un, fator),
    };
  });
}

function _infoFolhaFechamento(festa) {
  const horaExtra = festa.horaExtra === 'sim'
    ? 'Sim' + (festa.horaExtraHoras ? ` — ${_fmtQtd(Number(festa.horaExtraHoras)).replace('.', ',')} hora(s)` : '')
    : festa.horaExtra === 'nao' ? 'Não' : '';
  const base = _infoFolhaConferencia(festa).filter(([k]) => k !== 'Conferida em' && k !== 'Convidados');
  return [...base,
    ['Convidados', festa.convidadosPortaria != null ? String(festa.convidadosPortaria) : ''],
    ['Hora extra', horaExtra],
    ['Retorno em', festa.retornoFim ? formatarDataHora(festa.retornoFim) : ''],
  ].filter(([, v]) => v !== undefined && v !== null && String(v).trim() !== '');
}

/* Fotos do fechamento: por item (Inicial da conferência, Consumo/Quebras,
   Retorno — mostradas embaixo do item, pra comparar com as quantidades
   sem ir e voltar; Juliana, 10-07) e as gerais (conferência, consumo,
   retorno) no fim. Inclui as que ainda estão na fila do aparelho. */
async function _fotosDoFechamento(festa) {
  const porItem = {};
  const gerais = [];
  const add = (i, foto) => { (porItem[i] = porItem[i] || []).push(foto); };
  const rotuloRet = (it, t) => t === 'consumo' ? (_ehCopoItem(it) ? 'Quebras' : 'Consumo') : 'Retorno';
  (festa.itens || []).forEach((it, i) => {
    if (!_itemNoRetorno(it)) return;
    const ini = _fotoItemConf(festa, it, i);
    if (ini && ini !== 'pendente') add(i, { ordem: 0, legenda: 'Inicial', url: ini });
    ['consumo', 'retorno'].forEach((t, n) => {
      const u = festa.fotosItensRet?.[_chaveFotoRet(it, i, t)];
      if (u && u !== 'pendente') add(i, { ordem: n + 1, legenda: rotuloRet(it, t), url: u });
    });
  });
  (festa.fotosConferencia || []).forEach(u => gerais.push({ legenda: 'Conferência (geral)', url: u }));
  (festa.fotosConsumo || []).forEach(u => gerais.push({ legenda: 'Consumo (geral)', url: u }));
  (festa.fotosRetorno || []).forEach(u => gerais.push({ legenda: 'Retorno (geral)', url: u }));
  try {
    (await listarFilaFotos()).filter(f => f.festaId === festa.id).forEach(f => {
      const blob = new Blob([f.dados], { type: f.tipoArquivo });
      if (f.destino?.tipo === 'item') {
        const [chaveItem, t] = String(f.destino.chave).split('__');
        const i = (festa.itens || []).findIndex((x, k) => _chaveFotoItem(x, k) === chaveItem);
        if (i < 0 || !_itemNoRetorno(festa.itens[i])) return;
        if (f.destino.campo === 'fotosItensRet') add(i, { ordem: t === 'consumo' ? 1 : 2, legenda: rotuloRet(festa.itens[i], t), blob });
        else add(i, { ordem: 0, legenda: 'Inicial', blob });
      } else if (f.pasta === 'conferencia' || f.pasta === 'consumo' || f.pasta === 'retorno') {
        gerais.push({ legenda: { conferencia: 'Conferência', consumo: 'Consumo', retorno: 'Retorno' }[f.pasta] + ' (geral)', blob });
      }
    });
  } catch (_) {}
  Object.values(porItem).forEach(l => l.sort((a, b) => a.ordem - b.ordem));
  return { porItem, gerais };
}

function abrirRelatorioRetorno(festa, voltarParaDetalhe) {
  pararListeners();
  festa = _festaConfMesclada(festa);   /* Inicial = contagem da conferência */
  _fechAtual = festa;
  if (voltarParaDetalhe) {
    festaAtual = festa;
    historico.push('tela-relatorio-retorno');
  } else {
    historico = [telaListaAtual()];
  }
  mostrarTela('tela-relatorio-retorno', 'Folha de Fechamento');
  document.getElementById('relret-content').innerHTML = '<div class="estado-vazio"><p>Montando a folha...</p></div>';
  _fechPronta = _garantirItemConfigs().then(() => {
    if (_fechAtual === festa) _renderFolhaFechamento(festa);
    return _completarFestaComGestao(festa);
  }).then(comp => {
    if (_fechAtual !== festa) return;
    _fechAtual = comp;
    _renderFolhaFechamento(comp);
  });
  _fechPdf = _fechPronta.then(() => _gerarPdfFolhaFechamento(_fechAtual));
  _fechImgs = _fechPdf.then(b => _pdfParaImagens(b, _nomeArquivoFolhaFech(_fechAtual).replace(/.pdf$/, '')));
  _fechImgs.catch(e => console.error('Imagens do fechamento:', e));
  _fechPdf.catch(e => console.error('PDF do fechamento:', e));
}

/* Fotos do item em 3 posições, cada uma embaixo da sua coluna:
   Inicial (sob Inicial+Reposição), Consumo/Quebras (sob Consumo+Quebras)
   e Retorno (sob Retorno) — Juliana, 10-07: a foto acompanha o número. */
const _slotsFotosFech = fotos => ({
  inicial: (fotos || []).find(f => f.ordem === 0) || null,
  consumo: (fotos || []).find(f => f.ordem === 1) || null,
  retorno: (fotos || []).find(f => f.ordem === 2) || null,
});

/* Cada item é um bloco: nome como título, o subtítulo das colunas
   repetido (Inicial | Reposição | Consumo | Quebras | Retorno), as
   quantidades e, embaixo, as fotos de cada coluna — Juliana, 10-07: com o
   nome numa coluna ficava tudo embolado no celular. */
const _COLS_FECH = ['Inicial', 'Reposição', 'Consumo', 'Quebras', 'Retorno'];

/* Quem conferiu o item e quando — vai embaixo de cada foto nas folhas
   (Juliana, 10-12: com mais de um coordenador, saber quem fez o quê).
   ordem 0 = foto Inicial (conferência de chegada); 1/2 = consumo/retorno. */
function _quemFotoFech(item, ordem) {
  if (!item) return [];
  const por = ordem === 0 ? item.conferidoPor : item.retornoConferidoPor;
  const em  = ordem === 0 ? item.conferidoEm  : item.retornoConferidoEm;
  return [por, em ? formatarDataHora(em) : ''].filter(Boolean);
}
const _htmlQuemFoto = (item, ordem) => {
  const q = _quemFotoFech(item, ordem);
  return q.length ? `<div style="font-size:10px;color:var(--cinza-600);line-height:1.3;margin-top:2px">${q.map(_escHtml).join('<br>')}</div>` : '';
};

function _renderFolhaFechamento(festa, chegada = false) {
  const linhas = chegada ? _dadosFolhaChegada(festa) : _dadosFolhaFechamento(festa);
  const P = chegada ? 'folhaconf' : 'relret';   /* ids da tela de cada folha */
  const obsFolha = chegada ? festa.obsConferencia : festa.obsRetorno;
  const cel = (c, extra = '') => `<td style="padding:4px 4px;font-size:12px;vertical-align:top;text-align:center;${extra}">${c}</td>`;
  document.getElementById(P + '-content').innerHTML = `
    <div class="card-festa-info" style="margin-bottom:16px">
      <h2>${_escHtml(festa.cliente || festa.nome)}</h2>
      <div class="card-festa-meta">${_escHtml(festa.nome)} · ${chegada ? "Folha de Conferência (chegada)" : "Folha de Fechamento"}</div>
    </div>
    <div class="folha-header">
      ${(chegada ? _infoFolhaConferencia : _infoFolhaFechamento)(festa).map(([k, v]) => `<div class="folha-header-linha"><strong>${k}:</strong> ${_escHtml(String(v))}</div>`).join('')}
    </div>
    ${_secoesFolha(linhas).map(sec => `
    <h2 style="font-size:16px;margin:18px 0 8px;color:#2B3B2A">${_FOLHAS_TITULO[sec.folha]}</h2>
    ${sec.grupos.map(g => `
    <div class="folha-secao">
      <h3 class="folha-secao-titulo">${_escHtml(g.titulo)} (${g.linhas.length})</h3>
      ${g.linhas.map(l => `
        <div style="border:1px solid #E5E7EB;border-radius:8px;margin-bottom:12px;overflow:hidden">
          <div style="background:#2B3B2A;color:#fff;font-weight:700;font-size:14px;padding:8px 10px">${_escHtml(l.nome)}</div>
          <table style="border-collapse:collapse;width:100%;table-layout:fixed">
            <colgroup><col style="width:20%"><col style="width:20%"><col style="width:20%"><col style="width:20%"><col style="width:20%"></colgroup>
            <tr style="background:#F3F4F6">${_COLS_FECH.map(c => cel(c, 'font-size:11px;font-weight:700;color:var(--cinza-600)')).join('')}</tr>
            <tr>${[l.inicial, l.reposta, l.consumo, l.quebras].map((v, c) => cel(`${_escHtml(v)}<div id="${P}-slot-${l.i}-${c}"></div>`)).join('')}${cel(`<strong>${_escHtml(l.retorno)}</strong><div id="${P}-slot-${l.i}-4"></div>`)}</tr>
          </table>
        </div>`).join('')}
    </div>`).join('')}
    ${sec.folha === 'cliente' && !chegada ? `
    <div class="folha-secao">
      <h3 class="folha-secao-titulo">Hora extra</h3>
      <div class="folha-texto">${_escHtml(_txtHoraExtraFolha(festa))}</div>
    </div>` : ''}`).join('')}
    <div class="folha-secao">
      <h3 class="folha-secao-titulo">Observações</h3>
      <div class="folha-texto">${obsFolha ? _escHtml(obsFolha).replace(/\n/g, '<br>') : '—'}</div>
    </div>
    <div class="folha-secao" id="${P}-fotos"></div>`;

  const thumb = f => `<img src="${f.blob ? URL.createObjectURL(f.blob) : _urlMini(f.url)}" title="${_escHtml(f.legenda)}"
      style="width:100%;aspect-ratio:3/4;object-fit:cover;border-radius:4px;cursor:pointer;display:block;margin-top:4px"
      onclick="window.open('${f.blob ? '' : f.url}' || this.src,'_blank')">`;
  (chegada ? _fotosChegadaFech(festa) : _fotosDoFechamento(festa)).then(({ porItem, gerais }) => {
    if ((chegada ? _folhaConfAtual : _fechAtual)?.id !== festa.id) return;
    Object.entries(porItem).forEach(([i, fotos]) => {
      const slots = _slotsFotosFech(fotos);
      const colConsumo = _ehCopoItem(festa.itens[i]) ? 3 : 2;
      [[0, slots.inicial], [colConsumo, slots.consumo], [4, slots.retorno]].forEach(([col, f]) => {
        const el = document.getElementById(`${P}-slot-${i}-${col}`);
        if (el && f) el.innerHTML = thumb(f) + _htmlQuemFoto(festa.itens[i], col === 0 ? 0 : col === 4 ? 2 : 1);
      });
    });
    const el = document.getElementById(P + '-fotos');
    if (el) el.innerHTML = gerais.length ? `
      <h3 class="folha-secao-titulo">Fotos gerais (${gerais.length})</h3>
      <div style="display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:6px">${gerais.map(thumb).join('')}</div>` : '';
  });
}

async function _gerarPdfFolhaFechamento(festa, chegada = false) {
  const { porItem, gerais } = await (chegada ? _fotosChegadaFech(festa) : _fotosDoFechamento(festa));
  const obsFolha = chegada ? festa.obsConferencia : festa.obsRetorno;
  const preparar = (f, prop) => _prepararImagemPdf(f, prop).then(img => ({ ...img, legenda: f.legenda }))
    .catch(e => { console.warn('Foto fora do PDF:', f.legenda, e); return { erro: true, legenda: f.legenda }; });
  const slotsImg = {};
  await Promise.all(Object.entries(porItem).map(async ([i, fotos]) => {
    const sl = _slotsFotosFech(fotos);
    slotsImg[i] = {
      inicial: sl.inicial ? await preparar(sl.inicial, 3 / 4) : null,
      consumo: sl.consumo ? await preparar(sl.consumo, 3 / 4) : null,
      retorno: sl.retorno ? await preparar(sl.retorno, 3 / 4) : null,
    };
  }));
  const imgsGerais = await Promise.all(gerais.map(f => preparar(f)));

  const { jsPDF } = window.jspdf;
  const doc = new jsPDF({ unit: 'mm', format: 'a4' });
  const linhas = chegada ? _dadosFolhaChegada(festa) : _dadosFolhaFechamento(festa);
  const M = 14, LARG = 210 - 2 * M;
  const COL = LARG / 5;                    /* Inicial, Reposição, Consumo, Quebras, Retorno */
  const FOTO_W = COL - 5, FOTO_H = FOTO_W * 4 / 3, TXT = 7;
  let y = await _pdfCabecalhoTimbrado(doc, festa, chegada ? 'conferencia' : 'fechamento',
    chegada ? 'FOLHA DE CONFERÊNCIA — CHEGADA' : 'FOLHA DE FECHAMENTO');

  /* Foto dentro do campo da coluna, logo abaixo do número (Juliana, 10-07):
     todas no mesmo tamanho (recortadas em 3:4) */
  const desenharFoto = (img, xCol, yTopo, quem) => {
    const x = xCol + (COL - FOTO_W) / 2;
    /* quem conferiu e quando, embaixo da foto (Juliana, 10-12) */
    if (quem && quem.length) {
      doc.setFont('helvetica', 'normal'); doc.setFontSize(6.5); doc.setTextColor(90);
      quem.forEach((t, k) => doc.text(doc.splitTextToSize(t, COL - 2)[0], xCol + COL / 2, yTopo + FOTO_H + 3 + k * 2.8, { align: 'center' }));
      doc.setTextColor(0);
    }
    if (img.erro) {
      doc.setDrawColor(200); doc.rect(x, yTopo, FOTO_W, FOTO_H);
      doc.setFont('helvetica', 'normal'); doc.setFontSize(7); doc.setTextColor(150);
      doc.text('foto não carregou', x + FOTO_W / 2, yTopo + FOTO_H / 2, { align: 'center' });
      doc.setTextColor(0);
    } else {
      doc.addImage(img.data, 'JPEG', x, yTopo, FOTO_W, FOTO_H);
    }
  };

  /* Título de folha/grupo: não fica sozinho no pé da página */
  const titulo = (txt, tam, espaco) => {
    if (y + espaco + 30 > PDF_RODAPE_LIVRE) { doc.addPage(); y = 16; }
    doc.setFont('helvetica', 'bold'); doc.setFontSize(tam); doc.setTextColor(43, 59, 42);
    doc.text(txt, M, y + tam * 0.35); doc.setTextColor(0);
    y += espaco;
  };

  /* Folha do Coordenador (Bebidas Romero + Fechamento interno) e, em página
     nova, Folha do Cliente (Bebidas cliente/consignadas + Copos + hora
     extra) — Juliana, 10-28 */
  const secoes = _secoesFolha(linhas);
  secoes.forEach((sec, k) => {
    if (k > 0) { doc.addPage(); y = 16; }
    titulo(_FOLHAS_TITULO[sec.folha].toUpperCase(), 12, 8);
    sec.grupos.forEach(g => {
      titulo(`${g.titulo} (${g.linhas.length})`, 10, 6);
      g.linhas.forEach(desenharItem);
    });
    if (sec.folha === 'cliente' && !chegada) {
      titulo('Hora extra', 10, 6);
      doc.setFont('helvetica', 'normal'); doc.setFontSize(9.5);
      doc.text(_txtHoraExtraFolha(festa), M, y); y += 8;
    }
  });

  /* Um bloco por item (título + subtítulo + quantidades com as fotos),
     sempre inteiro na mesma página */
  function desenharItem(l) {
    const s = slotsImg[l.i];
    const temFoto = !!(s && (s.inicial || s.consumo || s.retorno));
    /* texto que quebra em 2 linhas (ex.: "147 un (= 9 cx e 12 un)") empurra a foto pra baixo */
    doc.setFont('helvetica', 'bold'); doc.setFontSize(9);
    const linhasTxt = Math.max(...[l.inicial, l.reposta, l.consumo, l.quebras, l.retorno].map(v => doc.splitTextToSize(String(v), COL - 3.2).length));
    const altTxt = TXT + (linhasTxt - 1) * 3.9;
    const altValores = altTxt + (temFoto ? FOTO_H + 4 + 6 : 0);
    if (y + 8 + 6 + altValores + 4 > PDF_RODAPE_LIVRE) { doc.addPage(); y = 16; }
    const colConsumo = _ehCopoItem(l.item) ? 3 : 2;   /* copo: foto das quebras no campo Quebras */
    const fotoDaColuna = { 0: s?.inicial, [colConsumo]: s?.consumo, 4: s?.retorno };

    doc.autoTable({
      startY: y, margin: { left: M, right: M }, tableWidth: LARG,
      body: [
        [{ content: l.nome, colSpan: 5, styles: { fillColor: [43, 59, 42], textColor: 255, fontStyle: 'bold', fontSize: 10, halign: 'left' } }],
        _COLS_FECH.map(c => ({ content: c, styles: { fillColor: [235, 237, 233], fontStyle: 'bold', fontSize: 7.5, textColor: 80 } })),
        [l.inicial, l.reposta, l.consumo, l.quebras, { content: l.retorno, styles: { fontStyle: 'bold' } }]
          .map(c => ({ ...(typeof c === 'object' ? c : { content: c }), styles: { ...((c && c.styles) || {}), minCellHeight: altValores, valign: 'top' }, _valores: true })),
      ],
      styles: { fontSize: 9, cellPadding: 1.6, halign: 'center', lineColor: [229, 231, 235], lineWidth: 0.1 },
      columnStyles: { 0: { cellWidth: COL }, 1: { cellWidth: COL }, 2: { cellWidth: COL }, 3: { cellWidth: COL }, 4: { cellWidth: COL } },
      pageBreak: 'avoid', rowPageBreak: 'avoid',
      /* depois da última célula da linha — senão o fundo da vizinha cobre a foto */
      didDrawCell: h => {
        if (h.section !== 'body' || h.column.index !== 4 || !(h.cell.raw && h.cell.raw._valores) || !temFoto) return;
        Object.entries(fotoDaColuna).forEach(([col, img]) => {
          if (img) desenharFoto(img, h.row.cells[col].x, h.cell.y + altTxt, _quemFotoFech(l.item, +col === 0 ? 0 : +col === 4 ? 2 : 1));
        });
      },
    });
    y = doc.lastAutoTable.finalY + 6;
  }
  y += 4;

  if (obsFolha) {
    if (y > 260) { doc.addPage(); y = 16; }
    doc.setFont('helvetica', 'bold'); doc.setFontSize(11); doc.text('Observações', M, y); y += 5;
    doc.setFont('helvetica', 'normal'); doc.setFontSize(9.5);
    const obs = doc.splitTextToSize(String(obsFolha), LARG);
    doc.text(obs, M, y); y += obs.length * 4.5 + 4;
  }

  y = _pdfGradeFotos(doc, imgsGerais, y, M, LARG, 'Fotos gerais');

  await _pdfRodapeTimbrado(doc, festa);
  return doc.output('blob');
}

/* Folha de Conferência (chegada) no mesmo desenho da de Fechamento: só a
   Inicial (e a foto dela) preenchida, as outras colunas em branco */
function _dadosFolhaChegada(festa) {
  return _dadosFolhaConferencia(festa).map(l => {
    const item = festa.itens[l.i];
    return {
      i: l.i, item,
      nome: l.nome + (item.marca ? ` (${item.marca})` : ''),
      /* sem contagem na conferência: não mostra o separado (contagem cega) */
      inicial: item.naoConferido ? 'não conferido' : `${_fmtQtd(l.qtd)} ${l.un}`,
      reposta: '', consumo: '', quebras: '', retorno: '',
    };
  });
}

async function _fotosChegadaFech(festa) {
  const { porItem, gerais } = await _fotosDaConferencia(festa);
  const out = {};
  Object.entries(porItem).forEach(([i, f]) => { out[i] = [{ ...f, ordem: 0, legenda: 'Inicial' }]; });
  return { porItem: out, gerais };
}

function _nomeArquivoFolhaFech(festa) {
  return _nomeArquivoFolhaConf(festa).replace(/^Conferencia - /, 'Fechamento - ');
}

async function compartilharFolhaFechamento(opts = {}) {
  if (!_fechAtual || !_fechPdf) return;
  await _fechPronta.catch(() => {});
  return _compartilharPdf(_fechPdf, _nomeArquivoFolhaFech(_fechAtual), opts);
}

/* ── GALPÃO ── */
/* Folhas da festa direto da Conferência do Galpão — festa em galpão abre
   aqui, não no Detalhe, e o coordenador pode não ter mandado no grupo. */
function abrirFolhasDoGalpao(qual) {
  if (!festaAtual) return;
  if (historico[historico.length - 1] !== 'tela-galpao') historico.push('tela-galpao');
  if (qual === 'conferencia') abrirFolhaConferencia(festaAtual, true);
  else abrirRelatorioRetorno(festaAtual, true);
}

function abrirGalpao(id) {
  pararListeners();
  fotosCache.galpao = [];
  document.getElementById('preview-gal').innerHTML = '';
  document.getElementById('gal-obs').value = '';

  historico = [telaListaAtual()];
  mostrarTela('tela-galpao', 'Conferência do Galpão');

  unsubFesta = escutarFesta(id, festa => {
    festaAtual = festa;
    renderizarGalpao(festa);
  });
}

function renderizarGalpao(festa) {
  document.getElementById('gal-info').innerHTML = htmlInfoFesta(festa) + htmlLinkConferenciaBtn(festa);

  document.getElementById('gal-itens').innerHTML = (festa.itens || []).map((item, i) => {
    const badgeForn = htmlBadgeForn(item);
    return `
    <div class="item-row">
      <div class="item-topo">
        <div>
          <div class="item-nome">${_escHtml(nomeBasDisplay(item.nome))}</div>
          ${badgeForn || ''}
          <div class="item-sub">
            Retornou: <strong>${_fmtQtd(item.qtdRetorno || 0)}</strong> ${_escHtml(item.unidade || 'un')}
            ${item.qtdDanificada ? ` — Danificado: <strong>${_fmtQtd(item.qtdDanificada)} ${_escHtml(_unidadeQuebraItem(item.nome, item.unidade))}</strong>` : ''}
          </div>
        </div>
      </div>
      <div class="item-entrada">
        <label>Conferido no Galpão:</label>
        <input type="number" class="qty-input" id="gal-qty-${i}"
          value="${item.qtdGalpao !== undefined ? item.qtdGalpao : (item.qtdRetorno || '')}"
          min="0" placeholder="0"
          oninput="checarGal(${i}, ${item.qtdRetorno || 0})" />
        <span class="item-unidade">${_escHtml(item.unidade || 'un')}</span>
      </div>
      <div id="gal-msg-${i}"></div>
    </div>
  `;
  }).join('');
}

function checarGal(i, retorno) {
  const val = parseFloat(document.getElementById(`gal-qty-${i}`).value) || 0;
  const el  = document.getElementById(`gal-msg-${i}`);
  if (val === retorno) {
    el.innerHTML = `<span class="msg-item msg-ok">Confere</span>`;
  } else {
    el.innerHTML = `<span class="msg-item msg-erro">Divergencia: retornou ${retorno}, conferido ${val}</span>`;
  }
  atualizarBoxDivGal();
}

function atualizarBoxDivGal() {
  const itens = festaAtual?.itens || [];
  const divs  = itens.map((item, i) => {
    const val = parseFloat(document.getElementById(`gal-qty-${i}`)?.value) || 0;
    const ret = item.qtdRetorno || 0;
    return val !== ret ? { item: item.nome, retorno: ret, galpao: val } : null;
  }).filter(Boolean);

  const box   = document.getElementById('gal-div-box');
  const lista = document.getElementById('gal-div-lista');

  if (divs.length) {
    box.classList.remove('hidden');
    lista.innerHTML = divs.map(d =>
      `<div class="div-linha">${_escHtml(d.item)}: retornou ${d.retorno}, galpao ${d.galpao}</div>`
    ).join('');
  } else {
    box.classList.add('hidden');
  }
}

async function concluirGalpao() {
  if (!festaAtual) return;
  const btn = document.getElementById('btn-gal-concluir');
  btn.disabled    = true;
  btn.textContent = 'Finalizando...';

  try {
    const itens = (festaAtual.itens || []).map((item, i) => ({
      ...item,
      qtdGalpao: parseFloat(document.getElementById(`gal-qty-${i}`)?.value) || 0,
    }));

    const divergenciasGalpao = itens
      .filter(it => it.qtdGalpao !== (it.qtdRetorno || 0))
      .map(it => ({ item: it.nome, retorno: it.qtdRetorno || 0, galpao: it.qtdGalpao }));

    const fotos = await _fotosEtapa(fotosCache.galpao, 'galpao', 'fotosGalpao');

    await concluirEtapa(festaAtual.id, 'galpao', {
      itens,
      divergenciasGalpao,
      obsGalpao:   document.getElementById('gal-obs').value,
      ...fotos.patch,
    });
    if (fotos.naFila) toast(`${fotos.naFila} foto(s) ficaram guardadas no aparelho e sobem quando tiver internet.`, 'aviso');

    toast('Festa concluida e arquivada.', 'sucesso');
    setTimeout(() => irParaPrincipal(), 1800);

  } catch (e) {
    console.error(e);
    toast('Erro ao salvar. Tente novamente.', 'erro');
    btn.disabled    = false;
    btn.textContent = 'Concluir e Arquivar Festa';
  }
}

/* ══════════════════════════════════════════════════
   CEO — CRIAR FESTA
══════════════════════════════════════════════════ */

async function abrirCriarFesta() {
  document.getElementById('cf-nome').value      = '';
  document.getElementById('cf-cliente').value   = '';
  document.getElementById('cf-data').value      = '';
  document.getElementById('cf-hora').value      = '';
  document.getElementById('cf-local').value     = '';
  document.getElementById('cf-obs').value       = '';
  document.getElementById('itens-criar-lista').innerHTML = '';

  // Preencher select de colaboradores
  const select = document.getElementById('cf-colaborador');
  select.innerHTML = '<option value="">— Selecionar —</option>';
  try {
    const usuarios = await listarUsuarios();
    const colab    = usuarios.filter(u => u.role === 'colaborador' || u.role === 'coordenador');
    colab.forEach(u => {
      const opt = document.createElement('option');
      opt.value       = u.nome;
      opt.textContent = `${u.nome} (${ROLE_LABELS[u.role] || u.role})`;
      select.appendChild(opt);
    });
  } catch (e) { console.warn('Erro ao carregar colaboradores'); }

  // Itens padrão
  [
    { nome: 'Copos Long Drink',   qtd: 100, un: 'un' },
    { nome: 'Tacas de Vinho',     qtd:  50, un: 'un' },
    { nome: 'Tacas de Champagne', qtd:  30, un: 'un' },
    { nome: 'Gelo',               qtd:  50, un: 'kg' },
    { nome: 'Guardanapos',        qtd: 200, un: 'un' },
  ].forEach(p => addItemCriar(p));

  historico = ['tela-inicial', 'tela-ceo', 'tela-lista-festas'];
  mostrarTela('tela-criar', 'Nova Festa');
}

function addItemCriar(preset = null) {
  const row = document.createElement('div');
  row.className = 'item-criar-row';
  row.innerHTML = `
    <input type="text"   placeholder="Nome do item"  value="${preset?.nome || ''}" />
    <input type="number" placeholder="0"              value="${preset?.qtd  || ''}" />
    <input type="text"   placeholder="un"             value="${preset?.un   || 'un'}" />
    <button class="btn-del-item" onclick="this.closest('.item-criar-row').remove()">x</button>
  `;
  document.getElementById('itens-criar-lista').appendChild(row);
}

/* Auto-criar configs de item para itens com categoria vinda do PDF (silencioso,
   sem bloquear) — usado tanto na criação da festa quanto ao importar um PDF
   numa festa já existente. Usa o nome sem sufixo de fornecimento (ex:
   "CONSIGNADO") para não poluir o cadastro. */
function _autoCriarConfigsDeItensPDF(itens) {
  itens.filter(it => it.categoria).forEach(it => {
    const nomeLimpo = nomeBasDisplay(it.nome);
    const key = normalizarNomeItem(nomeLimpo);
    if (!itemConfigsCache[key] && !itemConfigsCache[nomeBaseKey(key)]) {
      const dados = {
        nome:            nomeLimpo,
        nomeKey:         key,
        grupo:           it.categoria,
        ordemSeparacao:  999,
        prioridade:      '',
        eProducao:       false,
        exibirSeparacao: true,
        exigeFoto:       false,
        refrigerado:     false,
        diasAntesEvento: 1,
        origemAuto:      true,   /* criado pelo import de PDF, não pela CEO — some junto com a festa se ninguém mais usar */
      };
      salvarItemConfigDB(dados)
        .then(newId => { if (newId) dados.id = newId; itemConfigsCache[key] = dados; })
        .catch(() => {});
    }
  });
}

async function submitCriarFesta() {
  const nome    = document.getElementById('cf-nome').value.trim();
  const cliente = document.getElementById('cf-cliente').value.trim();
  const dataStr = document.getElementById('cf-data').value;

  if (!nome || !cliente || !dataStr) return toast('Preencha nome, cliente e data.', 'erro');

  const rows  = document.querySelectorAll('#itens-criar-lista .item-criar-row');
  const itens = [];
  rows.forEach((row, idx) => {
    const inputs = row.querySelectorAll('input');
    const nomeItem = inputs[0]?.value.trim();
    if (nomeItem) {
      const item = {
        id:            `item-${idx}`,
        nome:          nomeItem,
        qtdNecessaria: parseFloat(inputs[1]?.value) || 0,
        unidade:       inputs[2]?.value.trim() || 'un',
        qtdSeparada:   0,
        qtdConferida:  0,
        qtdRetorno:    0,
        qtdGalpao:     0,
        qtdDanificada: 0,
      };
      /* Preservar categoria e fornecimento detectados no import de PDF */
      if (row.dataset.categoria)    item.categoria    = row.dataset.categoria;
      if (row.dataset.fornecimento) item.fornecimento = row.dataset.fornecimento;
      itens.push(item);
    }
  });

  if (!itens.length) return toast('Adicione pelo menos um item.', 'erro');

  try {
    const convidadosVal = parseFloat(document.getElementById('cf-convidados').value);

    await salvarFesta({
      nome,
      cliente,
      data:        new Date(dataStr + 'T12:00:00'),
      hora:        document.getElementById('cf-hora').value,
      local:       document.getElementById('cf-local').value.trim(),
      contrato:    document.getElementById('cf-contrato').value.trim(),
      colaborador: document.getElementById('cf-colaborador').value,
      obs:         document.getElementById('cf-obs').value.trim(),
      tipoEvento:  document.getElementById('cf-tipo-evento').value.trim(),
      convidados:  isNaN(convidadosVal) ? null : convidadosVal,
      itens,
      criadoPor:   usuarioAtual.nome,
    });

    toast(`Festa "${nome}" criada com sucesso.`, 'sucesso');

    _autoCriarConfigsDeItensPDF(itens);

    setTimeout(() => irParaPrincipal(), 1200);

  } catch (e) {
    console.error(e);
    toast('Erro ao criar festa. Verifique a conexão.', 'erro');
  }
}

/* ══════════════════════════════════════════════════
   FOLHAS DA GESTÃO — import ao vivo (sem PDF)
   Lê dados/separacoes do controle-gestao-main (mesmo canal read-only da aba
   Equipe/Estoque/Preços) e cria/atualiza a festa aqui a partir do dado
   estruturado — nome completo, fornecimento e categoria vêm certos, sem o
   parsing frágil do PDF.
══════════════════════════════════════════════════ */
let _folhasGestaoCache   = [];
let _insumosGestaoIndex  = null;   /* nomeBaseKey -> insumo do controle-gestao-main */

async function _garantirInsumosGestaoIndex() {
  if (_insumosGestaoIndex) return _insumosGestaoIndex;
  const lista = await buscarInsumosGestao();
  const idx = {};
  (lista || []).forEach(ins => {
    [ins.nome, ...((ins.aliases) || [])].forEach(n => {
      const ch = nomeBaseKey(normalizarNomeItem(n || ''));
      if (ch && !(ch in idx)) idx[ch] = ins;
    });
  });
  _insumosGestaoIndex = idx;
  return idx;
}

function _insumoGestaoPorNome(nome) {
  if (!_insumosGestaoIndex) return null;
  return _insumosGestaoIndex[nomeBaseKey(normalizarNomeItem(nome || ''))] || null;
}

/* Converte um registro de separação da Gestão (sep.itens {cat:{nome:qtd}} +
   sep.fornecedores {cat:{nome:forn}}) na lista de itens de festa daqui. */
function _sepGestaoParaItens(sep) {
  const itens = [];
  const catObj = sep.itens || {};
  Object.keys(catObj).forEach(cat => {
    const nomesObj = catObj[cat] || {};
    Object.keys(nomesObj).forEach(nome => {
      const qtd = Number(nomesObj[nome]) || 0;
      const fornRaw = String(((sep.fornecedores || {})[cat] || {})[nome] || '').toLowerCase();
      const fornecimento = SUFIXOS_FORNECIMENTO.includes(fornRaw) ? fornRaw : '';
      /* Bebida da Cliente vem zerada (não vamos levar), mas precisa aparecer
         na separação — só ela passa com qtd 0 (11-26). */
      if (qtd <= 0 && fornecimento !== 'cliente') return;

      const key     = normalizarNomeItem(nome);
      const cfgLocal = itemConfigsCache[key] || itemConfigsCache[nomeBaseKey(key)];
      const insG     = _insumoGestaoPorNome(nome);

      /* A Folha de Separação da Gestão guarda TODA quantidade em unidade solta
         (un) — inclusive copo, que na tela dela é digitado em caixas mas é
         gravado convertido. Aqui, item controlado em CAIXAS
         (cfgLocal.unidadesPorEmbalagem) precisa voltar pra nº de caixas: senão
         o resto do sistema lê a qtd em un como se fosse nº de caixas e
         multiplica de novo pelo fator (ex: 72 un de COPO BAIXO ELYSIA virava
         "72 cx = 936 un"). Sem fator cadastrado, a qtd em un fica como está. */
      const fatorCx  = (cfgLocal && Number(cfgLocal.unidadesPorEmbalagem)) || 0;
      let   qtdFinal = qtd;
      if (fatorCx > 1) {
        const cx = qtd / fatorCx;
        qtdFinal = Number.isInteger(cx) ? cx : Math.round(cx * 100) / 100;
      }

      itens.push({
        id:            `item-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
        nome:          (nome || '').trim(),
        categoria:     (cfgLocal && cfgLocal.grupo) || (insG && insG.categoria) || cat || '',
        fornecimento,
        qtdNecessaria: qtdFinal,
        unidade:       (cfgLocal && cfgLocal.unidade) ||
                       (insG && insG.unidadeCompra && String(insG.unidadeCompra).toLowerCase()) || 'un',
        qtdSeparada:   0, qtdConferida: 0, qtdRetorno: 0, qtdGalpao: 0, qtdDanificada: 0,
      });
    });
  });
  return itens;
}

async function abrirFolhasGestao() {
  historico.push('tela-folhas-gestao');
  mostrarTela('tela-folhas-gestao', 'Folhas da Gestão');

  const lista  = document.getElementById('folhas-gestao-lista');
  const status = document.getElementById('folhas-gestao-status');
  if (status) status.classList.add('hidden');
  if (lista)  lista.innerHTML = '<div class="estado-vazio"><p>Carregando folhas da Gestão…</p></div>';

  try {
    if (!Object.keys(itemConfigsCache).length) {
      try { (await listarItemConfigs()).forEach(c => { itemConfigsCache[c.nomeKey] = c; }); } catch (_) {}
    }
    const seps = await buscarSeparacoesGestao();
    await _garantirInsumosGestaoIndex();

    if (seps === null) {
      if (lista)  lista.innerHTML = '';
      if (status) { status.textContent = 'Não foi possível ler as folhas do sistema de gestão agora. Tente de novo em instantes.'; status.classList.remove('hidden'); }
      return;
    }
    _folhasGestaoCache = seps.slice().sort((a, b) => String(b.data || '').localeCompare(String(a.data || '')));
    await _renderFolhasGestao();
  } catch (e) {
    console.error('Folhas da Gestão:', e);
    if (lista)  lista.innerHTML = '';
    if (status) { status.textContent = 'Erro ao carregar. Tente de novo.'; status.classList.remove('hidden'); }
  }
}

async function _renderFolhasGestao() {
  const lista = document.getElementById('folhas-gestao-lista');
  if (!lista) return;

  let festas = [];
  try { festas = await buscarTodasFestas(); } catch (_) {}
  const festasPorChave = new Map();
  festas.forEach(f => festasPorChave.set(_chaveMatchEvento(f.nome, f.data), f));

  if (!_folhasGestaoCache.length) {
    lista.innerHTML = '<div class="estado-vazio"><p>Nenhuma folha de separação encontrada no sistema de gestão.</p></div>';
    return;
  }

  lista.innerHTML = _folhasGestaoCache.map((sep, i) => {
    const nItens = _sepGestaoParaItens(sep).length;
    const festa  = festasPorChave.get(_chaveMatchEvento(sep.evento || sep.cliente, sep.data));
    let badge, acao;
    if (festa) {
      const nFalta = _diffFolhaGestaoFesta(festa, sep).faltando.length;
      badge = `<span class="badge-ordem">Festa aqui: ${_escHtml(STATUS_LABELS[festa.status] || festa.status)}</span>` +
              (nFalta ? ` <span class="badge-ordem" style="background:var(--amarelo);color:#fff">${nFalta} item(ns) faltando na festa</span>` : '');
      acao  = `<button class="btn-secundario btn-sm" id="fg-btn-${i}" onclick="importarFolhaGestao(${i})">Atualizar itens</button>`;
    } else {
      badge = `<span class="badge-ordem">Nova</span>`;
      acao  = `<button class="btn-primario btn-sm" id="fg-btn-${i}" onclick="importarFolhaGestao(${i})">Importar</button>`;
    }
    return `
      <div class="card-festa" style="display:flex;gap:12px;align-items:center;cursor:default">
        <div style="flex:1;min-width:0">
          <div class="card-festa-nome">${_escHtml(sep.evento || sep.cliente || 'Sem nome')} ${badge}</div>
          <div class="card-festa-meta">${sep.data ? _escHtml(formatarData(sep.data)) : 'sem data'} · ${_escHtml(sep.local || 'sem local')}</div>
          <div class="card-festa-meta">${nItens} ite${nItens !== 1 ? 'ns' : 'm'}${sep.convidados ? ' · ' + _escHtml(String(sep.convidados)) + ' convidados' : ''}</div>
        </div>
        <div style="flex-shrink:0">${acao}</div>
      </div>`;
  }).join('');
}

/* Aplica os itens de uma folha da Gestão numa festa já existente: adiciona os
   que faltam, atualiza qtdNecessaria/fornecimento dos que já existem, nunca
   mexe em qtdSeparada/qtdConferida/etc. Devolve { itens, novos, atualizados }. */
function _mesclarItensSepNaFesta(festa, itens) {
  const atuais   = (festa.itens || []).slice();
  const idxPorCh = {};
  atuais.forEach((it, i) => { idxPorCh[nomeBaseKey(normalizarNomeItem(it.nome))] = i; });

  let novos = 0, atualizados = 0;
  itens.forEach(it => {
    const ch = nomeBaseKey(normalizarNomeItem(it.nome));
    if (ch in idxPorCh) {
      const cur   = atuais[idxPorCh[ch]];
      const mudou = (cur.qtdNecessaria !== it.qtdNecessaria) || ((cur.fornecimento || '') !== it.fornecimento);
      atuais[idxPorCh[ch]] = {
        ...cur,
        qtdNecessaria: it.qtdNecessaria,
        unidade:       cur.unidade || it.unidade,
        fornecimento:  it.fornecimento || cur.fornecimento || '',
      };
      if (mudou) atualizados++;
    } else {
      atuais.push(it);
      novos++;
    }
  });
  return { itens: atuais, novos, atualizados };
}

async function importarFolhaGestao(idx) {
  const sep = (_folhasGestaoCache || [])[idx];
  if (!sep) return;

  const btn = document.getElementById(`fg-btn-${idx}`);
  if (btn) { btn.disabled = true; btn.textContent = 'Importando…'; }

  try {
    const itens = _sepGestaoParaItens(sep);
    if (!itens.length) { toast('Essa folha não tem itens com quantidade.', 'aviso'); return; }

    const festas   = await buscarTodasFestas();
    const chaveSep = _chaveMatchEvento(sep.evento || sep.cliente, sep.data);
    const festa    = festas.find(f => _chaveMatchEvento(f.nome, f.data) === chaveSep);

    if (festa) {
      const { itens: merged, novos, atualizados } = _mesclarItensSepNaFesta(festa, itens);
      await atualizarFesta(festa.id, { itens: merged });
      _autoCriarConfigsDeItensPDF(itens);
      toast(`Folha vinculada a "${festa.nome}". ${novos} novo(s), ${atualizados} atualizado(s).`, 'sucesso');
    } else {
      const dataObj = sep.data ? new Date(sep.data + 'T12:00:00') : new Date();
      await salvarFesta({
        nome:              sep.evento || sep.cliente || 'Evento sem nome',
        cliente:           sep.cliente || sep.evento || '',
        data:              dataObj,
        hora:              sep.hrInicio || '',
        local:             sep.local || '',
        convidados:        Number(sep.convidados) || null,
        obs:               '',
        itens,
        criadoPor:         usuarioAtual?.nome || 'Gestão',
        origemFolhaGestao: sep.id || '',
      });
      _autoCriarConfigsDeItensPDF(itens);
      toast(`Festa "${sep.evento || sep.cliente}" criada com ${itens.length} item(ns).`, 'sucesso');
    }

    await _renderFolhasGestao();
  } catch (e) {
    console.error('Importar folha da Gestão:', e);
    const msg = e?.code === 'permission-denied' ? 'Sem permissão no banco.' : (e?.message || 'tente de novo');
    toast('Erro ao importar: ' + msg, 'erro');
    if (btn) { btn.disabled = false; btn.textContent = 'Importar'; }
  }
}

/* ── Detector de divergência Folha da Gestão × Festa ──
   A festa recebe os itens da Gestão só no momento do import (manual). Se a
   folha muda depois (regra nova, item acrescentado, folha regerada), a festa
   fica desatualizada em silêncio — item "some" da separação. Aqui a festa
   compara sozinha com a folha da Gestão ao ser aberta e avisa o que falta. */
let _sepsGestaoCacheDetalhe = { ts: 0, seps: null };

function _diffFolhaGestaoFesta(festa, sep) {
  const chaveDe = n => nomeBaseKey(normalizarNomeItem(n));
  const naFesta = new Map();
  (festa.itens || []).forEach(it => naFesta.set(chaveDe(it.nome), it));

  const faltando = [], qtdDiferente = [];
  _sepGestaoParaItens(sep).forEach(it => {
    const cur = naFesta.get(chaveDe(it.nome));
    if (!cur) faltando.push(it);
    else if (Math.abs((Number(cur.qtdNecessaria) || 0) - (Number(it.qtdNecessaria) || 0)) > 0.001) {
      qtdDiferente.push({ nome: cur.nome, festa: cur.qtdNecessaria, gestao: it.qtdNecessaria });
    }
  });
  return { faltando, qtdDiferente };
}

async function _verificarDivergenciaGestao(festa) {
  const box = document.getElementById('banner-divergencia-gestao');
  if (!box || !festa || (festa.status !== 'agendada' && festa.status !== 'separando')) return;

  try {
    if (!_sepsGestaoCacheDetalhe.seps || Date.now() - _sepsGestaoCacheDetalhe.ts > 60000) {
      const seps = await buscarSeparacoesGestao();
      if (seps === null) return;
      _sepsGestaoCacheDetalhe = { ts: Date.now(), seps };
    }
    if (!Object.keys(itemConfigsCache).length) {
      try { (await listarItemConfigs()).forEach(c => { itemConfigsCache[c.nomeKey] = c; }); } catch (_) {}
    }
    await _garantirInsumosGestaoIndex();

    const chave = _chaveMatchEvento(festa.nome, festa.data);
    const sep   = _sepsGestaoCacheDetalhe.seps.find(s => _chaveMatchEvento(s.evento || s.cliente, s.data) === chave);
    const alvo  = document.getElementById('banner-divergencia-gestao');
    if (!alvo) return;   /* a tela re-renderizou / mudou enquanto buscava */
    if (!sep) { alvo.innerHTML = ''; return; }

    const { faltando, qtdDiferente } = _diffFolhaGestaoFesta(festa, sep);
    if (!faltando.length && !qtdDiferente.length) { alvo.innerHTML = ''; return; }

    alvo.innerHTML = `
      <div class="detalhe-card" style="border-left:3px solid var(--amarelo);margin-bottom:12px">
        <h3 style="color:var(--amarelo)">Folha da Gestão diferente desta festa</h3>
        ${faltando.length ? `
          <p style="font-size:13px;margin:6px 0"><strong>${faltando.length} item(ns) estão na Gestão e NÃO estão nesta festa:</strong></p>
          ${faltando.map(it => `<div class="detalhe-linha"><span>${_escHtml(it.nome)}</span><span>${_fmtQtd(it.qtdNecessaria)} ${_escHtml(it.unidade || 'un')}</span></div>`).join('')}
          <button class="btn-primario btn-sm" style="margin-top:10px" id="btn-add-faltantes-gestao"
            onclick="adicionarItensFaltantesGestao('${festa.id}')">Adicionar os ${faltando.length} item(ns) que faltam</button>` : ''}
        ${qtdDiferente.length ? `
          <p style="font-size:13px;margin:12px 0 6px"><strong>${qtdDiferente.length} item(ns) com quantidade diferente</strong> (podem ser ajustes feitos aqui — use "Puxar da Gestão" abaixo só se quiser igualar à Gestão):</p>
          ${qtdDiferente.map(d => `<div class="detalhe-linha"><span>${_escHtml(d.nome)}</span><span>Festa: ${_fmtQtd(d.festa)} · Gestão: ${_fmtQtd(d.gestao)}</span></div>`).join('')}` : ''}
      </div>`;
  } catch (e) {
    console.warn('Divergência Gestão × Festa:', e);
  }
}

/* Só ACRESCENTA o que falta — não mexe em quantidade nem em item existente
   (ajustes manuais feitos aqui são preservados). Lê a festa fresca do servidor. */
async function adicionarItensFaltantesGestao(festaId) {
  const btn = document.getElementById('btn-add-faltantes-gestao');
  if (btn) { btn.disabled = true; btn.textContent = 'Adicionando…'; }
  try {
    const festa = await buscarFestaPorId(festaId);
    if (!festa) { toast('Festa não encontrada.', 'erro'); return; }
    const chave = _chaveMatchEvento(festa.nome, festa.data);
    const seps  = await buscarSeparacoesGestao();
    if (seps === null) { toast('Não foi possível ler a Gestão agora. Tente de novo.', 'erro'); return; }
    const sep = seps.find(s => _chaveMatchEvento(s.evento || s.cliente, s.data) === chave);
    if (!sep) { toast('Folha da Gestão não encontrada para esta festa.', 'aviso'); return; }

    const { faltando } = _diffFolhaGestaoFesta(festa, sep);
    if (!faltando.length) { toast('Nada faltando — a festa já tem todos os itens.', 'sucesso'); return; }

    await atualizarFesta(festaId, {
      itens: (festa.itens || []).concat(faltando),
      alteracoes: ARR_UNION({
        alteradoEm:  new Date().toISOString(),
        alteradoPor: usuarioAtual?.nome || 'Sistema',
        campos:      faltando.map(it => ({ campo: it.nome, de: 'Faltava (folha da Gestão)', para: it.qtdNecessaria })),
      }),
    });
    _sepsGestaoCacheDetalhe = { ts: 0, seps: null };
    _autoCriarConfigsDeItensPDF(faltando);
    toast(`${faltando.length} item(ns) adicionado(s) da folha da Gestão.`, 'sucesso');
  } catch (e) {
    console.error('Adicionar itens faltantes:', e);
    toast('Erro ao adicionar itens. Tente de novo.', 'erro');
    if (btn) { btn.disabled = false; btn.textContent = 'Tentar de novo'; }
  }
}

/* Botão "Puxar da Gestão" dentro da tela Detalhe da Festa: acha a folha da
   Gestão que bate com esta festa (nome + data) e traz os itens dela. */
async function puxarFolhaGestaoDetalhe(festaId) {
  const btn = document.getElementById('btn-puxar-gestao-detalhe');
  if (btn) { btn.disabled = true; btn.textContent = 'Buscando…'; }
  try {
    const festa = await buscarFestaPorId(festaId);
    if (!festa) { toast('Festa não encontrada.', 'erro'); return; }

    if (!Object.keys(itemConfigsCache).length) {
      try { (await listarItemConfigs()).forEach(c => { itemConfigsCache[c.nomeKey] = c; }); } catch (_) {}
    }

    const seps = await buscarSeparacoesGestao();
    if (seps === null) { toast('Não foi possível ler as folhas da Gestão agora. Tente de novo.', 'erro'); return; }
    await _garantirInsumosGestaoIndex();

    const chaveFesta = _chaveMatchEvento(festa.nome, festa.data);
    const sep = (seps || []).find(s => _chaveMatchEvento(s.evento || s.cliente, s.data) === chaveFesta);
    if (!sep) {
      toast('Nenhuma folha da Gestão bate com esta festa (confira se o nome e a data são iguais aos do sistema de gestão).', 'aviso');
      return;
    }

    const itens = _sepGestaoParaItens(sep);
    if (!itens.length) { toast('A folha da Gestão para esta festa não tem itens.', 'aviso'); return; }

    const { itens: merged, novos, atualizados } = _mesclarItensSepNaFesta(festa, itens);
    await atualizarFesta(festaId, { itens: merged });
    _autoCriarConfigsDeItensPDF(itens);
    toast(`Itens da Gestão trazidos: ${novos} novo(s), ${atualizados} atualizado(s).`, 'sucesso');
    /* a tela Detalhe tem listener próprio (escutarFesta) — re-renderiza sozinha */
  } catch (e) {
    console.error('Puxar folha da Gestão (Detalhe):', e);
    toast('Erro ao puxar da Gestão. Tente de novo.', 'erro');
  } finally {
    if (btn) { btn.disabled = false; btn.textContent = 'Puxar da Gestão'; }
  }
}

/* ── Conferir cadastros: divergências de nome/categoria entre a Gestão e o
   Cadastro daqui, coletadas das folhas de separação. ── */
const _CONFERIR_IGNORA_CAT = new Set(['EQUIPE', 'COQUETEIS', 'COQUETÉIS']);
let _conferirFaltando = [];   /* [{nome, catGestao}] */
let _conferirCatDif   = [];   /* [{nome, id, catGestao, catLocal}] */

function _normCat(s) {
  return normalizarNomeItem(s || '').replace(/_/g, ' ').toUpperCase().trim();
}

async function abrirConferirCadastros() {
  const el = document.getElementById('conferir-cadastros-lista');
  if (el) el.innerHTML = '<p style="font-size:13px;color:#6B7280;padding:12px 0">Carregando…</p>';
  document.getElementById('modal-conferir-cadastros').classList.remove('hidden');

  try {
    if (!Object.keys(itemConfigsCache).length) {
      (await listarItemConfigs()).forEach(c => { itemConfigsCache[c.nomeKey] = c; });
    }
    let seps = _folhasGestaoCache;
    if (!seps || !seps.length) seps = await buscarSeparacoesGestao();
    await _garantirInsumosGestaoIndex();

    if (!seps || !seps.length) {
      if (el) el.innerHTML = '<p style="font-size:13px;color:#6B7280;padding:12px 0">Nenhuma folha da Gestão pra comparar.</p>';
      return;
    }

    const vistos = {};   /* nome -> catGestao */
    seps.forEach(sep => {
      Object.keys(sep.itens || {}).forEach(cat => {
        if (_CONFERIR_IGNORA_CAT.has(_normCat(cat))) return;
        Object.keys(sep.itens[cat] || {}).forEach(nome => {
          if ((Number(sep.itens[cat][nome]) || 0) <= 0) return;
          if (nome in vistos) return;
          const insG = _insumoGestaoPorNome(nome);
          vistos[nome] = (insG && insG.categoria) || cat || '';
        });
      });
    });

    _conferirFaltando = [];
    _conferirCatDif   = [];
    Object.keys(vistos).forEach(nome => {
      const key = normalizarNomeItem(nome);
      const cfg = itemConfigsCache[key] || itemConfigsCache[nomeBaseKey(key)];
      if (!cfg) { _conferirFaltando.push({ nome, catGestao: vistos[nome] }); return; }
      const cg = _normCat(vistos[nome]);
      const cl = _normCat(cfg.grupo);
      if (cg && cg !== cl) _conferirCatDif.push({ nome, id: cfg.id, catGestao: vistos[nome], catLocal: cfg.grupo || '(sem categoria)' });
    });
    _conferirFaltando.sort((a, b) => a.nome.localeCompare(b.nome, 'pt-BR'));
    _conferirCatDif.sort((a, b) => a.nome.localeCompare(b.nome, 'pt-BR'));

    if (!_conferirFaltando.length && !_conferirCatDif.length) {
      if (el) el.innerHTML = '<p style="font-size:13px;color:#166534;padding:12px 0">Tudo alinhado — nenhum item das folhas diverge do Cadastro daqui.</p>';
      return;
    }

    let html = '';
    if (_conferirFaltando.length) {
      html += `<div style="font-weight:700;font-size:13px;margin:6px 0">Não existem no Cadastro daqui (${_conferirFaltando.length})</div>`;
      html += _conferirFaltando.map((f, i) => `
        <div class="conf-row" data-conf-falta="${i}" style="display:flex;gap:8px;justify-content:space-between;align-items:center;padding:8px 0;border-bottom:1px solid #F3F4F6">
          <span><span style="font-weight:600;font-size:13px">${_escHtml(f.nome)}</span>
          <span style="font-size:12px;color:#6B7280"> — Gestão: ${_escHtml(f.catGestao || 'sem categoria')}</span></span>
          <button class="btn-secundario btn-sm" onclick="_conferirCriarLocal(${i}, this)">Criar aqui</button>
        </div>`).join('');
    }
    if (_conferirCatDif.length) {
      html += `<div style="font-weight:700;font-size:13px;margin:14px 0 6px">Categoria diferente (${_conferirCatDif.length})</div>`;
      html += _conferirCatDif.map((c, i) => `
        <div class="conf-row" data-conf-cat="${i}" style="display:flex;gap:8px;justify-content:space-between;align-items:center;padding:8px 0;border-bottom:1px solid #F3F4F6">
          <span><span style="font-weight:600;font-size:13px">${_escHtml(c.nome)}</span>
          <span style="font-size:12px;color:#6B7280;display:block">aqui: ${_escHtml(c.catLocal)} · Gestão: ${_escHtml(c.catGestao)}</span></span>
          <button class="btn-secundario btn-sm" onclick="_conferirUsarCatGestao(${i}, this)">Usar da Gestão</button>
        </div>`).join('');
    }
    if (el) el.innerHTML = html;
  } catch (e) {
    console.error('Conferir cadastros:', e);
    if (el) el.innerHTML = '<p style="font-size:13px;color:var(--vermelho);padding:12px 0">Erro ao carregar. Tente de novo.</p>';
  }
}

function fecharModalConferirCadastros() {
  document.getElementById('modal-conferir-cadastros').classList.add('hidden');
}

async function _conferirCriarLocal(idx, btn) {
  const item = _conferirFaltando[idx];
  if (!item) return;
  if (btn) { btn.disabled = true; btn.textContent = '…'; }
  try {
    const dados = {
      nome: item.nome, nomeKey: normalizarNomeItem(item.nome), grupo: item.catGestao || '',
      unidade: 'un', ordemSeparacao: 999, prioridade: '',
      eProducao: false, exibirSeparacao: true, exibirCompras: true,
      exigeFoto: false, conferirCoord: true, refrigerado: false, diasAntesEvento: 1,
      origemAuto: false,
    };
    const newId = await salvarItemConfigDB(dados);
    if (newId) dados.id = newId;
    itemConfigsCache[dados.nomeKey] = dados;
    toast(`"${item.nome}" criado no Cadastro.`, 'sucesso');
    if (btn) { const w = btn.closest('.conf-row'); if (w) w.style.opacity = '.4'; btn.textContent = 'Criado'; }
  } catch (e) {
    console.error(e);
    toast('Erro ao criar. Tente de novo.', 'erro');
    if (btn) { btn.disabled = false; btn.textContent = 'Criar aqui'; }
  }
}

async function _conferirUsarCatGestao(idx, btn) {
  const item = _conferirCatDif[idx];
  if (!item) return;
  if (btn) { btn.disabled = true; btn.textContent = '…'; }
  try {
    await salvarItemConfigDB({ id: item.id, grupo: item.catGestao });
    const k = Object.keys(itemConfigsCache).find(kk => itemConfigsCache[kk]?.id === item.id);
    if (k) itemConfigsCache[k].grupo = item.catGestao;
    toast('Categoria alinhada com a Gestão.', 'sucesso');
    if (btn) { const w = btn.closest('.conf-row'); if (w) w.style.opacity = '.4'; btn.textContent = 'Feito'; }
  } catch (e) {
    console.error(e);
    toast('Erro ao salvar. Tente de novo.', 'erro');
    if (btn) { btn.disabled = false; btn.textContent = 'Usar da Gestão'; }
  }
}

/* ══════════════════════════════════════════════════
   CEO — DETALHE DA FESTA
══════════════════════════════════════════════════ */

function abrirDetalheFesta(id) {
  pararListeners();
  historico.push('tela-detalhe');
  mostrarTela('tela-detalhe', 'Detalhes da Festa');

  unsubFesta = escutarFesta(id, festa => {
    festaAtual = festa;
    renderizarDetalhe(festa);
  });
}

function renderizarDetalhe(festa) {
  /* contagens salvas item a item (contagensConf), em qualquer etapa */
  festa = _festaConfMesclada(festa);
  const itens       = festa.itens || [];
  const divs        = festa.divergencias || [];
  const divsGal     = festa.divergenciasGalpao || [];

  /* CEO abre a conferência daqui também com a separação não finalizada */
  const abrirConfHTML = (festa.status === 'separando' || festa.status === 'conferencia')
    ? `<div class="detalhe-acoes" style="margin-bottom:16px">
        <button class="btn-primario" onclick="abrirConferencia('${festa.id}')">Abrir conferência</button>
       </div>`
    : '';

  /* Avisos pro CEO (11-28) */
  const avisos = [];
  if (festa.separacaoNaoFinalizada) avisos.push('A conferência foi feita com a separação ainda não finalizada no sistema (o "Finalizar Separação" não tinha chegado).');
  if (festa.conferidaSemInternet) avisos.push('A conferência foi concluída sem internet e enviada depois.');
  if ((festa.itensNaoConferidos || []).length) {
    avisos.push(`Itens NÃO conferidos pelo coordenador (entraram com a quantidade separada): ${festa.itensNaoConferidos
      .map(x => `${_escHtml(nomeBasDisplay(x.item))} (sep. ${x.separado} ${_escHtml(x.unidade || 'un')})`).join(', ')}`);
  }
  const avisosHTML = avisos.length
    ? `<div class="alerta-divergencia" style="margin-bottom:16px">${avisos.map(a => `<div style="margin-bottom:4px">${a}</div>`).join('')}</div>`
    : '';
  const prepHTML = ['agendada', 'separando', 'conferencia', 'festa', 'retorno'].includes(festa.status)
    ? `<div style="margin-bottom:16px">${_htmlPrepararOffline(festa, true)}</div>` : '';

  const avancarHTML = festa.status === 'festa'
    ? `<div class="caixa-avancar">
        <p>Chegou mais material durante a festa? Registre a reposição com foto.</p>
        <button class="btn-secundario" style="margin-bottom:10px" onclick="abrirReposicao('${festa.id}')">Registrar reposição</button>
        <p>Festa encerrada? Registre o retorno dos materiais.</p>
        <button class="btn-primario" onclick="avancarParaRetorno('${festa.id}')">Iniciar Retorno</button>
       </div>`
    : '';

  const folhaConferenciaHTML = ['festa', 'retorno', 'galpao', 'concluida'].includes(festa.status)
    ? `<div class="detalhe-acoes" style="margin-bottom:16px">
        <button class="btn-secundario" onclick="abrirFolhaConferencia(festaAtual, true)">Folha de Conferência (PDF)</button>
       </div>`
    : '';

  const folhaFechamentoHTML = (festa.status === 'galpao' || festa.status === 'concluida')
    ? `<div class="detalhe-acoes" style="margin-bottom:16px">
        <button class="btn-secundario" onclick="abrirRelatorioRetorno(festaAtual, true)">Ver Folha de Fechamento</button>
       </div>`
    : '';

  const folhasImprimirHTML = festa.status !== 'cancelada'
    ? `<div class="detalhe-acoes" style="margin-bottom:16px">
        <button class="btn-secundario" onclick="abrirFolhasImprimir(festaAtual)">Folhas para imprimir (Coordenador / Cliente)</button>
       </div>`
    : '';

  const editarHTML = (festa.status === 'agendada' || festa.status === 'separando')
    ? `<div class="detalhe-acoes" style="display:flex;gap:8px;margin-bottom:16px;flex-wrap:wrap">
        <button class="btn-secundario" onclick="abrirEditarFesta('${festa.id}')">Editar Detalhes / Quantidades</button>
        <button class="btn-secundario" onclick="ceoSepararFesta('${festa.id}')">Separar esta Festa</button>
       </div>`
    : '';

  const importarItensHTML = (festa.status === 'agendada' || festa.status === 'separando')
    ? `<div class="importar-or-box" style="margin-bottom:12px">
        <div>
          <div class="importar-or-titulo">Puxar itens da Gestão</div>
          <div class="importar-or-desc">Busca a Folha de Separação já gerada no sistema de gestão para esta festa (pelo nome e data) e traz os itens — nome completo, fornecimento e categoria certos. Não altera nome, cliente, data ou local, nem o que já foi separado.</div>
        </div>
        <button class="btn-primario btn-sm" id="btn-puxar-gestao-detalhe" onclick="puxarFolhaGestaoDetalhe('${festa.id}')">
          Puxar da Gestão
        </button>
       </div>
       <details style="margin-bottom:16px">
        <summary style="cursor:pointer;font-size:13px;color:var(--cinza-600)">Importar por PDF (reserva)</summary>
        <div class="importar-or-box" style="margin-top:8px">
          <input type="file" id="input-importar-or-detalhe" accept=".pdf" style="display:none"
            onchange="processarArquivoORDetalhe(this, '${festa.id}')">
          <div>
            <div class="importar-or-titulo">Importar Ordem de Separacao</div>
            <div class="importar-or-desc">Selecione o PDF gerado pelo sistema para preencher a lista de itens desta festa. Não altera nome, cliente, data ou local.</div>
          </div>
          <button class="btn-primario btn-sm" onclick="document.getElementById('input-importar-or-detalhe').click()">
            Selecionar PDF
          </button>
        </div>
       </details>`
    : '';

  const excluirHTML = _podeExcluirFesta(festa.nome, festa.status)
    ? `<div style="padding-top:12px;border-top:var(--borda);margin-top:12px;display:flex;align-items:center;gap:12px;flex-wrap:wrap">
        <button class="btn-perigo" onclick="confirmarExcluirFesta('${festa.id}','${_esc(festa.nome)}','${festa.status}')">
          Excluir Festa
        </button>
        <span style="font-size:11px;color:var(--cinza-400)">Irreversível — use apenas para re-importar.</span>
      </div>`
    : '';

  const linkConfHTML = htmlLinkConferenciaBtn(festa);

  const sepTimingHTML = festa.separacaoInicio ? (() => {
    const concluida = !!festa.separacaoFim;
    const dur = formatarDuracao(festa.separacaoInicio, festa.separacaoFim || null);
    return `<div class="sep-timing">
      <span>Separação iniciada: <strong>${formatarDataHora(festa.separacaoInicio)}</strong></span>
      ${concluida
        ? `<span>Duração: <strong>${dur}</strong></span>`
        : `<span>Em andamento há <strong>${dur}</strong></span>`}
    </div>`;
  })() : '';

  const statusOpcoesHTML = Object.entries(STATUS_LABELS)
    .map(([k, v]) => `<option value="${k}"${festa.status === k ? ' selected' : ''}>${v}</option>`)
    .join('');

  document.getElementById('detalhe-content').innerHTML = `
    <div class="card-festa-info" style="margin-bottom:16px">
      <div style="display:flex;justify-content:space-between;align-items:flex-start;gap:12px;flex-wrap:wrap">
        <h2>${_escHtml(festa.nome)}</h2>
        <div class="detalhe-status-col">
          <span class="badge badge-${festa.status}">${STATUS_LABELS[festa.status] || festa.status}</span>
          <div class="status-editor">
            <label>Alterar:</label>
            <select class="status-select" onchange="mudarStatusFesta('${festa.id}',this.value)">
              ${statusOpcoesHTML}
            </select>
          </div>
        </div>
      </div>
      ${htmlInfoLinhas(festa)}
      ${sepTimingHTML}
    </div>

    ${avisosHTML}
    ${excluirHTML}
    ${abrirConfHTML}
    ${linkConfHTML}
    ${prepHTML}
    ${avancarHTML}
    ${htmlReposicoesFesta(festa)}
    ${folhaConferenciaHTML}
    ${folhaFechamentoHTML}
    ${folhasImprimirHTML}
    ${editarHTML}
    <div id="banner-divergencia-gestao"></div>
    ${importarItensHTML}

    <div class="detalhe-card">
      <h3>Itens (${itens.length})</h3>
      ${itens.map(it => `
        <div class="detalhe-linha">
          <span>${_escHtml(it.nome)}</span>
          <span>Nec: ${it.qtdNecessaria} | Sep: ${it.qtdSeparada || 0} | Conf: ${it.qtdConferida || 0} | Ret: ${it.qtdRetorno !== undefined ? _fmtQtd(it.qtdRetorno) : '—'} ${_escHtml(it.unidade || 'un')}${htmlConversaoUnidades(it.nome, it.qtdNecessaria)}</span>
        </div>
      `).join('')}
    </div>

    ${divs.length ? `
      <div class="detalhe-card" style="border-left:3px solid var(--vermelho)">
        <h3 style="color:var(--vermelho)">Divergencias na Conferencia (${divs.length})</h3>
        ${divs.map(d => `
          <div class="detalhe-linha">
            <span>${_escHtml(d.item)}</span>
            <span>Separado: ${d.separado} / Conferido: ${d.conferido}${d.contagem1 !== undefined ? ` (quantidade inicial: ${d.contagem1})` : ''}</span>
          </div>
        `).join('')}
      </div>
    ` : ''}

    ${(festa.recontagens || []).length ? `
      <div class="detalhe-card" style="border-left:3px solid var(--amarelo)">
        <h3 style="color:var(--amarelo)">Recontagens na Conferencia (${festa.recontagens.length})</h3>
        <p style="font-size:12px;color:var(--cinza-600);margin-bottom:8px">Itens que divergiram na quantidade inicial do coordenador e foram recontados. Atenção aos que só bateram na recontagem.</p>
        ${festa.recontagens.map(r => `
          <div class="detalhe-linha">
            <span>${_escHtml(r.item)}${r.recontagem === r.separado ? ' <strong>(bateu na recontagem)</strong>' : ''}</span>
            <span>Separado: ${r.separado} / Quantidade inicial: ${r.contagem1} / Recontagem: ${r.recontagem}</span>
          </div>
        `).join('')}
      </div>
    ` : ''}

    ${divsGal.length ? `
      <div class="detalhe-card" style="border-left:3px solid var(--amarelo)">
        <h3 style="color:var(--amarelo)">Divergencias no Galpao (${divsGal.length})</h3>
        ${divsGal.map(d => `
          <div class="detalhe-linha">
            <span>${_escHtml(d.item)}</span>
            <span>Retornou: ${d.retorno} / Galpao: ${d.galpao}</span>
          </div>
        `).join('')}
      </div>
    ` : ''}

    ${festa.obsSeparacao ? `<div class="detalhe-card"><h3>Obs. Separacao</h3><p style="font-size:13px">${_escHtml(festa.obsSeparacao)}</p></div>` : ''}
    ${festa.obsConferencia ? `<div class="detalhe-card"><h3>Obs. Conferencia</h3><p style="font-size:13px">${_escHtml(festa.obsConferencia)}</p></div>` : ''}
    ${festa.obsRetorno ? `<div class="detalhe-card"><h3>Obs. Retorno</h3><p style="font-size:13px">${_escHtml(festa.obsRetorno)}</p></div>` : ''}

    ${festa.fotosSeparacao?.length ? `
      <div class="detalhe-card"><h3>Fotos da Separacao</h3>
        <div class="grade-fotos">${festa.fotosSeparacao.map(u => `<img src="${_urlMini(u)}" class="foto-thumb" loading="lazy" onclick="window.open('${u}','_blank')">`).join('')}</div>
      </div>` : ''}

    ${festa.fotosConferencia?.length ? `
      <div class="detalhe-card"><h3>Fotos da Conferencia</h3>
        <div class="grade-fotos">${festa.fotosConferencia.map(u => `<img src="${_urlMini(u)}" class="foto-thumb" loading="lazy" onclick="window.open('${u}','_blank')">`).join('')}</div>
      </div>` : ''}

    ${festa.fotosConsumo?.length ? `
      <div class="detalhe-card"><h3>Fotos do Consumo e Quebras</h3>
        <div class="grade-fotos">${festa.fotosConsumo.map(u => `<img src="${_urlMini(u)}" class="foto-thumb" loading="lazy" onclick="window.open('${u}','_blank')">`).join('')}</div>
      </div>` : ''}

    ${festa.fotosRetorno?.length ? `
      <div class="detalhe-card"><h3>Fotos do Retorno</h3>
        <div class="grade-fotos">${festa.fotosRetorno.map(u => `<img src="${_urlMini(u)}" class="foto-thumb" loading="lazy" onclick="window.open('${u}','_blank')">`).join('')}</div>
      </div>` : ''}

    ${(() => {
      const bloco = (titulo, lista) => !lista.length ? '' : `
      <div class="detalhe-card"><h3>${titulo}</h3>
        ${lista.map(f => f.url === 'pendente'
          ? `<div class="detalhe-linha"><span>${_escHtml(f.nome)}</span><span style="color:#B45309">foto salva no aparelho de quem registrou — ainda não enviada</span></div>`
          : `<div class="detalhe-linha"><span>${_escHtml(f.nome)}</span><img src="${_urlMini(f.url)}" class="foto-thumb" loading="lazy" onclick="window.open('${f.url}','_blank')"></div>`).join('')}
      </div>`;
      const conf = (festa.itens || [])
        .map((it, i) => ({ nome: nomeBasDisplay(it.nome), url: _fotoItemConf(festa, it, i) }))
        .filter(f => f.url);
      const ret = [];
      (festa.itens || []).forEach((it, i) => ['consumo', 'retorno'].forEach(t => {
        const url = festa.fotosItensRet?.[_chaveFotoRet(it, i, t)];
        if (url) ret.push({ nome: `${nomeBasDisplay(it.nome)} — ${t}`, url });
      }));
      return bloco('Fotos dos itens (conferência)', conf) + bloco('Fotos dos itens (consumo e retorno)', ret);
    })()}

    <div id="detalhe-mov-estoque"></div>
  `;

  _renderMovEstoqueFesta(festa.id);
  _verificarDivergenciaGestao(festa);
}

/* Festas "Agendada" sempre podem ser excluídas. Festas de teste (nome contém
   "teste") podem ser excluídas em qualquer status, pra permitir testar o
   sistema livremente sem deixar lixo de separação/conferência pra trás. */
function _podeExcluirFesta(nome, status) {
  return status === 'agendada' || /teste/i.test(nome || '');
}

async function confirmarExcluirFesta(id, nome, status) {
  if (!_podeExcluirFesta(nome, status)) {
    alert(`Não é possível excluir "${nome}": a festa já está em "${STATUS_LABELS[status] || status}". Só é possível excluir festas com status "Agendada" (antes de iniciar a separação).`);
    return;
  }
  if (!confirm(`Excluir a festa "${nome}"?\n\nEsta ação não pode ser desfeita.`)) return;
  try {
    let itensDaFesta = [];
    try {
      const f = await buscarFestaPorId(id);
      itensDaFesta = (f && f.itens) || [];
    } catch (_) { /* segue mesmo sem os itens — só não faz a limpeza do Cadastro */ }

    await deletarFesta(id);

    /* Lançamentos de estoque da festa saem junto (senão festa de teste
       excluída continuava pesando no "deveria ter" das Movimentações). */
    try {
      for (const m of await listarMovimentacoesDaFesta(id)) {
        await excluirMovimentacaoEstoque(m.id, (usuarioAtual?.nome || '—') + ' (festa excluída)');
      }
    } catch (e) { console.error('Excluir lançamentos da festa:', e); }

    let removidos = 0;
    try { removidos = await _removerConfigsAutoSemUso(itensDaFesta, id); } catch (e) { console.error(e); }

    toast(removidos > 0
      ? `Festa excluída. ${removidos} item(ns) do Cadastro (criados no import) também foram removidos.`
      : 'Festa excluída.', 'sucesso');
    setTimeout(() => irParaPrincipal(), 800);
  } catch(e) {
    console.error('Excluir festa:', e);
    const msg = e?.code === 'permission-denied'
      ? 'Sem permissão no banco de dados. Verifique as regras do Firestore.'
      : (e?.message || 'Erro desconhecido');
    toast('Erro ao excluir: ' + msg, 'erro');
  }
}

/* Ao excluir uma festa, remove do Cadastro os itens que:
   (1) foram criados automaticamente pelo import de PDF (origemAuto === true),
   (2) estavam nessa festa, e
   (3) nenhuma outra festa usa.
   Itens que a CEO cadastrou/editou à mão (origemAuto !== true) nunca são
   tocados. */
async function _removerConfigsAutoSemUso(itensDaFesta, festaIdExcluida) {
  if (!Array.isArray(itensDaFesta) || !itensDaFesta.length) return 0;

  let festas, configs;
  try {
    [festas, configs] = await Promise.all([buscarTodasFestas(), listarItemConfigs()]);
  } catch (e) { console.error('Limpeza de Cadastro pós-exclusão:', e); return 0; }

  const chavesDe = (nome) => {
    const k = normalizarNomeItem(nomeBasDisplay(nome || ''));
    return [k, nomeBaseKey(k)];
  };

  const usadoPorOutra = new Set();
  festas.forEach(f => {
    if (f.id === festaIdExcluida) return;
    (f.itens || []).forEach(it => chavesDe(it.nome).forEach(k => usadoPorOutra.add(k)));
  });

  const candidatos = new Set();
  itensDaFesta.forEach(it => chavesDe(it.nome).forEach(k => candidatos.add(k)));

  const aRemover = configs.filter(c => {
    if (c.origemAuto !== true) return false;
    const ck = c.nomeKey, cb = nomeBaseKey(c.nomeKey || '');
    if (!candidatos.has(ck) && !candidatos.has(cb)) return false;
    return !usadoPorOutra.has(ck) && !usadoPorOutra.has(cb);
  });

  let n = 0;
  for (const c of aRemover) {
    try {
      await deletarItemConfigDB(c.id);
      const cacheKey = Object.keys(itemConfigsCache).find(kk => itemConfigsCache[kk]?.id === c.id);
      if (cacheKey) delete itemConfigsCache[cacheKey];
      n++;
    } catch (e) { console.error('Remover config órfão:', e); }
  }
  return n;
}

/* CEO usa a tela de separacao como se fosse colaborador */
function ceoSepararFesta(id) {
  abrirSeparacao(id);
}

/* ── Link da festa (24h pra abrir) ── */
let _linkFestaId = null;
async function gerarELinkConferencia(festaId, nomeFesta) {
  try {
    const token = await gerarLinkConferencia(festaId, nomeFesta);
    const url = `${location.origin}${location.pathname}?conf=${token}`;
    _linkFestaId = festaId;
    document.getElementById('lc-url').value = url;
    document.getElementById('modal-link-conferencia').classList.remove('hidden');
    _mostrarEquipeDoLink(festaId);
    _guardarDadosFolha(festaId);
  } catch (e) {
    console.error(e);
    toast('Erro ao gerar link.', 'erro');
  }
}

/* Deixa na festa o cabeçalho das folhas em PDF (vem da Gestão) */
async function _guardarDadosFolha(festaId) {
  try {
    const festa = await buscarFestaPorId(festaId);
    if (festa) await atualizarFesta(festaId, { dadosFolha: _camposFolhaDe(await _completarFestaComGestao(festa)) });
  } catch (e) { console.warn('Dados da folha para o link:', e); }
}

async function _mostrarEquipeDoLink(festaId) {
  const el = document.getElementById('lc-equipe');
  el.textContent = 'Carregando...';
  try {
    const lista = await listarEquipeDoLink(festaId);
    if (_linkFestaId !== festaId) return;
    el.innerHTML = lista.length
      ? lista.map(p => `<div>${_escHtml(p.nome)} — ${_escHtml(FUNCOES_FESTA[p.funcao] || p.funcao)}${p.em ? ' · ' + formatarDataHora(p.em) : ''}</div>`).join('')
      : 'Ninguém entrou ainda.';
  } catch (e) { console.error(e); el.textContent = 'Não consegui carregar quem entrou.'; }
}

async function cancelarLinkConferencia() {
  if (!_linkFestaId) return;
  if (!confirm('Cancelar todos os links desta festa?\n\nQuem entrou por link perde o acesso, e o que ainda não foi enviado do celular da pessoa não será aceito.')) return;
  try {
    await cancelarLinksFesta(_linkFestaId);
    fecharModalLinkConferencia();
    toast('Links desta festa cancelados.', 'sucesso');
  } catch (e) { console.error(e); toast('Erro ao cancelar os links.', 'erro'); }
}

function fecharModalLinkConferencia() {
  document.getElementById('modal-link-conferencia').classList.add('hidden');
}

function copiarLinkConferencia() {
  const input = document.getElementById('lc-url');
  navigator.clipboard.writeText(input.value)
    .then(() => toast('Link copiado!', 'sucesso'))
    .catch(() => { input.select(); toast('Não deu pra copiar automaticamente — selecione e copie.', 'aviso'); });
}

/* ── Edição de data/quantidades ── */
let _efItensExtras = [];   /* itens do catálogo adicionados nesta sessão de edição, ainda não salvos */
let _efItensRemovidos = new Set(); /* índices (em festa.itens) marcados para remover — só efetiva ao Salvar */

async function abrirEditarFesta(id) {
  festaEditandoId = id;
  _efItensExtras  = [];
  _efItensRemovidos = new Set();
  pararListeners();
  historico.push('tela-editar-festa');
  mostrarTela('tela-editar-festa', 'Editar Festa');
  /* Limpa os campos da última vez que esta tela foi aberta — senão o
     render reaproveitava como "editado" o que foi digitado antes (até em
     outra festa) e o Salvar gravava esses valores junto. */
  document.getElementById('ef-itens').innerHTML = '';

  /* Avisar o separador que o admin está editando */
  try { await atualizarFesta(id, { editandoAgora: usuarioAtual.nome }); } catch(_) {}

  unsubFesta = escutarFesta(id, festa => {
    festaAtual = festa;
    renderizarEditarFesta(festa);
  });
}

function renderizarEditarFesta(festa) {
  /* Preencher data e hora */
  if (festa.data) {
    const d = toDate(festa.data);
    if (!isNaN(d)) {
      document.getElementById('ef-data').value =
        `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`;
    }
  }
  document.getElementById('ef-hora').value = festa.hora || '';
  document.getElementById('ef-tipo-evento').value = festa.tipoEvento || '';
  document.getElementById('ef-convidados').value  = festa.convidados != null ? festa.convidados : '';
  document.getElementById('ef-contrato').value    = festa.contrato || '';

  /* Preencher quantidades por item (itens já na festa + itens adicionados nesta sessão).
     Se o campo já existe na tela (ex.: o listener recebeu uma atualização
     enquanto o CEO estava digitando), reaproveita o valor que já está no
     input em vez do valor salvo no Firestore — senão cada eco do listener
     (inclusive o "editandoAgora" que esta própria tela grava ao abrir) apaga
     silenciosamente o que a pessoa acabou de digitar. */
  /* Preservar texto da busca em re-renders automáticos (listener, add/remove item) */
  const buscaAtual = document.getElementById('ef-busca-itens')?.value || '';

  const itens     = festa.itens || [];
  const todos     = itens.concat(_efItensExtras);

  /* O que a pessoa digitou nesta sessão, por NOME do item e só desta festa
     (antes era pela posição na lista: se a ordem mudava, o valor ia pro item
     errado; e sobrava de uma abertura anterior da tela). */
  const digitadosPorNome = {};
  document.querySelectorAll('#ef-itens .qty-input[data-dirty]').forEach(inp => {
    if (inp.dataset.festa === festaEditandoId && inp.dataset.nome) digitadosPorNome[inp.dataset.nome] = inp.value;
  });

  const htmlItemRow = (item, i) => {
    /* Item existente marcado pra remover: mostra riscado com "Desfazer",
       sem campo de quantidade (a remoção só é gravada ao Salvar). */
    if (!item._novo && _efItensRemovidos.has(i)) {
      return `
      <div class="item-row" style="opacity:.55">
        <div class="item-topo">
          <div>
            <div class="item-nome" style="text-decoration:line-through">${_escHtml(item.nome)}</div>
            <div class="item-sub">Será removido ao salvar</div>
          </div>
          <button class="btn-editar-nome" onclick="desfazerRemocaoItemEdicao(${i})">Desfazer</button>
        </div>
      </div>
    `;
    }

    /* Só reaproveita o valor do input se a pessoa REALMENTE mexeu nele nesta
       sessão (data-dirty). Sem isso, um eco do listener (ou uma alteração
       feita em paralelo em outra tela/por outra pessoa) era ignorada e depois
       revertida ao Salvar — que era o bug de "editei 2 e ele mexeu em 13". */
    const sujo = Object.prototype.hasOwnProperty.call(digitadosPorNome, item.nome || '');
    const valorAtual = sujo ? digitadosPorNome[item.nome] : (item.qtdNecessaria ?? 0);
    return `
    <div class="item-row">
      <div class="item-topo">
        <div>
          <div class="item-nome">${_escHtml(item.nome)}</div>
          <div class="item-sub">Unidade: ${_escHtml(item.unidade || 'un')}</div>
        </div>
        ${item._novo
          ? `<button class="btn-del-item" onclick="removerItemExtraEdicao(${i - itens.length})">x</button>`
          : `<button class="btn-editar-nome" title="Remover item da festa" onclick="marcarItemParaRemocaoEdicao(${i})">Remover</button>`}
      </div>
      <div class="item-entrada">
        <label>Quantidade necessaria:</label>
        <input type="number" class="qty-input" id="ef-qty-${i}"
          value="${valorAtual}" min="0"${sujo ? ' data-dirty="1"' : ''}
          data-festa="${_escHtml(festaEditandoId || '')}" data-nome="${_escHtml(item.nome || '')}"
          oninput="this.dataset.dirty='1';document.getElementById('ef-conv-${i}').innerHTML = htmlConversaoUnidades('${_esc(item.nome)}', this.value)" />
        <span class="item-unidade">${_escHtml(item.unidade || 'un')}</span>
        <span id="ef-conv-${i}">${htmlConversaoUnidades(item.nome, valorAtual)}</span>
      </div>
    </div>
  `;
  };

  /* Agrupar por categoria (mesmo "Grupo" do Cadastro de Itens), na mesma
     ordem configurada em Categorias — igual à listagem do Cadastro. */
  const gruposOrdem = [];
  const gruposMap   = {};
  todos.forEach((item, i) => {
    const cfg  = buscarConfigItem(normalizarNomeItem(item.nome));
    const nome = cfg?.grupo || item.categoria || 'Sem Categoria';
    if (!gruposMap[nome]) { gruposMap[nome] = []; gruposOrdem.push(nome); }
    gruposMap[nome].push(i);
  });
  gruposOrdem.sort((a, b) => {
    const oa = categoriasCache.find(c => c.nome === a)?.ordem ?? 999;
    const ob = categoriasCache.find(c => c.nome === b)?.ordem ?? 999;
    return oa - ob;
  });

  document.getElementById('ef-itens').innerHTML = gruposOrdem.map(nome => {
    const idxs = gruposMap[nome];
    return `
      <div class="sep-grupo-header">
        <span class="sep-grupo-nome">${_escHtml(nome)}</span>
        <span class="sep-grupo-badge">${idxs.length} ${idxs.length !== 1 ? 'itens' : 'item'}</span>
      </div>
      ${idxs.map(i => htmlItemRow(todos[i], i)).join('')}
    `;
  }).join('');

  popularSelectAddItemEdicao();
  if (buscaAtual) filtrarItensEdicao(buscaAtual);
}

function filtrarItensEdicao(q) {
  const termo = (q || '').trim().toLowerCase();
  document.querySelectorAll('#ef-itens .item-row').forEach(card => {
    const nome = card.querySelector('.item-nome')?.textContent.toLowerCase() || '';
    card.style.display = (!termo || nome.includes(termo)) ? '' : 'none';
  });
}

function popularSelectAddItemEdicao() {
  const datalist = document.getElementById('ef-add-datalist');
  if (!datalist) return;

  const itens = (festaAtual?.itens || []).concat(_efItensExtras);
  const keysJaNaFesta = new Set(itens.map(it => nomeBaseKey(normalizarNomeItem(it.nome))));

  const disponiveis = Object.values(itemConfigsCache)
    .filter(c => !keysJaNaFesta.has(nomeBaseKey(c.nomeKey || normalizarNomeItem(c.nome))))
    .sort((a, b) => a.nome.localeCompare(b.nome, 'pt-BR'));

  datalist.innerHTML = disponiveis.map(c => `<option value="${_esc(c.nome)}">`).join('');
}

/* Importa itens de um PDF (Ordem de Separação) numa festa JÁ criada — só
   preenche a lista de itens (mesmo parser usado na criação), nunca mexe em
   nome/cliente/data/hora, que já vieram do Contrato de origem. Itens ficam
   em _efItensExtras (mesmo staging do "+ Adicionar Item" manual) até ela
   clicar em Salvar. */
async function processarArquivoOREdicao(input) {
  const file = input.files[0];
  if (!file) return;
  input.value = '';

  toast('Lendo PDF...', 'info');

  try {
    const linhas = await extrairLinhasPDF(file);
    const dados  = parsearOR(linhas);

    if (!dados.itens.length) {
      toast('Nenhum item encontrado no PDF.', 'aviso');
      return;
    }

    const jaNaFesta = new Set((festaAtual?.itens || []).concat(_efItensExtras).map(it => normalizarNomeItem(it.nome)));
    let adicionados = 0;
    dados.itens.forEach(it => {
      const chave = normalizarNomeItem(it.nome);
      if (jaNaFesta.has(chave)) return;
      _efItensExtras.push({ ...it, _novo: true });
      jaNaFesta.add(chave);
      adicionados++;
    });

    renderizarEditarFesta(festaAtual);
    const ignorados = dados.itens.length - adicionados;
    toast(`${adicionados} item(ns) importado(s)${ignorados ? `, ${ignorados} já estava(m) na lista` : ''}. Confira as quantidades e clique em Salvar.`, 'sucesso');

  } catch (e) {
    console.error('Erro ao importar PDF:', e);
    toast('Erro ao ler o PDF. Verifique o arquivo e tente novamente.', 'erro');
  }
}

/* Importa itens de um PDF (Ordem de Separação) direto na tela de Detalhe da
   Festa (ex: festas sincronizadas de Contratos, que chegam sem itens) — grava
   direto no Firestore, sem passar pela tela de Editar. Nunca mexe em
   nome/cliente/data/hora. */
async function processarArquivoORDetalhe(input, festaId) {
  const file = input.files[0];
  if (!file) return;
  input.value = '';

  toast('Lendo PDF...', 'info');

  try {
    const linhas = await extrairLinhasPDF(file);
    const dados  = parsearOR(linhas);

    if (!dados.itens.length) {
      toast('Nenhum item encontrado no PDF.', 'aviso');
      return;
    }

    const itensAtuais = festaAtual?.itens || [];
    const jaNaFesta    = new Set(itensAtuais.map(it => normalizarNomeItem(it.nome)));
    const novos = dados.itens.filter(it => {
      const chave = normalizarNomeItem(it.nome);
      if (jaNaFesta.has(chave)) return false;
      jaNaFesta.add(chave);
      return true;
    });

    if (!novos.length) {
      toast('Todos os itens do PDF já estão nesta festa.', 'aviso');
      return;
    }

    const itensFinal = itensAtuais.concat(novos);
    await atualizarFesta(festaId, { itens: itensFinal });
    _autoCriarConfigsDeItensPDF(itensFinal);

    toast(`${novos.length} item(ns) importado(s) com sucesso.`, 'sucesso');

  } catch (e) {
    console.error('Erro ao importar PDF:', e);
    toast('Erro ao ler o PDF. Verifique o arquivo e tente novamente.', 'erro');
  }
}

function adicionarItemEdicaoFesta() {
  const input = document.getElementById('ef-add-input');
  const cfg   = _resolverItemCatalogoPorNome(input?.value);
  if (!cfg) return toast('Selecione um item valido da lista do cadastro.', 'erro');

  const jaNaFesta = (festaAtual?.itens || []).concat(_efItensExtras);
  const chaveNova = nomeBaseKey(normalizarNomeItem(cfg.nome));
  if (jaNaFesta.some(it => nomeBaseKey(normalizarNomeItem(it.nome)) === chaveNova)) {
    return toast('Este item ja esta na lista da festa.', 'erro');
  }

  const qtdInput = document.getElementById('ef-add-qtd');
  const qtd      = parseFloat(qtdInput?.value) || 0;

  _efItensExtras.push({
    id:            `item-novo-${Date.now()}`,
    nome:          cfg.nome,
    qtdNecessaria: qtd,
    unidade:       cfg.unidade || 'un',
    qtdSeparada:   0,
    qtdConferida:  0,
    qtdRetorno:    0,
    qtdGalpao:     0,
    qtdDanificada: 0,
    _novo:         true,
  });

  if (qtdInput) qtdInput.value = '';
  if (input)    input.value    = '';
  renderizarEditarFesta(festaAtual);
  toast(`${cfg.nome} adicionado. Salve as alteracoes para confirmar.`, 'sucesso');
}

function removerItemExtraEdicao(idx) {
  _efItensExtras.splice(idx, 1);
  renderizarEditarFesta(festaAtual);
}

/* Marca um item já existente na festa para ser removido — só é efetivado de
   verdade quando "Salvar Alterações" é clicado (mesmo padrão de qtd: fica
   em rascunho na tela até salvar). Útil pra trocar um item por outro: marca
   pra remover o antigo aqui e adiciona o novo pelo "+ Adicionar Item". */
function marcarItemParaRemocaoEdicao(i) {
  _efItensRemovidos.add(i);
  renderizarEditarFesta(festaAtual);
}

function desfazerRemocaoItemEdicao(i) {
  _efItensRemovidos.delete(i);
  renderizarEditarFesta(festaAtual);
}

async function salvarEdicaoFesta() {
  if (!festaAtual || !festaEditandoId) return;

  const novaDataStr   = document.getElementById('ef-data').value;
  const novaHora      = document.getElementById('ef-hora').value;
  const novoTipo      = document.getElementById('ef-tipo-evento').value.trim();
  const novosConv     = parseFloat(document.getElementById('ef-convidados').value);
  const novosConvidados = isNaN(novosConv) ? null : novosConv;
  const novoContrato = document.getElementById('ef-contrato').value.trim();

  if (!novaDataStr) return toast('Informe a data do evento.', 'erro');

  const novaData = new Date(novaDataStr + 'T12:00:00');

  /* Quantidades que a pessoa REALMENTE editou nesta tela (input marcado
     data-dirty no oninput). Só essas são aplicadas — o resto dos itens fica
     com o valor fresco do servidor, pra não reverter alteração feita em
     paralelo (outra tela, outra pessoa, separador). */
  const editadasPorNome = {};
  document.querySelectorAll('#ef-itens .item-row').forEach(row => {
    const inp  = row.querySelector('.qty-input');
    const nome = row.querySelector('.item-nome')?.textContent || '';
    if (inp && inp.dataset.dirty && nome) {
      editadasPorNome[nome] = parseFloat(String(inp.value).replace(',', '.')) || 0;
    }
  });

  /* Base = festa fresca do servidor (nunca só festaAtual, que pode estar
     defasado). Preserva separado/qtdSeparada/etc. de cada item. */
  const festaFresca = await buscarFestaPorId(festaEditandoId);
  const baseItens   = festaFresca?.itens || festaAtual.itens || [];
  const nomesRemover = new Set(
    [..._efItensRemovidos].map(i => (festaAtual.itens || [])[i]?.nome).filter(Boolean)
  );

  const alteracoes  = [];
  const itensAtuais = [];
  baseItens.forEach(item => {
    if (nomesRemover.has(item.nome)) {
      alteracoes.push({ campo: item.nome, de: item.qtdNecessaria, para: 'Item removido' });
      return;
    }
    if (Object.prototype.hasOwnProperty.call(editadasPorNome, item.nome)) {
      const novaQtd = editadasPorNome[item.nome];
      if (novaQtd !== item.qtdNecessaria) {
        alteracoes.push({ campo: item.nome, de: item.qtdNecessaria, para: novaQtd });
      }
      itensAtuais.push({ ...item, qtdNecessaria: novaQtd });
    } else {
      itensAtuais.push({ ...item });
    }
  });
  _efItensExtras.forEach(item => {
    const { _novo, ...itemLimpo } = item;
    const novaQtd = Object.prototype.hasOwnProperty.call(editadasPorNome, item.nome)
      ? editadasPorNome[item.nome]
      : (parseFloat(item.qtdNecessaria) || 0);
    alteracoes.push({ campo: item.nome, de: 'Item adicionado', para: novaQtd });
    itensAtuais.push({ ...itemLimpo, qtdNecessaria: novaQtd });
  });

  /* Verificar mudança de data */
  const dataAtual = normalizarData(festaAtual.data);
  const dataNova  = novaDataStr;
  if (dataAtual !== dataNova) {
    alteracoes.push({ campo: 'Data', de: dataAtual, para: dataNova });
  }
  if ((festaAtual.hora || '') !== novaHora) {
    alteracoes.push({ campo: 'Horario', de: festaAtual.hora || '—', para: novaHora });
  }
  if ((festaAtual.tipoEvento || '') !== novoTipo) {
    alteracoes.push({ campo: 'Tipo de Evento', de: festaAtual.tipoEvento || '—', para: novoTipo || '—' });
  }
  if ((festaAtual.convidados ?? null) !== novosConvidados) {
    alteracoes.push({ campo: 'Convidados', de: festaAtual.convidados ?? '—', para: novosConvidados ?? '—' });
  }
  if ((festaAtual.contrato || '') !== novoContrato) {
    alteracoes.push({ campo: 'Contrato', de: festaAtual.contrato || '—', para: novoContrato || '—' });
  }

  if (!alteracoes.length) {
    try { await atualizarFesta(festaEditandoId, { editandoAgora: null }); } catch(_) {}
    toast('Nenhuma alteracao detectada.', 'sucesso');
    _efItensExtras = [];
    _efItensRemovidos = new Set();
    setTimeout(() => goBack(), 800);
    return;
  }

  try {
    await editarFestaDados(
      festaEditandoId,
      { data: novaData, hora: novaHora, tipoEvento: novoTipo, convidados: novosConvidados, contrato: novoContrato, itens: itensAtuais },
      alteracoes,
      usuarioAtual.nome
    );

    /* Liberar separador */
    try { await atualizarFesta(festaEditandoId, { editandoAgora: null }); } catch(_) {}

    _autoCriarConfigsDeItensPDF(itensAtuais);
    _efItensExtras = [];
    _efItensRemovidos = new Set();

    /* Atualiza o cache de festas na hora (sem esperar o próximo carregarCEO)
       pra Produção refletir as novas quantidades imediatamente, mesmo que o
       listener de festas tenha ficado parado enquanto esta tela estava aberta. */
    const idxCache = todasFestasCache.findIndex(f => f.id === festaEditandoId);
    if (idxCache !== -1) {
      todasFestasCache[idxCache] = {
        ...todasFestasCache[idxCache],
        data: novaData, hora: novaHora, tipoEvento: novoTipo,
        convidados: novosConvidados, contrato: novoContrato, itens: itensAtuais,
      };
      renderizarProducaoCEO();
    }

    const msg = alteracoes.length
      ? `Alteracoes salvas. ${alteracoes.length} campo(s) modificado(s).`
      : 'Nenhuma alteracao detectada.';
    toast(msg, 'sucesso');
    setTimeout(() => goBack(), 1200);

  } catch (e) {
    console.error(e);
    toast('Erro ao salvar alteracoes.', 'erro');
  }
}

async function avancarParaRetorno(id) {
  if (!podeFinalizarEtapa()) { toast('Só o coordenador finaliza.', 'aviso'); return; }
  if (!confirm('Confirmar que a festa encerrou e iniciar o processo de retorno?')) return;
  try {
    await atualizarFesta(id, { status: 'retorno', festaFim: firebase.firestore.FieldValue.serverTimestamp() });
    toast('Festa enviada para Retorno.', 'sucesso');
    abrirRetorno(id);
  } catch (e) {
    console.error(e);
    toast('Erro ao atualizar status.', 'erro');
  }
}

/* ══════════════════════════════════════════════════
   CEO — GERENCIAMENTO DE USUÁRIOS
══════════════════════════════════════════════════ */

const ROLE_LABELS = { colaborador: 'Colaborador', coordenador: 'Coordenador', ceo: 'CEO / Administrador' };

function abrirUsuarios() {
  historico = ['tela-inicial', 'tela-ceo', 'tela-lista-festas'];
  mostrarTela('tela-usuarios', 'Usuários');
  carregarUsuarios();
  carregarAcessoGestao();
}

/* Conta do Separação no Firebase da Gestão (12-29) — ver config.js. */
async function carregarAcessoGestao() {
  const st = document.getElementById('acg-status');
  if (!st) return;
  st.textContent = 'Carregando...';
  try {
    const d = await db.collection('acesso_gestao').doc('conta').get();
    const c = d.exists ? d.data() : {};
    document.getElementById('acg-email').value = c.email || '';
    document.getElementById('acg-senha').value = '';
    document.getElementById('acg-senha').placeholder = c.senha ? 'salva (deixe vazio para manter)' : 'senha da conta';
    const g = appGestao && firebase.auth(appGestao).currentUser;
    st.textContent = !c.email ? 'Ainda não configurada: o Separação está lendo a Gestão como anônimo.'
      : (g && !g.isAnonymous ? 'Conectado com a conta própria.' : 'Conta salva. Ainda não conectou nesta sessão.');
  } catch (e) { st.textContent = 'Erro ao ler: ' + (e.code || e.message || e); }
}

async function salvarAcessoGestao() {
  const st = document.getElementById('acg-status');
  const email = document.getElementById('acg-email').value.trim();
  let senha = document.getElementById('acg-senha').value;
  if (!email) { toast('Informe o e-mail.', 'erro'); return; }
  try {
    if (!senha) {
      const d = await db.collection('acesso_gestao').doc('conta').get();
      senha = d.exists && d.data().email === email ? d.data().senha : '';
    }
    if (!senha) { toast('Informe a senha.', 'erro'); return; }
    st.textContent = 'Testando...';
    await firebase.auth(appGestao).signInWithEmailAndPassword(email, senha);
    const teste = await dbGestao.collection('dados').doc('fichas').get();
    await db.collection('acesso_gestao').doc('conta').set({
      email, senha,
      atualizadoEm: new Date().toISOString(),
      atualizadoPor: (usuarioAtual && usuarioAtual.nome) || ''
    });
    _gestaoAuthProm = Promise.resolve(true);
    _gestaoAuthUidSep = firebase.auth().currentUser && firebase.auth().currentUser.uid;
    document.getElementById('acg-senha').value = '';
    st.textContent = 'Conectado e salvo. Leitura da Gestão ' + (teste.exists ? 'funcionando.' : 'ok (fichas vazias).');
    toast('Conexão com a Gestão salva.', 'sucesso');
  } catch (e) {
    const c = e.code || '';
    st.textContent = (c.indexOf('auth/') === 0)
      ? 'E-mail ou senha não conferem com a conta da Gestão. Nada foi salvo.'
      : 'Erro: ' + (c || e.message || e) + '. Nada foi salvo.';
  }
}

function filtrarUsuarios(valor) {
  _buscaUsuarios = valor;
  renderizarListaUsuarios();
}

function renderizarListaUsuarios() {
  const el = document.getElementById('usuarios-lista');
  if (!el) return;
  const busca = _buscaUsuarios.toLowerCase().trim();
  const lista = busca
    ? _usuariosCache.filter(u => (u.nome || '').toLowerCase().includes(busca))
    : _usuariosCache;
  if (!lista.length) { el.innerHTML = estadoVazio('Nenhum usuário encontrado.'); return; }
  el.innerHTML = lista.map(u => {
    const rolesTexto = (u.roles || [u.role]).map(r => ROLE_LABELS[r] || r).join(', ');
    const bloqueado  = u.ativo === false;
    return `
      <div class="usuario-row"${bloqueado ? ' style="opacity:.6"' : ''}>
        <div class="usuario-info">
          <div class="usuario-nome">${_escHtml(u.nome)}${bloqueado ? ' <span style="font-size:12px;color:var(--vermelho)">(bloqueado)</span>' : ''}${u.senhaHash ? ' <span style="font-size:12px;color:var(--vermelho)">(precisa de senha nova: toque em Editar)</span>' : ''}</div>
          <div class="usuario-role">${_escHtml(rolesTexto)}</div>
        </div>
        <div class="usuario-acoes">
          <button class="btn-secundario" onclick="abrirFormUsuario('${u.id}')">Editar</button>
          ${u.id !== usuarioAtual.id
            ? `<button class="btn-perigo" onclick="confirmarDeletarUsuario('${u.id}','${_esc(u.nome)}')">Remover</button>`
            : '<span style="font-size:12px;color:var(--cinza-400)">Você</span>'
          }
        </div>
      </div>`;
  }).join('');
}

async function carregarUsuarios() {
  const el = document.getElementById('usuarios-lista');
  el.innerHTML = '<div class="estado-vazio"><p>Carregando...</p></div>';
  try {
    const usuarios = await listarUsuarios();
    _usuariosCache = usuarios;
    garantirAliasLogin(usuarios).catch(e => console.error('Alias de login:', e));
    if (!usuarios.length) {
      el.innerHTML = estadoVazio('Nenhum usuário cadastrado.');
      return;
    }
    renderizarListaUsuarios();
  } catch(e) { el.innerHTML = estadoVazio('Erro ao carregar.'); }
}

/* Usuário em edição (null = cadastro novo). */
let _usuarioEditando = null;

function abrirFormUsuario(id) {
  const u = id ? _usuariosCache.find(x => x.id === id) : null;
  _usuarioEditando = u || null;
  const roles = u ? (u.roles || [u.role]) : [];

  document.getElementById('fu-nome').value     = u ? u.nome : '';
  document.getElementById('fu-senha').value    = '';
  document.getElementById('fu-confirma').value = '';
  document.querySelectorAll('input[name="fu-roles"]').forEach(cb => cb.checked = roles.includes(cb.value));
  document.getElementById('fu-ativo').checked  = !u || u.ativo !== false;
  document.getElementById('fu-ativo-grupo').classList.toggle('hidden', !u);
  document.getElementById('fu-senha-aviso').classList.toggle('hidden', !u);
  document.getElementById('fu-senha-label').textContent    = u ? 'Nova senha' : 'Senha *';
  document.getElementById('fu-confirma-label').textContent = u ? 'Confirmar nova senha' : 'Confirmar senha *';
  const titulo = u ? 'Editar Usuário' : 'Novo Usuário';
  document.getElementById('form-usuario-titulo').textContent = titulo;

  historico.push('tela-form-usuario');
  mostrarTela('tela-form-usuario', titulo);
}

function _voltarParaListaUsuarios() {
  setTimeout(() => {
    historico.pop();
    mostrarTela('tela-usuarios', 'Usuários');
    carregarUsuarios();
  }, 1000);
}

async function _salvarEdicaoUsuario(u, nome, roles, senha, confirma) {
  const ativo   = document.getElementById('fu-ativo').checked;
  const ehVoce  = u.id === usuarioAtual.id;

  if (senha || confirma) {
    if (senha.length < 6)   return toast('Senha deve ter ao menos 6 caracteres.', 'erro');
    if (senha !== confirma) return toast('As senhas nao coincidem.', 'erro');
  }
  if (ehVoce && !ativo)              return toast('Voce nao pode bloquear o seu proprio acesso.', 'erro');
  if (ehVoce && !roles.includes('ceo')) return toast('Voce nao pode tirar o seu proprio acesso de CEO / Administrador.', 'erro');
  if (ehVoce && senha) return toast('Para trocar a sua propria senha use o botao "Senha" no topo.', 'erro');

  if (normalizarNomeUsuario(nome) !== normalizarNomeUsuario(u.nome)) {
    const outro = _usuariosCache.find(x => x.id !== u.id && normalizarNomeUsuario(x.nome) === normalizarNomeUsuario(nome));
    if (outro) return toast('Ja existe um usuario com esse nome.', 'erro');
  }

  try {
    await atualizarAcessoUsuario(u, { nome, roles, ativo });
    if (senha) {
      const role = roles.includes('ceo') ? 'ceo' : roles.includes('coordenador') ? 'coordenador' : 'separador';
      const atualizado = { ...u, nome, nomeKey: normalizarNomeUsuario(nome), roles, role, ativo,
        authEmail: nome !== u.nome ? emailAuthDoUsuario(u) : u.authEmail };
      if (!atualizado.authEmail) delete atualizado.authEmail;
      await redefinirSenhaUsuario(atualizado, senha);
    }
    if (ehVoce) {
      usuarioAtual = { ...usuarioAtual, nome, roles };
      document.getElementById('header-usuario').textContent = nome;
    }
    toast(senha ? `Acesso e senha de "${nome}" atualizados.` : `Acesso de "${nome}" atualizado.`, 'sucesso');
    _voltarParaListaUsuarios();
  } catch (e) {
    console.error(e);
    toast('Erro ao atualizar usuario.', 'erro');
  }
}

async function salvarUsuario() {
  const nome     = document.getElementById('fu-nome').value.trim();
  const senha    = document.getElementById('fu-senha').value;
  const confirma = document.getElementById('fu-confirma').value;
  const roles    = Array.from(document.querySelectorAll('input[name="fu-roles"]:checked'))
                        .map(cb => cb.value);

  if (!nome)              return toast('Informe o nome.', 'erro');
  if (!roles.length)      return toast('Selecione ao menos uma funcao.', 'erro');

  if (_usuarioEditando) return _salvarEdicaoUsuario(_usuarioEditando, nome, roles, senha, confirma);

  if (senha.length < 6)   return toast('Senha deve ter ao menos 6 caracteres.', 'erro');
  if (senha !== confirma) return toast('As senhas nao coincidem.', 'erro');

  const existente = _usuariosCache.some(x => normalizarNomeUsuario(x.nome) === normalizarNomeUsuario(nome));
  if (existente) return toast('Ja existe um usuario com esse nome.', 'erro');

  try {
    await criarUsuario(nome, senha, roles);
    toast(`Usuario "${nome}" criado com sucesso.`, 'sucesso');
    setTimeout(() => {
      historico.pop();
      mostrarTela('tela-usuarios', 'Usuários');
      carregarUsuarios();
    }, 1000);
  } catch (e) {
    console.error(e);
    if (e.code === 'auth/email-already-in-use') {
      toast('Ja existe uma conta com esse nome (pode ser uma conta orfa de uma tentativa anterior). Apague-a em Firebase Console > Authentication > Users antes de tentar de novo.', 'erro');
    } else {
      toast('Erro ao criar usuario.', 'erro');
    }
  }
}

async function confirmarDeletarUsuario(id, nome) {
  if (!confirm(`Remover o usuario "${nome}"? Esta acao nao pode ser desfeita.`)) return;
  try {
    await deletarUsuario(id, nome);
    toast(`Usuario "${nome}" removido.`, 'sucesso');
    carregarUsuarios();
  } catch (e) {
    console.error(e);
    toast('Erro ao remover usuario.', 'erro');
  }
}

/* ══════════════════════════════════════════════════
   IMPORTAÇÃO DE ORDEM DE SEPARACAO (PDF)
══════════════════════════════════════════════════ */

pdfjsLib.GlobalWorkerOptions.workerSrc =
  'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js';

async function processarArquivoOR(input) {
  const file = input.files[0];
  if (!file) return;
  input.value = '';

  toast('Lendo PDF...', 'info');

  try {
    const linhas = await extrairLinhasPDF(file);
    const dados  = parsearOR(linhas);

    if (!dados.itens.length) {
      toast('Nenhum item encontrado. Verifique se o PDF esta no formato correto.', 'aviso');
      return;
    }

    preencherFormularioImport(dados);
    toast(`${dados.itens.length} itens importados com sucesso.`, 'sucesso');

  } catch (e) {
    console.error('Erro ao importar PDF:', e);
    toast('Erro ao ler o PDF. Verifique o arquivo e tente novamente.', 'erro');
  }
}

async function extrairLinhasPDF(file) {
  const arrayBuffer = await file.arrayBuffer();
  const pdf = await pdfjsLib.getDocument({ data: arrayBuffer }).promise;

  const linhas = [];

  for (let num = 1; num <= pdf.numPages; num++) {
    const page     = await pdf.getPage(num);
    const content  = await page.getTextContent();
    const viewport = page.getViewport({ scale: 1 });
    const larguraPagina = viewport.width || 595;

    const itens = content.items
      .filter(it => it && typeof it.str === 'string' && Array.isArray(it.transform))
      .map(it => ({
        x:   it.transform[4],
        y:   Math.round(it.transform[5]),
        w:   it.width || 0,
        txt: it.str.trim(),
      }))
      .filter(it => it.txt.length > 0);

    if (!itens.length) continue;

    /* ── Detectar layout em 2 colunas ─────────────────────────────────
       A Folha de Separação nova (impressão A4) sai em 2 colunas. O pdf.js
       lê o texto por altura (y), então itens da coluna esquerda e da
       direita que estão na mesma linha vêm grudados
       ("Bartender 10 UN LARANJA BAHIA"). Aqui a gente acha onde a 2ª
       coluna começa (um x, no meio da página, onde MUITOS itens se
       alinham — os nomes de item da coluna direita) e separa o texto por
       coluna: coluna esquerda inteira (de cima a baixo), depois a
       direita. Se não achar, processa como coluna única (formato antigo). */
    const freqX = {};
    itens.forEach(it => {
      const bucket = Math.round(it.x / 4) * 4;
      freqX[bucket] = (freqX[bucket] || 0) + 1;
    });
    const freqEmTorno = x => (freqX[x - 4] || 0) + (freqX[x] || 0) + (freqX[x + 4] || 0);
    let fronteiraX = null;
    Object.keys(freqX).map(Number).sort((a, b) => a - b).forEach(x => {
      if (fronteiraX == null &&
          x > larguraPagina * 0.42 &&
          x < larguraPagina * 0.66 &&
          freqEmTorno(x) >= 5) {
        fronteiraX = x;
      }
    });

    /* Confirmar que é 2 colunas de verdade: precisa ter várias linhas com um
       NOME (não só "SAÍDA/VOLTA/QTD") começando na fronteira. Evita falso
       positivo em folha de 1 coluna com as colunas Saída/Volta vazias. */
    if (fronteiraX != null) {
      const RUIDO_COLUNA = /^(SA[ÍI]DA|SAIDA|EXTRAS|VOLTA|QTD|ITEM|UN)$/i;
      const linhasComNomeNaFronteira = new Set();
      itens.forEach(it => {
        if (Math.abs(it.x - fronteiraX) <= 12 && /[A-Za-zÀ-ÿ]{3,}/.test(it.txt) && !RUIDO_COLUNA.test(it.txt)) {
          linhasComNomeNaFronteira.add(it.y);
        }
      });
      if (linhasComNomeNaFronteira.size < 5) fronteiraX = null;
    }

    const juntar = arr => arr
      .slice()
      .sort((a, b) => a.x - b.x)
      .map(i => i.txt)
      .join(' ')
      .replace(/\s+/g, ' ')
      .trim();

    const grupos = {};
    itens.forEach(it => { (grupos[it.y] = grupos[it.y] || []).push(it); });

    /* Linhas full-width (cabeçalhos) entram no fluxo principal na ordem certa;
       linhas de corpo em 2 colunas vão pra 2 baldes — esquerda toda, depois
       direita toda. */
    const linhasEsq = [], linhasDir = [];
    Object.keys(grupos).map(Number).sort((a, b) => b - a).forEach(y => {
      const g = grupos[y];

      if (fronteiraX == null) {
        const l = juntar(g);
        if (l) linhasEsq.push(l);
        return;
      }

      const esq = g.filter(it => it.x <  fronteiraX - 2);
      const dir = g.filter(it => it.x >= fronteiraX - 2);

      /* Só é linha de 2 colunas se o texto da direita COMEÇA alinhado com a
         fronteira (é a coluna direita de verdade). Cabeçalho largo tem texto
         corrido passando pela fronteira em qualquer x → não divide. */
      const iniDir = dir.length ? Math.min(...dir.map(it => it.x)) : Infinity;
      const ehLinha2Colunas = esq.length && dir.length && Math.abs(iniDir - fronteiraX) <= 12;

      if (ehLinha2Colunas) {
        const e = juntar(esq), d = juntar(dir);
        if (e) linhasEsq.push(e);
        if (d) linhasDir.push(d);
      } else if (!esq.length && dir.length) {
        const d = juntar(dir);
        if (d) linhasDir.push(d);
      } else {
        const l = juntar(g);
        if (l) linhasEsq.push(l);
      }
    });

    linhas.push(...linhasEsq, ...linhasDir);
  }

  return linhas;
}

/* Junta linhas de nome que o PDF quebrou em duas (coluna estreita da folha
   nova): "TEQUILA JOSE CUERVO ESPECIAL OURO -" + "750ML (Consignado) 24 UN".
   Uma linha "solta" (não é item, não é cabeçalho) só é tratada como
   categoria se a próxima linha for o cabeçalho de coluna "ITEM QTD SAÍDA
   VOLTA" ou se ela for uma categoria conhecida — senão a gente tenta juntar
   com a(s) linha(s) seguinte(s) até formar um item. */
const _CATEGORIAS_FOLHA_CONHECIDAS = new Set([
  'EQUIPE','EQUIPE HORTIFRUTI','COPOS E TACAS','XAROPES','BEBIDAS NAO ALCOOLIC',
  'BEBIDAS NAO ALCOOLICAS','BEBIDAS ALCOOLICAS','DESCARTAVEIS','HORTIFRUTI',
  'PRODUCAO','SODAS E ESPUMAS','MIX','MATERIAL','ESPECIARIAS','KIT BARTENDER',
  'GELO','COQUETEIS','SHOTS','MIX ARTESANAL','MATERIAL ESPECIARIAS',
]);

function _mesclarLinhasQuebradasPDF(linhas, RE_ITEM, RE_ITEM_NOVO) {
  const temItem = l => RE_ITEM.test(l) || RE_ITEM_NOVO.test(l);
  const ehCabecalhoColuna = l =>
    (/^ITEM\b/i.test(l) && /\bQTD\b/i.test(l)) ||
    /^(ITEM|QTD|SA[ÍI]DA|VOLTA|EXTRAS)$/i.test(l.trim());
  const ehCabecalhoDoc = l =>
    /^FOLHA\s+DE\s+SEPARA/i.test(l) ||
    /\bData\s*:/i.test(l) || /\bLocal\s*:/i.test(l) || /\bHor[aá]rio\s*:/i.test(l) ||
    /\bConvidados\s*:/i.test(l) || /\bOR\s*\d/i.test(l) ||
    /Impress[oa]\s+em/i.test(l) || /Quebras\s+no\s+transporte/i.test(l) ||
    /^\d{2}\/\d{2}\/\d{4}/.test(l) || /^Separa[çc][aã]o\s*[—–-]/i.test(l);
  const ehCategoriaConhecida = l => {
    const norm = normalizarNomeItem(l).replace(/_/g, ' ').toUpperCase().trim();
    if (_CATEGORIAS_FOLHA_CONHECIDAS.has(norm)) return true;
    return (categoriasCache || []).some(c =>
      normalizarNomeItem(c.nome || '').replace(/_/g, ' ').toUpperCase().trim() === norm);
  };

  const out = [];
  for (let i = 0; i < linhas.length; i++) {
    const atual = (linhas[i] || '').trim();
    if (!atual) continue;
    if (temItem(atual) || ehCabecalhoColuna(atual) || ehCabecalhoDoc(atual) || ehCategoriaConhecida(atual)) {
      out.push(atual);
      continue;
    }

    let j = i + 1;
    while (j < linhas.length && !(linhas[j] || '').trim()) j++;
    const proxima = j < linhas.length ? linhas[j].trim() : '';

    if (!proxima || ehCabecalhoColuna(proxima) || ehCabecalhoDoc(proxima)) {
      out.push(atual);
      continue;
    }

    /* tenta juntar atual + próxima(s) até virar um item (no máx. 2 junções) */
    let buffer = atual, k = j, juntou = false;
    for (let passo = 0; passo < 2 && k < linhas.length; k++) {
      const cand = (linhas[k] || '').trim();
      if (!cand) continue;
      if (ehCabecalhoColuna(cand) || ehCabecalhoDoc(cand) || ehCategoriaConhecida(cand)) break;
      buffer = (buffer + ' ' + cand).replace(/\s+/g, ' ').trim();
      passo++;
      if (temItem(buffer)) { juntou = true; k++; break; }
    }
    if (juntou) { out.push(buffer); i = k - 1; }
    else out.push(atual);
  }
  return out;
}

function parsearOR(linhas) {
  const resultado = { evento: '', cliente: '', data: '', hora: '', local: '', convidados: null, or: '', itens: [] };

  // Formato antigo: "12 UN Nome do item" (qtd + unidade primeiro)
  const RE_ITEM       = /^(\d+(?:[.,]\d+)?)\s*(UN|PCT|CX|KG|L|LT|GF|FR|PC|ML|FD|BND|SC|GR|MT|PAR)\b\s*(.+)/i;
  // Formato novo: "Nome do item 12 UN" (qtd + unidade no final da linha)
  const RE_ITEM_NOVO  = /^(.+?)\s+(\d+(?:[.,]\d+)?)\s*(UN|PCT|CX|KG|L|LT|GF|FR|PC|ML|FD|BND|SC|GR|MT|PAR)\s*$/i;
  const RE_COLUNA     = /^(Sa[íi]da|Extras|Volta)$/i;
  const RE_DATA       = /(\d{2})\/(\d{2})\/(\d{4})/;
  // Formato novo: "FOLHA DE SEPARAÇÃO — Nome do Evento/Cliente"
  const RE_TITULO     = /^FOLHA\s+DE\s+SEPARA[ÇC][ÃA]O\s*[—–-]\s*(.+)/i;
  // Cabeçalho de página que se repete: "... Separação — Nome do Cliente"
  // (útil quando o título principal foi quebrado pela coluna estreita)
  const RE_TITULO_HDR = /Separa[çc][ãa]o\s*[—–-]\s*([A-Za-zÀ-ÿ][^|]+?)\s*$/i;

  const IGNORAR = [
    'Saída','Extras','Volta','SAÍDA','ITEM QTD SAÍDA VOLTA','Data de Impressão','SAIDA','EXTRAS','VOLTA',
    '1/3','2/3','3/3','1/2','2/2','1/1',
  ];

  // Juntar nomes que o PDF quebrou em 2 linhas (coluna estreita da folha nova)
  linhas = _mesclarLinhasQuebradasPDF(linhas, RE_ITEM, RE_ITEM_NOVO);

  let categoriaAtual = '';

  for (const linhaOriginal of linhas) {
    // Ignorar linhas de controle e cabecalhos de colunas
    if (IGNORAR.some(ig => linhaOriginal.includes(ig))) continue;
    if (RE_COLUNA.test(linhaOriginal.trim())) continue;

    const linha = linhaOriginal.trim();

    // OR number
    const matchOR = linha.match(/\bOR\s*(\d+)\b/i);
    if (matchOR && !resultado.or) {
      resultado.or = matchOR[1];
    }

    // Formato novo: "FOLHA DE SEPARAÇÃO — Nome do Evento/Cliente"
    const matchTitulo = linha.match(RE_TITULO);
    if (matchTitulo) {
      const nome = matchTitulo[1].trim();
      if (nome) {
        resultado.evento  = resultado.evento  || nome;
        resultado.cliente = resultado.cliente || nome;
      }
      continue;
    }

    // Cabeçalho de página repetido ("... Separação — Nome") — usado como reforço
    // do nome (o título de cima às vezes vem cortado pela coluna estreita).
    if (!/about:blank/i.test(linha) && !/FOLHA\s+DE\s+SEPARA/i.test(linha)) {
      const matchTitHdr = linha.match(RE_TITULO_HDR);
      if (matchTitHdr) {
        const nomeHdr = matchTitHdr[1].trim().replace(/\s+\d+\/\d+$/, '').trim();
        // só usa se for mais completo que o que já temos
        if (nomeHdr.length > (resultado.evento || '').length) {
          resultado.evento  = nomeHdr;
          resultado.cliente = nomeHdr;
        }
        continue;
      }
    }

    // Cabecalho: CLIENTE
    if (/^CLIENTE\s*:/i.test(linha)) {
      resultado.cliente = linha.replace(/^CLIENTE\s*:\s*/i, '').trim();
      continue;
    }

    // Cabecalho: EVENTO
    if (/^EVENTO\s*:/i.test(linha)) {
      let ev = linha.replace(/^EVENTO\s*:\s*/i, '').trim();
      // Remover "Evento: - " prefixo se existir
      ev = ev.replace(/^Evento\s*:\s*-?\s*/i, '').trim();
      resultado.evento = ev;
      continue;
    }

    // Cabecalho: Data / Local / Horario — formato antigo (linhas separadas)
    // ou formato novo, combinados numa linha só:
    // "Data: 28/08/2026 | Local: Espaço By Bia: R. ... | Horário: 17:00 às 22:00"
    if (/\bData\s*:/i.test(linha) || /\bLocal\s*:/i.test(linha) || /\bHor[aá]rio\s*:/i.test(linha)) {
      if (!resultado.data) {
        const mData = linha.match(RE_DATA);
        if (mData) resultado.data = `${mData[3]}-${mData[2]}-${mData[1]}`;
      }

      if (!resultado.local) {
        const mLocal = linha.match(/Local\s*:\s*(.+?)(?:\s*\|\s*Hor[aá]rio\s*:|\s*$)/i);
        if (mLocal) resultado.local = mLocal[1].trim();
      }

      if (!resultado.hora) {
        const mHora = linha.match(/Hor[aá]rio\s*:\s*(\d{1,2}):(\d{2})/i);
        if (mHora) resultado.hora = `${mHora[1].padStart(2,'0')}:${mHora[2]}`;
      }
      continue;
    }

    // Formato novo: "Convidados: 110 | Equipe: 4 | Bartenders: 3"
    if (/\bConvidados\s*:/i.test(linha)) {
      const mConv = linha.match(/Convidados\s*:\s*(\d+)/i);
      if (mConv) resultado.convidados = parseInt(mConv[1], 10);
      continue;
    }

    // Tentativa de extrair item com quantidade e unidade
    // (tenta formato antigo "12 UN Nome" primeiro, depois novo "Nome 12 UN")
    const matchItemAntigo = linha.match(RE_ITEM);
    const matchItemNovo   = matchItemAntigo ? null : linha.match(RE_ITEM_NOVO);
    if (matchItemAntigo || matchItemNovo) {
      const [, qtdStr, unidade, nomeRaw] = matchItemAntigo
        ? matchItemAntigo
        : [null, matchItemNovo[2], matchItemNovo[3], matchItemNovo[1]];

      // Limpar nome: remover marcadores, cabeçalhos de coluna e números soltos no final
      // (números soltos são valores das colunas Saída/Extras/Volta mesclados na linha)
      const nome = nomeRaw
        .replace(/\*\*/g, '')
        .replace(/\s+(Sa[íi]da|Extras|Volta)\s*.*$/i, '')
        .replace(/(?:\s+\d+(?:[.,]\d+)?)+\s*$/, '')
        .trim();

      if (nome.length > 1) {
        /* Detectar sufixo de fornecimento (consignado, cliente, romero…) */
        let fornecimento = '';
        const nomeNorm = normalizarNomeItem(nome);
        for (const suf of SUFIXOS_FORNECIMENTO) {
          if (nomeNorm.endsWith('_' + suf)) { fornecimento = suf; break; }
        }

        resultado.itens.push({
          id:            `item-${Date.now()}-${Math.random().toString(36).slice(2,7)}`,
          nome,
          categoria:     categoriaAtual,
          fornecimento,
          qtdNecessaria: parseFloat(qtdStr.replace(',', '.')),
          unidade:       unidade.toUpperCase(),
          qtdSeparada:   0,
          qtdConferida:  0,
          qtdRetorno:    0,
          qtdGalpao:     0,
          qtdDanificada: 0,
        });
      }
      continue;
    }

    // Detectar cabecalho de categoria: linha em maiusculas sem digitos no inicio
    const somenteLetras = linha.replace(/[^A-Za-zÀ-ÿ\s]/g, '').trim();
    if (
      somenteLetras.length > 2 &&
      somenteLetras === somenteLetras.toUpperCase() &&
      !/^\d/.test(linha) &&
      linha.length < 80
    ) {
      // Verificar se o PDF fundiu um cabeçalho de categoria com o primeiro item da seção
      // Ex: "BEBIDAS ALCOOLICAS 10 UN VINHO TINTO" → categoria + item na mesma linha
      const RE_CAT_EMBUTIDA = /^([A-Za-zÀ-ÿ][A-Za-zÀ-ÿ\s\/\-]*?)\s+(\d+(?:[.,]\d+)?)\s+(UN|PCT|CX|KG|L|LT|GF|FR|PC|ML|FD|BND|SC|GR|MT|PAR)\b\s*(.+)/i;
      const matchEmb = linha.match(RE_CAT_EMBUTIDA);
      if (matchEmb) {
        const [, catPart, qtdStr, unidade, nomeRaw] = matchEmb;
        const catCheck = catPart.replace(/[^A-Za-zÀ-ÿ\s]/g, '').trim();
        if (catCheck.length > 2 && catCheck === catCheck.toUpperCase()) {
          categoriaAtual = catPart.trim();
          const nome = nomeRaw
            .replace(/\*\*/g, '')
            .replace(/\s+(Sa[íi]da|Extras|Volta)\s*.*$/i, '')
            .replace(/(?:\s+\d+(?:[.,]\d+)?)+\s*$/, '')
            .trim();
          if (nome.length > 1) {
            let fornecimento = '';
            const nomeNorm = normalizarNomeItem(nome);
            for (const suf of SUFIXOS_FORNECIMENTO) {
              if (nomeNorm.endsWith('_' + suf)) { fornecimento = suf; break; }
            }
            resultado.itens.push({
              id:            `item-${Date.now()}-${Math.random().toString(36).slice(2,7)}`,
              nome,
              categoria:     categoriaAtual,
              fornecimento,
              qtdNecessaria: parseFloat(qtdStr.replace(',', '.')),
              unidade:       unidade.toUpperCase(),
              qtdSeparada:   0, qtdConferida: 0, qtdRetorno: 0, qtdGalpao: 0, qtdDanificada: 0,
            });
          }
          continue;
        }
      }
      categoriaAtual = linha.trim();
    }
  }

  return resultado;
}

function preencherFormularioImport(dados) {
  // Preencher campos do formulario
  if (dados.evento)     document.getElementById('cf-nome').value       = dados.evento;
  if (dados.cliente)    document.getElementById('cf-cliente').value    = dados.cliente;
  if (dados.data)       document.getElementById('cf-data').value       = dados.data;
  if (dados.hora)       document.getElementById('cf-hora').value       = dados.hora;
  if (dados.local)      document.getElementById('cf-local').value      = dados.local;
  if (dados.convidados) document.getElementById('cf-convidados').value = dados.convidados;

  // Limpar lista e popular com itens importados, agrupados por categoria
  const lista = document.getElementById('itens-criar-lista');
  lista.innerHTML = '';

  let categoriaAtual = '';

  dados.itens.forEach(item => {
    // Separador de categoria
    if (item.categoria && item.categoria !== categoriaAtual) {
      categoriaAtual = item.categoria;
      const sep = document.createElement('div');
      sep.className   = 'categoria-separador';
      sep.textContent = item.categoria;
      lista.appendChild(sep);
    }

    const row = document.createElement('div');
    row.className = 'item-criar-row';
    /* Guardar categoria e fornecimento no dataset para uso ao salvar */
    row.dataset.categoria    = item.categoria || '';
    row.dataset.fornecimento = item.fornecimento || '';

    const badgeForn = item.fornecimento
      ? `<span class="badge-fornecimento badge-forn-${_escHtml(item.fornecimento)}">${_escHtml(item.fornecimento)}</span>`
      : '';

    row.innerHTML = `
      <input type="text"   value="${_escHtml(item.nome)}" placeholder="Nome do item" />
      <input type="number" value="${item.qtdNecessaria}" placeholder="0" />
      <input type="text"   value="${_escHtml(item.unidade)}" placeholder="un" />
      ${badgeForn}
      <button class="btn-del-item" onclick="this.closest('.item-criar-row').remove()">x</button>
    `;
    lista.appendChild(row);
  });
}

/* ══════════════════════════════════════════════════
   FOTOS
══════════════════════════════════════════════════ */

const TIPO_PARA_ID = { separacao: 'sep', conferencia: 'conf', retorno: 'ret', consumo: 'cons', galpao: 'gal', reposicao: 'rep' };

function handleFotos(input, tipo) {
  const files = Array.from(input.files);
  if (!files.length) return;

  const inicio  = fotosCache[tipo].length;
  fotosCache[tipo] = [...fotosCache[tipo], ...files];
  const preview = document.getElementById(`preview-${TIPO_PARA_ID[tipo]}`);

  files.forEach((file, i) => {
    const reader = new FileReader();
    const idx    = inicio + i;
    reader.onload = e => {
      const wrap = document.createElement('div');
      wrap.className = 'foto-wrap';
      wrap.innerHTML = `
        <img src="${e.target.result}" class="foto-thumb" onclick="window.open(this.src,'_blank')">
        <button class="foto-del" onclick="removerFoto('${tipo}',${idx},this)">x</button>
      `;
      preview.appendChild(wrap);
    };
    reader.readAsDataURL(file);
  });

  if (tipo === 'consumo' || tipo === 'retorno') _enviarFotosGeraisRetorno(tipo, files, inicio);
}

function removerFoto(tipo, idx, btn) {
  fotosCache[tipo][idx] = null;
  btn.closest('.foto-wrap').remove();
}

/* ══════════════════════════════════════════════════
   HELPERS DE HTML
══════════════════════════════════════════════════ */

const STATUS_LABELS = {
  agendada: 'Agendada', separando: 'Separando', conferencia: 'Em Conferência',
  festa: 'Em Festa', retorno: 'Retorno',
  galpao: 'Conf. Galpão', concluida: 'Concluída', cancelada: 'Cancelada',
};

/* Festa cancelada some das telas de planejamento (Agenda, Produção,
   Separação, Compras, Estoque, Relatório) igual uma festa concluída — só
   continua aparecendo no histórico (aba "Todas" da lista de festas e no
   Detalhe dela mesma). */
function festaAtiva(f) {
  return f.status !== 'concluida' && f.status !== 'cancelada';
}

function htmlCardFesta(f, contexto) {
  let onclick = '';
  if (contexto === 'ceo') {
    /* CEO acessa conferência, retorno e galpão diretamente — igual ao coordenador */
    if      (f.status === 'conferencia') onclick = `abrirConferencia('${f.id}')`;
    else if (f.status === 'retorno')     onclick = `abrirRetorno('${f.id}')`;
    else if (f.status === 'galpao')      onclick = `abrirGalpao('${f.id}')`;
    else                                 onclick = `abrirDetalheFesta('${f.id}')`;
  } else if (contexto === 'colaborador') {
    onclick = `abrirSeparacao('${f.id}')`;
  } else if (contexto === 'coordenador') {
    if      (f.status === 'conferencia' || f.status === 'separando') onclick = `abrirConferencia('${f.id}')`;
    else if (f.status === 'festa')       onclick = `abrirDetalheFesta('${f.id}')`;
    else if (f.status === 'retorno')     onclick = `abrirRetorno('${f.id}')`;
    else if (f.status === 'galpao')      onclick = `abrirGalpao('${f.id}')`;
  }

  const MESES_ABR = ['JAN','FEV','MAR','ABR','MAI','JUN','JUL','AGO','SET','OUT','NOV','DEZ'];
  const DIAS_ABR  = ['Dom','Seg','Ter','Qua','Qui','Sex','Sáb'];

  let diaNum = '—', mesTxt = '', semTxt = '';
  if (f.data) {
    const d = toDate(f.data);
    if (!isNaN(d)) {
      diaNum = String(d.getDate()).padStart(2, '0');
      mesTxt = MESES_ABR[d.getMonth()];
      semTxt = DIAS_ABR[d.getDay()];
    }
  }

  const resumoEquipe = _resumoEquipeFesta(f);

  const infoEventoTxt  = _infoEventoTexto(f);
  const infoEventoHtml = infoEventoTxt ? `<div class="card-festa-meta">${infoEventoTxt}</div>` : '';

  return `
    <div class="card-festa st-${f.status}" onclick="${onclick}">
      <div class="card-festa-body">
        <div class="card-data-col">
          <div class="card-data-num">${diaNum}</div>
          <div class="card-data-mes">${mesTxt}</div>
          <div class="card-data-sem">${semTxt}</div>
        </div>
        <div class="card-corpo">
          <div class="card-festa-topo">
            <div class="card-festa-nome">${_escHtml(f.nome)}</div>
            <span class="badge badge-${f.status}">${_escHtml(STATUS_LABELS[f.status] || f.status)}</span>
            ${f.origemAuto ? `<span class="badge-ordem" title="Criada automaticamente a partir de um Contrato">Contrato</span>` : ''}
          </div>
          <div class="card-festa-meta">${_escHtml(f.cliente)}${f.hora ? ' — ' + _escHtml(f.hora) : ''}</div>
          ${infoEventoHtml}
          ${f.local ? `<div class="card-festa-meta">${_escHtml(f.local)}</div>` : ''}
          ${resumoEquipe ? `<div class="card-festa-meta">${_escHtml(resumoEquipe)}</div>` : ''}
          <div class="card-festa-rodape">
            <span>${(f.itens || []).length} itens</span>
            ${f.colaborador ? `<span>${_escHtml(f.colaborador)}</span>` : ''}
            ${(f.divergencias?.length > 0) ? `<span class="badge-divergencia-card">${f.divergencias.length} divergência${f.divergencias.length !== 1 ? 's' : ''}</span>` : ''}
          </div>
        </div>
      </div>
    </div>
  `;
}

/* Tipo de Evento + Convidados, formatados igual em toda tela que mostra
   dados da festa (card da lista, Separação/Conferência/Retorno/Galpão,
   Detalhe). String vazia quando nenhum dos dois está preenchido. */
function _infoEventoTexto(f) {
  const partes = [];
  if (f.tipoEvento) partes.push(_escHtml(f.tipoEvento));
  if (f.convidados != null) partes.push(`${f.convidados} convidados`);
  return partes.join(' · ');
}

function htmlInfoFesta(f) {
  const ehCEO = !!(usuarioAtual?.roles?.includes('ceo') || usuarioAtual?.role === 'ceo');
  const btnExcluir = (ehCEO && _podeExcluirFesta(f.nome, f.status))
    ? `<div style="margin-top:10px">
        <button class="btn-perigo" style="font-size:12px;padding:5px 12px"
          onclick="confirmarExcluirFesta('${f.id}','${_esc(f.nome)}','${f.status}')">
          Excluir Festa
        </button>
       </div>`
    : '';
  const infoEventoTxt = _infoEventoTexto(f);
  return `
    <h2>${_escHtml(f.nome)}</h2>
    <div class="info-linha">${_escHtml(f.cliente)}${f.data ? ' — ' + formatarData(f.data) : ''}</div>
    ${f.hora  ? `<div class="info-linha">${_escHtml(f.hora)}</div>` : ''}
    ${f.local ? `<div class="info-linha">${_escHtml(f.local)}</div>` : ''}
    ${infoEventoTxt ? `<div class="info-linha">${infoEventoTxt}</div>` : ''}
    ${f.obs   ? `<div class="info-linha" style="opacity:.75;font-size:12px;margin-top:6px">${_escHtml(f.obs)}</div>` : ''}
    ${btnExcluir}
  `;
}

/* Botão de gerar/reenviar o link de Conferência — precisa aparecer em toda
   tela onde o CEO possa estar acompanhando a festa (separação, conferência,
   retorno, galpão), não só nos Detalhes, senão fica sem como pegar o link
   depois que a festa avança de etapa. */
function htmlLinkConferenciaBtn(f) {
  if (!souCeo()) return '';
  return `
    <div class="detalhe-acoes" style="margin:8px 0 16px">
      <button class="btn-secundario" onclick="gerarELinkConferencia('${f.id}','${_esc(f.nome)}')">Link da festa para a equipe (24h)</button>
    </div>
  `;
}

function htmlInfoLinhas(f) {
  return [
    f.data        && `<div class="info-linha">${formatarData(f.data)}</div>`,
    f.hora        && `<div class="info-linha">${_escHtml(f.hora)}</div>`,
    f.cliente     && `<div class="info-linha">${_escHtml(f.cliente)}</div>`,
    f.local       && `<div class="info-linha">${_escHtml(f.local)}</div>`,
    _infoEventoTexto(f) && `<div class="info-linha">${_infoEventoTexto(f)}</div>`,
    f.colaborador && `<div class="info-linha">Colaborador: ${_escHtml(f.colaborador)}</div>`,
    f.coordenador && `<div class="info-linha">Coordenador: ${_escHtml(f.coordenador)}</div>`,
  ].filter(Boolean).join('');
}

function estadoVazio(msg) {
  return `<div class="estado-vazio"><p>${msg}</p></div>`;
}

/* ══════════════════════════════════════════════════
   TOAST
══════════════════════════════════════════════════ */

let _toastTimer;
function toast(msg, tipo = '') {
  const el = document.getElementById('toast');
  el.textContent = msg;
  el.className   = `toast ${tipo}`;
  el.classList.remove('hidden');
  clearTimeout(_toastTimer);
  _toastTimer = setTimeout(() => el.classList.add('hidden'), 3500);
}

/* ══════════════════════════════════════════════════
   LISTA DE PRODUÇÃO (tela-ceo)
══════════════════════════════════════════════════ */

function trocarAbaProducao(aba, btn) {
  abaProducaoAtual = aba;
  document.querySelectorAll('#producao-tabs .tab').forEach(b => b.classList.remove('ativo'));
  if (btn) btn.classList.add('ativo');
  renderizarProducaoCEO();
}

function trocarOrdemProducao(ordem, btn) {
  ordemProducaoAtual = ordem;
  document.querySelectorAll('#producao-ordem-tabs .tab').forEach(b => b.classList.remove('ativo'));
  if (btn) btn.classList.add('ativo');
  renderizarProducaoCEO();
}

function recarregarProducao() {
  carregarCEO();
}

/* Festas do período + itens agrupados (categoria ou prioridade) — usado pela
   tela e pela impressão, pra imprimir exatamente o que está na tela. */
function _dadosProducaoCEO(festasFora) {
  const hoje = new Date(); hoje.setHours(0, 0, 0, 0);
  /* Período: sem "De" definido cai no padrão (a partir de hoje). */
  const de  = _prodPeriodoDe  ? new Date(_prodPeriodoDe  + 'T00:00:00') : hoje;
  const ate = _prodPeriodoAte ? new Date(_prodPeriodoAte + 'T23:59:59') : null;

  let ativas = todasFestasCache.filter(f => {
    if (!festaAtiva(f)) return false;
    const d = toDate(f.data);
    if (isNaN(d)) return false;
    if (d < de) return false;
    if (ate && d > ate) return false;
    return true;
  });
  /* Impressão: festas desmarcadas na janela "O que imprimir" saem da conta. */
  const ativasPeriodo = ativas;
  if (festasFora) ativas = ativas.filter(f => !festasFora[f.id]);

  const todosItens = agregarItensFestas(ativas);

  /* Separar em: produção ativa, e não classificados (sem nenhum cadastro) */
  const itensProducao = todosItens.filter(item => {
    const cfg = buscarConfigItem(item.nomeKey);
    return cfg?.eProducao === true;
  });
  /* Só aparecem como "Não Classificados" itens que não têm NENHUM cadastro */
  const naoClas = todosItens.filter(item => !buscarConfigItem(item.nomeKey));

  /* Construir grupos conforme modo de ordenação */
  const grupos = {};

  const PRIOR_LABEL = { alta: 'Alta Prioridade', media: 'Média Prioridade', baixa: 'Baixa Prioridade' };
  const PRIOR_ORD   = { alta: 0, media: 1, baixa: 2 };

  /* Mapear ordens das categorias para exibição */
  const catOrdem = {};
  categoriasCache.forEach((c, i) => { catOrdem[c.nome] = c.ordem || (i + 1); });

  itensProducao.forEach(item => {
    const cfg = buscarConfigItem(item.nomeKey);
    let chaveGrupo, nomeGrupo, ordemGrupo;

    if (ordemProducaoAtual === 'prioridade') {
      const p = cfg?.prioridade || 'baixa';
      chaveGrupo = p;
      nomeGrupo  = PRIOR_LABEL[p] || p;
      ordemGrupo = PRIOR_ORD[p] ?? 9;
    } else {
      nomeGrupo  = cfg?.grupo || 'Sem Categoria';
      chaveGrupo = nomeGrupo;
      ordemGrupo = catOrdem[nomeGrupo] ?? 999;
    }

    if (!grupos[chaveGrupo]) grupos[chaveGrupo] = { nome: nomeGrupo, ordem: ordemGrupo, itens: [] };
    grupos[chaveGrupo].itens.push({ ...item, cfg });
  });

  const gruposOrdenados = Object.values(grupos)
    .sort((a, b) => a.ordem - b.ordem || a.nome.localeCompare(b.nome, 'pt-BR'));

  return { de, ate, ativas, ativasPeriodo, todosItens, itensProducao, naoClas, gruposOrdenados };
}

function renderizarProducaoCEO() {
  const el = document.getElementById('producao-conteudo');
  if (!el) return;

  const { de, ate, ativas, todosItens, itensProducao, naoClas, gruposOrdenados } = _dadosProducaoCEO();

  /* Subtítulo reflete o período escolhido */
  const sub = document.getElementById('producao-subtitulo');
  if (sub) {
    if (!_prodPeriodoDe && !_prodPeriodoAte) {
      sub.textContent = 'Totais de todas as festas ativas';
    } else if (_prodPeriodoDe && _prodPeriodoAte) {
      sub.textContent = `Festas de ${formatarData(de)} a ${formatarData(ate)} — ${ativas.length} festa${ativas.length !== 1 ? 's' : ''}`;
    } else if (_prodPeriodoDe) {
      sub.textContent = `Festas a partir de ${formatarData(de)} — ${ativas.length} festa${ativas.length !== 1 ? 's' : ''}`;
    } else {
      sub.textContent = `Festas de hoje até ${formatarData(ate)} — ${ativas.length} festa${ativas.length !== 1 ? 's' : ''}`;
    }
  }


  if (!todosItens.length) {
    el.innerHTML = estadoVazio(
      (_prodPeriodoDe || _prodPeriodoAte)
        ? 'Nenhuma festa ativa nesse período.'
        : 'Nenhum item encontrado nas festas ativas.');
    return;
  }


  const htmlGrupos = gruposOrdenados.map(g => htmlGrupoProducao(g)).join('');

  /* Seção de não classificados */
  const htmlNaoClas = naoClas.length ? `
    <div class="producao-grupo producao-grupo-nao-clas">
      <div class="producao-grupo-header" onclick="toggleGrupo('_nao_classificados')">
        <span class="producao-grupo-seta">&#9660;</span>
        <span class="producao-grupo-nome producao-nao-clas-label">Não classificados</span>
        <span class="producao-grupo-qtd">${naoClas.length} item${naoClas.length !== 1 ? 's' : ''}</span>
      </div>
      <div class="producao-grupo-itens" id="grupo-__nao_classificados">
        <p class="producao-nao-clas-hint">Configure esses itens em <strong>Cadastro</strong> e marque "É item de Produção" para que apareçam aqui.</p>
        ${naoClas.map(item => `
          <div class="producao-item-row producao-item-nao-clas">
            <div class="producao-item-info">
              <div class="producao-item-nome">${_escHtml(nomeBasDisplay(item.nome))}</div>
              <div class="producao-item-total">Total: <strong>${item.total}</strong> ${item.unidade}</div>
            </div>
            <button class="btn-sm btn-secundario" onclick="abrirFormItemConfig(null,'${_esc(item.nome)}')">Configurar</button>
          </div>
        `).join('')}
      </div>
    </div>
  ` : '';

  el.innerHTML = (itensProducao.length === 0 && naoClas.length > 0)
    ? estadoVazio('Nenhum item marcado como Produção. Configure os itens abaixo para que apareçam aqui.') + htmlNaoClas
    : htmlGrupos + htmlNaoClas;
}

function htmlGrupoProducao(g) {
  const grupoKey = g.nome.replace(/[^a-z0-9]/gi, '_').toLowerCase();
  const itensDomGrupo = g.itens.slice().sort((a, b) => {
    const oA = a.cfg?.ordemSeparacao != null ? a.cfg.ordemSeparacao : 999;
    const oB = b.cfg?.ordemSeparacao != null ? b.cfg.ordemSeparacao : 999;
    return oA - oB || a.nome.localeCompare(b.nome, 'pt-BR');
  });

  const htmlItens = abaProducaoAtual === 'sintetico'
    ? htmlProducaoSintetico(itensDomGrupo)
    : htmlProducaoAnalitico(itensDomGrupo);

  return `
    <div class="producao-grupo">
      <div class="producao-grupo-header" onclick="toggleGrupo('${grupoKey}')">
        <span class="producao-grupo-seta">&#9660;</span>
        <span class="producao-grupo-nome">${_escHtml(g.nome)}</span>
        <span class="producao-grupo-qtd">${g.itens.length} item${g.itens.length !== 1 ? 's' : ''}</span>
      </div>
      <div class="producao-grupo-itens" id="grupo-${grupoKey}">
        ${htmlItens}
      </div>
    </div>
  `;
}

function htmlProducaoSintetico(itens) {
  return itens.map(item => {
    const est    = estoqueDoItem(item.nomeKey);
    const qtdEst = est?.qtd || 0;
    /* Compara sempre em unidade solta (totalBase) — o estoque é contado em
       unidade solta, comparar direto com item.total (que pode estar em CX)
       dava um "sobrando" ou "faltando" sem sentido. */
    const diff   = qtdEst - _aSepararBase(item);
    const pct    = _aSepararBase(item) > 0 ? Math.min(100, Math.round((qtdEst / _aSepararBase(item)) * 100)) : 100;
    const cfg    = item.cfg;
    const badgeRefrig = cfg?.refrigerado
      ? `<span class="badge-refrigerado">Refrig.</span>` : '';
    const badgePrior  = cfg?.prioridade
      ? `<span class="badge-prioridade prior-${cfg.prioridade}">${cfg.prioridade}</span>` : '';

    return `
      <div class="producao-item-row">
        <div class="producao-item-info">
          <div class="producao-item-nome">${_escHtml(nomeBasDisplay(item.nome))}</div>
          ${badgeRefrig || badgePrior ? `<div class="producao-item-badges">${badgeRefrig}${badgePrior}</div>` : ''}
          <div class="producao-item-total">Necessário: <strong>${item.total}</strong> ${item.unidade}${htmlConversaoUnidades(item.nome, item.total)}${_htmlJaSeparado(item)}</div>
        </div>
        <div class="producao-item-nums">
          ${diff < 0
            ? `<span class="producao-diff-falta" style="font-size:18px;font-weight:900">A PRODUZIR: ${Math.abs(diff)} un${htmlConversaoCaixas(item.nome, Math.abs(diff))}</span>
               <span style="font-size:11px;color:var(--cinza-500)">Pedido: ${item.totalBase} un &nbsp;|&nbsp; Estoque: ${qtdEst} un${htmlConversaoCaixas(item.nome, qtdEst)}</span>`
            : `<span class="producao-diff-ok">OK — +${diff} em estoque</span>
               <span style="font-size:11px;color:var(--cinza-500)">Pedido: ${item.totalBase} un &nbsp;|&nbsp; Estoque: ${qtdEst} un${htmlConversaoCaixas(item.nome, qtdEst)}</span>`
          }
          <div class="producao-mini-bar">
            <div class="producao-mini-fill ${diff < 0 ? 'deficit' : 'ok'}" style="width:${pct}%"></div>
          </div>
        </div>
      </div>
    `;
  }).join('');
}

/* "150 convidados" — vazio quando a festa não tem o número. */
function _txtConvidados(n) {
  const v = Number(n);
  return n != null && n !== '' && !isNaN(v) && v > 0 ? `${v} convidado${v === 1 ? '' : 's'}` : '';
}

function htmlProducaoAnalitico(itens) {
  const MESES_ABR = ['Jan','Fev','Mar','Abr','Mai','Jun','Jul','Ago','Set','Out','Nov','Dez'];
  return itens.map(item => {
    const est    = estoqueDoItem(item.nomeKey);
    const qtdEst = est?.qtd || 0;
    const diff   = qtdEst - _aSepararBase(item);
    const cfg    = item.cfg;
    const badgeRefrig = cfg?.refrigerado
      ? `<span class="badge-refrigerado">Refrig.</span>` : '';

    const subRows = item.festas.map(f => {
      let dataTxt = '';
      if (f.festaData) {
        const d = toDate(f.festaData);
        if (!isNaN(d)) dataTxt = ` — ${String(d.getDate()).padStart(2,'0')} ${MESES_ABR[d.getMonth()]}`;
      }
      return `
        <div class="analitico-sub-row">
          <span class="analitico-sub-nome">${_escHtml(f.festaNome)}${dataTxt}${_txtConvidados(f.festaConvidados) ? ` <span style="color:var(--cinza-500,#6B7280);font-weight:600">· ${_txtConvidados(f.festaConvidados)}</span>` : ''}</span>
          <span class="analitico-sub-qty">${f.qtd} ${item.unidade}</span>
        </div>
      `;
    }).join('');

    return `
      <div class="producao-item-row">
        <div class="producao-item-info" style="width:100%">
          <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap">
            <div class="producao-item-nome">${_escHtml(nomeBasDisplay(item.nome))} ${badgeRefrig}</div>
            <div class="producao-item-nums" style="flex-direction:row;gap:10px;align-items:center">
              <span class="producao-item-total">Total: <strong>${item.total}</strong> ${item.unidade}${htmlConversaoUnidades(item.nome, item.total)}</span>
              <span class="${diff < 0 ? 'producao-diff-falta' : 'producao-diff-ok'}">
                ${diff < 0 ? 'Falta ' + Math.abs(diff) + ' un' : '+' + diff + ' un ok'}
              </span>
            </div>
          </div>
          <div class="analitico-sub-lista">${subRows}</div>
        </div>
      </div>
    `;
  }).join('');
}

/* ── Impressão da Lista de Produção (pedido 11-26) ──
   Imprime exatamente o que está na tela: mesmo período, mesma ordem
   (categoria ou prioridade). modo = 'sintetico' | 'analitico'. Abre uma
   janela com a folha pronta e chama a impressão do navegador (dá pra
   escolher a impressora ou "Salvar como PDF"). */
function imprimirProducao(modo) {
  _impProd.modo = modo === 'analitico' ? 'analitico' : 'sintetico';
  _impProd.festasFora = {};            // festas: começa sempre com todas
  _impProdCarregarSalvo();
  _impProdAbrir();
}

/* ── Janela "O que imprimir" (pedido 11-26) ──
   Escolhe festas, categorias e itens que entram na folha impressa, e se
   imprime só o que falta produzir. Categorias/itens desmarcados ficam
   salvos neste aparelho (localStorage) para a próxima impressão; festas
   desmarcadas valem só para esta impressão (o período muda sempre). */
const _impProd = { modo: 'sintetico', festasFora: {}, gruposFora: {}, itensFora: {}, soFalta: false, abertos: {} };
const _IMP_PROD_KEY = 'impProducaoFiltro';

function _impProdCarregarSalvo() {
  try {
    const s = JSON.parse(localStorage.getItem(_IMP_PROD_KEY) || '{}');
    _impProd.gruposFora = s.gruposFora || {};
    _impProd.itensFora  = s.itensFora  || {};
    _impProd.soFalta    = !!s.soFalta;
  } catch (e) { /* sem filtro salvo */ }
}
function _impProdSalvar() {
  try {
    localStorage.setItem(_IMP_PROD_KEY, JSON.stringify({
      gruposFora: _impProd.gruposFora, itensFora: _impProd.itensFora, soFalta: _impProd.soFalta }));
  } catch (e) { /* aparelho sem espaço: só não lembra */ }
}

function _impProdAbrir() {
  let el = document.getElementById('modal-imprimir-producao');
  if (!el) {
    el = document.createElement('div');
    el.id = 'modal-imprimir-producao';
    el.className = 'modal-overlay hidden';
    el.onclick = () => _impProdFechar();
    el.innerHTML = `<div class="modal-box" style="max-width:560px;width:95%;max-height:88vh;display:flex;flex-direction:column" onclick="event.stopPropagation()">
        <div class="modal-titulo">O que imprimir</div>
        <div id="imp-prod-corpo" style="overflow-y:auto;flex:1;margin:10px 0"></div>
        <div class="modal-acoes">
          <button class="btn-secundario" onclick="_impProdFechar()">Cancelar</button>
          <button class="btn-primario" onclick="_impProdConfirmar()">Imprimir</button>
        </div>
      </div>`;
    document.body.appendChild(el);
  }
  _impProdRender();
  el.classList.remove('hidden');
}
function _impProdFechar() {
  const el = document.getElementById('modal-imprimir-producao');
  if (el) el.classList.add('hidden');
}

function _impProdRender() {
  const corpo = document.getElementById('imp-prod-corpo');
  if (!corpo) return;
  const esc = s => _escHtml(String(s == null ? '' : s));
  const js  = s => _esc(String(s == null ? '' : s));
  const { ativasPeriodo, gruposOrdenados } = _dadosProducaoCEO(_impProd.festasFora);
  const lbl = 'display:flex;align-items:center;gap:6px;font-size:13px;padding:3px 0;cursor:pointer';
  const btn = 'class="btn-secundario btn-sm" style="padding:2px 8px;font-size:11px"';
  const sec = t => `<div style="font-size:11px;font-weight:700;text-transform:uppercase;color:var(--cinza-500,#6B7280);margin:12px 0 4px">${t}</div>`;

  let h = sec('Tipo de folha') +
    ['sintetico', 'analitico'].map(m => `<label style="${lbl};display:inline-flex;margin-right:16px">
      <input type="radio" name="imp-prod-modo" ${_impProd.modo === m ? 'checked' : ''} onchange="_impProd.modo='${m}'">
      ${m === 'sintetico' ? 'Sintético (só os totais)' : 'Analítico (totais + cada festa)'}</label>`).join('') +
    `<label style="${lbl};margin-top:4px"><input type="checkbox" ${_impProd.soFalta ? 'checked' : ''}
      onchange="_impProd.soFalta=this.checked;_impProdSalvar()"> Só o que falta produzir</label>`;

  /* Festas do período */
  const nFestasDentro = ativasPeriodo.filter(f => !_impProd.festasFora[f.id]).length;
  h += sec(`Festas (${nFestasDentro} de ${ativasPeriodo.length})`) +
    `<div style="display:flex;gap:6px;margin-bottom:4px">
      <button ${btn} onclick="_impProdTodasFestas(true)">Marcar todas</button>
      <button ${btn} onclick="_impProdTodasFestas(false)">Desmarcar todas</button></div>` +
    ativasPeriodo.slice().sort((a, b) => toDate(a.data) - toDate(b.data)).map(f => {
      const d = toDate(f.data);
      return `<label style="${lbl}"><input type="checkbox" ${_impProd.festasFora[f.id] ? '' : 'checked'}
        onchange="_impProdFesta('${js(f.id)}',this.checked)"> ${isNaN(d) ? '' : esc(formatarData(d)) + ' — '}${esc(f.nome || f.cliente || '—')}</label>`;
    }).join('');

  /* Categorias e itens */
  h += sec(ordemProducaoAtual === 'prioridade' ? 'Prioridades e itens' : 'Categorias e itens') +
    `<div style="display:flex;gap:6px;margin-bottom:4px">
      <button ${btn} onclick="_impProdTudo(true)">Marcar tudo</button>
      <button ${btn} onclick="_impProdTudo(false)">Desmarcar tudo</button></div>`;
  if (!gruposOrdenados.length) h += '<div style="font-size:13px;color:#6B7280">Nenhum item com as festas marcadas.</div>';
  gruposOrdenados.forEach(g => {
    const gFora = !!_impProd.gruposFora[g.nome];
    const nItensDentro = g.itens.filter(it => !_impProd.itensFora[it.nomeKey]).length;
    const aberto = !!_impProd.abertos[g.nome];
    h += `<div style="border:1px solid var(--cinza-200,#E5E7EB);border-radius:8px;padding:4px 8px;margin-bottom:6px">
      <div style="display:flex;align-items:center;gap:8px">
        <label style="${lbl};flex:1;font-weight:600"><input type="checkbox" ${gFora ? '' : 'checked'}
          onchange="_impProdGrupo('${js(g.nome)}',this.checked)"> ${esc(g.nome)}
          <span style="font-weight:400;color:#6B7280;font-size:12px">${gFora ? 'fora' : `${nItensDentro} de ${g.itens.length} itens`}</span></label>
        <button ${btn} onclick="_impProdAbrirGrupo('${js(g.nome)}')">${aberto ? 'Esconder itens' : 'Escolher itens'}</button>
      </div>` +
      (aberto ? `<div style="padding-left:22px;${gFora ? 'opacity:.5' : ''}">` +
        g.itens.slice().sort((a, b) => a.nome.localeCompare(b.nome, 'pt-BR')).map(it =>
          `<label style="${lbl}"><input type="checkbox" ${_impProd.itensFora[it.nomeKey] ? '' : 'checked'} ${gFora ? 'disabled' : ''}
            onchange="_impProdItem('${js(it.nomeKey)}',this.checked)"> ${esc(nomeBasDisplay(it.nome))}</label>`).join('') +
        '</div>' : '') +
      '</div>';
  });
  h += '<div style="font-size:11px;color:#6B7280;margin-top:8px">Categorias e itens desmarcados ficam guardados neste aparelho para a próxima impressão. A tela não muda — só a folha impressa.</div>';
  const scroll = corpo.scrollTop;
  corpo.innerHTML = h;
  corpo.scrollTop = scroll;
}

function _impProdFesta(id, dentro)    { if (dentro) delete _impProd.festasFora[id]; else _impProd.festasFora[id] = true; _impProdRender(); }
function _impProdGrupo(nome, dentro)  { if (dentro) delete _impProd.gruposFora[nome]; else _impProd.gruposFora[nome] = true; _impProdSalvar(); _impProdRender(); }
function _impProdItem(key, dentro)    { if (dentro) delete _impProd.itensFora[key]; else _impProd.itensFora[key] = true; _impProdSalvar(); _impProdRender(); }
function _impProdAbrirGrupo(nome)     { _impProd.abertos[nome] = !_impProd.abertos[nome]; _impProdRender(); }
function _impProdTodasFestas(dentro) {
  _impProd.festasFora = {};
  if (!dentro) _dadosProducaoCEO().ativasPeriodo.forEach(f => { _impProd.festasFora[f.id] = true; });
  _impProdRender();
}
function _impProdTudo(dentro) {
  const { gruposOrdenados } = _dadosProducaoCEO(_impProd.festasFora);
  gruposOrdenados.forEach(g => {
    if (dentro) delete _impProd.gruposFora[g.nome]; else _impProd.gruposFora[g.nome] = true;
    g.itens.forEach(it => { if (dentro) delete _impProd.itensFora[it.nomeKey]; });
  });
  _impProdSalvar();
  _impProdRender();
}
function _impProdConfirmar() {
  _impProdFechar();
  _gerarImpressaoProducao(_impProd.modo, _impProd);
}

function _gerarImpressaoProducao(modo, sel) {
  const { ativas, itensProducao, naoClas, gruposOrdenados } = _dadosProducaoCEO(sel.festasFora);
  if (!itensProducao.length) { toast('Nada para imprimir com essa seleção.', 'erro'); return; }
  let nImpressos = 0;

  const MESES_ABR = ['Jan','Fev','Mar','Abr','Mai','Jun','Jul','Ago','Set','Out','Nov','Dez'];
  const txt = h => String(h || '').replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim();
  const esc = s => _escHtml(String(s == null ? '' : s));
  const periodo = (document.getElementById('producao-subtitulo') || {}).textContent || '';
  const titulo = 'Lista de Produção — ' + (modo === 'analitico' ? 'Analítico' : 'Sintético');
  const logo = new URL('icons/folha-logo-topo.png', location.href).href;

  let corpo = '';
  gruposOrdenados.forEach(g => {
    if (sel.gruposFora[g.nome]) return;
    const itens = g.itens.filter(it => {
      if (sel.itensFora[it.nomeKey]) return false;
      if (sel.soFalta && (estoqueDoItem(it.nomeKey)?.qtd || 0) - _aSepararBase(it) >= 0) return false;
      return true;
    }).sort((a, b) => {
      const oA = a.cfg?.ordemSeparacao != null ? a.cfg.ordemSeparacao : 999;
      const oB = b.cfg?.ordemSeparacao != null ? b.cfg.ordemSeparacao : 999;
      return oA - oB || a.nome.localeCompare(b.nome, 'pt-BR');
    });
    if (!itens.length) return;
    nImpressos += itens.length;
    corpo += `<tr><td colspan="5" class="grupo">${esc(g.nome)} <span>(${itens.length} ${itens.length === 1 ? 'item' : 'itens'})</span></td></tr>`;
    itens.forEach(item => {
      const qtdEst = estoqueDoItem(item.nomeKey)?.qtd || 0;
      const diff   = qtdEst - _aSepararBase(item);
      const nome   = esc(nomeBasDisplay(item.nome)) + (item.cfg?.refrigerado ? ' <i>(refrig.)</i>' : '');
      const necess = `${item.total} ${esc(item.unidade)} ${esc(txt(htmlConversaoUnidades(item.nome, item.total)))}`;
      const estTxt = `${qtdEst} un ${esc(txt(htmlConversaoCaixas(item.nome, qtdEst)))}`;
      const resTxt = diff < 0
        ? `<b class="falta">Produzir ${Math.abs(diff)} un</b> ${esc(txt(htmlConversaoCaixas(item.nome, Math.abs(diff))))}`
        : `<span class="ok">OK (+${diff})</span>`;
      corpo += `<tr class="item"><td class="ck"></td><td>${nome}</td><td class="n">${necess}</td><td class="n">${estTxt}</td><td class="n">${resTxt}</td></tr>`;
      if (modo === 'analitico') {
        item.festas.forEach(f => {
          let dataTxt = '';
          if (f.festaData) {
            const d = toDate(f.festaData);
            if (!isNaN(d)) dataTxt = `${String(d.getDate()).padStart(2, '0')} ${MESES_ABR[d.getMonth()]} — `;
          }
          corpo += `<tr class="festa"><td></td><td>${esc(dataTxt + (f.festaNome || ''))}${_txtConvidados(f.festaConvidados) ? ' · ' + _txtConvidados(f.festaConvidados) : ''}</td><td class="n">${f.qtd} ${esc(item.unidade)}</td><td></td><td></td></tr>`;
        });
      }
    });
  });

  if (!nImpressos) { toast('Nenhum item marcado para imprimir.', 'erro'); return; }
  const w = window.open('', '_blank');
  if (!w) { toast('O navegador bloqueou a janela de impressão. Libere pop-ups para este site.', 'erro'); return; }
  w.document.write(`<!DOCTYPE html><html lang="pt-BR"><head><meta charset="utf-8"><title>${esc(titulo)}</title><style>
    @page { size: A4; margin: 12mm; }
    body { font-family: Arial, Helvetica, sans-serif; font-size: 11px; color: #222; margin: 0; }
    .topo { display: flex; align-items: center; gap: 14px; margin-bottom: 8px; }
    .topo img { width: 90px; }
    h1 { font-size: 16px; margin: 0; color: #2b3b2a; }
    .sub { color: #555; font-size: 11px; margin-top: 2px; }
    table { width: 100%; border-collapse: collapse; }
    th { text-align: left; font-size: 10px; color: #555; border-bottom: 1.5px solid #333; padding: 4px; }
    td { padding: 4px; border-bottom: 1px solid #ddd; vertical-align: top; }
    .grupo { background: #e9e4da; font-weight: bold; text-transform: uppercase; font-size: 11px; border-bottom: 1px solid #999; }
    .grupo span { font-weight: normal; text-transform: none; color: #666; }
    tr.item td { font-weight: bold; }
    tr.festa td { color: #555; font-size: 10px; border-bottom: 1px dotted #ddd; padding-top: 2px; padding-bottom: 2px; }
    tr.festa td:nth-child(2) { padding-left: 16px; }
    .n { text-align: right; white-space: nowrap; }
    .falta { color: #a33; }
    .ok { color: #2d6a3a; font-weight: normal; }
    .ck { width: 14px; }
    tr.item .ck:before { content: ""; display: inline-block; width: 10px; height: 10px; border: 1px solid #555; }
    tr { page-break-inside: avoid; }
    .rodape { margin-top: 10px; font-size: 10px; color: #777; }
  </style></head><body>
    <div class="topo"><img src="${logo}" alt=""><div><h1>${esc(titulo)}</h1>
      <div class="sub">${esc(periodo)} · ordem por ${ordemProducaoAtual === 'prioridade' ? 'prioridade' : 'categoria'}${sel.soFalta ? ' · só o que falta produzir' : ''}${Object.keys(sel.festasFora).length ? ` · ${ativas.length} festa(s) selecionada(s)` : ''} · impresso em ${new Date().toLocaleString('pt-BR')}</div></div></div>
    <table><thead><tr><th></th><th>Item</th><th class="n">Necessário</th><th class="n">Estoque</th><th class="n">Situação</th></tr></thead>
    <tbody>${corpo}</tbody></table>
    <div class="rodape">${ativas.length} festa${ativas.length !== 1 ? 's' : ''} no período${naoClas.length ? ` · ${naoClas.length} item(ns) não classificado(s) ficaram fora (configure no Cadastro)` : ''}</div>
    <script>window.onload = function () { setTimeout(function () { window.print(); }, 300); };<\/script>
  </body></html>`);
  w.document.close();
}

function toggleGrupo(grupoKey) {
  const el     = document.getElementById(`grupo-${grupoKey}`);
  const header = el?.previousElementSibling;
  if (!el) return;
  el.classList.toggle('collapsed');
  if (header) header.classList.toggle('collapsed');
}

/* ══════════════════════════════════════════════════
   ESTOQUE & RELATÓRIO
══════════════════════════════════════════════════ */

function normalizarNomeItem(nome) {
  return (nome || '').trim().toLowerCase()
    .normalize('NFD').replace(/[̀-ͯ]/g, '')
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '');
}

/* Sufixos que indicam TIPO DE FORNECIMENTO — mesmo produto, formas diferentes de obter.
   extrairFornDoNome() sempre devolve a forma canônica daqui (masc./singular). */
const SUFIXOS_FORNECIMENTO = [
  'consignado','cliente','romero','reserva','proprio','propria','terceiro',
  'cortesia','gratis','gratuito','locacao','doacao','empresa',
];

/* Variantes de grafia que aparecem no nome (import de PDF) mas apontam pro
   mesmo sufixo canônico acima (ex.: "CONSIGNADA" no feminino). "bebida"/
   "bebidas" não é fornecimento nenhum — é o nome da categoria que o PDF às
   vezes cola no final do item ("750MLBEBIDAS", "750MLBEBIDA CONSIGNADO");
   mapeia pra null de propósito: é ruído puro, sempre descartado do nome,
   nunca indica de quem veio o produto. */
const _ALIAS_SUFIXO_NOME = { consignada: 'consignado', bebida: null, bebidas: null };

/* Palavras (sufixo real OU ruído de categoria) cortadas do final do nome ao
   calcular a chave/nome base do produto — nomeBaseKey/nomeBasDisplay tratam
   os dois tipos igual, só extrairFornDoNome() se importa com qual é qual. */
const _CORTAR_DO_NOME = [...SUFIXOS_FORNECIMENTO, ...Object.keys(_ALIAS_SUFIXO_NOME)];

/* Retorna o nomeKey sem sufixo de fornecimento e/ou ruído de categoria.
   Trata sufixo/ruído separado ("aperol_consignado"), colado ("aperol_1000mlromero")
   e os dois emendados ("aperol_750mlbebidas_consignada", "aperol_750mlbebidas") —
   por isso repete a checagem em camadas até não sobrar mais nada pra cortar. */
function nomeBaseKey(nomeKey) {
  let s = nomeKey || '';
  for (let i = 0; i < 3; i++) {
    const partes = s.split('_').filter(Boolean);
    if (partes.length < 1) break;
    const ultimo = partes[partes.length - 1];
    let novo = null;
    /* Sufixo/ruído exato */
    if (partes.length > 1 && _CORTAR_DO_NOME.includes(ultimo)) {
      const idx = s.lastIndexOf('_' + ultimo);
      if (idx !== -1) novo = s.slice(0, idx).replace(/_+$/, '');
    }
    /* Colado no final da última palavra (ex: "1000mlromero" → strip "romero") */
    if (novo === null) {
      const suf = _CORTAR_DO_NOME.find(x => ultimo.endsWith(x) && ultimo.length > x.length);
      if (suf) novo = s.slice(0, s.length - suf.length).replace(/_+$/, '');
    }
    if (novo === null || novo === s) break;
    s = novo;
  }
  return s;
}

/* Retorna nome de exibição sem sufixo/ruído — mesma lógica em camadas de
   nomeBaseKey, só que operando nas palavras do nome original (com espaço). */
function nomeBasDisplay(nome) {
  let s = (nome || '').trim();
  for (let i = 0; i < 3 && s; i++) {
    const partes = s.split(/\s+/);
    const ultimo  = partes[partes.length - 1];
    const ultimoN = normalizarNomeItem(ultimo);
    let novo = null;
    /* Sufixo/ruído exato como palavra separada */
    if (partes.length > 1 && _CORTAR_DO_NOME.includes(ultimoN)) {
      novo = partes.slice(0, -1).join(' ');
    } else {
      /* Colado no final da última palavra (ex: "750MLROMERO" → "750ML") */
      const suf = _CORTAR_DO_NOME.find(x => ultimoN.endsWith(x) && ultimoN.length > x.length);
      if (suf) {
        const semSuf = ultimo.slice(0, ultimo.length - suf.length);
        novo = (partes.length > 1 ? partes.slice(0, -1).join(' ') + ' ' : '') + semSuf;
      }
    }
    if (novo === null || novo === s) break;
    s = novo.trim();
  }
  return s;
}

/* Extrai o sufixo de fornecimento embutido no nome (ex: "APEROL CONSIGNADO" → "consignado").
   Nunca devolve ruído de categoria ("bebida"/"bebidas") — só um sufixo real. */
function extrairFornDoNome(nome) {
  const partes = (nome || '').trim().split(/\s+/);
  const ultimo  = normalizarNomeItem(partes[partes.length - 1]);
  if (partes.length > 1) {
    if (SUFIXOS_FORNECIMENTO.includes(ultimo)) return ultimo;
    if (_ALIAS_SUFIXO_NOME[ultimo]) return _ALIAS_SUFIXO_NOME[ultimo];
  }
  /* Colado no final */
  for (const suf of SUFIXOS_FORNECIMENTO) {
    if (ultimo.endsWith(suf) && ultimo.length > suf.length) return suf;
  }
  for (const [alias, canon] of Object.entries(_ALIAS_SUFIXO_NOME)) {
    if (canon && ultimo.endsWith(alias) && ultimo.length > alias.length) return canon;
  }
  return null;
}

/* Busca config do item por nomeKey; com fallback para nome base (variante) */
function buscarConfigItem(nomeKey) {
  return itemConfigsCache[nomeKey] || itemConfigsCache[nomeBaseKey(nomeKey)] || null;
}

/* Cadastro do item a partir do NOME que veio na festa: chave exata/base,
   nome do Cadastro normalizado, e por último "parecido" (plural, ordem de
   palavra trocada, 1 letra errada — mesmo critério do Resolver Duplicados).
   Usado na conferência: sem isso, "Bar Backs" na festa não achava o
   "Bar Back" do Cadastro e o item aparecia mesmo desligado. */
/* Lembra o resultado por nome enquanto o Cadastro (itemConfigsCache) for o
   mesmo objeto: o Stand-by chama isto pra todo item de toda festa a cada
   atualização, e a busca "parecido" percorre o Cadastro inteiro. */
let _cfgPorNomeMemo = { base: null, mapa: new Map() };
function buscarConfigItemPorNome(nomeItem) {
  const key = normalizarNomeItem(nomeItem);
  if (!key) return null;
  const direto = buscarConfigItem(key);
  if (direto) return direto;
  if (_cfgPorNomeMemo.base !== itemConfigsCache) _cfgPorNomeMemo = { base: itemConfigsCache, mapa: new Map() };
  /* guarda só a chave do achado e relê do Cadastro: um item editado (Refrig.
     ligado) troca o objeto e a memória não pode devolver o antigo */
  if (_cfgPorNomeMemo.mapa.has(key)) {
    const k = _cfgPorNomeMemo.mapa.get(key);
    if (k === null) return null;
    if (itemConfigsCache[k]) return itemConfigsCache[k];
  }
  const achado = _buscarConfigParecido(key);
  _cfgPorNomeMemo.mapa.set(key, achado ? (achado.nomeKey || null) : null);
  return achado;
}
function _buscarConfigParecido(key) {
  const todos = Object.values(itemConfigsCache);
  const porNome = todos.find(c => normalizarNomeItem(c.nome) === key);
  if (porNome) return porNome;
  if (key.length < 6) return null;
  const assin = _assinaturaPalavras(key);
  return todos.find(c => {
    const k = c.nomeKey || normalizarNomeItem(c.nome);
    return k.length >= 6 && (_assinaturaPalavras(k) === assin || _distNivel1(k, key)
      || _assinaturaPalavras(nomeBaseKey(k)) === _assinaturaPalavras(nomeBaseKey(key)));
  }) || null;
}

/* Se o item tem "unidades por embalagem" cadastrado (ex: 1 caixa de copo =
   15 unidades), devolve o texto "(= 90 un)" pra mostrar ao lado da
   quantidade em caixas/embalagens. Devolve '' se não se aplica. */
function htmlConversaoUnidades(nomeItem, qtd) {
  const cfg = buscarConfigItem(normalizarNomeItem(nomeItem));
  const porEmbalagem = cfg?.unidadesPorEmbalagem;
  const qtdNum = parseFloat(qtd);
  if (!porEmbalagem || isNaN(qtdNum)) return '';
  const total = qtdNum * porEmbalagem;
  const totalFmt = Number.isInteger(total) ? total : total.toFixed(1);
  return ` <span class="conversao-un">(= ${totalFmt} un)</span>`;
}

/* Converte uma quantidade cadastrada na festa (que pode estar em
   caixa/embalagem, ex: "6 CX") pra unidade solta (un), usando "Unidades
   por Caixa/Embalagem" do Cadastro. O estoque físico é sempre contado em
   unidade solta — comparar "necessário em CX" direto com "estoque em un"
   dava número sem sentido (ex: precisa de 10, tem 265 → "sobrando" quando
   na real são só ~17 caixas). Sem o fator cadastrado, devolve a
   quantidade como está (já é a unidade base). */
function qtdEmUnidadeBase(nomeItem, qtd) {
  const cfg   = buscarConfigItem(normalizarNomeItem(nomeItem));
  const fator = cfg?.unidadesPorEmbalagem;
  return fator ? (qtd || 0) * fator : (qtd || 0);
}

/* Caminho inverso do htmlConversaoUnidades: dada uma quantidade em unidade
   solta (ex: estoque contado em un), devolve "(= X cx e Y un)" — X caixas
   fechadas mais Y unidades soltas que não completam uma caixa. Devolve ''
   se o item não tem "Unidades por Caixa/Embalagem" cadastrado. */
function htmlConversaoCaixas(nomeItem, qtdUn) {
  const cfg   = buscarConfigItem(normalizarNomeItem(nomeItem));
  const fator = cfg?.unidadesPorEmbalagem;
  const qtd   = parseFloat(qtdUn);
  if (!fator || fator <= 0 || isNaN(qtd)) return '';
  const caixas = Math.floor(qtd / fator);
  const soltas = Math.round((qtd - caixas * fator) * 10) / 10;
  const txt = soltas === 0 ? `${caixas} cx` : `${caixas} cx e ${soltas} un`;
  return ` <span class="conversao-un">(= ${txt})</span>`;
}

/* Verifica se um item de festa deve aparecer na tela de separação */
function deveExibirNaSeparacao(item) {
  const cfg = buscarConfigItem(normalizarNomeItem(item.nome));
  if (!cfg) return true; // sem config → exibe por padrão
  if (cfg.exibirSeparacao === false) return false;
  // itens de produção sempre aparecem na separação
  if (cfg.eProducao) return true;
  // verificar nível de categoria
  if (cfg.grupo) {
    const cat = categoriasCache.find(c => c.nome === cfg.grupo);
    if (cat && cat.exibirSeparacao === false) return false;
  }
  return true;
}

/* Doc de estoque de um item tolerando divergência de chave: tenta a chave
   exata, depois a chave base (sem sufixo de fornecimento), depois qualquer
   variante que caia na mesma chave base (ex.: a contagem foi salva sob
   "X CONSIGNADO" e a tela está procurando por "X") — pega a mais recente.
   Mesma tolerância que a tela de Produção e o cálculo de carga já usavam. */
function estoqueDoItem(nomeKey) {
  if (!nomeKey) return null;
  if (estoqueCache[nomeKey]) return estoqueCache[nomeKey];
  const base = nomeBaseKey(nomeKey);
  if (estoqueCache[base]) return estoqueCache[base];
  let best = null, bestTs = -1;
  for (const e of Object.values(estoqueCache)) {
    if (!e || !e.nomeKey || nomeBaseKey(e.nomeKey) !== base) continue;
    const ts = e.updatedAt?.toMillis ? e.updatedAt.toMillis()
             : (e.ultimaContagemEm && toDate(e.ultimaContagemEm)?.getTime()) || 0;
    if (ts >= bestTs) { best = e; bestTs = ts; }
  }
  if (best) return best;
  /* Último fallback: nome "parecido" (plural, ordem de palavra trocada, 1
     letra errada) — mesmo critério do Resolver Duplicados. Evita ler/criar
     um doc de estoque separado pro mesmo produto só por causa de como o
     nome veio digitado/importado numa festa específica. */
  if (nomeKey.length >= 8) {
    const assinaturaAlvo = _assinaturaPalavras(nomeKey);
    for (const e of Object.values(estoqueCache)) {
      if (!e || !e.nomeKey || e.nomeKey.length < 8) continue;
      if (_assinaturaPalavras(e.nomeKey) === assinaturaAlvo || _distNivel1(e.nomeKey, nomeKey)) return e;
    }
  }
  return null;
}

/* Unidade com que o estoque é exibido: a do Cadastro do item, pra mudar lá
   refletir aqui sem precisar recontar (o est.unidade fica gravado com a que
   valia na última contagem). Exceção: item com "unidades por embalagem" — o
   estoque dele é contado em unidade solta e a unidade do Cadastro é a da
   embalagem (ex: cx), então o rótulo do estoque continua o gravado. */
function unidadeEstoqueDoItem(nomeKey, est, fallback) {
  const cfg = buscarConfigItem(nomeKey);
  if (cfg?.unidade && !cfg.unidadesPorEmbalagem) return cfg.unidade;
  return est?.unidade || fallback || 'un';
}

function agregarItensFestas(festas) {
  const mapa = {};
  festas.filter(festaAtiva).forEach(f => {
    (f.itens || []).forEach((item, itemIdx) => {
      /* Usa a chave BASE (sem sufixo de fornecimento) para agregar variantes */
      const key = nomeBaseKey(normalizarNomeItem(item.nome));
      if (!mapa[key]) {
        mapa[key] = {
          nomeKey: key,
          nome:    nomeBasDisplay(item.nome),
          unidade: buscarConfigItem(key)?.unidade || item.unidade || 'un',
          total:     0,   /* na unidade da festa (ex: CX) — só para exibição */
          totalBase: 0,   /* convertido pra unidade solta — para comparar com o estoque */
          separado:     0, /* parte do total que já foi separada (unidade da festa) */
          separadoBase: 0, /* idem, em unidade solta */
          festas:  [],
        };
      }
      const qtd = item.qtdNecessaria || 0;
      mapa[key].total     += qtd;
      mapa[key].totalBase += qtdEmUnidadeBase(item.nome, qtd);
      if (item.separado) {
        mapa[key].separado     += qtd;
        mapa[key].separadoBase += qtdEmUnidadeBase(item.nome, qtd);
      }
      mapa[key].festas.push({
        festaId:         f.id,
        festaNome:       f.nome,
        festaStatus:     f.status,
        festaData:       f.data,
        festaLocal:      f.local || '',
        festaConvidados: f.convidados ?? null,
        itemIdx,
        nomeItem:        item.nome,   /* nome cru do item na festa — p/ casar na hora de editar, sem depender do índice */
        qtd,
        separado:        !!item.separado,
      });
    });
  });
  return Object.values(mapa).sort((a, b) => a.nome.localeCompare(b.nome, 'pt-BR'));
}

/* Retorna {diasRestantes, msg, tipo} se item está em stand-by, null se já liberado */
function standByInfo(item, festaData) {
  /* Mesmo casamento de nome da conferência (exato, nome do Cadastro,
     parecido): só pela chave exata, item com nome um pouco diferente na
     festa não achava o Refrig. do Cadastro e ia pra separar. */
  const cfg = buscarConfigItemPorNome(item.nome);
  if (!cfg || !festaData) return null;

  const dataFesta = toDate(festaData);
  if (isNaN(dataFesta)) return null;

  const hoje = new Date();
  hoje.setHours(0, 0, 0, 0);

  /* Produção (sem ser refrigerado): só bloqueia se diasAntesEvento === 0 explicitamente */
  if (cfg.eProducao && !cfg.refrigerado) {
    if (cfg.diasAntesEvento !== 0) return null;
    const dataLibera = new Date(dataFesta);
    dataLibera.setHours(0, 0, 0, 0);
    const diasRestantes = Math.ceil((dataLibera - hoje) / (1000 * 60 * 60 * 24));
    if (diasRestantes <= 0) return null;
    return {
      diasRestantes,
      tipo: 'producao',
      msg: diasRestantes === 1 ? 'Separar amanhã (dia do evento)' : `Separar em ${diasRestantes} dias (dia do evento)`,
    };
  }

  /* Refrigerado: bloqueia N dias antes conforme cadastro */
  if (!cfg.refrigerado) return null;

  const diasAntes = cfg.diasAntesEvento ?? 0;  /* sem valor salvo: só no dia do evento */
  const dataLibera = new Date(dataFesta);
  dataLibera.setDate(dataLibera.getDate() - diasAntes);
  dataLibera.setHours(0, 0, 0, 0);

  const diasRestantes = Math.ceil((dataLibera - hoje) / (1000 * 60 * 60 * 24));
  if (diasRestantes <= 0) return null;

  return {
    diasRestantes,
    tipo: 'refrigerado',
    msg: diasAntes === 0
      ? (diasRestantes === 1 ? 'Separar amanhã (dia do evento)' : `Separar em ${diasRestantes} dias (dia do evento)`)
      : (diasRestantes === 1 ? 'Libera amanhã' : `Libera em ${diasRestantes} dias`),
  };
}

/* ══════════════════════════════════════════════════
   INVENTÁRIO (SEPARADOR) — contagem de estoque sem compras
══════════════════════════════════════════════════ */

let _buscaInventario    = '';
let _abaInventario      = 'acontar'; /* 'acontar' | 'contados' */
let _inventarioConfigs  = [];        /* cache dos item_configs carregados */

/* Um item fica na aba "Contados" por 24h a partir do momento em que foi
   contado (campo ultimaContagemEm no doc de estoque) — não é um estado só
   de memória, então sobrevive a "Atualizar"/recarregar a tela. Só ações de
   CONTAGEM setam esse campo; entrada de mercadoria não conta como contagem. */
function _itemContadoRecentemente(nomeKey) {
  const ts = estoqueCache[nomeKey]?.ultimaContagemEm;
  if (!ts) return false;
  const d = toDate(ts);
  if (isNaN(d)) return false;
  return (Date.now() - d.getTime()) < 24 * 60 * 60 * 1000;
}

async function abrirInventario() {
  historico.push('tela-colaborador');
  mostrarTela('tela-inventario', 'Inventário de Estoque');
  _buscaInventario = '';
  _abaInventario   = 'acontar';
  const busca = document.querySelector('#tela-inventario .barra-busca');
  if (busca) busca.value = '';
  await recarregarInventario();
}

async function recarregarInventario() {
  document.getElementById('inventario-conteudo').innerHTML =
    '<div class="estado-vazio"><p>Carregando...</p></div>';
  try {
    const [configs, , cats] = await Promise.all([
      Object.keys(itemConfigsCache).length ? Promise.resolve(Object.values(itemConfigsCache)) : listarItemConfigs(),
      garantirListenerEstoque(),
      categoriasCache.length ? Promise.resolve(categoriasCache) : listarCategorias(),
    ]);
    _inventarioConfigs = configs;
    if (!categoriasCache.length) categoriasCache = cats;
    const dl = document.getElementById('inv-add-datalist');
    if (dl) dl.innerHTML = configs.map(c => `<option value="${_esc(c.nome)}">`).join('');
    renderizarInventario();
  } catch (e) {
    console.error(e);
    toast('Erro ao carregar inventário.', 'erro');
    document.getElementById('inventario-conteudo').innerHTML =
      '<div class="estado-vazio"><p>Erro ao carregar. Tente novamente.</p></div>';
  }
}

/* Categorias como Coquetéis (produzidos internamente, não dá pra contar
   estoque) usam o mesmo flag exibirEstoque que já esconde a categoria do
   Controle de Estoque — aqui ele também tira os itens da tela de Inventário. */
function _categoriaPermiteEstoque(grupo) {
  if (!grupo) return true;
  const cat = categoriasCache.find(c => c.nome === grupo);
  return !cat || cat.exibirEstoque !== false;
}

/* Mesmo esquema do exibirSeparacao: a categoria libera/bloqueia por padrão,
   mas o item pode ter um override individual (exibirCompras=false) mesmo
   com a categoria liberada — usado na Lista de Compras e nos Alertas de
   estoque mínimo, pra tirar itens específicos sem esconder a categoria toda. */
function deveExibirNaListaCompras(cfg) {
  if (!cfg) return true;
  if (cfg.exibirCompras === false) return false;
  if (cfg.grupo) {
    const cat = categoriasCache.find(c => c.nome === cfg.grupo);
    if (cat && cat.exibirCompras === false) return false;
  }
  return true;
}

function filtrarInventario(valor) {
  _buscaInventario = valor;
  renderizarInventario();
}

function invNomeInput(val) {
  const cfg = _inventarioConfigs.find(c => normalizarNomeItem(c.nome) === normalizarNomeItem(val));
  const unEl = document.getElementById('inv-add-un');
  if (unEl) unEl.textContent = cfg?.unidade || '';
}

async function invAdicionarItem() {
  const nomeInput = document.getElementById('inv-add-nome');
  const qtdInput  = document.getElementById('inv-add-qtd');
  const nome = (nomeInput?.value || '').trim();
  if (!nome) return toast('Informe o nome do produto.', 'erro');
  const qtd = parseFloat(qtdInput?.value) || 0;
  const cfg = _inventarioConfigs.find(c => normalizarNomeItem(c.nome) === normalizarNomeItem(nome));
  const nomeKey  = cfg ? (cfg.nomeKey || normalizarNomeItem(cfg.nome)) : normalizarNomeItem(nome);
  const unidade  = cfg?.unidade || 'un';
  const nomeReal = cfg?.nome || nome;

  try {
    const saldo = await lancarMovimentacaoEstoque({
      nomeKey, nome: nomeReal, unidade, tipo: 'contagem', qtd,
      por: usuarioAtual?.nome || '—', ultimaContagemEm: new Date(),
    });
    estoqueCache[nomeKey] = { ...(estoqueCache[nomeKey] || {}), nome: nomeReal, unidade, qtd: saldo, nomeKey, ultimaContagemEm: new Date() };
    if (nomeInput) nomeInput.value = '';
    if (qtdInput)  qtdInput.value  = '';
    const unEl = document.getElementById('inv-add-un');
    if (unEl) unEl.textContent = '';
    toast(`${nomeReal}: ${qtd} ${unidade}`, 'sucesso');
    renderizarInventario();
  } catch (e) {
    console.error(e);
    toast('Erro ao salvar.', 'erro');
  }
}

function trocarAbaInventario(aba, btn) {
  _abaInventario = aba;
  document.querySelectorAll('#inv-tabs .tab').forEach(b => b.classList.remove('ativo'));
  if (btn) btn.classList.add('ativo');
  renderizarInventario();
}

function renderizarInventario() {
  const busca = _buscaInventario.toLowerCase().trim();
  let itens = _inventarioConfigs.filter(c => c.nome && _categoriaPermiteEstoque(c.grupo));
  if (busca) itens = itens.filter(c =>
    (c.nome || '').toLowerCase().includes(busca) ||
    (c.grupo || '').toLowerCase().includes(busca)
  );

  /* Separar por aba — "contado" é derivado do ultimaContagemEm salvo no
     estoque (válido por 24h), não de um Set em memória, então sobrevive a
     "Atualizar"/reabrir a tela. */
  const aContar  = itens.filter(c => !_itemContadoRecentemente(c.nomeKey || normalizarNomeItem(c.nome)));
  const contados = itens.filter(c =>  _itemContadoRecentemente(c.nomeKey || normalizarNomeItem(c.nome)));
  const lista    = _abaInventario === 'acontar' ? aContar : contados;

  /* Tabs com contadores */
  const nContados = contados.length;
  const nAContar  = aContar.length;
  const tabsHtml  = `
    <div class="filtros-tabs" id="inv-tabs" style="margin-bottom:12px">
      <button class="tab${_abaInventario === 'acontar'  ? ' ativo' : ''}" id="inv-tab-acontar"
        onclick="trocarAbaInventario('acontar',this)">A Contar (${nAContar})</button>
      <button class="tab${_abaInventario === 'contados' ? ' ativo' : ''}" id="inv-tab-contados"
        onclick="trocarAbaInventario('contados',this)">Contados (${nContados})</button>
    </div>`;

  if (!lista.length) {
    const msg = _abaInventario === 'acontar'
      ? 'Todos os itens já foram contados nas últimas 24h!'
      : 'Nenhum item contado nas últimas 24h.';
    document.getElementById('inventario-conteudo').innerHTML = tabsHtml + estadoVazio(msg);
    return;
  }

  /* Agrupar por categoria/grupo, produtos em ordem alfabética dentro de cada uma */
  lista.sort((a, b) => (a.nome || '').localeCompare(b.nome || '', 'pt-BR'));
  const grupos = {};
  lista.forEach(c => {
    const g = c.grupo || 'Sem Categoria';
    if (!grupos[g]) grupos[g] = [];
    grupos[g].push(c);
  });

  const itenHtml = Object.keys(grupos).sort((a, b) => a.localeCompare(b, 'pt-BR')).map(g => {
    const linhas = grupos[g].map(c => {
      const key      = c.nomeKey || normalizarNomeItem(c.nome);
      const est      = estoqueCache[key] || {};
      const qtdEst   = est.qtd != null ? est.qtd : '';
      const un       = c.unidade || est.unidade || '';
      const contado  = _itemContadoRecentemente(key);
      const btnLabel = contado ? 'Atualizar' : 'Contar';
      const btnStyle = contado ? 'background:var(--cinza-600)' : '';
      /* Item que vem em caixa/pacote/fardo (copo é o caso típico) conta em
         DOIS campos — caixas fechadas + unidades soltas — em vez de um só.
         Contar tudo num campo só, no rótulo "cx", é o que gerava número
         errado: quem contava misturava caixa com unidade solta, e o estoque
         físico do item (baixa/retorno da festa) sempre é guardado em
         unidade solta — um campo só em "cx" nunca bate com isso. */
      const ehEmbalagem = ['cx', 'pct', 'fd'].includes(c.unidade);
      const fator = Number(c.unidadesPorEmbalagem) || 0;

      const corpoHtml = !ehEmbalagem ? `
          <div class="estoque-body-row">
            <span class="estoque-body-label">Qtd.:</span>
            <div class="estoque-qty-wrap">
              <input type="number" class="estoque-qty-input"
                id="inv-qty-${key}"
                ${contado ? `value="${qtdEst}"` : ''} min="0" placeholder="0"
              />
              ${un ? `<span class="estoque-qty-un">${_escHtml(un)}</span>` : ''}
            </div>
            <button class="btn-primario btn-sm" style="margin-left:8px;flex-shrink:0;${btnStyle}"
              onclick="salvarInventarioQtd('${_esc(key)}','${_esc(c.nome)}','${_esc(un)}')">
              ${btnLabel}
            </button>
          </div>` : (() => {
            const cxVal = (contado && fator) ? Math.floor(qtdEst / fator) : '';
            const unVal = (contado && fator) ? (qtdEst % fator) : '';
            return `
          <div class="estoque-body-row">
            <span class="estoque-body-label">Caixas:</span>
            <div class="estoque-qty-wrap">
              <input type="number" class="estoque-qty-input"
                id="inv-qty-cx-${key}"
                ${cxVal !== '' ? `value="${cxVal}"` : ''} min="0" placeholder="0"
              />
              <span class="estoque-qty-un">cx${fator ? ` (= ${fator} un)` : ' — sem qtd/caixa cadastrada'}</span>
            </div>
          </div>
          <div class="estoque-body-row">
            <span class="estoque-body-label">Un. soltas:</span>
            <div class="estoque-qty-wrap">
              <input type="number" class="estoque-qty-input"
                id="inv-qty-un-${key}"
                ${unVal !== '' ? `value="${unVal}"` : ''} min="0" placeholder="0"
              />
              <span class="estoque-qty-un">un</span>
            </div>
            <button class="btn-primario btn-sm" style="margin-left:8px;flex-shrink:0;${btnStyle}"
              onclick="salvarInventarioQtdEmbalagem('${_esc(key)}','${_esc(c.nome)}')">
              ${btnLabel}
            </button>
          </div>`;
          })();
      return `
        <div class="estoque-item-card" id="inv-card-${key}" style="margin-bottom:8px">
          <div class="estoque-item-header">
            <div class="estoque-item-nome">${_escHtml(c.nome)}</div>
            <div style="font-size:12px;color:var(--cinza-500)">${contado ? `<span style="color:var(--verde-700);font-weight:600">Contado</span>` : (ehEmbalagem ? 'cx + un' : (un ? _escHtml(un) : ''))}</div>
          </div>
          ${corpoHtml}
          ${contado ? `
          <div style="text-align:right;margin-top:6px">
            <button class="btn-secundario btn-sm" style="color:var(--vermelho)"
              onclick="desfazerContagemInventario(this,'${_esc(key)}','${_esc(c.nome)}','${_esc(ehEmbalagem ? 'un' : un)}')">
              &#8617; Desfazer
            </button>
          </div>` : ''}
        </div>`;
    }).join('');
    return `
      <div class="grupo-titulo" style="margin-top:16px;margin-bottom:4px;font-size:12px;font-weight:700;text-transform:uppercase;color:var(--cinza-500);letter-spacing:.5px">${_escHtml(g)}</div>
      ${linhas}`;
  }).join('');

  document.getElementById('inventario-conteudo').innerHTML = tabsHtml + itenHtml;
}

/* ══════════════════════════════════════════════════
   ENTRADA DE MERCADORIA — tela própria, separada do Inventário. Quem só
   precisa registrar mercadoria chegando não precisa passar pelo Inventário
   (contagem geral) pra isso.
══════════════════════════════════════════════════ */

let _buscaEntrada   = '';
let _entradaConfigs = []; /* cache dos item_configs carregados */

async function abrirEntradaMercadoria() {
  historico.push('tela-colaborador');
  mostrarTela('tela-entrada-mercadoria', 'Entrada de Mercadoria');
  _buscaEntrada = '';
  const busca = document.querySelector('#tela-entrada-mercadoria .barra-busca');
  if (busca) busca.value = '';
  await recarregarEntradaMercadoria();
}

async function recarregarEntradaMercadoria() {
  document.getElementById('entrada-mercadoria-conteudo').innerHTML =
    '<div class="estado-vazio"><p>Carregando...</p></div>';
  try {
    const [configs, , cats] = await Promise.all([
      Object.keys(itemConfigsCache).length ? Promise.resolve(Object.values(itemConfigsCache)) : listarItemConfigs(),
      garantirListenerEstoque(),
      categoriasCache.length ? Promise.resolve(categoriasCache) : listarCategorias(),
    ]);
    _entradaConfigs = configs;
    if (!categoriasCache.length) categoriasCache = cats;
    const dl = document.getElementById('ent-add-datalist');
    if (dl) dl.innerHTML = configs.map(c => `<option value="${_esc(c.nome)}">`).join('');
    renderizarEntradaMercadoria();
  } catch (e) {
    console.error(e);
    toast('Erro ao carregar.', 'erro');
    document.getElementById('entrada-mercadoria-conteudo').innerHTML =
      '<div class="estado-vazio"><p>Erro ao carregar. Tente novamente.</p></div>';
  }
}

function filtrarEntradaMercadoria(valor) {
  _buscaEntrada = valor;
  renderizarEntradaMercadoria();
}

function entNomeInput(val) {
  const cfg  = _entradaConfigs.find(c => normalizarNomeItem(c.nome) === normalizarNomeItem(val));
  const unEl = document.getElementById('ent-add-un');
  if (unEl) unEl.textContent = cfg?.unidade || '';
}

async function entAdicionarItem() {
  const nomeInput = document.getElementById('ent-add-nome');
  const qtdInput  = document.getElementById('ent-add-qtd');
  const nome = (nomeInput?.value || '').trim();
  if (!nome) return toast('Informe o nome do produto.', 'erro');
  const qtdChegando = parseFloat(qtdInput?.value) || 0;
  if (qtdChegando <= 0) return toast('Informe quanto está chegando.', 'erro');
  const cfg = _entradaConfigs.find(c => normalizarNomeItem(c.nome) === normalizarNomeItem(nome));
  const nomeKey  = cfg ? (cfg.nomeKey || normalizarNomeItem(cfg.nome)) : normalizarNomeItem(nome);
  const unidade  = cfg?.unidade || 'un';
  const nomeReal = cfg?.nome || nome;
  try {
    const saldo = await lancarMovimentacaoEstoque({
      nomeKey, nome: nomeReal, unidade, tipo: 'entrada', qtd: qtdChegando,
      por: usuarioAtual?.nome || '—',
    });
    estoqueCache[nomeKey] = { ...(estoqueCache[nomeKey] || {}), nome: nomeReal, unidade, qtd: saldo, nomeKey };
    if (nomeInput) nomeInput.value = '';
    if (qtdInput)  qtdInput.value  = '';
    const unEl = document.getElementById('ent-add-un');
    if (unEl) unEl.textContent = '';
    toast(`+${qtdChegando} ${unidade} de "${nomeReal}" — total agora: ${saldo} ${unidade}`, 'sucesso');
    renderizarEntradaMercadoria();
  } catch (e) {
    console.error(e);
    toast('Erro ao salvar.', 'erro');
  }
}

function renderizarEntradaMercadoria() {
  const busca = _buscaEntrada.toLowerCase().trim();
  let itens = _entradaConfigs.filter(c => c.nome && _categoriaPermiteEstoque(c.grupo));
  if (busca) itens = itens.filter(c =>
    (c.nome || '').toLowerCase().includes(busca) ||
    (c.grupo || '').toLowerCase().includes(busca)
  );

  if (!itens.length) {
    document.getElementById('entrada-mercadoria-conteudo').innerHTML = estadoVazio('Nenhum item encontrado.');
    return;
  }

  /* Agrupar por categoria/grupo, produtos em ordem alfabética dentro de cada uma */
  itens.sort((a, b) => (a.nome || '').localeCompare(b.nome || '', 'pt-BR'));
  const grupos = {};
  itens.forEach(c => {
    const g = c.grupo || 'Sem Categoria';
    if (!grupos[g]) grupos[g] = [];
    grupos[g].push(c);
  });

  const itenHtml = Object.keys(grupos).sort((a, b) => a.localeCompare(b, 'pt-BR')).map(g => {
    const linhas = grupos[g].map(c => {
      const key      = c.nomeKey || normalizarNomeItem(c.nome);
      const est      = estoqueCache[key] || {};
      const qtdAtual = est.qtd || 0;
      const un       = c.unidade || est.unidade || '';
      return `
        <div class="estoque-item-card" id="ent-card-${key}" style="margin-bottom:8px">
          <div class="estoque-item-header">
            <div class="estoque-item-nome">${_escHtml(c.nome)}</div>
            <div class="estoque-item-total" style="font-size:12px;color:var(--cinza-500)">Em estoque: ${qtdAtual} ${_escHtml(un)}</div>
          </div>
          <div class="estoque-body-row">
            <span class="estoque-body-label">Chegando:</span>
            <div class="estoque-qty-wrap">
              <input type="number" class="estoque-qty-input"
                id="ent-qty-${key}"
                min="0" placeholder="0"
              />
              ${un ? `<span class="estoque-qty-un">${_escHtml(un)}</span>` : ''}
            </div>
            <button class="btn-primario btn-sm" style="margin-left:8px;flex-shrink:0"
              onclick="registrarEntradaMercadoria('${_esc(key)}','${_esc(c.nome)}','${_esc(un)}')">
              &#43; Registrar Entrada
            </button>
          </div>
        </div>`;
    }).join('');
    return `
      <div class="grupo-titulo" style="margin-top:16px;margin-bottom:4px;font-size:12px;font-weight:700;text-transform:uppercase;color:var(--cinza-500);letter-spacing:.5px">${_escHtml(g)}</div>
      ${linhas}`;
  }).join('');

  document.getElementById('entrada-mercadoria-conteudo').innerHTML = itenHtml;
}

async function registrarEntradaMercadoria(nomeKey, nome, unidade) {
  const input       = document.getElementById(`ent-qty-${nomeKey}`);
  const qtdChegando = input ? (parseFloat(input.value) || 0) : 0;
  if (qtdChegando <= 0) return toast('Informe quanto está chegando.', 'erro');
  try {
    const saldo = await lancarMovimentacaoEstoque({
      nomeKey, nome, unidade, tipo: 'entrada', qtd: qtdChegando,
      por: usuarioAtual?.nome || '—',
    });
    estoqueCache[nomeKey] = { ...(estoqueCache[nomeKey] || {}), nome, unidade, qtd: saldo, nomeKey };
    toast(`+${qtdChegando} ${unidade || 'un'} de "${nome}" — total agora: ${saldo} ${unidade || 'un'}`, 'sucesso');
    renderizarEntradaMercadoria();
  } catch (e) {
    console.error(e);
    toast('Erro ao registrar entrada. Tente novamente.', 'erro');
  }
}

/* ══════════════════════════════════════════════════
   REGISTRAR PRODUÇÃO — um lote só: baixa os insumos usados do estoque e
   soma o que foi produzido, na mesma ação. Tela própria, separada de
   Inventário e Entrada de Mercadoria — aqui o movimento é duplo (sai
   insumo, entra produzido), ao contrário das outras duas que são só um
   sentido.
══════════════════════════════════════════════════ */
let _prodConfigs = []; /* cache dos item_configs carregados */
let _prodInsumos = []; /* [{nomeKey, nome, unidade, qtd}] pendente de registrar, monta o lote antes de confirmar */

async function abrirRegistrarProducao() {
  historico.push('tela-colaborador');
  mostrarTela('tela-registrar-producao', 'Registrar Produção');
  _prodInsumos = [];
  renderizarProdInsumos();
  const nomeI = document.getElementById('prod-insumo-nome'); if (nomeI) nomeI.value = '';
  const qtdI  = document.getElementById('prod-insumo-qtd');  if (qtdI)  qtdI.value  = '';
  const nomeS = document.getElementById('prod-saida-nome');  if (nomeS) nomeS.value = '';
  const qtdS  = document.getElementById('prod-saida-qtd');   if (qtdS)  qtdS.value  = '';
  const fichaSel = document.getElementById('prod-ficha-select'); if (fichaSel) fichaSel.value = '';
  const fichaQtd = document.getElementById('prod-ficha-qtd');    if (fichaQtd) fichaQtd.value = '';
  const fichaUn  = document.getElementById('prod-ficha-un');     if (fichaUn)  fichaUn.textContent = '';
  const fichaHint= document.getElementById('prod-ficha-hint');   if (fichaHint) fichaHint.textContent = '';
  await recarregarRegistrarProducao();
}

async function recarregarRegistrarProducao() {
  try {
    const [configs, , fichas] = await Promise.all([
      Object.keys(itemConfigsCache).length ? Promise.resolve(Object.values(itemConfigsCache)) : listarItemConfigs(),
      garantirListenerEstoque(),
      fichasTecnicasCache.length ? Promise.resolve(fichasTecnicasCache) : listarFichasTecnicas(),
    ]);
    _prodConfigs = configs;
    fichasTecnicasCache = fichas;
    const dl1 = document.getElementById('prod-insumo-datalist');
    if (dl1) dl1.innerHTML = configs.map(c => `<option value="${_esc(c.nome)}">`).join('');
    const dl2 = document.getElementById('prod-saida-datalist');
    if (dl2) dl2.innerHTML = configs.map(c => `<option value="${_esc(c.nome)}">`).join('');
    const selFicha = document.getElementById('prod-ficha-select');
    if (selFicha) {
      selFicha.innerHTML = '<option value="">Selecione uma ficha...</option>' +
        fichas.map(f => `<option value="${f.id}">${_escHtml(f.nome)}</option>`).join('');
    }
  } catch (e) {
    console.error(e);
    toast('Erro ao carregar produtos.', 'erro');
  }
}

function prodFichaSelecionada(fichaId) {
  const ficha = fichasTecnicasCache.find(f => f.id === fichaId);
  const un    = document.getElementById('prod-ficha-un');
  const hint  = document.getElementById('prod-ficha-hint');
  if (un)   un.textContent   = ficha?.unidadeRendimento || '';
  if (hint) hint.textContent = ficha
    ? `Rendimento-base da ficha: ${ficha.rendimento} ${ficha.unidadeRendimento || ''} — ${(ficha.ingredientes || []).length} insumo(s)`
    : '';
}

function calcularInsumosDaFicha() {
  const fichaId = document.getElementById('prod-ficha-select')?.value;
  if (!fichaId) return toast('Selecione uma ficha técnica.', 'erro');
  const ficha = fichasTecnicasCache.find(f => f.id === fichaId);
  if (!ficha) return toast('Ficha não encontrada.', 'erro');
  const qtdDesejada = parseFloat(document.getElementById('prod-ficha-qtd')?.value) || 0;
  if (qtdDesejada <= 0) return toast('Informe quanto quer produzir.', 'erro');
  if (!ficha.rendimento) return toast('Essa ficha não tem rendimento-base cadastrado.', 'erro');

  const fator = qtdDesejada / ficha.rendimento;

  /* Recalcular substitui só os insumos que vieram de um cálculo anterior
     dessa mesma ficha — não duplica, e não mexe no que foi adicionado à
     mão além da ficha. */
  _prodInsumos = _prodInsumos.filter(i => !i.daFicha);
  (ficha.ingredientes || []).forEach(ing => {
    const qtdCalculada = Math.round(ing.qtd * fator * 1000) / 1000;
    const existente = _prodInsumos.find(i => i.nomeKey === ing.nomeKey);
    if (existente) {
      existente.qtd += qtdCalculada;
      existente.daFicha = true;
    } else {
      _prodInsumos.push({ nomeKey: ing.nomeKey, nome: ing.nome, unidade: ing.unidade, qtd: qtdCalculada, daFicha: true });
    }
  });
  renderizarProdInsumos();

  /* Preenche também "produzido agora" com o produto e a quantidade da ficha */
  const nomeSInput = document.getElementById('prod-saida-nome');
  const qtdSInput  = document.getElementById('prod-saida-qtd');
  if (nomeSInput) nomeSInput.value = ficha.nome;
  if (qtdSInput)  qtdSInput.value  = qtdDesejada;
  prodSaidaNomeInput(ficha.nome);

  toast(`Insumos calculados para ${qtdDesejada} ${ficha.unidadeRendimento || ''} de ${ficha.nome}.`, 'sucesso');
}

function prodInsumoNomeInput(val) {
  const cfg  = _prodConfigs.find(c => normalizarNomeItem(c.nome) === normalizarNomeItem(val));
  const unEl = document.getElementById('prod-insumo-un');
  if (unEl) unEl.textContent = cfg?.unidade || '';
}

function prodSaidaNomeInput(val) {
  const cfg  = _prodConfigs.find(c => normalizarNomeItem(c.nome) === normalizarNomeItem(val));
  const unEl = document.getElementById('prod-saida-un');
  if (unEl) unEl.textContent = cfg?.unidade || '';
}

function prodAdicionarInsumo() {
  const nomeInput = document.getElementById('prod-insumo-nome');
  const qtdInput  = document.getElementById('prod-insumo-qtd');
  const nome = (nomeInput?.value || '').trim();
  if (!nome) return toast('Informe o nome do insumo.', 'erro');
  const qtd = parseFloat(qtdInput?.value) || 0;
  if (qtd <= 0) return toast('Informe a quantidade usada.', 'erro');

  const cfg      = _prodConfigs.find(c => normalizarNomeItem(c.nome) === normalizarNomeItem(nome));
  const nomeKey  = cfg ? (cfg.nomeKey || normalizarNomeItem(cfg.nome)) : normalizarNomeItem(nome);
  const unidade  = cfg?.unidade || 'un';
  const nomeReal = cfg?.nome || nome;

  const existente = _prodInsumos.find(i => i.nomeKey === nomeKey);
  if (existente) existente.qtd += qtd;
  else _prodInsumos.push({ nomeKey, nome: nomeReal, unidade, qtd });

  if (nomeInput) nomeInput.value = '';
  if (qtdInput)  qtdInput.value  = '';
  const unEl = document.getElementById('prod-insumo-un');
  if (unEl) unEl.textContent = '';
  renderizarProdInsumos();
}

function prodRemoverInsumo(nomeKey) {
  _prodInsumos = _prodInsumos.filter(i => i.nomeKey !== nomeKey);
  renderizarProdInsumos();
}

function renderizarProdInsumos() {
  const el = document.getElementById('prod-insumos-lista');
  if (!el) return;
  if (!_prodInsumos.length) {
    el.innerHTML = '<p style="font-size:12px;color:var(--cinza-500);padding:6px 0">Nenhum insumo adicionado ainda.</p>';
    return;
  }
  el.innerHTML = _prodInsumos.map(i => `
    <div style="display:flex;justify-content:space-between;align-items:center;padding:6px 10px;border:1px solid #F3F4F6;border-radius:6px;margin-bottom:6px;font-size:13px">
      <span>${_escHtml(i.nome)} — <strong>${i.qtd}</strong> ${_escHtml(i.unidade)}
        ${i.daFicha ? '<span style="background:#EDE9FE;color:#6D28D9;font-size:10px;padding:2px 6px;border-radius:4px;font-weight:700;margin-left:6px">FICHA</span>' : ''}
      </span>
      <button class="btn-secundario btn-sm" onclick="prodRemoverInsumo('${_esc(i.nomeKey)}')" style="padding:2px 8px">Remover</button>
    </div>
  `).join('');
}

async function confirmarRegistrarProducao() {
  if (!_prodInsumos.length) return toast('Adicione pelo menos um insumo usado.', 'erro');

  const nomeSInput = document.getElementById('prod-saida-nome');
  const qtdSInput  = document.getElementById('prod-saida-qtd');
  const nomeSaida  = (nomeSInput?.value || '').trim();
  const qtdSaida   = parseFloat(qtdSInput?.value) || 0;
  if (!nomeSaida)    return toast('Informe o que foi produzido.', 'erro');
  if (qtdSaida <= 0) return toast('Informe a quantidade produzida.', 'erro');

  const cfgSaida      = _prodConfigs.find(c => normalizarNomeItem(c.nome) === normalizarNomeItem(nomeSaida));
  const nomeKeySaida  = cfgSaida ? (cfgSaida.nomeKey || normalizarNomeItem(cfgSaida.nome)) : normalizarNomeItem(nomeSaida);
  const unidadeSaida  = cfgSaida?.unidade || 'un';
  const nomeSaidaReal = cfgSaida?.nome || nomeSaida;

  const btn = document.querySelector('#tela-registrar-producao .btn-primario');
  if (btn) { btn.disabled = true; btn.textContent = 'Registrando...'; }

  try {
    const avisosNegativo = [];

    /* Baixa cada insumo usado */
    for (const insumo of _prodInsumos) {
      const qtdAtual = estoqueCache[insumo.nomeKey]?.qtd || 0;
      if (qtdAtual - insumo.qtd < 0) avisosNegativo.push(insumo.nome);
      const saldo = await lancarMovimentacaoEstoque({
        nomeKey: insumo.nomeKey, nome: insumo.nome, unidade: insumo.unidade,
        tipo: 'producao_baixa', qtd: insumo.qtd, por: usuarioAtual?.nome || '—',
      });
      estoqueCache[insumo.nomeKey] = { ...(estoqueCache[insumo.nomeKey] || {}), nome: insumo.nome, unidade: insumo.unidade, qtd: saldo, nomeKey: insumo.nomeKey };
    }

    /* Soma o que foi produzido */
    const saldoSaida = await lancarMovimentacaoEstoque({
      nomeKey: nomeKeySaida, nome: nomeSaidaReal, unidade: unidadeSaida,
      tipo: 'producao_entrada', qtd: qtdSaida, por: usuarioAtual?.nome || '—',
    });
    estoqueCache[nomeKeySaida] = { ...(estoqueCache[nomeKeySaida] || {}), nome: nomeSaidaReal, unidade: unidadeSaida, qtd: saldoSaida, nomeKey: nomeKeySaida };

    toast(
      avisosNegativo.length
        ? `Produção registrada! Atenção: ${avisosNegativo.join(', ')} ficou com estoque negativo — confira a contagem.`
        : `Produção registrada: ${nomeSaidaReal} +${qtdSaida} ${unidadeSaida}`,
      avisosNegativo.length ? 'erro' : 'sucesso'
    );

    _prodInsumos = [];
    renderizarProdInsumos();
    if (nomeSInput) nomeSInput.value = '';
    if (qtdSInput)  qtdSInput.value  = '';
    const unEl = document.getElementById('prod-saida-un');
    if (unEl) unEl.textContent = '';
  } catch (e) {
    console.error(e);
    toast('Erro ao registrar produção. Tente novamente.', 'erro');
  } finally {
    if (btn) { btn.disabled = false; btn.textContent = 'Registrar produção'; }
  }
}

async function salvarInventarioQtd(nomeKey, nome, unidade) {
  const input = document.getElementById(`inv-qty-${nomeKey}`);
  /* Campo vem vazio (não pré-preenchido com o valor antigo, pra forçar a
     contagem real) — por isso, vazio não pode virar "0 salvo" sem querer. */
  if (!input || input.value.trim() === '') return toast('Informe a quantidade contada.', 'erro');
  const qtd   = parseFloat(input.value) || 0;
  const agora = new Date();
  try {
    const saldo = await lancarMovimentacaoEstoque({
      nomeKey, nome, unidade, tipo: 'contagem', qtd,
      por: usuarioAtual?.nome || '—', ultimaContagemEm: agora,
    });
    estoqueCache[nomeKey] = { ...(estoqueCache[nomeKey] || {}), nome, unidade, qtd: saldo, nomeKey, ultimaContagemEm: agora };
    toast(`${nome}: ${saldo} ${unidade || 'un'}`, 'sucesso');
    renderizarInventario();
  } catch (e) {
    console.error(e);
    toast('Erro ao salvar. Tente novamente.', 'erro');
  }
}

/* Igual a salvarInventarioQtd, mas pra item que vem em caixa/pacote/fardo:
   lê os dois campos (caixas fechadas + unidades soltas), converte pra
   unidade solta usando "Unidades por Caixa" do Cadastro e grava SEMPRE em
   'un' — mesma base que baixa/retorno de festa já usam (ver
   qtdEmUnidadeBase). Se o item ainda não tem essa conversão cadastrada,
   pergunta antes de salvar e grava a resposta no Cadastro, pra próxima
   contagem já vir com os dois campos prontos. */
async function salvarInventarioQtdEmbalagem(nomeKey, nome) {
  const cxInput = document.getElementById(`inv-qty-cx-${nomeKey}`);
  const unInput = document.getElementById(`inv-qty-un-${nomeKey}`);
  const cxVazio = !cxInput || cxInput.value.trim() === '';
  const unVazio = !unInput || unInput.value.trim() === '';
  if (cxVazio && unVazio) return toast('Informe a quantidade em caixas e/ou em unidades soltas.', 'erro');

  const cfg = buscarConfigItem(nomeKey);
  let fator = Number(cfg?.unidadesPorEmbalagem) || 0;
  const cx = cxVazio ? 0 : (parseFloat(cxInput.value) || 0);

  if (!fator && cx > 0) {
    const resp = prompt(`"${nome}" ainda não tem "Unidades por Caixa" cadastrado.\n\nQuantas unidades vêm em cada caixa fechada?`);
    if (resp === null) return;
    fator = parseFloat(resp.replace(',', '.'));
    if (!fator || fator <= 0) return toast('Quantidade inválida — contagem não salva. Tente de novo.', 'erro');
    if (!cfg || !cfg.id) return toast('Item sem cadastro — não dá pra salvar a conversão. Cadastre o item primeiro.', 'erro');
    try {
      await salvarItemConfigDB({ id: cfg.id, unidadesPorEmbalagem: fator });
      const cfgAtualizado = { ...cfg, unidadesPorEmbalagem: fator };
      itemConfigsCache[cfg.nomeKey] = cfgAtualizado;
      const idxInv = _inventarioConfigs.findIndex(c => c.id === cfg.id);
      if (idxInv !== -1) _inventarioConfigs[idxInv] = cfgAtualizado;
      toast(`Cadastro atualizado: 1 caixa de "${nome}" = ${fator} un.`, 'sucesso');
    } catch (e) {
      console.error(e);
      return toast('Erro ao salvar o cadastro. Tente novamente.', 'erro');
    }
  }

  const un    = unVazio ? 0 : (parseFloat(unInput.value) || 0);
  const total = cx * fator + un;
  const agora = new Date();
  try {
    const saldo = await lancarMovimentacaoEstoque({
      nomeKey, nome, unidade: 'un', tipo: 'contagem', qtd: total,
      por: usuarioAtual?.nome || '—', ultimaContagemEm: agora,
    });
    estoqueCache[nomeKey] = { ...(estoqueCache[nomeKey] || {}), nome, unidade: 'un', qtd: saldo, nomeKey, ultimaContagemEm: agora };
    toast(`${nome}: ${saldo} un (${cx} cx + ${un} soltas)`, 'sucesso');
    renderizarInventario();
  } catch (e) {
    console.error(e);
    toast('Erro ao salvar. Tente novamente.', 'erro');
  }
}

/* Desfaz a última contagem de um item: volta o estoque pro valor da
   contagem anterior (não de entrada/produção, que guardam a diferença, não
   o total — só "contagem" guarda o total real em cada momento). Se não
   achar uma contagem anterior, avisa antes de zerar. A própria ação de
   desfazer vira uma nova contagem no histórico (não apaga a errada — fica
   registrado que existiu e foi corrigida, igual um estorno). */
async function desfazerContagemInventario(btn, nomeKey, nome, unidade) {
  if (btn) { btn.disabled = true; btn.textContent = 'Desfazendo...'; }
  try {
    const registros = await listarHistoricoContagem(500);
    const doItem = registros.filter(r => r.nomeKey === nomeKey && (r.tipo === 'contagem' || !r.tipo));
    const valorAnterior = doItem.length >= 2 ? doItem[1].qtd : 0;

    const msg = doItem.length >= 2
      ? `Desfazer a última contagem de "${nome}"? Volta de ${doItem[0]?.qtd ?? '—'} para ${valorAnterior} ${unidade || 'un'}.`
      : `Não encontrei uma contagem anterior de "${nome}" pra restaurar. Desfazer mesmo assim e zerar o estoque?`;
    if (!confirm(msg)) return;

    /* Desfazer não conta como uma contagem nova — o item precisa voltar
       pra "A Contar" pra ser recontado de verdade, não ficar parado em
       "Contados" com o número só corrigido. Por isso ultimaContagemEm
       recua pro passado em vez de virar "agora". */
    const passado = new Date(0);
    await lancarMovimentacaoEstoque({
      nomeKey, nome, unidade, tipo: 'contagem', qtd: valorAnterior,
      por: usuarioAtual?.nome || '—', ultimaContagemEm: passado,
    });
    estoqueCache[nomeKey] = { ...(estoqueCache[nomeKey] || {}), nome, unidade, qtd: valorAnterior, nomeKey, ultimaContagemEm: passado };
    toast(`Contagem de "${nome}" desfeita — voltou pra ${valorAnterior} ${unidade || 'un'} e pra aba "A Contar".`, 'sucesso');
    renderizarInventario();
  } catch (e) {
    console.error(e);
    toast('Erro ao desfazer. Tente novamente.', 'erro');
  } finally {
    if (btn) { btn.disabled = false; btn.innerHTML = '&#8617; Desfazer'; }
  }
}

/* ══════════════════════════════════════════════════
   HISTÓRICO DE CONTAGEM (CEO)
══════════════════════════════════════════════════ */

async function abrirHistoricoContagem() {
  /* Redireciona para a aba Histórico dentro do Controle de Estoque */
  await abrirEstoque('historico');
}

async function _abrirHistoricoContagemLegado() {
  historico.push('tela-historico-contagem');
  mostrarTela('tela-historico-contagem', 'Histórico de Contagem');
  document.getElementById('hist-cont-lista').innerHTML =
    '<div class="estado-vazio"><p>Carregando...</p></div>';
  try {
    const registros = await listarHistoricoContagem(1500);
    renderizarHistoricoContagem(registros);
  } catch (e) {
    console.error('Histórico contagem:', e);
    document.getElementById('hist-cont-lista').innerHTML =
      '<div class="estado-vazio"><p>Erro ao carregar. Tente novamente.</p></div>';
  }
}

/* Tipos de lançamento no historico_contagem — cada ação de estoque grava um
   desses, usado tanto na tabela de Histórico quanto na legenda dela. */
const TIPO_HISTORICO = {
  contagem:         { label: 'Contagem',         cor: '#111827', sinal: ''  },
  entrada:          { label: 'Entrada',          cor: '#1D4ED8', sinal: '+' },
  saida:            { label: 'Saída',            cor: '#B45309', sinal: '−' },
  retorno:          { label: 'Retorno',          cor: '#047857', sinal: '+' },
  producao_baixa:   { label: 'Baixa (produção)', cor: '#B91C1C', sinal: '−' },
  producao_entrada: { label: 'Produzido',        cor: '#6D28D9', sinal: '+' },
};

const _MOTIVO_LABEL = {
  evento: 'evento', pedido_cliente: 'pedido de cliente', emprestimo: 'empréstimo',
  uso_interno: 'uso interno', perda: 'perda',
};

function renderizarHistoricoContagem(registros, containerId) {
  const el = document.getElementById(containerId || 'hist-cont-lista');
  if (!registros.length) {
    el.innerHTML = `<div class="estado-vazio">
      <p>Nenhuma contagem registrada ainda.</p>
      <p style="font-size:12px;color:var(--cinza-500);margin-top:8px">
        O histórico é gerado ao salvar uma quantidade no<br>
        <strong>Controle de Estoque</strong> (aba Sintético) ou no <strong>Inventário</strong> (separadores).
      </p>
    </div>`;
    return;
  }

  const MESES = ['Jan','Fev','Mar','Abr','Mai','Jun','Jul','Ago','Set','Out','Nov','Dez'];

  /* Tabela: produto na vertical, data na horizontal, célula = quantidade
     registrada naquele dia. Se houver mais de um registro do mesmo produto
     no mesmo dia (ex: contou de manhã e de novo à tarde), fica o mais
     recente. Colunas mais recentes primeiro. */
  const porProdutoDia = {}; /* chave base -> { nome, unidade, porDia: { diaKey -> registro } } */
  const diasTs = {};        /* diaKey -> timestamp do dia, só p/ ordenar as colunas */

  /* Agrupa pela chave BASE (sem sufixo de fornecimento) — assim "X" e
     "X CONSIGNADO" não viram 2 linhas com números diferentes pro mesmo
     produto físico, batendo com o que o Sintético/Por Festa mostra. */
  const chaveBaseRegistro = r =>
    nomeBaseKey(r.nomeKey || normalizarNomeItem(r.nome || '')) || (r.nome || '');

  const regsFiltrados = _movFiltroTipo
    ? registros.filter(r => (r.tipo || 'contagem') === _movFiltroTipo)
    : registros;

  regsFiltrados.forEach(r => {
    const d = r.contadoEm?.toDate ? r.contadoEm.toDate() : new Date(r.contadoEm);
    if (isNaN(d)) return;
    const diaKey = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    diasTs[diaKey] = new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();

    const chave = chaveBaseRegistro(r);
    if (!chave) return;
    if (!porProdutoDia[chave]) porProdutoDia[chave] = { chave, nome: r.nome || r.nomeKey, unidade: r.unidade, porDia: {} };

    const existente = porProdutoDia[chave].porDia[diaKey];
    if (!existente) {
      porProdutoDia[chave].porDia[diaKey] = r;
    } else {
      const dExist = existente.contadoEm?.toDate ? existente.contadoEm.toDate() : new Date(existente.contadoEm);
      if (d.getTime() >= dExist.getTime()) porProdutoDia[chave].porDia[diaKey] = r;
    }
  });

  /* Sem isso, só aparece na tabela quem já teve pelo menos um registro de
     histórico (contagem/entrada/produção) — item cadastrado que nunca foi
     contado nem movimentado simplesmente sumia da lista. Completa com todo
     item do Cadastro que ainda não apareceu, mesmo que fique só com "—".
     Com filtro de tipo ativo, não completa (só interessa quem teve aquele
     tipo de movimento). */
  if (!_movFiltroTipo) {
    Object.values(itemConfigsCache).forEach(cfg => {
      const chave = nomeBaseKey(cfg.nomeKey || '');
      if (!chave || porProdutoDia[chave]) return;
      porProdutoDia[chave] = {
        chave,
        nome:    cfg.nome,
        unidade: cfg.unidade || estoqueDoItem(cfg.nomeKey)?.unidade || 'un',
        porDia:  {},
      };
    });
  }

  const dias = Object.keys(diasTs).sort((a, b) => diasTs[b] - diasTs[a]);
  const fmtDia = diaKey => {
    const [ano, mes, dia] = diaKey.split('-').map(Number);
    return `${String(dia).padStart(2, '0')}/${MESES[mes - 1]}`;
  };

  /* Busca + filtro de categoria + ordenação (mesmos controles da tela de
     Estoque; o Histórico não filtrava por nada). */
  const buscaHist = (_buscaEstoque || '').toLowerCase().trim();
  let produtos = Object.values(porProdutoDia);
  if (buscaHist) produtos = produtos.filter(p => (p.nome || '').toLowerCase().includes(buscaHist));
  if (_estoqueFiltroCategoria) {
    produtos = produtos.filter(p => {
      const cfg = buscarConfigItem(p.chave);
      return cfg?.grupo === _estoqueFiltroCategoria;
    });
  }
  const qEstHist = p => estoqueDoItem(p.chave)?.qtd || 0;
  produtos.sort((a, b) => {
    if (_estoqueOrdem === 'maior') return qEstHist(b) - qEstHist(a) || a.nome.localeCompare(b.nome, 'pt-BR');
    if (_estoqueOrdem === 'menor') return qEstHist(a) - qEstHist(b) || a.nome.localeCompare(b.nome, 'pt-BR');
    return a.nome.localeCompare(b.nome, 'pt-BR');
  });

  if (!produtos.length) {
    el.innerHTML = estadoVazio('Nenhum item encontrado.');
    return;
  }

  const headerCols = dias.map(dia => `
    <th style="padding:8px 10px;text-align:center;font-size:11px;font-weight:700;color:var(--cinza-500);white-space:nowrap;border-bottom:2px solid #E5E7EB">${fmtDia(dia)}</th>
  `).join('');

  const linhas = produtos.map(p => {
    const qAtual = qEstHist(p);
    const cols = dias.map(dia => {
      const r = p.porDia[dia];
      if (!r) return `<td style="padding:8px 10px;text-align:center;color:#D1D5DB;border-bottom:1px solid #F3F4F6">—</td>`;
      const info = TIPO_HISTORICO[r.tipo] || TIPO_HISTORICO.contagem;
      const d = r.contadoEm?.toDate ? r.contadoEm.toDate() : new Date(r.contadoEm);
      const hora = !isNaN(d) ? `${String(d.getHours()).padStart(2,'0')}:${String(d.getMinutes()).padStart(2,'0')}` : '';
      const contexto = r.festaNome
        ? ` (${_MOTIVO_LABEL[r.motivo] || r.motivo || 'evento'}: ${r.festaNome})`
        : (r.motivo ? ` (${_MOTIVO_LABEL[r.motivo] || r.motivo}${r.obs ? ': ' + r.obs : ''})`
                    : (r.obs ? ` (${r.obs})` : ''));
      const saldoTxt = (r.saldoDepois != null) ? ` · saldo: ${r.saldoDepois}` : '';
      return `
        <td style="padding:8px 10px;text-align:center;font-weight:700;white-space:nowrap;border-bottom:1px solid #F3F4F6;color:${info.cor}"
          title="${_escHtml(info.label + contexto)} — ${_escHtml(r.contadoPor || '—')} às ${hora}${_escHtml(saldoTxt)}">
          ${info.sinal}${r.qtd}
        </td>`;
    }).join('');
    return `
      <tr>
        <td style="padding:8px 10px;font-weight:600;font-size:13px;white-space:nowrap;border-bottom:1px solid #F3F4F6;position:sticky;left:0;background:#fff;cursor:pointer"
          onclick="abrirHistoricoItemMov('${_esc(p.chave)}','${_esc(p.nome)}')" title="Ver histórico completo">
          <span style="text-decoration:underline;text-underline-offset:2px">${_escHtml(p.nome)}</span><br><span style="font-weight:400;font-size:11px;color:var(--cinza-500)">${_escHtml(p.unidade || 'un')} · ver histórico</span>
        </td>
        <td style="padding:8px 10px;text-align:center;font-weight:800;white-space:nowrap;border-bottom:1px solid #F3F4F6;background:#F9FAFB">${qAtual}</td>
        ${cols}
      </tr>`;
  }).join('');

  el.innerHTML = `
    <div style="font-size:11px;color:var(--cinza-500);margin-bottom:8px;display:flex;flex-wrap:wrap;gap:10px">
      ${Object.values(TIPO_HISTORICO).map(t => `<span><span style="color:${t.cor};font-weight:700">${t.sinal || '·'}</span> ${_escHtml(t.label)}</span>`).join('')}
      &nbsp;·&nbsp; toque num número pra ver quem registrou e a que horas
      &nbsp;·&nbsp; clique no nome do produto pra ver/corrigir todos os lançamentos
    </div>
    <div style="overflow-x:auto;border:1px solid #E5E7EB;border-radius:8px">
      <table style="border-collapse:collapse;width:100%;font-size:13px">
        <thead>
          <tr>
            <th style="padding:8px 10px;text-align:left;font-size:11px;font-weight:700;color:var(--cinza-500);white-space:nowrap;border-bottom:2px solid #E5E7EB;position:sticky;left:0;background:#fff">Produto</th>
            <th style="padding:8px 10px;text-align:center;font-size:11px;font-weight:700;color:var(--cinza-500);white-space:nowrap;border-bottom:2px solid #E5E7EB;background:#F9FAFB">Atual</th>
            ${headerCols}
          </tr>
        </thead>
        <tbody>
          ${linhas}
        </tbody>
      </table>
    </div>
  `;
}

async function abrirEstoque(abaInicial) {
  historico.push('tela-estoque');
  mostrarTela('tela-estoque', 'Controle de Estoque');
  const desc = document.getElementById('estoque-desc');
  if (desc) desc.textContent = souCeo()
    ? 'Edite as quantidades em estoque. O sistema calcula automaticamente o saldo em relação às festas ativas.'
    : 'Consulte as quantidades em estoque. O sistema calcula automaticamente o saldo em relação às festas ativas.';
  /* "Estoque R$" mostra custo de reposição (dado financeiro) — só CEO,
     mesmo padrão de "podeEditar = souCeo()" já usado nesta tela. */
  const btnValor = document.getElementById('estoque-tab-valor');
  if (btnValor) btnValor.classList.toggle('hidden', !souCeo());

  abaEstoqueAtual = abaInicial || 'sintetico';
  if (abaEstoqueAtual === 'valor' && !souCeo()) abaEstoqueAtual = 'sintetico';
  const tabIndex  = { sintetico: 0, analitico: 1, valor: 2, historico: 3 }[abaEstoqueAtual] ?? 0;
  document.querySelectorAll('#estoque-tabs .tab').forEach((b, i) => {
    b.classList.toggle('ativo', i === tabIndex);
  });
  if (abaEstoqueAtual === 'historico') {
    const btn = document.querySelector('#estoque-tabs .tab[data-aba="historico"]');
    trocarAbaEstoque('historico', btn);
  } else if (abaEstoqueAtual === 'valor') {
    const btn = document.querySelector('#estoque-tabs .tab[data-aba="valor"]');
    await recarregarEstoque();
    trocarAbaEstoque('valor', btn);
  } else {
    await recarregarEstoque();
  }
}

async function recarregarEstoque() {
  document.getElementById('estoque-conteudo').innerHTML =
    '<div class="estado-vazio"><p>Carregando...</p></div>';
  try {
    const [, festas] = await Promise.all([
      garantirListenerEstoque(),
      todasFestasCache.length ? Promise.resolve(todasFestasCache) : buscarTodasFestas(),
    ]);
    todasFestasCache = festas;
    const cats = categoriasCache.length ? categoriasCache : await listarCategorias();
    if (!categoriasCache.length) categoriasCache = cats;
    const selCat = document.getElementById('estoque-filtro-cat');
    if (selCat) {
      selCat.innerHTML = '<option value="">Todas as categorias</option>';
      cats.filter(c => c.exibirEstoque !== false).forEach(c => {
        const opt = document.createElement('option');
        opt.value = c.nome;
        opt.textContent = c.nome;
        if (c.nome === _estoqueFiltroCategoria) opt.selected = true;
        selCat.appendChild(opt);
      });
    }
    renderizarEstoque(todasFestasCache, estoqueCache);
  } catch (e) {
    console.error(e);
    toast('Erro ao carregar estoque.', 'erro');
    document.getElementById('estoque-conteudo').innerHTML =
      '<div class="estado-vazio"><p>Erro ao carregar. Tente novamente.</p></div>';
  }
}

function trocarAbaEstoque(aba, btn) {
  abaEstoqueAtual = aba;
  document.querySelectorAll('#estoque-tabs .tab').forEach(b => b.classList.remove('ativo'));
  if (btn) btn.classList.add('ativo');

  const elConteudo  = document.getElementById('estoque-conteudo');
  const elHistorico = document.getElementById('estoque-historico');
  const elMovFilt   = document.getElementById('estoque-mov-filtros');
  if (elMovFilt) elMovFilt.classList.toggle('hidden', aba !== 'historico');
  const elPeriodo = document.getElementById('estoque-periodo');
  if (elPeriodo) elPeriodo.classList.toggle('hidden', aba === 'historico');

  if (aba === 'historico') {
    if (elConteudo)  elConteudo.classList.add('hidden');
    if (elHistorico) {
      elHistorico.classList.remove('hidden');
      _carregarMovimentacoes();
    }
  } else if (aba === 'valor') {
    if (elConteudo)  elConteudo.classList.remove('hidden');
    if (elHistorico) elHistorico.classList.add('hidden');
    renderizarEstoque(todasFestasCache, estoqueCache); /* mostra na hora, mesmo sem preço ainda */
    carregarPrecosGestao().then(() => {
      if (abaEstoqueAtual === 'valor') renderizarEstoque(todasFestasCache, estoqueCache);
    });
  } else {
    if (elConteudo)  elConteudo.classList.remove('hidden');
    if (elHistorico) elHistorico.classList.add('hidden');
    renderizarEstoque(todasFestasCache, estoqueCache);
  }
}

function _reRenderEstoqueAtual() {
  if (abaEstoqueAtual === 'historico') {
    renderizarMovimentacoes();
  } else {
    renderizarEstoque(todasFestasCache, estoqueCache);
  }
}

/* ── Filtro de período do Controle de Estoque ──
   Limita o "Necessário" (Sintético / Por Festa / Estoque R$) às festas com
   data dentro do período. 'YYYY-MM-DD' ou null; null/null = "Tudo". */
let _estPeriodoDe  = null;
let _estPeriodoAte = null;

function setEstoquePeriodo() {
  _estPeriodoDe  = document.getElementById('est-periodo-de')?.value  || null;
  _estPeriodoAte = document.getElementById('est-periodo-ate')?.value || null;
  document.querySelectorAll('#estoque-periodo-presets .tab').forEach(b => b.classList.remove('ativo'));
  if (!_estPeriodoDe && !_estPeriodoAte) {
    const t = document.querySelector('#estoque-periodo-presets .tab[data-preset="tudo"]');
    if (t) t.classList.add('ativo');
  }
  _reRenderEstoqueAtual();
}

function presetEstoquePeriodo(preset, btn) {
  const hoje = new Date(); hoje.setHours(0, 0, 0, 0);
  const fmt  = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

  if (preset === 'tudo') {
    _estPeriodoDe = null; _estPeriodoAte = null;
  } else if (preset === '7d') {
    const ate = new Date(hoje); ate.setDate(ate.getDate() + 6);
    _estPeriodoDe = fmt(hoje); _estPeriodoAte = fmt(ate);
  } else if (preset === 'mes') {
    const ate = new Date(hoje.getFullYear(), hoje.getMonth() + 1, 0);
    _estPeriodoDe = fmt(hoje); _estPeriodoAte = fmt(ate);
  } else if (preset === 'prox') {
    const de  = new Date(hoje.getFullYear(), hoje.getMonth() + 1, 1);
    const ate = new Date(hoje.getFullYear(), hoje.getMonth() + 2, 0);
    _estPeriodoDe = fmt(de); _estPeriodoAte = fmt(ate);
  }

  const elDe  = document.getElementById('est-periodo-de');
  const elAte = document.getElementById('est-periodo-ate');
  if (elDe)  elDe.value  = _estPeriodoDe  || '';
  if (elAte) elAte.value = _estPeriodoAte || '';

  document.querySelectorAll('#estoque-periodo-presets .tab').forEach(b => b.classList.remove('ativo'));
  if (btn) btn.classList.add('ativo');

  _reRenderEstoqueAtual();
}

function _festaNoPeriodoEstoque(f) {
  if (!_estPeriodoDe && !_estPeriodoAte) return true;
  const d = normalizarData(f.data);
  if (!d) return false;
  if (_estPeriodoDe  && d < _estPeriodoDe)  return false;
  if (_estPeriodoAte && d > _estPeriodoAte) return false;
  return true;
}

function filtrarEstoque(valor) {
  _buscaEstoque = valor;
  _reRenderEstoqueAtual();
}

function filtrarEstoqueCat(val) {
  _estoqueFiltroCategoria = val;
  _reRenderEstoqueAtual();
}

/* "Só o que falta": lista de pendências — só item que alguma festa do
   período pede e o estoque não cobre (Juliana, 12-01). Fica lembrado no
   aparelho. */
let _estoqueSoFalta = (() => { try { return localStorage.getItem('estoqueSoFalta') === '1'; } catch (_) { return false; } })();
function filtrarEstoqueSoFalta(on) {
  _estoqueSoFalta = !!on;
  try { localStorage.setItem('estoqueSoFalta', on ? '1' : '0'); } catch (_) {}
  _reRenderEstoqueAtual();
}

function ordenarEstoque(val) {
  _estoqueOrdem = val || 'az';
  _reRenderEstoqueAtual();
}

let _movFiltroTipo = '';
function filtrarMovTipo(val) {
  _movFiltroTipo = val || '';
  renderizarMovimentacoes();
}

/* ══════════════════════════════════════════════════
   MOVIMENTAÇÕES — visões sobre o livro-caixa (historico_contagem):
   • conciliacao: entre as duas últimas contagens de cada produto, quanto
     DEVERIA ter (contagem anterior + entradas/retornos − saídas) x quanto
     foi CONTADO → divergência. Só lê os lançamentos, não altera nada.
   • dia: todo lançamento agrupado por dia.
   • festa: o que saiu, voltou e foi consumido em cada festa.
   • grade: a tabela produto x dia de sempre (renderizarHistoricoContagem).
══════════════════════════════════════════════════ */
let _movVisao    = 'conciliacao';
let _movPeriodo  = 30;     /* dias */
let _movSoDiverg = false;
let _movFestaNoSaldo = 0;   /* lançamentos de festa antigos que ainda mexem no saldo */
let _movFestasExcluidas = [];  /* lançamentos de festas já apagadas */

function trocarVisaoMov(val) {
  _movVisao = val || 'conciliacao';
  renderizarMovimentacoes();
}

function trocarPeriodoMov(val) {
  _movPeriodo = Number(val) || 30;
  _carregarMovimentacoes();
}

function alternarSoDivergMov(chk) {
  _movSoDiverg = !!chk.checked;
  renderizarMovimentacoes();
}

async function _carregarMovimentacoes() {
  const el = document.getElementById('estoque-historico');
  if (!el) return;
  el.innerHTML = '<div class="estado-vazio"><p>Carregando...</p></div>';
  const desde = new Date();
  desde.setHours(0, 0, 0, 0);
  desde.setDate(desde.getDate() - _movPeriodo);
  try {
    _histContagemCache = await listarHistoricoDesde(desde);
    _movFestaNoSaldo = souCeo() ? await contarMovsFestaNoSaldo().catch(() => 0) : 0;
    _movFestasExcluidas = souCeo() ? await listarMovsDeFestasExcluidas().catch(() => []) : [];
    renderizarMovimentacoes();
  } catch (e) {
    console.error('Movimentações:', e);
    el.innerHTML = estadoVazio('Erro ao carregar as movimentações.');
  }
}

function renderizarMovimentacoes() {
  const selVisao = document.getElementById('estoque-mov-visao');
  if (selVisao && selVisao.value !== _movVisao) selVisao.value = _movVisao;
  /* Filtro de tipo só faz sentido nas visões que listam lançamento a lançamento */
  const usaTipo = _movVisao === 'dia' || _movVisao === 'grade';
  document.querySelectorAll('.mov-filtro-tipo').forEach(e => e.classList.toggle('hidden', !usaTipo));

  if (_movVisao === 'saldo')       return _renderMovSaldoHistorico();
  if (_movVisao === 'dia')         _renderMovPorDia(_histContagemCache);
  else if (_movVisao === 'festa')  _renderMovPorFesta(_histContagemCache);
  else if (_movVisao === 'grade')  renderizarHistoricoContagem(_histContagemCache, 'estoque-historico');
  else                             _renderMovConciliacao(_histContagemCache);

  const avisos = [];
  if (_movFestaNoSaldo > 0) avisos.push(`
      <div class="detalhe-card" style="padding:10px 12px;margin-bottom:10px;border-left:4px solid #B91C1C">
        <strong>${_movFestaNoSaldo} lançamento(s) de festa ainda estão descontando do estoque.</strong>
        <p style="font-size:12px;margin:4px 0 8px">Festa não mexe mais no saldo — só aparece aqui pra mostrar a diferença.
          Esses são de antes da mudança. Tirar do saldo volta o estoque pra contagem (o registro continua no histórico).</p>
        <button class="btn-primario btn-sm" onclick="confirmarTirarMovsFestaDoSaldo(this)">Tirar festas do saldo</button>
      </div>`);
  if (_movFestasExcluidas.length) {
    const nomes = [...new Set(_movFestasExcluidas.map(r => r.festaNome || 'sem nome'))];
    avisos.push(`
      <div class="detalhe-card" style="padding:10px 12px;margin-bottom:10px;border-left:4px solid #B45309">
        <strong>${_movFestasExcluidas.length} lançamento(s) são de festas que já foram excluídas</strong>
        <p style="font-size:12px;margin:4px 0 8px">${nomes.slice(0, 12).map(_escHtml).join(', ')}${nomes.length > 12 ? '…' : ''}.
          Eles ainda entram no "deveria ter". Excluir tira eles daqui (e do saldo, se ainda estiverem nele).</p>
        <button class="btn-primario btn-sm" onclick="confirmarExcluirMovsFestasExcluidas(this)">Excluir lançamentos dessas festas</button>
      </div>`);
  }
  if (avisos.length) {
    document.getElementById('estoque-historico')?.insertAdjacentHTML('afterbegin', avisos.join(''));
  }
}

/* Saldo gravado x saldo recalculado pelo histórico (conferirSaldosPeloHistorico) */
let _saldoHistDif = [];
async function _renderMovSaldoHistorico() {
  const el = document.getElementById('estoque-historico');
  if (!el) return;
  el.innerHTML = '<div class="estado-vazio"><p>Recalculando o saldo de cada produto pelo histórico...</p></div>';
  try {
    _saldoHistDif = await conferirSaldosPeloHistorico();
  } catch (e) {
    console.error('Saldo x histórico:', e);
    el.innerHTML = estadoVazio('Erro ao recalcular. Tente de novo.');
    return;
  }
  const lista = _saldoHistDif.filter(p => _movPassaFiltroProduto(nomeBaseKey(p.nomeKey), p.nome));
  const th = (t, al = 'center') => `<th style="padding:8px 10px;text-align:${al};font-size:11px;font-weight:700;color:var(--cinza-500);border-bottom:2px solid #E5E7EB">${t}</th>`;
  const td = (c, extra = '') => `<td style="padding:8px 10px;text-align:center;vertical-align:top;border-bottom:1px solid #F3F4F6;${extra}">${c}</td>`;
  const podeEditar = souCeo();

  el.innerHTML = `
    <p style="font-size:12px;color:var(--cinza-600);margin:0 0 8px">
      Para cada produto, refaz a conta só com o histórico (última contagem + entradas/produção − saídas; festa não conta)
      e mostra onde o estoque gravado <strong>não bate</strong>. Item sem nenhuma contagem no histórico parte de 0 —
      se ele foi contado antes do histórico existir, o valor do histórico pode estar errado: na dúvida, reconte.
    </p>
    ${!lista.length ? estadoVazio('Todos os saldos batem com o histórico.') : `
      ${podeEditar ? `<div style="margin-bottom:8px"><button class="btn-primario btn-sm" onclick="_saldoHistAplicar(null, this)">Usar o valor do histórico em todos (${lista.length})</button></div>` : ''}
      <div style="border:1px solid #E5E7EB;border-radius:8px">
        <table style="border-collapse:collapse;width:100%;font-size:13px">
          <thead><tr>${th('Produto', 'left')}${th('Estoque agora')}${th('Pelo histórico')}${th('')}</tr></thead>
          <tbody>${lista.map(p => `<tr>
            <td style="padding:8px 10px;font-weight:600;vertical-align:top;border-bottom:1px solid #F3F4F6;cursor:pointer"
              onclick="abrirHistoricoItemMov('${_esc(nomeBaseKey(p.nomeKey))}','${_esc(p.nome)}')" title="Ver todos os lançamentos">
              <span style="text-decoration:underline;text-underline-offset:2px">${_escHtml(p.nome)}</span>
              <span style="font-weight:400;font-size:11px;color:var(--cinza-500)">${_escHtml(p.unidade)}</span>
              ${p.temContagem ? '' : '<br><span style="font-weight:400;font-size:11px;color:#B45309">nunca contado no histórico</span>'}
            </td>
            ${td(`<strong>${_movQtd(p.atual)}</strong>`)}
            ${td(`<strong>${_movQtd(p.calculado)}</strong>`, 'background:#F9FAFB')}
            ${td(podeEditar ? `<button class="btn-secundario btn-sm" onclick="_saldoHistAplicar('${_esc(p.nomeKey)}', this)">Usar ${_movQtd(p.calculado)}</button>` : '')}
          </tr>`).join('')}</tbody>
        </table>
      </div>`}
  `;
}

async function _saldoHistAplicar(nomeKey, btn) {
  const alvo = nomeKey ? _saldoHistDif.filter(p => p.nomeKey === nomeKey)
                       : _saldoHistDif.filter(p => _movPassaFiltroProduto(nomeBaseKey(p.nomeKey), p.nome));
  if (!alvo.length) return;
  const msg = alvo.length === 1
    ? `"${alvo[0].nome}": trocar o estoque de ${_movQtd(alvo[0].atual)} para ${_movQtd(alvo[0].calculado)}?`
    : `Trocar o estoque de ${alvo.length} produtos pelo valor do histórico?`;
  if (!confirm(msg)) return;
  if (btn) { btn.disabled = true; btn.textContent = 'Ajustando…'; }
  let ok = 0;
  for (const p of alvo) {
    try {
      await lancarMovimentacaoEstoque({
        nomeKey: p.nomeKey, nome: p.nome, unidade: p.unidade, tipo: 'contagem', qtd: p.calculado,
        obs: `ajuste: saldo recalculado pelo histórico (era ${_movQtd(p.atual)})`,
        ultimaContagemEm: p.ultimaContagemEm || new Date(0),
        por: usuarioAtual?.nome || '—',
      });
      ok++;
    } catch (e) { console.error('Ajuste pelo histórico —', p.nome, e); }
  }
  toast(`${ok} produto(s) ajustado(s) pelo histórico.`, ok === alvo.length ? 'sucesso' : 'aviso');
  try { await garantirListenerEstoque(); } catch (_) {}
  _renderMovSaldoHistorico();
}

async function confirmarExcluirMovsFestasExcluidas(btn) {
  const regs = _movFestasExcluidas;
  if (!regs.length) return;
  if (!confirm(`Excluir ${regs.length} lançamento(s) de festas que já foram apagadas?`)) return;
  if (btn) { btn.disabled = true; btn.textContent = 'Excluindo…'; }
  let ok = 0;
  for (const r of regs) {
    try { await excluirMovimentacaoEstoque(r.id, (usuarioAtual?.nome || '—') + ' (festa excluída)'); ok++; }
    catch (e) { console.error('Excluir lançamento de festa excluída:', r.nome, e); }
  }
  toast(`${ok} lançamento(s) excluído(s).`, ok === regs.length ? 'sucesso' : 'aviso');
  try { await garantirListenerEstoque(); } catch (_) {}
  await _carregarMovimentacoes();
}

async function confirmarTirarMovsFestaDoSaldo(btn) {
  if (!confirm(`Tirar ${_movFestaNoSaldo} lançamento(s) de festa do saldo do estoque?\n\nO estoque volta pro que foi contado. Os lançamentos continuam no histórico como informativos.`)) return;
  if (btn) { btn.disabled = true; btn.textContent = 'Ajustando…'; }
  try {
    const n = await tirarMovsFestaDoSaldo(usuarioAtual?.nome || '—');
    toast(`${n} lançamento(s) de festa tirados do saldo.`, 'sucesso');
    try { await garantirListenerEstoque(); } catch (_) {}
    await _carregarMovimentacoes();
  } catch (e) {
    console.error('Tirar festas do saldo:', e);
    toast('Erro ao ajustar. Tente de novo — o que já foi feito fica salvo.', 'erro');
    if (btn) { btn.disabled = false; btn.textContent = 'Tirar festas do saldo'; }
  }
}

const _movData   = r => (r.contadoEm?.toDate ? r.contadoEm.toDate() : new Date(r.contadoEm));
const _movDiaKey = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const _movDiaBR  = d => `${String(d.getDate()).padStart(2, '0')}/${String(d.getMonth() + 1).padStart(2, '0')}`;
const _movChave  = r => nomeBaseKey(r.nomeKey || normalizarNomeItem(r.nome || '')) || (r.nome || '');
const _movQtd    = v => _fmtQtd(Math.round((Number(v) || 0) * 100) / 100);

/* Mesmos filtros de busca/categoria do resto da tela de Estoque */
function _movPassaFiltroProduto(chave, nome) {
  const busca = (_buscaEstoque || '').toLowerCase().trim();
  if (busca && !(nome || '').toLowerCase().includes(busca)) return false;
  if (_estoqueFiltroCategoria && buscarConfigItem(chave)?.grupo !== _estoqueFiltroCategoria) return false;
  return true;
}

/* Texto de "por quê" de um lançamento: festa, motivo ou observação */
function _movContexto(r) {
  if (r.festaNome) return `${_MOTIVO_LABEL[r.motivo] || r.motivo || 'evento'}: ${r.festaNome}`;
  if (r.motivo)    return `${_MOTIVO_LABEL[r.motivo] || r.motivo}${r.obs ? ': ' + r.obs : ''}`;
  return r.obs || '';
}

/* Reproduz o livro-caixa em ordem cronológica, por produto (chave base).
   Cada contagem "fecha" o período anterior: o esperado é o saldo corrido
   desde a contagem anterior; contado − esperado = divergência. Duas
   contagens do mesmo produto no mesmo dia contam como uma só (a última
   vale — é correção de quem contou, não divergência). Lançamentos antes
   da 1ª contagem do período são ignorados (não há base pra comparar). */
function _calcularConciliacao(registros) {
  const asc = [...registros].sort((a, b) => _movData(a) - _movData(b));
  const porProd = {};
  for (const r of asc) {
    const d = _movData(r);
    if (isNaN(d)) continue;
    const chave = _movChave(r);
    if (!chave) continue;
    const p = porProd[chave] || (porProd[chave] = {
      chave, nome: r.nome || chave, unidade: r.unidade || 'un',
      saldo: null, ultima: null, entradas: 0, saidas: 0, semBase: 0,
    });
    const tipo = r.tipo || 'contagem';
    const q    = Number(r.qtd) || 0;

    if (tipo === 'contagem') {
      const u = p.ultima;
      if (u && _movDiaKey(u.data) === _movDiaKey(d)) {
        if (u.esperado !== null) u.esperado += (p.saldo - u.contado);
        u.entradas += p.entradas;
        u.saidas   += p.saidas;
        u.contado   = q;
        u.data      = d;
        u.por       = r.contadoPor;
      } else {
        p.ultima = {
          data: d, contado: q, por: r.contadoPor,
          anterior: u ? { data: u.data, qtd: u.contado } : null,
          esperado: p.saldo, entradas: p.entradas, saidas: p.saidas,
        };
      }
      p.saldo = q; p.entradas = 0; p.saidas = 0;
    } else {
      const s = _SINAL_MOV[tipo] || 0;
      if (p.saldo === null) { p.semBase++; continue; }
      p.saldo += s * q;
      if (s > 0) p.entradas += q;
      else if (s < 0) p.saidas += q;
    }
  }
  return Object.values(porProd);
}

function _renderMovConciliacao(registros) {
  const el = document.getElementById('estoque-historico');
  const todos = _calcularConciliacao(registros).filter(p => _movPassaFiltroProduto(p.chave, p.nome));
  const comContagem = todos.filter(p => p.ultima);
  const semContagem = todos.filter(p => !p.ultima && p.semBase);

  const div = p => (p.ultima && p.ultima.esperado !== null) ? p.ultima.contado - p.ultima.esperado : null;
  const arred = v => Math.round(v * 100) / 100;
  const comDiv = comContagem.filter(p => { const v = div(p); return v !== null && arred(v) !== 0; });

  /* Item só produzido/movimentado, sem contagem no período, também entra na
     tabela (antes ficava num texto sem clique e não dava pra ver quem lançou) */
  let lista = _movSoDiverg ? comDiv : [...comContagem, ...semContagem];
  lista = [...lista].sort((a, b) => _movSoDiverg
    ? Math.abs(div(b) || 0) - Math.abs(div(a) || 0) || a.nome.localeCompare(b.nome, 'pt-BR')
    : a.nome.localeCompare(b.nome, 'pt-BR'));

  /* Último lançamento de cada produto — mostra quem lançou sem abrir nada */
  const ultimoLanc = {};
  registros.forEach(r => {
    const k = _movChave(r);
    if (k && (!ultimoLanc[k] || _movData(r) > _movData(ultimoLanc[k]))) ultimoLanc[k] = r;
  });
  const htmlUltimo = chave => {
    const r = ultimoLanc[chave];
    if (!r) return '';
    const info = TIPO_HISTORICO[r.tipo || 'contagem'] || TIPO_HISTORICO.contagem;
    return `<br><span style="font-weight:400;font-size:11px;color:var(--cinza-600)">último: <span style="color:${info.cor}">${_escHtml(info.label)} ${info.sinal}${_movQtd(r.qtd)}</span> · <strong>${_escHtml(r.contadoPor || '—')}</strong> em ${_movDiaBR(_movData(r))}</span>`;
  };

  /* 4 colunas que cabem na tela sem rolar pro lado (pedido da Juliana em
     10-07: a tabela larga escondia o "deveria ter"). */
  const th = (t, al = 'center') => `<th style="padding:8px 10px;text-align:${al};font-size:11px;font-weight:700;color:var(--cinza-500);border-bottom:2px solid #E5E7EB">${t}</th>`;
  const td = (c, extra = '') => `<td style="padding:8px 10px;text-align:center;vertical-align:top;border-bottom:1px solid #F3F4F6;${extra}">${c}</td>`;

  const linhas = lista.map(p => {
    const u  = p.ultima;
    const un = _escHtml(p.unidade || 'un');
    const v  = div(p);
    const celProduto = `
      <td style="padding:8px 10px;font-weight:600;font-size:13px;vertical-align:top;border-bottom:1px solid #F3F4F6;cursor:pointer"
        onclick="abrirHistoricoItemMov('${_esc(p.chave)}','${_esc(p.nome)}')" title="Ver todos os lançamentos">
        <span style="text-decoration:underline;text-underline-offset:2px">${_escHtml(p.nome)}</span>
        <span style="font-weight:400;font-size:11px;color:var(--cinza-500)">${un}</span>${htmlUltimo(p.chave)}${
        !buscarConfigItem(p.chave) ? `<br><span style="font-size:11px;font-weight:700;color:#B91C1C">fora do Cadastro — clique pra juntar</span>` : ''}
      </td>`;
    if (!u) {
      return `<tr>${celProduto}
        ${td('<span style="font-size:12px;color:var(--cinza-500)">sem contagem no período</span>')}
        ${td('<span style="font-size:12px;color:var(--cinza-500)">clique no produto pra ver os lançamentos</span>')}
        ${td(`<strong style="font-size:15px">${_movQtd(estoqueDoItem(p.chave)?.qtd)}</strong>`)}
        ${td('—', 'background:#F9FAFB')}
      </tr>`;
    }
    let divHtml = '';
    if (v !== null) {
      divHtml = arred(v) === 0
        ? `<span style="color:#047857">bateu com o esperado</span>`
        : `<span style="color:${v < 0 ? '#B91C1C' : '#B45309'}">${v < 0 ? 'faltaram' : 'sobraram'} ${_movQtd(Math.abs(v))}</span> <span style="color:var(--cinza-500)">(esperado ${_movQtd(u.esperado)})</span>`;
    }
    const desde = (p.entradas || p.saidas)
      ? [p.saidas ? `<span style="color:#B45309">saiu ${_movQtd(p.saidas)}</span>` : '',
         p.entradas ? `<span style="color:#1D4ED8">entrou ${_movQtd(p.entradas)}</span>` : ''].filter(Boolean).join('<br>')
      : `<span style="color:var(--cinza-500)">nada</span>`;
    return `<tr>${celProduto}
      ${td(`<strong>${_movQtd(u.contado)}</strong> <span style="font-size:11px;color:var(--cinza-500)">em ${_movDiaBR(u.data)}</span>${divHtml ? `<br><span style="font-size:11px">${divHtml}</span>` : ''}`)}
      ${td(desde, 'font-size:12px')}
      ${td(`<strong style="font-size:15px">${_movQtd(estoqueDoItem(p.chave)?.qtd)}</strong>`)}
      ${td(`<strong style="font-size:15px">${_movQtd(p.saldo)}</strong>`, 'background:#F9FAFB')}
    </tr>`;
  }).join('');

  el.innerHTML = `
    <p style="font-size:12px;color:var(--cinza-600);margin:0 0 8px">
      <strong>Estoque agora</strong> é o saldo real (festa não mexe nele).
      <strong>Deveria ter (com festas)</strong> = última contagem − tudo que saiu, inclusive festas, + o que entrou — é a diferença
      pra comparar na próxima contagem. Festa de teste: exclua a festa e ela some daqui.
      Clique no produto pra ver todos os lançamentos.
    </p>
    <div style="display:flex;flex-wrap:wrap;gap:12px;align-items:center;margin-bottom:8px;font-size:13px">
      <span><strong>${comDiv.length}</strong> produto(s) com divergência na última contagem</span>
      <label style="display:flex;gap:6px;align-items:center;cursor:pointer">
        <input type="checkbox" ${_movSoDiverg ? 'checked' : ''} onchange="alternarSoDivergMov(this)" /> Só com divergência
      </label>
    </div>
    ${lista.length ? `
      <div style="border:1px solid #E5E7EB;border-radius:8px">
        <table style="border-collapse:collapse;width:100%;font-size:13px">
          <thead><tr>
            ${th('Produto', 'left')}${th('Última contagem')}${th('Depois da contagem')}${th('Estoque agora')}${th('Deveria ter (com festas)')}
          </tr></thead>
          <tbody>${linhas}</tbody>
        </table>
      </div>` : estadoVazio(_movSoDiverg ? 'Nenhuma divergência no período.' : 'Nenhuma movimentação no período.')}
  `;
}

function _renderMovPorDia(registros) {
  const el = document.getElementById('estoque-historico');
  const regs = registros.filter(r => {
    const tipo = r.tipo || 'contagem';
    if (_movFiltroTipo ? tipo !== _movFiltroTipo : tipo === 'contagem') return false;
    return _movPassaFiltroProduto(_movChave(r), r.nome || r.nomeKey);
  });
  if (!regs.length) {
    el.innerHTML = estadoVazio('Nenhuma movimentação no período.');
    return;
  }

  const porDia = {};
  regs.forEach(r => {
    const d = _movData(r);
    if (isNaN(d)) return;
    const k = _movDiaKey(d);
    (porDia[k] || (porDia[k] = { data: d, regs: [] })).regs.push(r);
  });
  const SEMANA = ['dom', 'seg', 'ter', 'qua', 'qui', 'sex', 'sáb'];

  el.innerHTML = `
    <p style="font-size:12px;color:var(--cinza-600);margin:0 0 8px">
      ${_movFiltroTipo ? '' : 'Todas as entradas e saídas do período, dia a dia (contagens ficam de fora — escolha "Contagem" em Tipo pra vê-las).'}
      Clique no produto pra ver o extrato completo dele.
    </p>
    ${Object.keys(porDia).sort().reverse().map(k => {
      const { data, regs: doDia } = porDia[k];
      doDia.sort((a, b) => _movContexto(a).localeCompare(_movContexto(b), 'pt-BR')
        || (a.nome || '').localeCompare(b.nome || '', 'pt-BR'));
      return `
        <details class="detalhe-card" style="padding:10px 12px;margin-bottom:8px" ${k === Object.keys(porDia).sort().reverse()[0] ? 'open' : ''}>
          <summary style="cursor:pointer;font-weight:700">${_movDiaBR(data)} (${SEMANA[data.getDay()]}) · ${doDia.length} lançamento(s)</summary>
          <div style="overflow-x:auto;margin-top:8px">
            <table style="border-collapse:collapse;width:100%;font-size:13px">
              <tbody>
                ${doDia.map(r => {
                  const info = TIPO_HISTORICO[r.tipo] || TIPO_HISTORICO.contagem;
                  const ctx  = _movContexto(r);
                  return `<tr>
                    <td style="padding:6px 8px;border-bottom:1px solid #F3F4F6;cursor:pointer" onclick="abrirHistoricoItemMov('${_esc(_movChave(r))}','${_esc(r.nome || r.nomeKey)}')">${_escHtml(r.nome || r.nomeKey)}</td>
                    <td style="padding:6px 8px;border-bottom:1px solid #F3F4F6;white-space:nowrap;font-weight:700;color:${info.cor}">${info.sinal}${_movQtd(r.qtd)} ${_escHtml(r.unidade || 'un')}</td>
                    <td style="padding:6px 8px;border-bottom:1px solid #F3F4F6;font-size:12px"><span style="color:${info.cor}">${_escHtml(info.label)}</span>${ctx ? ` · ${_escHtml(ctx)}` : ''}</td>
                    <td style="padding:6px 8px;border-bottom:1px solid #F3F4F6;font-size:12px;color:var(--cinza-500);white-space:nowrap">${_escHtml(r.contadoPor || '—')}</td>
                  </tr>`;
                }).join('')}
              </tbody>
            </table>
          </div>
        </details>`;
    }).join('')}
  `;
}

function _renderMovPorFesta(registros) {
  const el = document.getElementById('estoque-historico');
  const festasPorId = {};
  (todasFestasCache || []).forEach(f => { festasPorId[f.id] = f; });

  /* grupos: festa → produto → { saiu, voltou } ; saídas avulsas → por motivo */
  const grupos = {};
  registros.forEach(r => {
    const tipo = r.tipo || 'contagem';
    const s = _SINAL_MOV[tipo] || 0;
    if (!s) return;
    if (!r.festaId && s > 0) return;   /* entrada/produção sem festa não é consumo */
    const chave = _movChave(r);
    if (!_movPassaFiltroProduto(chave, r.nome || r.nomeKey)) return;
    const d = _movData(r);
    const gk = r.festaId ? `f:${r.festaId}` : `m:${r.motivo || 'outros'}`;
    const g = grupos[gk] || (grupos[gk] = {
      festaId: r.festaId || null,
      titulo: r.festaId ? (r.festaNome || festasPorId[r.festaId]?.nome || 'Festa')
                        : `Saídas avulsas — ${_MOTIVO_LABEL[r.motivo] || r.motivo || 'sem motivo'}`,
      data: d, itens: {},
    });
    if (d < g.data) g.data = d;
    const it = g.itens[chave] || (g.itens[chave] = { chave, nome: r.nome || r.nomeKey, unidade: r.unidade || 'un', saiu: 0, voltou: 0 });
    if (s < 0) it.saiu += Number(r.qtd) || 0;
    else       it.voltou += Number(r.qtd) || 0;
  });

  const lista = Object.values(grupos).sort((a, b) => b.data - a.data);
  if (!lista.length) {
    el.innerHTML = estadoVazio('Nenhuma saída de festa no período.');
    return;
  }

  el.innerHTML = `
    <p style="font-size:12px;color:var(--cinza-600);margin:0 0 8px">
      Por festa: o que saiu na conferência, o que voltou no retorno e o consumo (saiu − voltou).
      Festa que começou antes do período pode aparecer incompleta — aumente o período se precisar.
    </p>
    ${lista.map(g => {
      const festa = g.festaId ? festasPorId[g.festaId] : null;
      const dataFesta = festa?.data ? toDate(festa.data) : g.data;
      const aguardando = g.festaId && !(festa ? festa.estoqueRetornado : Object.values(g.itens).some(i => i.voltou));
      const itens = Object.values(g.itens).sort((a, b) => a.nome.localeCompare(b.nome, 'pt-BR'));
      return `
        <details class="detalhe-card" style="padding:10px 12px;margin-bottom:8px">
          <summary style="cursor:pointer">
            <strong>${_escHtml(g.titulo)}</strong>
            <span style="font-size:12px;color:var(--cinza-500)"> · ${isNaN(dataFesta) ? '' : _movDiaBR(dataFesta)} · ${itens.length} item(ns)${aguardando ? ' · aguardando retorno' : ''}</span>
          </summary>
          <div style="overflow-x:auto;margin-top:8px">
            <table style="border-collapse:collapse;width:100%;font-size:13px">
              <thead><tr>
                <th style="padding:6px 8px;text-align:left;font-size:11px;color:var(--cinza-500);border-bottom:2px solid #E5E7EB">Produto</th>
                <th style="padding:6px 8px;text-align:right;font-size:11px;color:var(--cinza-500);border-bottom:2px solid #E5E7EB">Saiu</th>
                ${g.festaId ? `<th style="padding:6px 8px;text-align:right;font-size:11px;color:var(--cinza-500);border-bottom:2px solid #E5E7EB">Voltou</th>
                <th style="padding:6px 8px;text-align:right;font-size:11px;color:var(--cinza-500);border-bottom:2px solid #E5E7EB">Consumo</th>` : ''}
              </tr></thead>
              <tbody>
                ${itens.map(i => `<tr>
                  <td style="padding:6px 8px;border-bottom:1px solid #F3F4F6;cursor:pointer" onclick="abrirHistoricoItemMov('${_esc(i.chave)}','${_esc(i.nome)}')">${_escHtml(i.nome)} <span style="font-size:11px;color:var(--cinza-500)">${_escHtml(i.unidade)}</span></td>
                  <td style="padding:6px 8px;border-bottom:1px solid #F3F4F6;text-align:right">${_movQtd(i.saiu)}</td>
                  ${g.festaId ? `<td style="padding:6px 8px;border-bottom:1px solid #F3F4F6;text-align:right">${aguardando ? '—' : _movQtd(i.voltou)}</td>
                  <td style="padding:6px 8px;border-bottom:1px solid #F3F4F6;text-align:right;font-weight:700">${aguardando ? '—' : _movQtd(Math.max(0, i.saiu - i.voltou))}</td>` : ''}
                </tr>`).join('')}
              </tbody>
            </table>
          </div>
        </details>`;
    }).join('')}
  `;
}

/* ══════════════════════════════════════════════════
   HISTÓRICO POR PRODUTO — extrato completo de um item (a tabela por dia só
   mostra o último lançamento de cada dia). Junta todas as variações de nome
   do mesmo produto (mesma chave base). CEO pode corrigir ou excluir um
   lançamento; o saldo dos lançamentos seguintes e o estoque atual são
   recalculados em editarMovimentacaoEstoque/excluirMovimentacaoEstoque.
══════════════════════════════════════════════════ */
let _histItemAtual = null; /* { chave, nome, movs } */

async function abrirHistoricoItemMov(chave, nome) {
  _histItemAtual = { chave, nome, movs: [] };
  document.getElementById('hist-item-titulo').textContent = nome;
  document.getElementById('modal-hist-item').classList.remove('hidden');
  await _carregarHistoricoItemMov();
}

function fecharHistoricoItemMov() {
  document.getElementById('modal-hist-item').classList.add('hidden');
  _histItemAtual = null;
}

async function _carregarHistoricoItemMov() {
  const el = document.getElementById('hist-item-conteudo');
  if (!_histItemAtual) return;
  const { chave } = _histItemAtual;
  el.innerHTML = '<div class="estado-vazio"><p>Carregando...</p></div>';

  const chaves = new Set([chave]);
  _histContagemCache.forEach(r => { if (r.nomeKey && nomeBaseKey(r.nomeKey) === chave) chaves.add(r.nomeKey); });
  Object.values(estoqueCache).forEach(e => { if (e?.nomeKey && nomeBaseKey(e.nomeKey) === chave) chaves.add(e.nomeKey); });

  try {
    _histItemAtual.movs = await listarMovimentacoesDoItem([...chaves]);
  } catch (e) {
    console.error('Histórico do item:', e);
    el.innerHTML = estadoVazio('Erro ao carregar o histórico.');
    return;
  }
  _renderHistoricoItemMov();
}

function _renderHistoricoItemMov(editandoId) {
  const el = document.getElementById('hist-item-conteudo');
  if (!_histItemAtual) return;
  const { chave, movs } = _histItemAtual;
  const podeEditar = souCeo();
  const est = estoqueDoItem(chave);
  const variacoes = [...new Set(movs.map(m => m.nomeKey))];

  const cab = `
    <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;margin:6px 0 10px">
      <div style="font-size:13px">Estoque atual: <strong>${est?.qtd ?? 0} ${_escHtml(est?.unidade || 'un')}</strong>
        · ${movs.length} lançamento(s)</div>
      ${podeEditar ? `<button class="btn-secundario btn-sm" onclick="_histItemNovaMov()">+ Nova movimentação deste item</button>` : ''}
    </div>
    ${variacoes.length > 1 ? `<p style="font-size:12px;color:#B45309;margin:0 0 8px">Lançamentos gravados sob ${variacoes.length} nomes diferentes: ${variacoes.map(_escHtml).join(', ')}. Cada nome tem o seu próprio saldo.</p>` : ''}
    ${podeEditar ? _htmlJuntarForaCadastro([...new Set([chave, ...variacoes])]) : ''}`;

  if (!movs.length) {
    el.innerHTML = cab + estadoVazio('Nenhum lançamento registrado para este item.');
    return;
  }

  const th = t => `<th style="padding:6px 8px;text-align:left;font-size:11px;font-weight:700;color:var(--cinza-500);border-bottom:2px solid #E5E7EB;white-space:nowrap">${t}</th>`;
  const td = (c, extra = '') => `<td style="padding:6px 8px;border-bottom:1px solid #F3F4F6;vertical-align:top;${extra}">${c}</td>`;

  const linhas = movs.map((m, idx) => {
    const tipo = m.tipo || 'contagem';
    const info = TIPO_HISTORICO[tipo] || TIPO_HISTORICO.contagem;
    /* Contagem: o saldo antes dela é o que DEVERIA ter (contagem anterior ±
       movimentos). Só mostra se houve contagem antes — na 1ª não há base. */
    let conferenciaContagem = '';
    if (tipo === 'contagem' && m.delta != null && m.saldoDepois != null
        && movs.slice(idx + 1).some(x => (x.tipo || 'contagem') === 'contagem')) {
      /* Saídas/retornos de festa (informativos) não mexeram no saldo, mas
         entram no que deveria ter — é a diferença que eles mostram. */
      let infoFesta = 0;
      for (const x of movs.slice(idx + 1)) {
        if ((x.tipo || 'contagem') === 'contagem') break;
        if (x.informativo) infoFesta += (_SINAL_MOV[x.tipo] || 0) * (Number(x.qtd) || 0);
      }
      const esperado = Math.round((m.saldoDepois - m.delta + infoFesta) * 100) / 100;
      const dif = Math.round((m.saldoDepois - esperado) * 100) / 100;
      conferenciaContagem = `deveria ter ${_movQtd(esperado)} → ` + (dif === 0
        ? '<span style="color:#047857;font-weight:700">bateu</span>'
        : dif < 0 ? `<span style="color:#B91C1C;font-weight:700">faltam ${_movQtd(-dif)}</span>`
                  : `<span style="color:#B45309;font-weight:700">sobram ${_movQtd(dif)}</span>`);
    }
    const d    = toDate(m.contadoEm);

    if (m.id === editandoId) {
      const ehContagem = tipo === 'contagem';
      return `<tr style="background:#FFFBEB">
        ${td(ehContagem ? _escHtml(formatarDataHora(m.contadoEm))
             : `<input type="date" id="hist-ed-data" value="${normalizarData(d)}" max="${normalizarData(new Date())}" style="width:130px" />`)}
        ${td(`<span style="color:${info.cor};font-weight:700">${_escHtml(info.label)}</span>`)}
        ${td(`<input type="number" id="hist-ed-qtd" value="${m.qtd ?? 0}" min="0" step="any" style="width:80px" />`)}
        ${td('—')}
        ${td(`<input type="text" id="hist-ed-obs" value="${_escHtml(m.obs || '')}" placeholder="Observação" style="width:100%;min-width:110px" />`)}
        ${td(`<button class="btn-primario btn-sm" onclick="_histItemSalvarEdicao('${_esc(m.id)}')">Salvar</button>
              <button class="btn-secundario btn-sm" onclick="_renderHistoricoItemMov()">Cancelar</button>`, 'white-space:nowrap')}
      </tr>`;
    }

    const detalhe = [
      m.festaNome ? `${_MOTIVO_LABEL[m.motivo] || 'evento'}: ${_escHtml(m.festaNome)}`
                  : (m.motivo ? _escHtml(_MOTIVO_LABEL[m.motivo] || m.motivo) : ''),
      m.obs ? _escHtml(m.obs) : '',
      variacoes.length > 1 ? `<span style="color:var(--cinza-500)">${_escHtml(m.nomeKey)}</span>` : '',
      m.informativo ? '<span style="color:var(--cinza-500)">festa: só informativo, não mexe no saldo</span>' : '',
      m.retroativo ? '<span style="color:var(--cinza-500)">lançado com data retroativa</span>' : '',
      m.editadoPor ? `<span style="color:#B45309">corrigido por ${_escHtml(m.editadoPor)}</span>` : '',
      conferenciaContagem,
    ].filter(Boolean).join('<br>');

    return `<tr>
      ${td(_escHtml(formatarDataHora(m.contadoEm)), 'white-space:nowrap')}
      ${td(`<span style="color:${info.cor};font-weight:700">${_escHtml(info.label)}</span>${detalhe ? `<br><span style="font-size:11px">${detalhe}</span>` : ''}`)}
      ${td(`<strong style="color:${info.cor}">${info.sinal}${m.qtd}</strong> ${_escHtml(m.unidade || 'un')}`, 'white-space:nowrap')}
      ${td(m.saldoDepois != null ? String(m.saldoDepois) : '—', 'text-align:right')}
      ${td(_escHtml(m.contadoPor || '—'))}
      ${td(podeEditar ? `<button class="btn-secundario btn-sm" onclick="_renderHistoricoItemMov('${_esc(m.id)}')">Editar</button>
            <button class="btn-perigo btn-sm" onclick="_histItemExcluir('${_esc(m.id)}')">Excluir</button>` : '', 'white-space:nowrap')}
    </tr>`;
  }).join('');

  el.innerHTML = cab + `
    <div style="overflow-x:auto;border:1px solid #E5E7EB;border-radius:8px;max-height:60vh;overflow-y:auto">
      <table style="border-collapse:collapse;width:100%;font-size:13px">
        <thead><tr>${th('Data')}${th('Tipo')}${th('Qtd')}${th('Saldo após')}${th('Quem')}${th('')}</tr></thead>
        <tbody>${linhas}</tbody>
      </table>
    </div>
    <p style="font-size:11px;color:var(--cinza-500);margin-top:8px">
      Corrigir ou excluir um lançamento recalcula o saldo dos lançamentos seguintes até a próxima contagem.
      Se não houver contagem depois dele, o estoque atual também é ajustado.
    </p>`;
}

async function _depoisDeAlterarMov(msg) {
  toast(msg, 'sucesso');
  try { await garantirListenerEstoque(); } catch (_) {}
  if (abaEstoqueAtual === 'historico') await _carregarMovimentacoes();
  await _carregarHistoricoItemMov();
}

async function _histItemSalvarEdicao(id) {
  const m = _histItemAtual?.movs.find(x => x.id === id);
  if (!m) return;
  const qtdStr = document.getElementById('hist-ed-qtd')?.value ?? '';
  const qtd = parseFloat(qtdStr);
  if (qtdStr === '' || isNaN(qtd) || qtd < 0) return toast('Informe uma quantidade válida.', 'erro');
  const obs = (document.getElementById('hist-ed-obs')?.value || '').trim();
  const dataStr = document.getElementById('hist-ed-data')?.value || '';
  const data = (dataStr && dataStr !== normalizarData(toDate(m.contadoEm))) ? new Date(dataStr + 'T12:00:00') : null;
  if (qtd === Number(m.qtd) && obs === (m.obs || '') && !data) return _renderHistoricoItemMov();
  try {
    await editarMovimentacaoEstoque(id, { qtd, obs, data }, usuarioAtual?.nome || '—');
    await _depoisDeAlterarMov('Lançamento corrigido e saldo recalculado.');
  } catch (e) {
    console.error('Editar lançamento:', e);
    toast(e.message || 'Erro ao salvar a correção.', 'erro');
  }
}

/* ── Juntar nome fora do Cadastro ──
   Contagem/festa com o nome escrito diferente (ex.: "Água com gás") cria um
   estoque separado do item do Cadastro ("AGUA COM GAS - 500ML"). Aqui a
   pessoa diz qual item do Cadastro é o mesmo produto e qual saldo vale. */
function _sugestoesCadastroPara(origemKey) {
  const base = nomeBaseKey(origemKey);
  const assin = _assinaturaPalavras(base);
  const pal = base.split('_').filter(Boolean);
  const score = c => {
    const k = nomeBaseKey(c.nomeKey || '');
    if (!k) return 0;
    if (k.startsWith(base + '_') || base.startsWith(k + '_')) return 3;
    if (_assinaturaPalavras(k) === assin || (k.length >= 8 && _distNivel1(k, base))) return 3;
    const pk = new Set(k.split('_'));
    return pal.filter(p => p.length > 2 && pk.has(p)).length >= 2 ? 1 : 0;
  };
  return Object.values(itemConfigsCache)
    .filter(c => c.nomeKey && c.nomeKey !== origemKey)
    .map(c => ({ c, s: score(c) }))
    .sort((a, b) => b.s - a.s || (a.c.nome || '').localeCompare(b.c.nome || '', 'pt-BR'));
}

function _htmlJuntarForaCadastro(chaves) {
  const orfas = chaves.filter(k => k && !buscarConfigItem(k) && (estoqueCache[k] || _histItemAtual?.movs.some(m => m.nomeKey === k)));
  return orfas.map(k => {
    const est = estoqueCache[k];
    const sug = _sugestoesCadastroPara(k);
    const temSug = sug[0]?.s > 0;
    const opts = sug.map(({ c, s }, i) =>
      `<option value="${_escHtml(c.nomeKey)}" ${temSug && i === 0 ? 'selected' : ''}>${s > 0 ? '★ ' : ''}${_escHtml(c.nome)}</option>`).join('');
    const id = 'junt-' + k.replace(/[^a-z0-9]/gi, '_');
    return `
      <div class="detalhe-card" style="padding:10px 12px;margin-bottom:10px;border-left:4px solid #B91C1C;font-size:13px">
        <strong>"${_escHtml(est?.nome || k)}" não está no Cadastro</strong> — estoque deste nome: <strong>${_movQtd(est?.qtd)} ${_escHtml(est?.unidade || 'un')}</strong>.
        <div style="margin:8px 0">É o mesmo produto que:
          <select id="${id}-dest" onchange="_juntarAtualizarDestino('${_esc(k)}','${id}')" style="max-width:100%">
            ${temSug ? '' : '<option value="">Escolha o item do Cadastro…</option>'}${opts}
          </select>
        </div>
        <div style="margin-bottom:8px">Qual estoque está certo?
          <label style="display:block;margin-top:4px"><input type="radio" name="${id}-qtd" value="origem" /> o deste nome: ${_movQtd(est?.qtd)}</label>
          <label style="display:block"><input type="radio" name="${id}-qtd" value="destino" checked /> o do item do Cadastro: <span id="${id}-qtd-dest">${_juntarQtdDestinoTxt(temSug ? sug[0].c.nomeKey : '')}</span></label>
          <label style="display:block"><input type="radio" name="${id}-qtd" value="soma" /> somar os dois</label>
        </div>
        <button class="btn-primario btn-sm" onclick="_juntarNomeFora('${_esc(k)}','${id}', this)">Juntar</button>
        <span style="font-size:11px;color:var(--cinza-500)">Os lançamentos deste nome passam pro item do Cadastro e este nome some do estoque.</span>
      </div>`;
  }).join('');
}

function _juntarQtdDestinoTxt(destKey) {
  if (!destKey) return '—';
  const est = estoqueCache[destKey];
  return est ? `${_movQtd(est.qtd)} ${_escHtml(est.unidade || 'un')}` : '0 (sem estoque ainda)';
}

function _juntarAtualizarDestino(origemKey, id) {
  const destKey = document.getElementById(id + '-dest')?.value || '';
  const el = document.getElementById(id + '-qtd-dest');
  if (el) el.innerHTML = _juntarQtdDestinoTxt(destKey);
}

async function _juntarNomeFora(origemKey, id, btn) {
  const destKey = document.getElementById(id + '-dest')?.value || '';
  if (!destKey) return toast('Escolha o item do Cadastro.', 'erro');
  const cfg = itemConfigsCache[destKey];
  if (!cfg) return toast('Item do Cadastro não encontrado.', 'erro');
  const modo = document.querySelector(`input[name="${id}-qtd"]:checked`)?.value || 'destino';
  const qOrig = Number(estoqueCache[origemKey]?.qtd) || 0;
  const qDest = Number(estoqueCache[destKey]?.qtd) || 0;
  const qtdFinal = modo === 'origem' ? qOrig : modo === 'soma' ? qOrig + qDest : qDest;
  const nomeOrig = estoqueCache[origemKey]?.nome || origemKey;
  if (!confirm(`Juntar "${nomeOrig}" em "${cfg.nome}"?\n\nO estoque de "${cfg.nome}" fica ${_movQtd(qtdFinal)}.`)) return;
  if (btn) { btn.disabled = true; btn.textContent = 'Juntando…'; }
  try {
    await juntarNomeEstoque(origemKey, {
      nomeKey: destKey, nome: cfg.nome,
      unidade: estoqueCache[destKey]?.unidade || cfg.unidade || 'un',
    }, qtdFinal, usuarioAtual?.nome || '—');
    toast(`"${nomeOrig}" juntado em "${cfg.nome}".`, 'sucesso');
    fecharHistoricoItemMov();
    try { await garantirListenerEstoque(); } catch (_) {}
    await _carregarMovimentacoes();
  } catch (e) {
    console.error('Juntar nome:', e);
    toast(e.message || 'Erro ao juntar.', 'erro');
    if (btn) { btn.disabled = false; btn.textContent = 'Juntar'; }
  }
}

async function _histItemExcluir(id) {
  const m = _histItemAtual?.movs.find(x => x.id === id);
  if (!m) return;
  const info = TIPO_HISTORICO[m.tipo || 'contagem'] || TIPO_HISTORICO.contagem;
  if (!confirm(`Excluir o lançamento "${info.label} ${m.qtd} ${m.unidade || 'un'}" de ${formatarDataHora(m.contadoEm)}?\n\nO saldo será recalculado.`)) return;
  try {
    await excluirMovimentacaoEstoque(id, usuarioAtual?.nome || '—');
    await _depoisDeAlterarMov('Lançamento excluído e saldo recalculado.');
  } catch (e) {
    console.error('Excluir lançamento:', e);
    toast(e.message || 'Erro ao excluir.', 'erro');
  }
}

async function _histItemNovaMov() {
  const nome = _histItemAtual?.nome || '';
  fecharHistoricoItemMov();
  await abrirModalRegistrarMov();
  const inp = document.querySelector('#mov-itens-lista .mov-item-nome');
  if (inp) inp.value = nome;
}

/* ══════════════════════════════════════════════════
   REGISTRAR MOVIMENTAÇÃO DE ESTOQUE (saída p/ evento ou pedido, entrada avulsa)
══════════════════════════════════════════════════ */
const _MOV_MODAL = {
  saida_evento:         { tipo: 'saida', motivo: 'evento',         festa: true  },
  saida_pedido_cliente: { tipo: 'saida', motivo: 'pedido_cliente', obs: 'Cliente' },
  saida_emprestimo:     { tipo: 'saida', motivo: 'emprestimo',     obs: 'Para quem / contrato' },
  saida_uso_interno:    { tipo: 'saida', motivo: 'uso_interno',    obs: 'Motivo (degustação, treino…)' },
  saida_perda:          { tipo: 'saida', motivo: 'perda',          obs: 'O que aconteceu' },
  entrada:              { tipo: 'entrada', motivo: '',             obs: 'Origem (opcional)' },
};

async function abrirModalRegistrarMov() {
  if (!Object.keys(itemConfigsCache).length) {
    try { (await listarItemConfigs()).forEach(c => { itemConfigsCache[c.nomeKey] = c; }); } catch (_) {}
  }

  /* datalist de itens */
  const dl = document.getElementById('mov-itens-datalist');
  if (dl) {
    dl.innerHTML = Object.values(itemConfigsCache)
      .map(c => c.nome).filter(Boolean)
      .sort((a, b) => a.localeCompare(b, 'pt-BR'))
      .map(n => `<option value="${_escHtml(n)}">`).join('');
  }

  /* dropdown de festas: todas (menos canceladas), mais recentes primeiro —
     pra dar pra amarrar uma saída retroativa a um evento antigo também. */
  const sel = document.getElementById('mov-festa');
  if (sel) {
    let festas = todasFestasCache && todasFestasCache.length ? todasFestasCache.slice() : [];
    if (!festas.length) { try { festas = await buscarTodasFestas(); } catch (_) {} }
    festas = festas
      .filter(f => f.status !== 'cancelada')
      .sort((a, b) => toDate(b.data) - toDate(a.data));
    sel.innerHTML = '<option value="">— escolher evento —</option>' +
      festas.map(f => `<option value="${_escHtml(f.id)}" data-nome="${_escHtml(f.nome)}" data-data="${_escHtml(normalizarData(f.data) || '')}">${_escHtml(f.nome)}${f.data ? ' — ' + _escHtml(formatarData(f.data)) : ''}</option>`).join('');
  }

  const hojeIso = normalizarData(new Date());
  const elData = document.getElementById('mov-data');
  if (elData) { elData.value = hojeIso; elData.max = hojeIso; }

  document.getElementById('mov-tipo').value = 'saida_evento';
  document.getElementById('mov-obs').value  = '';
  document.getElementById('mov-itens-lista').innerHTML = '';
  _movAddLinha();
  _movAoTrocarTipo();

  document.getElementById('modal-registrar-mov').classList.remove('hidden');
}

function fecharModalRegistrarMov() {
  document.getElementById('modal-registrar-mov').classList.add('hidden');
}

function _movAoTrocarTipo() {
  const cfg = _MOV_MODAL[document.getElementById('mov-tipo').value] || {};
  document.getElementById('mov-festa-wrap').classList.toggle('hidden', !cfg.festa);
  const obsWrap = document.getElementById('mov-obs-wrap');
  obsWrap.classList.toggle('hidden', !cfg.obs);
  if (cfg.obs) document.getElementById('mov-obs-label').textContent = cfg.obs;
}

/* Ao escolher o evento, joga a data da movimentação pra data do evento
   (é o normal numa saída retroativa) — ela ainda pode ajustar. */
function _movAoEscolherFesta() {
  const sel = document.getElementById('mov-festa');
  const dataFesta = sel?.options[sel.selectedIndex]?.dataset.data || '';
  const elData = document.getElementById('mov-data');
  if (elData && dataFesta) elData.value = dataFesta;
}

function _movAddLinha(preNome = '') {
  const row = document.createElement('div');
  row.className = 'item-criar-row';
  row.innerHTML = `
    <input type="text"   class="mov-item-nome" list="mov-itens-datalist" placeholder="Nome do item" value="${_escHtml(preNome)}" />
    <input type="number" class="mov-item-qtd"  min="0" step="any" placeholder="0" />
    <button class="btn-del-item" onclick="this.closest('.item-criar-row').remove()">x</button>
  `;
  document.getElementById('mov-itens-lista').appendChild(row);
}

async function confirmarRegistrarMov() {
  const modalTipo = document.getElementById('mov-tipo').value;
  const cfg = _MOV_MODAL[modalTipo];
  if (!cfg) return;

  let festaId = '', festaNome = '';
  if (cfg.festa) {
    const selF = document.getElementById('mov-festa');
    festaId = selF.value;
    if (!festaId) return toast('Escolha o evento.', 'erro');
    festaNome = selF.options[selF.selectedIndex]?.dataset.nome || '';
  }
  const obs = document.getElementById('mov-obs').value.trim();

  /* Data da movimentação: se for hoje, deixa "agora" (data null → serverTimestamp);
     se for uma data passada, é um lançamento retroativo. */
  const dataStr  = document.getElementById('mov-data')?.value || '';
  const hojeStr  = normalizarData(new Date());
  const dataMov  = (dataStr && dataStr !== hojeStr) ? new Date(dataStr + 'T12:00:00') : null;

  const linhas = [...document.querySelectorAll('#mov-itens-lista .item-criar-row')].map(r => ({
    nome: r.querySelector('.mov-item-nome').value.trim(),
    qtd:  parseFloat(r.querySelector('.mov-item-qtd').value) || 0,
  })).filter(l => l.nome && l.qtd > 0);

  if (!linhas.length) return toast('Adicione ao menos um item com quantidade.', 'erro');

  const btn = document.getElementById('btn-confirmar-mov');
  if (btn) { btn.disabled = true; btn.textContent = 'Registrando…'; }

  let ok = 0;
  const naoAchados = [];
  for (const l of linhas) {
    const c = _resolverItemCatalogoPorNome(l.nome);
    const nomeKey  = c ? (c.nomeKey || normalizarNomeItem(c.nome)) : normalizarNomeItem(l.nome);
    const nomeReal = c ? c.nome : l.nome;
    const unidade  = c ? (c.unidade || estoqueDoItem(nomeKey)?.unidade || 'un') : (estoqueDoItem(nomeKey)?.unidade || 'un');
    if (!c) naoAchados.push(l.nome);
    try {
      const mov = {
        nomeKey, nome: nomeReal, unidade,
        tipo: cfg.tipo, motivo: cfg.motivo,
        qtd: l.qtd,
        festaId: festaId || undefined,
        festaNome: festaNome || undefined,
        obs: obs || undefined,
        data: dataMov || undefined,
        por: usuarioAtual?.nome || '—',
      };
      /* Saída pra festa é informativa (não mexe no saldo) — ver
         registrarMovInformativaEstoque. */
      if (festaId) {
        await registrarMovInformativaEstoque(mov);
      } else {
        const saldo = await lancarMovimentacaoEstoque(mov);
        estoqueCache[nomeKey] = { ...(estoqueCache[nomeKey] || {}), nome: nomeReal, unidade, qtd: saldo, nomeKey };
      }
      ok++;
    } catch (e) {
      console.error('Registrar movimentação:', e);
    }
  }

  if (btn) { btn.disabled = false; btn.textContent = 'Registrar'; }

  if (ok) {
    toast(`${ok} movimentação(ões) registrada(s).${naoAchados.length ? ' Itens fora do Cadastro: ' + naoAchados.join(', ') : ''}`, ok === linhas.length ? 'sucesso' : 'aviso');
    fecharModalRegistrarMov();
    if (abaEstoqueAtual === 'historico') {
      await _carregarMovimentacoes();
    } else {
      renderizarEstoque(todasFestasCache, estoqueCache);
    }
  } else {
    toast('Não foi possível registrar. Tente de novo.', 'erro');
  }
}

/* ── Saída/retorno de festa no histórico de estoque ──
   Roda ao concluir a Conferência (saída) e o Retorno (volta). É só
   INFORMATIVO: entra no "deveria ter" das Movimentações pra mostrar a
   diferença na próxima contagem, mas não mexe no saldo — o saldo real é o
   da contagem (até a v137 descontava de verdade e deixava estoque negativo
   com festa de teste). Guarda flags na festa (estoqueBaixado /
   estoqueRetornado) pra nunca lançar 2×. Quantidade sempre convertida pra
   unidade solta (o estoque é contado assim). */
function _movEstoqueRefsDoItem(nomeItem) {
  const keyExato = normalizarNomeItem(nomeItem);
  const keyBase  = nomeBaseKey(keyExato);
  let cfg = itemConfigsCache[keyExato] || itemConfigsCache[keyBase] || null;
  /* Nome do item na festa não bateu nem na chave exata nem na base (plural,
     ordem de palavra trocada, 1 letra errada — ex.: festa importada com
     "Copos Long Drink" e o Cadastro tem "Copo Long Drink") — mesmo critério
     de "parecido" já usado em Resolver Duplicados. Sem isso, a baixa/retorno
     criava uma chave de estoque NOVA pro mesmo produto em vez de mexer no
     saldo certo, e o item "reaparecia" como se tivesse voltado do nada. */
  if (!cfg && keyExato.length >= 8) {
    const assinaturaAlvo = _assinaturaPalavras(keyExato);
    for (const c of Object.values(itemConfigsCache)) {
      const k = c.nomeKey || '';
      if (k.length < 8) continue;
      if (_assinaturaPalavras(k) === assinaturaAlvo || _distNivel1(k, keyExato)) { cfg = c; break; }
    }
  }
  const est = estoqueDoItem(cfg?.nomeKey || keyBase);
  return {
    nomeKey: est?.nomeKey || cfg?.nomeKey || keyBase,
    /* Item com fator de caixa cadastrado sempre baixa/retorna em unidade
       solta (é como o estoque físico dele é guardado — ver qtdEmUnidadeBase);
       usar a unidade "nativa" do Cadastro (cx) aqui gravava "265 cx" quando
       na real eram 265 unidades soltas, e a contagem seguinte não batia. */
    unidade: _unidadeQuebraItem(nomeItem, cfg?.unidade || est?.unidade || 'un'),
    nome:    cfg?.nome || nomeBasDisplay(nomeItem),
  };
}

async function _baixarEstoqueDaFesta(festa, itens) {
  if (!festa || !festa.id) return 0;
  try { const f = await buscarFestaPorId(festa.id); if (f && f.estoqueBaixado) return 0; } catch (_) {}
  if (festa.estoqueBaixado) return 0;
  let n = 0;
  for (const item of (itens || [])) {
    if (item.origemCoordenador && item.fornecimento !== 'romero') continue;   /* bebida do cliente: não é estoque */
    const q = qtdEmUnidadeBase(item.nome, item.qtdConferida ?? item.qtdSeparada ?? 0);
    if (!(q > 0)) continue;
    const ref = _movEstoqueRefsDoItem(item.nome);
    try {
      await registrarMovInformativaEstoque({
        ...ref, tipo: 'saida', motivo: 'evento', qtd: q,
        festaId: festa.id, festaNome: festa.nome,
        por: usuarioAtual?.nome || '—',
      });
      n++;
    } catch (e) { console.error('Baixa de estoque —', item.nome, e); }
  }
  try { await atualizarFesta(festa.id, { estoqueBaixado: true }); } catch (_) {}
  return n;
}

async function _retornarEstoqueDaFesta(festa, itens) {
  if (!festa || !festa.id) return 0;
  try { const f = await buscarFestaPorId(festa.id); if (f && f.estoqueRetornado) return 0; } catch (_) {}
  if (festa.estoqueRetornado) return 0;
  let n = 0;
  for (const item of (itens || [])) {
    if (item.origemCoordenador && item.fornecimento !== 'romero') continue;   /* bebida do cliente: não é estoque */
    const q = qtdEmUnidadeBase(item.nome, item.qtdRetorno || 0);
    if (!(q > 0)) continue;
    const ref = _movEstoqueRefsDoItem(item.nome);
    try {
      await registrarMovInformativaEstoque({
        ...ref, tipo: 'retorno', motivo: 'evento', qtd: q,
        festaId: festa.id, festaNome: festa.nome,
        por: usuarioAtual?.nome || '—',
      });
      n++;
    } catch (e) { console.error('Retorno de estoque —', item.nome, e); }
  }
  try { await atualizarFesta(festa.id, { estoqueRetornado: true }); } catch (_) {}
  return n;
}

/* Lançamentos de estoque já feitos pra esta festa — mostrado no Detalhe. */
async function _renderMovEstoqueFesta(festaId) {
  const el = document.getElementById('detalhe-mov-estoque');
  if (!el) return;
  let movs = [];
  try { movs = await listarMovimentacoesDaFesta(festaId); } catch (_) { el.innerHTML = ''; return; }
  if (!movs.length) { el.innerHTML = ''; return; }

  const linhas = movs.map(m => {
    const info = TIPO_HISTORICO[m.tipo] || {};
    const d = m.contadoEm?.toDate ? m.contadoEm.toDate() : new Date(m.contadoEm);
    const dataTxt = !isNaN(d) ? formatarData(d) : '';
    return `<div class="detalhe-linha">
      <span>${_escHtml(m.nome || m.nomeKey)}</span>
      <span style="color:${info.cor || 'inherit'}">${info.sinal || ''}${m.qtd} ${_escHtml(m.unidade || 'un')} · ${_escHtml((info.label || m.tipo) + (dataTxt ? ' ' + dataTxt : ''))}</span>
    </div>`;
  }).join('');

  el.innerHTML = `
    <div class="detalhe-card">
      <h3>Estoque consumido / retornado</h3>
      ${linhas}
    </div>`;
}

/* Aviso (só CEO) de produto com o estoque gravado em 2+ registros — ver
   escutarEstoque. A tela já mostra o registro certo; o botão apaga os extras. */
function _htmlAvisoEstoqueDuplicado() {
  const grupos = Object.values(estoqueDuplicados || {});
  if (!grupos.length || !souCeo()) return '';
  const linhas = grupos.map(docs => {
    const [m, ...ex] = docs;
    return `<li><strong>${_escHtml(m.nome || m.nomeKey)}</strong>: vale ${m.qtd ?? 0} ${_escHtml(m.unidade || 'un')} (registro que recebe as contagens) — some ${ex.map(e => e.qtd ?? 0).join(', ')}</li>`;
  }).join('');
  return `
    <div class="estoque-item-card" style="border-left:4px solid #B45309">
      <div style="font-size:13px;font-weight:700;color:#B45309">${grupos.length} produto(s) com o estoque gravado em 2 registros</div>
      <p style="font-size:12px;margin:4px 0 6px">A contagem ia pra um registro e a tela mostrava o outro. A tela agora mostra o que recebe as contagens; os registros velhos podem ser apagados.</p>
      <ul style="font-size:12px;margin:0 0 8px;padding-left:18px">${linhas}</ul>
      <button class="btn-secundario btn-sm" onclick="limparEstoqueDuplicadoTela(this)">Apagar registros velhos</button>
    </div>`;
}

async function limparEstoqueDuplicadoTela(btn) {
  const grupos = Object.values(estoqueDuplicados || {});
  if (!grupos.length) return;
  if (!confirm(`Apagar os registros velhos de ${grupos.length} produto(s)? O estoque mostrado na tela não muda.`)) return;
  btn.disabled = true; btn.textContent = 'Apagando...';
  try {
    const n = await limparEstoqueDuplicado(grupos, usuarioAtual?.nome);
    toast(`${n} registro(s) velho(s) apagado(s).`, 'sucesso');
  } catch (e) {
    console.error('Limpar estoque duplicado:', e);
    toast('Não foi possível apagar: ' + (e.message || e), 'erro');
    btn.disabled = false; btn.textContent = 'Apagar registros velhos';
  }
}

function renderizarEstoque(festas, estoqueMap) {
  /* "Necessário" só conta festa que ainda não foi separada de fato
     (agendada ou separando). A partir de conferência em diante, os itens
     já foram fisicamente pegos do estoque durante a separação — contar
     de novo aqui infla o "necessário" com pedidos que já saíram. */
  const festasRelevantes = festas.filter(f =>
    (f.status === 'agendada' || f.status === 'separando') && _festaNoPeriodoEstoque(f));
  const todos = agregarItensFestas(festasRelevantes);

  /* Itens do Cadastro sem nenhuma festa ativa pedindo também entram na tela,
     com Necessário 0 — só pra dar pra registrar/consultar o estoque deles;
     não entram no cálculo de falta/sobra (ver htmlEstoqueSintetico/Analitico). */
  const chavesComFesta = new Set(todos.map(it => it.nomeKey));
  Object.values(itemConfigsCache).forEach(cfg => {
    if (!cfg.nomeKey || chavesComFesta.has(cfg.nomeKey)) return;
    todos.push({
      nomeKey: cfg.nomeKey,
      nome:    cfg.nome,
      unidade: estoqueDoItem(cfg.nomeKey)?.unidade || 'un',
      total:   0,
      festas:  [],
    });
  });
  todos.sort((a, b) => a.nome.localeCompare(b.nome, 'pt-BR'));

  const busca = _buscaEstoque.toLowerCase().trim();
  let itens = todos.filter(it => {
    const cfg = buscarConfigItem(it.nomeKey);
    const cat = cfg?.grupo ? categoriasCache.find(c => c.nome === cfg.grupo) : null;
    if (cat && cat.exibirEstoque === false) return false;
    return true;
  });
  if (_estoqueFiltroCategoria) {
    itens = itens.filter(it => {
      const cfg = buscarConfigItem(it.nomeKey);
      return cfg?.grupo === _estoqueFiltroCategoria;
    });
  }
  if (busca) itens = itens.filter(it => (it.nome || '').toLowerCase().includes(busca));
  /* "Por Festa" existe pra ver o que cada festa está pedindo — item sem
     nenhuma festa ativa só teria "Sem festa ativa" pra mostrar, então some
     dessa aba (mas continua no Sintético/Estoque R$, pra dar pra registrar
     estoque de qualquer item do Cadastro). */
  if (abaEstoqueAtual === 'analitico') itens = itens.filter(it => it.festas.length);
  const chkFalta = document.getElementById('estoque-so-falta');
  if (chkFalta) chkFalta.checked = _estoqueSoFalta;
  let avisoFalta = '';
  if (_estoqueSoFalta) {
    itens = itens.filter(it => it.festas.length && (estoqueDoItem(it.nomeKey)?.qtd || 0) < _aSepararBase(it));
    avisoFalta = `<p class="est-falta-resumo">${itens.length} ${itens.length === 1 ? 'item faltando' : 'itens faltando'} para as festas do período</p>`;
  }
  if (!itens.length) {
    document.getElementById('estoque-conteudo').innerHTML = _estoqueSoFalta
      ? estadoVazio('Nada faltando: o estoque cobre todas as festas do período.')
      : estadoVazio('Nenhum item encontrado.');
    return;
  }

  /* Agrupar por categoria, em ordem alfabética */
  const grupos = {};
  itens.forEach(it => {
    const cfg = buscarConfigItem(it.nomeKey);
    const g   = cfg?.grupo || 'Sem Categoria';
    if (!grupos[g]) grupos[g] = [];
    grupos[g].push(it);
  });

  const renderCard = it => {
    const est = estoqueDoItem(it.nomeKey);
    if (abaEstoqueAtual === 'analitico') return htmlEstoqueAnalitico(it, est);
    if (abaEstoqueAtual === 'valor')     return htmlEstoqueValor(it, est);
    return htmlEstoqueSintetico(it, est);
  };

  let resumoValorHTML = '';
  if (abaEstoqueAtual === 'valor') {
    let totalGeral = 0, semPreco = 0;
    itens.forEach(it => {
      const preco = precoInsumoPorNomeKey(it.nomeKey);
      if (preco == null) { semPreco++; return; }
      totalGeral += preco * (estoqueDoItem(it.nomeKey)?.qtd || 0);
    });
    resumoValorHTML = `
      <div class="estoque-item-card" style="background:#F9FAFB">
        <div class="estoque-item-header">
          <div class="estoque-item-nome">Valor total em estoque</div>
          <div class="estoque-item-total"><strong style="font-size:16px">${_fmtReais(totalGeral)}</strong></div>
        </div>
        ${semPreco ? `<p style="font-size:12px;color:var(--cinza-500);margin:4px 0 0">${semPreco} item(ns) sem preço vinculado no Cadastro de Insumos — não entram no total.</p>` : ''}
        ${_insumosGestaoIndisponivel ? `<p style="font-size:12px;color:#B45309;margin:4px 0 0">Não foi possível carregar os preços do controle-gestao-main agora. Valores podem estar desatualizados.</p>` : ''}
      </div>
    `;
  }

  resumoValorHTML = _htmlAvisoEstoqueDuplicado() + avisoFalta + resumoValorHTML;
  const elOut = document.getElementById('estoque-conteudo');

  if (_estoqueOrdem === 'maior' || _estoqueOrdem === 'menor') {
    /* Ordenação por quantidade em estoque = lista corrida (sem agrupar por
       categoria), do que mais tem pro que menos tem (ou vice-versa). */
    const q = it => estoqueDoItem(it.nomeKey)?.qtd || 0;
    const ordenados = itens.slice().sort((a, b) => {
      const d = _estoqueOrdem === 'maior' ? q(b) - q(a) : q(a) - q(b);
      return d || a.nome.localeCompare(b.nome, 'pt-BR');
    });
    elOut.innerHTML = resumoValorHTML + ordenados.map(renderCard).join('');
    return;
  }

  elOut.innerHTML = resumoValorHTML + Object.keys(grupos)
    .sort((a, b) => a.localeCompare(b, 'pt-BR'))
    .map(g => `
      <div class="grupo-titulo" style="margin-top:16px;margin-bottom:4px;font-size:12px;font-weight:700;text-transform:uppercase;color:var(--cinza-500);letter-spacing:.5px">${_escHtml(g)}</div>
      ${grupos[g].map(renderCard).join('')}
    `).join('');
}

function htmlEstoqueValor(item, est) {
  const qtdEst = est?.qtd || 0;
  const preco  = precoInsumoPorNomeKey(item.nomeKey);
  const valor  = preco != null ? preco * qtdEst : null;
  return `
    <div class="estoque-item-card">
      <div class="estoque-item-header">
        <div class="estoque-item-nome">${_escHtml(item.nome)}</div>
        <div class="estoque-item-total">${valor != null
          ? `<strong>${_fmtReais(valor)}</strong>`
          : '<span style="color:var(--cinza-500)">Sem preço vinculado</span>'}</div>
      </div>
      <div class="estoque-body-row">
        <span class="estoque-body-label">Em estoque:</span>
        <div class="estoque-qty-wrap">
          <strong>${qtdEst}</strong>&nbsp;<span class="estoque-qty-un">${_escHtml(item.unidade)}</span>
        </div>
        ${preco != null ? `<span style="color:var(--cinza-500);font-size:12px;margin-left:8px">&times; ${_fmtReais(preco)}/${_escHtml(item.unidade)}</span>` : ''}
      </div>
    </div>
  `;
}

function _esc(s) {
  return String(s).replace(/\\/g,'\\\\').replace(/'/g,"\\'").replace(/"/g,'&quot;');
}

function _escHtml(s) {
  if (s === null || s === undefined) return '';
  return String(s)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/* Resolve um item do cadastro (item_config) a partir do nome digitado num input com datalist */
function _resolverItemCatalogoPorNome(nomeDigitado) {
  const alvo = normalizarNomeItem(nomeDigitado);
  if (!alvo) return null;
  return Object.values(itemConfigsCache).find(c => normalizarNomeItem(c.nome) === alvo) || null;
}

function htmlEstoqueSintetico(item, est) {
  /* O estoque físico é sempre contado na unidade dele mesmo (est.unidade,
     normalmente "un") — pode ser diferente da unidade da festa (item.unidade,
     ex: "CX"). Comparar precisa ser sempre em unidade solta (totalBase). */
  const unEst      = unidadeEstoqueDoItem(item.nomeKey, est);
  const qtdEst     = est?.qtd || 0;
  /* Grava/pede compra sob a chave onde o doc de estoque REALMENTE está, se já
     existe — evita criar um doc duplicado numa chave irmã. */
  const saveKey    = est?.nomeKey || item.nomeKey;
  const semDemanda = !item.festas.length;
  /* Já separado saiu da prateleira: o estoque só precisa cobrir o que falta separar */
  const aSeparar   = _aSepararBase(item);
  const diff       = qtdEst - aSeparar;
  const pct        = aSeparar > 0 ? Math.min(100, Math.round((qtdEst / aSeparar) * 100)) : 100;
  const podeEditar = souCeo(); /* separador só visualiza — não edita quantidade nem pede compra */

  return `
    <div class="estoque-item-card">
      <div class="estoque-item-header">
        <div class="estoque-item-nome">${_escHtml(item.nome)} <a href="#" style="font-size:11px;font-weight:400;color:var(--cinza-600);text-decoration:underline" onclick="event.preventDefault(); abrirHistoricoItemMov('${_esc(nomeBaseKey(est?.nomeKey || item.nomeKey))}','${_esc(item.nome)}')">ver quem lançou</a></div>
        <div class="estoque-item-total">${semDemanda
          ? '<span style="color:var(--cinza-500)">Sem festa ativa</span>'
          : `Necessário: <strong>${item.total}</strong> ${_escHtml(item.unidade)}${htmlConversaoUnidades(item.nome, item.total)}${_htmlJaSeparado(item)}`}</div>
      </div>
      <div class="estoque-body-row">
        <span class="estoque-body-label">Em estoque:</span>
        ${podeEditar ? `
        <div class="estoque-qty-wrap">
          <input type="number" class="estoque-qty-input"
            id="estoque-qty-${item.nomeKey}"
            value="${qtdEst}" min="0"
            oninput="document.getElementById('eq-conv-${item.nomeKey}').innerHTML = htmlConversaoCaixas('${_esc(item.nome)}', this.value)"
            onchange="salvarEstoqueQtd('${_esc(saveKey)}','${_esc(item.nome)}','${_esc(unEst)}',this.value)"
          />
          <span class="estoque-qty-un">${_escHtml(unEst)}</span>
          <span id="eq-conv-${item.nomeKey}">${htmlConversaoCaixas(item.nome, qtdEst)}</span>
        </div>
        <button class="btn-comprar"
          onclick="comprarItemEstoque('${_esc(saveKey)}','${_esc(item.nome)}','${_esc(unEst)}')">
          + Comprar
        </button>` : `
        <div class="estoque-qty-wrap">
          <strong>${qtdEst}</strong>&nbsp;<span class="estoque-qty-un">${_escHtml(unEst)}</span>${htmlConversaoCaixas(item.nome, qtdEst)}
        </div>`}
      </div>
      ${semDemanda ? '' : `
      <div class="estoque-progress-track">
        <div class="estoque-progress-bar ${diff < 0 ? 'deficit' : 'ok'}" style="width:${pct}%"></div>
      </div>
      <div class="estoque-diff ${diff < 0 ? 'deficit-text' : 'ok-text'}">
        ${diff < 0
          ? `Falta <strong>${Math.abs(diff)}</strong> ${_escHtml(unEst)}${htmlConversaoCaixas(item.nome, Math.abs(diff))} (${pct}% coberto)`
          : `Estoque suficiente — sobra <strong>${diff}</strong> ${_escHtml(unEst)}${htmlConversaoCaixas(item.nome, diff)}`}
      </div>`}
    </div>
  `;
}

function _htmlJaSeparado(item) {
  if (!item.separado) return '';
  return ` <span class="est-ja-separado">(já separado: ${_fmtQtd(item.separado)} ${_escHtml(item.unidade)})</span>`;
}

function htmlEstoqueAnalitico(item, est) {
  const unEst      = unidadeEstoqueDoItem(item.nomeKey, est);
  const qtdEst     = est?.qtd || 0;
  const semDemanda = !item.festas.length;
  const diff       = qtdEst - _aSepararBase(item);
  const podeEditar = souCeo(); /* separador só visualiza — não edita quantidade nem pede compra */

  const MESES_ABR = ['Jan','Fev','Mar','Abr','Mai','Jun','Jul','Ago','Set','Out','Nov','Dez'];

  const festasHTML = semDemanda
    ? '<p style="font-size:12px;color:var(--cinza-500);padding:4px 0">Nenhuma festa ativa pede este item.</p>'
    : item.festas.map(f => {
    let dataTxt = '';
    if (f.festaData) {
      const d = toDate(f.festaData);
      if (!isNaN(d)) dataTxt = ` — ${String(d.getDate()).padStart(2,'0')} ${MESES_ABR[d.getMonth()]}`;
    }
    const infoParts = [];
    if (f.festaLocal) infoParts.push(_escHtml(f.festaLocal));
    if (f.festaConvidados != null) infoParts.push(`${f.festaConvidados} convidados`);
    const infoTxt = infoParts.join(' · ');
    return `
      <div class="analitico-festa-row">
        <div class="analitico-festa-esquerda">
          <div class="analitico-festa-nome">
            ${_escHtml(f.festaNome)}${dataTxt}
            <span class="badge badge-${f.festaStatus}" style="font-size:9px;margin-left:4px">
              ${_escHtml(STATUS_LABELS[f.festaStatus] || f.festaStatus)}
            </span>
            ${f.separado ? '<span class="est-ja-separado">já separado</span>' : ''}
          </div>
          ${infoTxt ? `<div class="analitico-festa-info">${infoTxt}</div>` : ''}
        </div>
        <div class="analitico-festa-qty">
          ${podeEditar ? `
          <input type="number" class="estoque-qty-input-sm" id="ea-qty-${item.nomeKey}-${f.festaId}-${f.itemIdx}"
            value="${f.qtd}" min="0"
            oninput="document.getElementById('ea-conv-${item.nomeKey}-${f.festaId}-${f.itemIdx}').innerHTML = htmlConversaoUnidades('${_esc(item.nome)}', this.value)"
            onchange="editarQtdFestaEstoque('${_esc(f.festaId)}',${f.itemIdx},'${_esc(f.nomeItem)}',this.value)"
          />
          <span class="estoque-qty-un">${_escHtml(item.unidade)}</span>
          <span id="ea-conv-${item.nomeKey}-${f.festaId}-${f.itemIdx}">${htmlConversaoUnidades(item.nome, f.qtd)}</span>` : `
          <strong>${f.qtd}</strong>&nbsp;<span class="estoque-qty-un">${_escHtml(item.unidade)}</span>${htmlConversaoUnidades(item.nome, f.qtd)}`}
        </div>
      </div>
    `;
  }).join('');

  return `
    <div class="estoque-item-card">
      <div class="estoque-item-header">
        <div class="estoque-item-nome">${_escHtml(item.nome)}</div>
        <div class="estoque-item-total">
          ${semDemanda
            ? `<span style="color:var(--cinza-500)">Sem festa ativa</span> &nbsp;|&nbsp; Estoque: <strong>${qtdEst}</strong> ${_escHtml(unEst)}${htmlConversaoCaixas(item.nome, qtdEst)}`
            : `Total: <strong>${item.total}</strong> ${_escHtml(item.unidade)}${htmlConversaoUnidades(item.nome, item.total)}${_htmlJaSeparado(item)} &nbsp;|&nbsp;
               Estoque: <strong>${qtdEst}</strong> ${_escHtml(unEst)}${htmlConversaoCaixas(item.nome, qtdEst)}
               <span class="${diff < 0 ? 'deficit-text' : 'ok-text'}" style="font-weight:700">
                 &nbsp;(${diff < 0 ? 'falta ' + Math.abs(diff) : 'sobra ' + diff} ${_escHtml(unEst)}${htmlConversaoCaixas(item.nome, diff < 0 ? Math.abs(diff) : diff)})
               </span>`}
        </div>
      </div>
      <div class="analitico-festas-lista">${festasHTML}</div>
      ${podeEditar ? `
      <div class="analitico-item-footer">
        <button class="btn-comprar"
          onclick="comprarItemEstoque('${_esc(item.nomeKey)}','${_esc(item.nome)}','${_esc(item.unidade)}')">
          + Comprar
        </button>
      </div>` : ''}
    </div>
  `;
}

async function salvarEstoqueQtd(nomeKey, nome, unidade, qtdStr) {
  const qtd = parseFloat(qtdStr) || 0;
  try {
    const saldo = await lancarMovimentacaoEstoque({
      nomeKey, nome, unidade, tipo: 'contagem', qtd,
      por: usuarioAtual?.nome || '—',
    });
    estoqueCache[nomeKey] = { ...(estoqueCache[nomeKey] || {}), nome, unidade, qtd: saldo, nomeKey };
    renderizarEstoque(todasFestasCache, estoqueCache);
    toast('Estoque atualizado.', 'sucesso');
  } catch (e) {
    console.error(e);
    toast('Erro ao salvar estoque.', 'erro');
  }
}

async function editarQtdFestaEstoque(festaId, itemIdx, nomeItem, novaQtdStr) {
  const novaQtd = parseFloat(String(novaQtdStr).replace(',', '.')) || 0;
  try {
    /* Lê a festa fresca do servidor — NÃO usa todasFestasCache. O cache pode
       estar defasado (outra edição, re-import de PDF, "Resolver duplicados"
       reescreveu o array itens) e, como aqui a gente regrava o array inteiro,
       escrever a partir dele sobrescrevia a quantidade de outros itens. */
    const festa = await buscarFestaPorId(festaId);
    if (!festa) return toast('Festa não encontrada.', 'erro');

    const itens = (festa.itens || []).map(it => ({ ...it }));

    /* Casa o item pelo NOME (não confia no índice, que pode ter mudado):
       índice só vale se o nome nele bater; senão procura por nome exato e,
       por último, pela chave base (variante de fornecimento). */
    let alvo = -1;
    if (itens[itemIdx] && (itens[itemIdx].nome || '') === nomeItem) {
      alvo = itemIdx;
    } else {
      alvo = itens.findIndex(it => (it.nome || '') === nomeItem);
      if (alvo === -1 && nomeItem) {
        const alvoKey = nomeBaseKey(normalizarNomeItem(nomeItem));
        alvo = itens.findIndex(it => nomeBaseKey(normalizarNomeItem(it.nome)) === alvoKey);
      }
    }
    if (alvo === -1) return toast('Item não encontrado na festa.', 'erro');

    itens[alvo] = { ...itens[alvo], qtdNecessaria: novaQtd };
    await editarQtdFesta(festaId, itens);

    /* Atualiza o cache local com a festa fresca + a mudança, e redesenha —
       senão o "Total" do card fica com o valor antigo até reabrir a tela. */
    const idx = todasFestasCache.findIndex(f => f.id === festaId);
    if (idx >= 0) todasFestasCache[idx] = { ...festa, itens };
    else todasFestasCache.push({ ...festa, itens });
    renderizarEstoque(todasFestasCache, estoqueCache);
    toast('Quantidade atualizada na festa.', 'sucesso');
  } catch (e) {
    console.error(e);
    toast('Erro ao atualizar quantidade.', 'erro');
  }
}

/* ── Modal Comprar ── */
function comprarItemEstoque(nomeKey, nome, unidade) {
  _comprarContext = { nomeKey, nome, unidade };
  document.getElementById('modal-comprar-titulo').textContent = `Comprar: ${nome}`;
  document.getElementById('modal-comprar-qty').value = '';
  document.getElementById('modal-comprar').classList.remove('hidden');
  setTimeout(() => document.getElementById('modal-comprar-qty').focus(), 80);
}

function fecharModalComprar() {
  document.getElementById('modal-comprar').classList.add('hidden');
  _comprarContext = null;
}

async function confirmarCompra() {
  if (!_comprarContext) return;
  const qtdCompra = parseFloat(document.getElementById('modal-comprar-qty').value);
  if (isNaN(qtdCompra) || qtdCompra <= 0) {
    toast('Informe uma quantidade válida.', 'erro');
    return;
  }

  const { nomeKey, nome, unidade } = _comprarContext;

  try {
    const novaQtd = await lancarMovimentacaoEstoque({
      nomeKey, nome, unidade, tipo: 'entrada', qtd: qtdCompra,
      obs: 'compra', por: usuarioAtual?.nome || '—',
    });
    estoqueCache[nomeKey] = { ...(estoqueCache[nomeKey] || {}), nome, unidade, qtd: novaQtd, nomeKey };

    /* Atualizar input visível se existir */
    const inputEl = document.getElementById(`estoque-qty-${nomeKey}`);
    if (inputEl) inputEl.value = novaQtd;

    /* Re-renderizar para atualizar barras de progresso */
    renderizarEstoque(todasFestasCache, estoqueCache);
    fecharModalComprar();
    toast(`+${qtdCompra} ${unidade} adicionados ao estoque de "${nome}".`, 'sucesso');
  } catch (e) {
    console.error(e);
    toast('Erro ao registrar compra.', 'erro');
  }
}

/* ══════════════════════════════════════════════════
   SINCRONIZAÇÃO DE FESTAS A PARTIR DE CONTRATOS
   (controle-gestao-main) — cross-project, só leitura de
   contratos; grava festas normalmente aqui (projeto local).
══════════════════════════════════════════════════ */

/* Cria uma festa (sem itens — a lista é anexada depois, manualmente ou via
   "Importar itens (PDF)" na tela de editar festa) para cada contrato futuro
   do controle-gestao-main que ainda não tem festa correspondente aqui.
   Também traz tipo de evento e nº de convidados do contrato (c.tipo →
   tipoEvento, c.convidados → convidados) — a mesma informação que aparece
   depois na tabela Analítico de Compras & Lista.
   Nunca atualiza uma festa já existente (mesmo que o contrato mude depois),
   e nunca roda em cima de contrato cancelado. Silencioso: se o outro
   projeto estiver indisponível, não interrompe o carregamento da tela.
   carregarCEO() chama esta função a cada navegação (login, voltar pra
   lista, criar/editar/excluir festa); sem a trava abaixo, duas chamadas
   disparadas em sequência rápida liam "festas existentes" antes de
   qualquer uma delas gravar, e cada uma criava sua própria festa pro
   mesmo contrato — daí cards duplicados. */
/* Desempenho (12-03): rodava a cada navegação do CEO e baixava do servidor
   TODAS as festas (106 festas, 2,4 MB) só pra conferir — deixava o sistema
   lento e a gravação parecendo "sem internet". Agora: no máximo 1 vez a
   cada 5 min, e só vai ao servidor se algum contrato futuro NÃO tiver festa
   na lista que já está no aparelho (festa na lista local existe de fato;
   o risco de duplicar era só o contrário — faltar festa na cópia local). */
let _syncContratosEmAndamento = false;
let _syncContratosUltimo = 0;
const _SYNC_CONTRATOS_INTERVALO_MS = 5 * 60 * 1000;
async function sincronizarFestasDeContratos(forcar) {
  if (_syncContratosEmAndamento) return { status: 'ocupado' };
  if (!forcar && Date.now() - _syncContratosUltimo < _SYNC_CONTRATOS_INTERVALO_MS) return { status: 'cedo' };
  _syncContratosEmAndamento = true;
  try {
    const contratos = await buscarContratosGestao();
    if (!contratos || !contratos.length) {
      console.log('[syncContratos] contratos lidos do gestao:', contratos === null ? 'INDISPONÍVEL (projeto secundário não respondeu)' : 0);
      return { status: contratos === null ? 'sem-gestao' : 'sem-contratos' };
    }

    const hoje = new Date(); hoje.setHours(0, 0, 0, 0);
    const todosFuturos = contratos.filter(c => {
      if (!c.data || c.status === 'cancelado') return false;
      const d = new Date(c.data + 'T12:00:00');
      return !isNaN(d) && d >= hoje;
    });
    /* Na abertura do sistema isto roda antes da lista de festas chegar —
       espera até 10s por ela, senão cairia sempre no servidor (12-03). */
    if (!forcar) {
      for (let i = 0; i < 20 && !(_festasCarregadas && todasFestasCache.length); i++) {
        await new Promise(r => setTimeout(r, 500));
      }
    }
    const locais = (!forcar && _festasCarregadas && todasFestasCache.length) ? todasFestasCache : null;
    const futuros = locais ? todosFuturos.filter(c => !_festaJaExisteParaContrato(c, locais)) : todosFuturos;
    if (!futuros.length) { _syncContratosUltimo = Date.now(); return { status: 'ok', criadas: 0, futuros: todosFuturos.length }; }
    console.log('[syncContratos] contratos futuros a conferir no servidor:', futuros.length);

    /* Só com a lista do SERVIDOR. Com internet ruim a leitura caía na
       cópia do aparelho (incompleta) e cada contrato sem festa nela virava
       festa nova — 29 duplicadas em 11-28. Sem servidor, não cria nada. */
    let festasExistentes;
    try {
      festasExistentes = await Promise.race([
        buscarTodasFestasServidor(),
        new Promise((_, rej) => setTimeout(() => rej(new Error('servidor demorou')), 20000)),
      ]);
    } catch (e) {
      console.warn('[syncContratos] lista de festas do servidor indisponível — não cria nada agora:', e);
      return { status: 'sem-servidor' };
    }
    if (!festasExistentes.length) {
      console.warn('[syncContratos] servidor devolveu 0 festas — suspeito, não cria nada');
      return { status: 'sem-servidor' };
    }
    _syncContratosUltimo = Date.now();

    let criadas = 0;
    const nomesCriadas = [];
    for (const c of futuros) {
      const jaExiste = _festaJaExisteParaContrato(c, festasExistentes);
      if (jaExiste) continue;
      nomesCriadas.push(c.nomeEvento || c.nome || 'Evento');
      console.log('[syncContratos] criando festa do contrato', c.id, '"' + (c.nomeEvento || c.nome) + '"', c.data);
      const nomeEvento    = c.nomeEvento || c.nome || 'Evento';
      const convidadosNum = parseInt(c.convidados, 10);
      await salvarFesta({
        nome:             nomeEvento,
        cliente:          c.nome || '',
        data:             new Date(c.data + 'T12:00:00'),
        hora:             c.hrInicio || c.hrIni || '',
        local:            c.local || '',
        tipoEvento:       c.tipo || '',
        convidados:       isNaN(convidadosNum) ? null : convidadosNum,
        itens:            [],
        criadoPor:        'Sincronização automática (Contratos)',
        contratoOrigemId: c.id,
        origemAuto:       true,
      });
      /* evita duplicar dentro do mesmo laço, antes do próximo .get() */
      festasExistentes.push({ nome: nomeEvento, data: c.data, contratoOrigemId: c.id });
      criadas++;
    }

    if (criadas > 0) {
      toast(`${criadas} festa${criadas > 1 ? 's' : ''} criada${criadas > 1 ? 's' : ''} automaticamente a partir de Contratos.`, 'sucesso');
    }
    /* Contrato que "já tem festa", mas a festa está cancelada ou noutra
       data — some da Agenda daquele dia sem aviso (12-14). */
    const divergentes = [];
    if (forcar) {
      todosFuturos.forEach(c => {
        const f = festasExistentes.find(x => x.contratoOrigemId === c.id) ||
          festasExistentes.find(x => _chaveMatchEvento(x.nome, x.data) === _chaveMatchEvento(c.nomeEvento || c.nome, c.data));
        if (!f || !f.id) return;
        const dataFesta = normalizarData(f.data);
        if (f.status === 'cancelada' || dataFesta !== c.data) divergentes.push({ c, f, dataFesta });
      });
    }
    return { status: 'ok', criadas, nomes: nomesCriadas, futuros: todosFuturos.length, divergentes };
  } catch (e) {
    console.error('Erro ao sincronizar festas de contratos:', e);
    return { status: 'erro', erro: e };
  } finally {
    _syncContratosEmAndamento = false;
  }
}

/* Considera "já existe" por vínculo explícito (contratoOrigemId) OU por
   nome+data batendo com uma festa já cadastrada manualmente antes desta
   sincronização existir — evita duplicar histórico antigo. */
/* Botão "Buscar contratos novos" (Agenda): força a busca agora, sem esperar
   os 5 min, e diz o que aconteceu — antes, quando não conseguia ler o
   Gestão, a festa simplesmente não aparecia, sem aviso nenhum (12-14). */
async function buscarContratosNovosAgora(btn) {
  if (btn) { btn.disabled = true; btn.textContent = 'Buscando...'; }
  try {
    const r = await sincronizarFestasDeContratos(true) || {};
    if (r.status === 'ok') {
      if (r.criadas) toast(r.criadas + ' festa(s) nova(s): ' + r.nomes.join(', '), 'sucesso');
      else if (!(r.divergentes && r.divergentes.length)) toast('Nenhum contrato novo — todos os ' + r.futuros + ' contratos de hoje em diante já têm festa aqui.', 'info');
      if (r.divergentes && r.divergentes.length) _mostrarContratosDivergentes(r.divergentes);
    } else if (r.status === 'sem-gestao') {
      toast('Não consegui ler os contratos do Controle e Gestão (acesso negado ou sem internet). A festa não foi criada.', 'erro');
    } else if (r.status === 'sem-servidor') {
      toast('Sem conexão com o servidor agora — tente de novo em instantes.', 'erro');
    } else if (r.status === 'ocupado') {
      toast('Já está buscando — aguarde uns segundos.', 'info');
    } else if (r.status === 'sem-contratos') {
      toast('O Controle e Gestão não devolveu nenhum contrato.', 'erro');
    } else {
      toast('Erro ao buscar contratos: ' + ((r.erro && r.erro.message) || 'desconhecido'), 'erro');
    }
  } finally {
    if (btn) { btn.disabled = false; btn.textContent = 'Buscar contratos novos'; }
  }
}

function _mostrarContratosDivergentes(lista) {
  const fmt = iso => iso ? iso.split('-').reverse().join('/') : '—';
  const esc = s => String(s || '').replace(/[&<>"]/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[ch]));
  document.getElementById('modal-contratos-diverg')?.remove();
  const div = document.createElement('div');
  div.id = 'modal-contratos-diverg';
  div.className = 'modal-overlay';
  div.onclick = () => div.remove();
  div.innerHTML = '<div class="modal-box" onclick="event.stopPropagation()" style="max-width:560px;width:95%">' +
    '<div class="modal-titulo">Contratos com festa fora do lugar</div>' +
    '<div style="font-size:13px;color:#6B7280;margin:8px 0 12px">Estes contratos já têm festa aqui, por isso não foi criada outra — mas a festa está cancelada ou em outra data, e não aparece no dia do contrato.</div>' +
    lista.map(({ c, f, dataFesta }) =>
      '<div style="border:1px solid var(--borda,#ddd);border-radius:8px;padding:10px;margin-bottom:8px;font-size:13px">' +
        '<strong>' + esc(c.nomeEvento || c.nome) + '</strong><br>' +
        'Contrato: ' + fmt(c.data) + '<br>' +
        'Festa aqui: "' + esc(f.nome) + '" em ' + fmt(dataFesta) + (f.status === 'cancelada' ? ' — <strong>CANCELADA</strong>' : '') +
        '<div style="margin-top:6px"><button class="btn-secundario" onclick="document.getElementById(\'modal-contratos-diverg\').remove();abrirDetalheFesta(\'' + f.id + '\')">Abrir festa</button></div>' +
      '</div>').join('') +
    '<div class="modal-acoes" style="margin-top:12px"><button class="btn-secundario" onclick="document.getElementById(\'modal-contratos-diverg\').remove()">Fechar</button></div>' +
  '</div>';
  document.body.appendChild(div);
}

function _festaJaExisteParaContrato(contrato, festasExistentes) {
  if (festasExistentes.some(f => f.contratoOrigemId === contrato.id)) return true;
  const chaveContrato = _chaveMatchEvento(contrato.nomeEvento || contrato.nome, contrato.data);
  return festasExistentes.some(f => _chaveMatchEvento(f.nome, f.data) === chaveContrato);
}

/* ══════════════════════════════════════════════════
   TEMPORÁRIO — Limpeza pontual das festas que foram sincronizadas
   de Contratos antes de tipoEvento/convidados existirem. Exclui só
   festas "Agendada" a partir de uma data e ressincroniza, pra vir
   tudo certo do sincronizarFestasDeContratos() de novo.
   Remover esta seção + o botão "🧹 Limpar Futuras" e o modal
   #modal-limpeza-festas do index.html depois de usada uma vez.
══════════════════════════════════════════════════ */

let _limpezaFestasAlvo = [];

function abrirLimpezaFestasFuturas() {
  const amanha = new Date(); amanha.setDate(amanha.getDate() + 1);
  document.getElementById('limp-data-corte').value =
    `${amanha.getFullYear()}-${String(amanha.getMonth() + 1).padStart(2, '0')}-${String(amanha.getDate()).padStart(2, '0')}`;
  _limpezaFestasAlvo = [];
  document.getElementById('limp-resultado').innerHTML = '';
  document.getElementById('limp-btn-excluir').disabled = true;
  document.getElementById('modal-limpeza-festas').classList.remove('hidden');
  _limpezaBuscar();
}

function fecharModalLimpezaFestas() {
  document.getElementById('modal-limpeza-festas').classList.add('hidden');
}

function _limpezaBuscar() {
  const corteStr = document.getElementById('limp-data-corte').value;
  const elResult = document.getElementById('limp-resultado');
  const btn      = document.getElementById('limp-btn-excluir');

  if (!corteStr) { elResult.innerHTML = ''; btn.disabled = true; _limpezaFestasAlvo = []; return; }

  const corte = new Date(corteStr + 'T00:00:00');
  _limpezaFestasAlvo = todasFestasCache
    .filter(f => {
      if (f.status !== 'agendada') return false;
      const d = toDate(f.data);
      return !isNaN(d) && d >= corte;
    })
    .sort((a, b) => toDate(a.data) - toDate(b.data));

  if (!_limpezaFestasAlvo.length) {
    elResult.innerHTML = '<p style="color:var(--cinza-500)">Nenhuma festa Agendada encontrada a partir dessa data.</p>';
    btn.disabled = true;
    return;
  }

  const n = _limpezaFestasAlvo.length;
  elResult.innerHTML = `
    <p style="font-weight:700;margin-bottom:6px">${n} festa${n > 1 ? 's' : ''} ser${n > 1 ? 'ão' : 'á'} exclu${n > 1 ? 'ídas' : 'ída'}:</p>
    <ul style="max-height:220px;overflow-y:auto;padding-left:18px;margin:0">
      ${_limpezaFestasAlvo.map(f => `<li>${_escHtml(f.nome)} — ${formatarData(f.data)}${f.origemAuto ? ' (via Contrato)' : ''}</li>`).join('')}
    </ul>
  `;
  btn.disabled = false;
}

async function _limpezaExecutar() {
  if (!_limpezaFestasAlvo.length) return;
  const n = _limpezaFestasAlvo.length;
  if (!confirm(`Excluir ${n} festa${n > 1 ? 's' : ''} Agendada${n > 1 ? 's' : ''} e ressincronizar com Contratos?\n\nEsta ação não pode ser desfeita.`)) return;

  const btn = document.getElementById('limp-btn-excluir');
  btn.disabled = true;
  btn.textContent = 'Excluindo...';

  try {
    for (const f of _limpezaFestasAlvo) {
      await deletarFesta(f.id);
    }
    toast(`${n} festa${n > 1 ? 's' : ''} excluída${n > 1 ? 's' : ''}. Ressincronizando...`, 'sucesso');
    _limpezaFestasAlvo = [];
    await sincronizarFestasDeContratos(true);
    fecharModalLimpezaFestas();
  } catch (e) {
    console.error('Erro na limpeza de festas:', e);
    toast('Erro ao excluir: ' + (e?.message || 'erro desconhecido'), 'erro');
  } finally {
    btn.disabled = false;
    btn.textContent = 'Excluir e Ressincronizar';
  }
}

/* Carrega elenco/escalação do controle-gestao-main pra mostrar um resumo
   de equipe nos cards de festa (lista/agenda), sem precisar abrir a aba
   Equipe separada. Mesmas caches que a aba Equipe usa. */
async function carregarCachesEquipeParaCards() {
  try {
    const [roster, escalas] = await Promise.all([buscarEquipeGestao(), buscarEscalasGestao()]);
    _equipeRosterCache  = roster;
    _equipeEscalasCache = escalas;
    if (!document.getElementById('tela-lista-festas')?.classList.contains('hidden')) atualizarVisaoCEO();
  } catch (e) {
    console.error('Erro ao carregar equipe para os cards:', e);
  }
}

/* ══════════════════════════════════════════════════
   EQUIPE — escalação lida ao vivo do controle-gestao-main
   (dbGestao é read-only: nada aqui deve gravar no projeto
   secundário, só no campo equipeVinculoManual da própria festa)
══════════════════════════════════════════════════ */

async function abrirEquipe() {
  historico.push('tela-equipe');
  mostrarTela('tela-equipe', 'Equipe');
  _buscaEquipe = '';
  const inputBusca = document.querySelector('#tela-equipe .barra-busca');
  if (inputBusca) inputBusca.value = '';
  await carregarEquipe();
}

async function carregarEquipe() {
  const [festas, roster, escalas, contratos] = await Promise.all([
    buscarTodasFestas(),
    buscarEquipeGestao(),
    buscarEscalasGestao(),
    buscarContratosGestao(),
  ]);
  const hoje = new Date(); hoje.setHours(0, 0, 0, 0);
  _equipeFestasCache = festas.filter(f => {
    if (!festaAtiva(f)) return false;
    const fd = toDate(f.data); fd.setHours(0, 0, 0, 0);
    return fd >= hoje;
  });
  _equipeRosterCache    = roster;
  _equipeEscalasCache   = escalas;
  _equipeContratosCache = contratos;

  const indisponivel = roster === null || escalas === null;
  const elAviso = document.getElementById('equipe-status-gestao');
  if (elAviso) elAviso.classList.toggle('hidden', !indisponivel);

  renderizarEquipe();
}

function filtrarEquipe(valor) {
  _buscaEquipe = (valor || '').toLowerCase().trim();
  renderizarEquipe();
}

function renderizarEquipe() {
  const el = document.getElementById('equipe-lista');
  if (!el) return;
  const termo = _buscaEquipe;
  const lista = _equipeFestasCache
    .filter(f => !termo || f.nome.toLowerCase().includes(termo) || (f.cliente || '').toLowerCase().includes(termo))
    .sort((a, b) => toDate(a.data) - toDate(b.data));

  el.innerHTML = lista.length
    ? lista.map(f => htmlCardEquipeFesta(f)).join('')
    : estadoVazio('Nenhuma festa ativa encontrada.');
}

/* Chave normalizada nome+data — os dois sistemas não compartilham ID,
   então festa (aqui) e escalação/contrato (controle-gestao) só podem
   ser casados por nome+data digitados independentemente em cada um. */
function _chaveMatchEvento(nome, data) {
  const d = data ? toDate(data) : null;
  return normalizarNomeItem(nome) + '|' + (d && !isNaN(d) ? d.toISOString().slice(0, 10) : '');
}

function _matchEscalasParaFesta(festa) {
  if (!_equipeEscalasCache) return null; /* controle-gestao indisponível */
  const vinculo = festa.equipeVinculoManual;
  if (vinculo) {
    return _equipeEscalasCache.filter(e =>
      vinculo.contratoId ? e.contratoId === vinculo.contratoId
                          : _chaveMatchEvento(e.nomeEvento, e.dataEvento) === vinculo.chave
    );
  }
  const chaveFesta = _chaveMatchEvento(festa.nome, festa.data);
  return _equipeEscalasCache.filter(e => _chaveMatchEvento(e.nomeEvento, e.dataEvento) === chaveFesta);
}

/* Resumo curto de equipe pro card da lista de festas (ex: "2 Bartender, 1 Head
   Bartender") — reaproveita o mesmo match da aba Equipe. String vazia quando
   não há vínculo ou a leitura cross-project ainda não carregou. */
function _resumoEquipeFesta(festa) {
  const escalas = _matchEscalasParaFesta(festa);
  if (!escalas || !escalas.length) return '';
  const roster  = _equipeRosterCache || [];
  const porCargo = {};
  escalas.forEach(e => {
    const pessoa = roster.find(p => p.id === e.colaboradorId);
    const cargo  = e.cargo || pessoa?.cargo || 'Equipe';
    porCargo[cargo] = (porCargo[cargo] || 0) + 1;
  });
  return Object.entries(porCargo).map(([cargo, n]) => `${n} ${cargo}`).join(', ');
}

function htmlCardEquipeFesta(festa) {
  const escalas = _matchEscalasParaFesta(festa);
  const roster  = _equipeRosterCache || [];

  const MESES_ABR = ['JAN','FEV','MAR','ABR','MAI','JUN','JUL','AGO','SET','OUT','NOV','DEZ'];
  let diaNum = '—', mesTxt = '';
  const d = festa.data ? toDate(festa.data) : null;
  if (d && !isNaN(d)) { diaNum = String(d.getDate()).padStart(2, '0'); mesTxt = MESES_ABR[d.getMonth()]; }

  let corpoEquipe;
  if (escalas === null) {
    corpoEquipe = `<div class="equipe-card-vazio">Equipe indisponível no momento.</div>`;
  } else if (!escalas.length) {
    corpoEquipe = `
      <div class="equipe-card-vazio">Nenhum vínculo encontrado com o controle-gestao.</div>
      <button class="btn-secundario btn-sm" onclick="abrirVinculoManualEquipe('${_esc(festa.id)}')">Vincular evento</button>
    `;
  } else {
    corpoEquipe = `
      <div class="equipe-card-lista">
        ${escalas.map(e => {
          const pessoa = roster.find(p => p.id === e.colaboradorId);
          return `<div class="equipe-card-pessoa">
            <span class="equipe-card-nome">${_esc(pessoa?.nome || '—')}</span>
            <span class="equipe-card-cargo">${_esc(e.cargo || pessoa?.cargo || '')}</span>
          </div>`;
        }).join('')}
      </div>
      ${festa.equipeVinculoManual ? `<button class="btn-secundario btn-sm" onclick="desvincularEquipeFesta('${_esc(festa.id)}')">Desvincular / procurar de novo</button>` : ''}
    `;
  }

  return `
    <div class="card-festa card-equipe">
      <div class="card-festa-body">
        <div class="card-data-col">
          <div class="card-data-num">${diaNum}</div>
          <div class="card-data-mes">${mesTxt}</div>
        </div>
        <div class="card-corpo">
          <div class="card-festa-topo">
            <div class="card-festa-nome">${festa.nome}</div>
          </div>
          <div class="card-festa-meta">${festa.cliente || ''}</div>
          ${_infoEventoTexto(festa) ? `<div class="card-festa-meta">${_infoEventoTexto(festa)}</div>` : ''}
          ${corpoEquipe}
        </div>
      </div>
    </div>
  `;
}

/* ── Vínculo manual (fallback para quando nome/data não batem automaticamente) ── */

function _candidatosEventoGestao(dataFesta) {
  const alvo = toDate(dataFesta).getTime();
  const JANELA_MS = 3 * 24 * 60 * 60 * 1000;

  if (_equipeContratosCache && _equipeContratosCache.length) {
    return _equipeContratosCache
      .filter(c => c.data && Math.abs(toDate(c.data).getTime() - alvo) <= JANELA_MS)
      .map(c => ({ contratoId: c.id, nomeEvento: c.nomeEvento || c.nome, dataEvento: c.data }));
  }
  /* Sem contratos disponíveis: monta candidatos a partir dos eventos distintos já presentes nas escalas */
  const vistos = new Map();
  (_equipeEscalasCache || []).forEach(e => {
    if (!e.dataEvento || Math.abs(toDate(e.dataEvento).getTime() - alvo) > JANELA_MS) return;
    const chave = e.contratoId || _chaveMatchEvento(e.nomeEvento, e.dataEvento);
    if (!vistos.has(chave)) vistos.set(chave, { contratoId: e.contratoId, nomeEvento: e.nomeEvento, dataEvento: e.dataEvento });
  });
  return [...vistos.values()];
}

function abrirVinculoManualEquipe(festaId) {
  const festa = _equipeFestasCache.find(f => f.id === festaId);
  if (!festa) return;
  _vinculoEquipeFestaId = festaId;

  const candidatos = _candidatosEventoGestao(festa.data);
  const select = document.getElementById('modal-vinculo-select');
  select.innerHTML = candidatos.length
    ? candidatos.map((c, i) => `<option value="${i}">${_esc(c.nomeEvento)} — ${formatarData(c.dataEvento)}</option>`).join('')
    : '<option value="">Nenhum evento próximo encontrado</option>';
  select.dataset.candidatos = JSON.stringify(candidatos);

  document.getElementById('modal-vinculo-info').textContent = `${festa.nome} — ${formatarData(festa.data)}`;
  document.getElementById('modal-vinculo-equipe').classList.remove('hidden');
}

function fecharModalVinculoEquipe() {
  document.getElementById('modal-vinculo-equipe').classList.add('hidden');
  _vinculoEquipeFestaId = null;
}

async function confirmarVinculoEquipe() {
  const select = document.getElementById('modal-vinculo-select');
  const idx = select?.value;
  if (idx === '' || idx == null) return toast('Selecione um evento.', 'erro');
  const candidatos = JSON.parse(select.dataset.candidatos || '[]');
  const escolhido  = candidatos[parseInt(idx)];
  if (!escolhido || !_vinculoEquipeFestaId) return;

  const vinculo = {
    contratoId:   escolhido.contratoId || null,
    chave:        escolhido.contratoId ? null : _chaveMatchEvento(escolhido.nomeEvento, escolhido.dataEvento),
    vinculadoEm:  new Date().toISOString(),
    vinculadoPor: usuarioAtual?.nome || '',
  };

  try {
    await atualizarFesta(_vinculoEquipeFestaId, { equipeVinculoManual: vinculo });
    const festa = _equipeFestasCache.find(f => f.id === _vinculoEquipeFestaId);
    if (festa) festa.equipeVinculoManual = vinculo;
    fecharModalVinculoEquipe();
    renderizarEquipe();
    toast('Evento vinculado.', 'sucesso');
  } catch (e) {
    console.error(e);
    toast('Erro ao vincular evento.', 'erro');
  }
}

async function desvincularEquipeFesta(festaId) {
  try {
    await atualizarFesta(festaId, { equipeVinculoManual: firebase.firestore.FieldValue.delete() });
    const festa = _equipeFestasCache.find(f => f.id === festaId);
    if (festa) delete festa.equipeVinculoManual;
    renderizarEquipe();
  } catch (e) {
    console.error(e);
    toast('Erro ao desvincular.', 'erro');
  }
}

/* ══════════════════════════════════════════════════
   PREÇOS — lidos ao vivo do Cadastro de Insumos do controle-gestao-main
   (mesmo app secundário 'gestao' da aba Equipe; só leitura, nunca grava
   nada lá). Usado pra "Valor da carga" (Separação) e aba "Estoque R$".
══════════════════════════════════════════════════ */

async function carregarPrecosGestao() {
  const insumos = await buscarInsumosGestao();
  _insumosGestaoIndisponivel = insumos === null;
  const mapa = {};
  (insumos || []).forEach(ins => {
    /* preço manual (Cadastro de Insumos) tem prioridade sobre o de reposição —
       mesma regra do precoEfetivoInsumo() no controle-gestao-main. */
    const custo = (ins.precoManual != null && ins.precoManual !== '')
      ? Number(ins.precoManual)
      : Number(ins.custoReposicao) || 0;
    if (!custo) return;
    [ins.nome, ...(ins.aliases || [])].forEach(n => {
      const chave = nomeBaseKey(normalizarNomeItem(n));
      if (chave && !(chave in mapa)) mapa[chave] = custo;
    });
  });
  _mapaPrecoInsumoGestao = mapa;
  return mapa;
}

/* null = preço ainda não carregado ou item não encontrado no Cadastro de Insumos */
function precoInsumoPorNomeKey(nomeKey) {
  if (!_mapaPrecoInsumoGestao) return null;
  const chave = nomeBaseKey(nomeKey);
  return chave in _mapaPrecoInsumoGestao ? _mapaPrecoInsumoGestao[chave] : null;
}

function _fmtReais(v) {
  return 'R$ ' + Number(v || 0).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

/* Soma o custo (qtdNecessaria × custoReposicao) de todos os itens de uma festa —
   usado na Separação pra mostrar "Valor da carga" que está indo pro evento. */
function _valorCargaFesta(festa) {
  if (!_mapaPrecoInsumoGestao) return null;
  let total = 0, semPreco = 0;
  (festa.itens || []).forEach(it => {
    const preco = precoInsumoPorNomeKey(nomeBaseKey(normalizarNomeItem(it.nome)));
    if (preco == null) { semPreco++; return; }
    total += preco * (it.qtdNecessaria || 0);
  });
  return { total, semPreco };
}

function htmlValorCarga(festa) {
  if (!_mapaPrecoInsumoGestao) {
    return `<div class="info-linha" style="margin-top:6px;color:var(--cinza-500)">Carregando valor da carga…</div>`;
  }
  const { total, semPreco } = _valorCargaFesta(festa);
  return `
    <div class="info-linha" style="margin-top:6px;font-weight:700">Valor da carga: ${_fmtReais(total)}</div>
    ${semPreco ? `<div class="info-linha" style="font-size:12px;color:var(--cinza-500)">${semPreco} item(ns) sem preço vinculado no Cadastro de Insumos — não entram no total.</div>` : ''}
    ${_insumosGestaoIndisponivel ? `<div class="info-linha" style="font-size:12px;color:#B45309">Preços do controle-gestao-main indisponíveis no momento.</div>` : ''}
  `;
}

/* ══════════════════════════════════════════════════
   CADASTRO DE ITENS (grupos, prioridade, refrigerado)
══════════════════════════════════════════════════ */

async function abrirCadastroItens(aba) {
  historico.push('tela-cadastro-itens');
  mostrarTela('tela-cadastro-itens', 'Cadastro');
  _buscaCadastro = '';
  const inputBusca = document.getElementById('busca-cadastro');
  if (inputBusca) inputBusca.value = '';
  /* Garantir que a aba correta esteja ativa */
  const abaAlvo = aba || 'config';
  const btnAlvo = document.getElementById(
    abaAlvo === 'localizacoes' ? 'tab-itens-loc'    :
    abaAlvo === 'categorias'   ? 'tab-itens-cat'     :
    abaAlvo === 'fichas'       ? 'tab-itens-fichas'  : 'tab-itens-config'
  );
  trocarAbaItens(abaAlvo, btnAlvo);
}

function filtrarCadastro(termo) {
  _buscaCadastro = (termo || '').toLowerCase().trim();
  renderizarCadastroItens();
}

function filtrarCadastroPorCategoria(valor) {
  _filtroCadastroCat = valor || '';
  renderizarCadastroItens();
}

function trocarAbaItens(aba, btn) {
  document.querySelectorAll('#tela-cadastro-itens .tab').forEach(b => b.classList.remove('ativo'));
  if (btn) btn.classList.add('ativo');

  const elConf     = document.getElementById('cadastro-itens-lista');
  const elCat      = document.getElementById('cadastro-itens-cat');
  const elLoc      = document.getElementById('cadastro-itens-loc');
  const elFichas   = document.getElementById('cadastro-itens-fichas');
  const btnNovo    = document.getElementById('btn-novo-item-config');
  const btnNovoCat = document.getElementById('btn-nova-categoria');
  const btnNovaFicha = document.getElementById('btn-nova-ficha');
  const btnSel     = document.getElementById('btn-selecionar-itens');
  const btnAplicar = document.getElementById('btn-aplicar-class');
  const btnPadr    = document.getElementById('btn-padronizar-nomes');
  const btnDup     = document.getElementById('btn-resolver-duplicados');
  const btnUn      = document.getElementById('btn-corrigir-unidades');
  const btnLimpar  = document.getElementById('btn-limpar-sem-uso');
  const busca      = document.getElementById('busca-cadastro-wrap');

  /* Reset todos */
  elConf?.classList.add('hidden');
  elCat?.classList.add('hidden');
  elLoc?.classList.add('hidden');
  elFichas?.classList.add('hidden');
  if (btnNovo)      btnNovo.classList.add('hidden');
  if (btnNovoCat)   btnNovoCat.classList.add('hidden');
  if (btnNovaFicha) btnNovaFicha.classList.add('hidden');
  if (btnSel)       btnSel.style.display = '';
  if (btnAplicar)   btnAplicar.classList.add('hidden');
  if (btnPadr)      btnPadr.classList.add('hidden');
  if (btnDup)       btnDup.classList.add('hidden');
  if (btnUn)        btnUn.classList.add('hidden');
  if (btnLimpar)    btnLimpar.classList.add('hidden');
  if (busca)        busca.classList.add('hidden');

  if (aba === 'categorias') {
    elCat?.classList.remove('hidden');
    if (btnNovoCat) btnNovoCat.classList.remove('hidden');
    if (btnSel)     btnSel.style.display = 'none';
    renderizarCategorias();
  } else if (aba === 'localizacoes') {
    elLoc?.classList.remove('hidden');
    renderizarLocalizacoes();
  } else if (aba === 'fichas') {
    elFichas?.classList.remove('hidden');
    if (btnNovaFicha) btnNovaFicha.classList.remove('hidden');
    if (btnSel)        btnSel.style.display = 'none';
    renderizarFichasTecnicas();
  } else {
    elConf?.classList.remove('hidden');
    if (btnNovo)    btnNovo.classList.remove('hidden');
    if (btnAplicar) btnAplicar.classList.remove('hidden');
    if (btnPadr)    btnPadr.classList.remove('hidden');
    if (btnDup)     btnDup.classList.remove('hidden');
    if (btnUn)      btnUn.classList.remove('hidden');
    if (btnLimpar)  btnLimpar.classList.remove('hidden');
    if (busca)      busca.classList.remove('hidden');
    renderizarCadastroItens();
  }
}

async function renderizarCadastroItens() {
  const el = document.getElementById('cadastro-itens-lista');
  if (!el) return;
  el.innerHTML = '<div class="estado-vazio"><p>Carregando...</p></div>';
  const busca = _buscaCadastro;
  const buscaWrap = document.getElementById('busca-cadastro-wrap');
  try {
    /* Carregar configs, categorias e itens de todas as festas em paralelo.
       Reaproveita o cache já em memória quando possível — esta função roda
       a cada tecla digitada na busca/filtro, então não pode reler as
       coleções inteiras do Firestore a cada letra. */
    const [configs, festas, cats] = await Promise.all([
      Object.keys(itemConfigsCache).length ? Promise.resolve(Object.values(itemConfigsCache)) : listarItemConfigs(),
      todasFestasCache.length ? Promise.resolve(todasFestasCache) : buscarTodasFestas(),
      categoriasCache.length ? Promise.resolve(categoriasCache) : listarCategorias(),
    ]);
    if (!Object.keys(itemConfigsCache).length) {
      itemConfigsCache = {};
      configs.forEach(c => { itemConfigsCache[c.nomeKey] = c; });
    }
    if (!categoriasCache.length) categoriasCache = cats;

    /* Popular o filtro por categoria preservando a seleção atual */
    const selCat = document.getElementById('cadastro-filtro-cat');
    if (selCat) {
      const atual = _filtroCadastroCat;
      selCat.innerHTML = '<option value="">Todas as categorias</option>'
        + categoriasCache.slice().sort((a, b) => (a.nome || '').localeCompare(b.nome || '', 'pt-BR'))
            .map(c => `<option value="${_escHtml(c.nome)}">${_escHtml(c.nome)}</option>`).join('')
        + `<option value="Sem Categoria">Sem Categoria</option>`;
      selCat.value = atual;
    }

    /* Itens únicos de todas as festas */
    const nomesNasFestas = {};
    festas.forEach(f => (f.itens || []).forEach(it => {
      const key = normalizarNomeItem(it.nome);
      if (!nomesNasFestas[key]) nomesNasFestas[key] = it.nome;
    }));

    /* Agrupar por grupo para itens configurados */
    const grupos = {};
    configs.forEach(c => {
      const g = c.grupo || 'Sem Categoria';
      if (!grupos[g]) grupos[g] = { itens: [] };
      grupos[g].itens.push(c);
      delete nomesNasFestas[c.nomeKey]; /* remover da lista de não configurados (match exato) */
    });

    /* Remover também variantes cujo NOME BASE já está configurado */
    Object.keys(nomesNasFestas).forEach(k => {
      const base = nomeBaseKey(k);
      if (base !== k && itemConfigsCache[base]) delete nomesNasFestas[k];
    });

    /* Agrupar itens não configurados por nome base (deduplicar variantes) */
    const semConfigPorBase = {};
    Object.entries(nomesNasFestas).forEach(([key, nome]) => {
      const base = nomeBaseKey(key);
      if (!semConfigPorBase[base]) {
        semConfigPorBase[base] = { nomeKey: base, nomeDisplay: nomeBasDisplay(nome), variantes: [] };
      }
      if (key !== base) semConfigPorBase[base].variantes.push(nome);
    });
    const semConfig = Object.values(semConfigPorBase);

    /* Detectar nomeKeys duplicados entre configs */
    const keyCount = {};
    configs.forEach(c => { keyCount[c.nomeKey] = (keyCount[c.nomeKey] || 0) + 1; });
    const duplicados = new Set(Object.keys(keyCount).filter(k => keyCount[k] > 1));

    const htmlDuplicados = duplicados.size ? `
      <div style="background:#FEF3C7;border:1px solid #FDE68A;border-radius:6px;padding:10px 14px;margin-bottom:12px;font-size:13px;">
        <strong style="color:#92400E;">Produtos duplicados (${duplicados.size}):</strong>
        <ul style="margin:4px 0 0 16px;color:#78350F;">
          ${[...duplicados].map(k => `<li>${_escHtml(configs.find(c=>c.nomeKey===k)?.nome || k)}</li>`).join('')}
        </ul>
        <span style="font-size:11px;color:#92400E;">Remova as entradas extras para evitar conflitos.</span>
      </div>` : '';

    const filtrar = (nome) => !busca || nome.toLowerCase().includes(busca);

    const htmlGrupos = Object.entries(grupos)
      .filter(([grupo]) => !_filtroCadastroCat || grupo === _filtroCadastroCat)
      .sort(([nomeA], [nomeB]) => nomeA.localeCompare(nomeB, 'pt-BR'))
      .map(([grupo, grpData]) => {
        const itensFiltrados = grpData.itens
          .filter(c => filtrar(c.nome))
          .sort((a,b) => (a.ordemSeparacao||999)-(b.ordemSeparacao||999));
        if (!itensFiltrados.length) return '';
        return `
          <div class="config-grupo-bloco">
            <div class="config-grupo-titulo">${_escHtml(grupo)}</div>
            ${itensFiltrados.map(c => htmlConfigItemRow(c)).join('')}
          </div>`;
      }).join('');

    /* Itens sem config não têm categoria — só faz sentido mostrar essa
       seção quando nenhum filtro de categoria específico está ativo */
    const semConfigFiltrado = _filtroCadastroCat ? [] : semConfig.filter(it => filtrar(it.nomeDisplay));
    const htmlSemConfig = semConfigFiltrado.length ? `
      <div class="config-grupo-bloco">
        <div class="config-grupo-titulo producao-nao-clas-label">Não configurados (${semConfigFiltrado.length})</div>
        <p class="producao-nao-clas-hint">Estes itens estão nas festas mas ainda não foram classificados.</p>
        ${semConfigFiltrado.sort((a,b) => a.nomeDisplay.localeCompare(b.nomeDisplay,'pt-BR')).map(it => `
          <div class="config-item-row">
            <div class="config-item-info">
              <div class="config-item-nome">${_escHtml(it.nomeDisplay)}</div>
              <div class="config-item-meta">Sem configuração</div>
            </div>
            <div class="config-item-acoes">
              <button class="btn-icone" title="Configurar" onclick="abrirFormItemConfig(null,'${_esc(it.nomeDisplay)}')">+ Config.</button>
            </div>
          </div>
        `).join('')}
      </div>
    ` : '';

    const conteudo = htmlDuplicados + htmlGrupos + htmlSemConfig;
    el.innerHTML = conteudo || estadoVazio(busca ? `Nenhum produto encontrado para "${_escHtml(busca)}".` : 'Nenhum item encontrado. Cadastre uma festa para começar.');
  } catch(e) {
    console.error(e);
    el.innerHTML = estadoVazio('Erro ao carregar. Tente novamente.');
  }
}

function htmlConfigItemRow(c) {
  const badgeProd   = c.eProducao ? '<span class="badge-producao">Produção</span>' : '';
  const catOculta   = (() => {
    if (!c.grupo) return false;
    const cat = categoriasCache.find(x => x.nome === c.grupo);
    return cat && cat.exibirSeparacao === false;
  })();
  const badgeSep    = (c.exibirSeparacao === false || catOculta) ? '<span class="badge-oculto-sep">Oculto sep.</span>' : '';
  const badgeCompras = !deveExibirNaListaCompras(c) ? '<span class="badge-oculto-sep">Oculto compras</span>' : '';
  const nomeExibido = nomeBasDisplay(c.nome);
  const metaHtml    = `
    ${c.ordemSeparacao && c.ordemSeparacao !== 999 ? `<span class="badge-ordem">#${c.ordemSeparacao}</span>` : ''}
    ${c.prioridade ? `<span class="badge-prioridade prior-${c.prioridade}">${c.prioridade}</span>` : ''}
    ${c.refrigerado ? `<span class="badge-refrigerado">Refrig.</span>` : ''}
  `;

  return `
    <div class="config-item-row" data-item-id="${_esc(c.id)}" onclick="onClickItemCadastro('${_esc(c.id)}')">
      <input type="checkbox" class="chk-item-cadastro" onclick="event.stopPropagation();toggleSelecaoItemCadastro('${_esc(c.id)}')">
      <div class="config-item-info">
        <div class="config-item-nome">${_escHtml(nomeExibido)} ${badgeProd} ${badgeSep} ${badgeCompras}</div>
        <div class="config-item-meta">${metaHtml}</div>
      </div>
      <div class="config-item-acoes">
        <button class="btn-icone" title="Editar" onclick="event.stopPropagation();abrirFormItemConfig('${c.id}')">Editar</button>
        <button class="btn-icone btn-icone-del" title="Remover" onclick="event.stopPropagation();confirmarDeletarItemConfig('${_esc(c.id)}','${_esc(c.nome)}')">Remover</button>
      </div>
    </div>
  `;
}

/* ════════════════════════════════════════
   PADRONIZAR NOMES — aplica a lista de nomes "oficiais" da Juliana em 3 frentes:
   1) Cadastro de Itens — troca só o campo "nome" (o que aparece na tela); o
      nomeKey NUNCA é recalculado aqui, porque é ele — não o nome de exibição —
      que vincula o item ao estoque e ao historico_contagem. Espelha o nome
      novo no doc de estoque correspondente só se ele já existir, nunca cria
      um novo.
   2) Itens dentro das festas ATIVAS (status != concluida) — é esse texto, e
      não o do Cadastro, que aparece na tela Controle de Estoque (vem do PDF
      importado da festa). Ao renomear um item aqui, o nomeKey recalculado a
      partir do nome novo pode ser diferente do antigo — migra então o doc de
      estoque (mesmo doc, só troca a chave) e qualquer compra pendente/em
      andamento da chave antiga para a chave nova, senão a contagem já feita
      "some" da tela por ficar presa sob a chave velha.
   3) Nomes da lista que não batem em NENHUM lugar (nem Cadastro, nem festa,
      por nenhum apelido) são produtos ainda não cadastrados — cria um item
      novo no Cadastro sem categoria, pra revisão manual depois.
   Casamento é sempre por igualdade exata (nome/apelido, sem distinguir
   maiúsculas e espaços nas pontas) — não tenta adivinhar nomes parecidos.
════════════════════════════════════════ */
const LISTA2_PARA_PADRAO = {
  "AGUA COM GAS": "AGUA COM GAS - 500ML",
  "AGUA SEM GAS 500ML": "AGUA SEM GAS - 500ML",
  "AGUA TONICA": "AGUA TONICA LATA TRADICIONAL - 350ML",
  "AMARENA": "AMARENA",
  "AMAROGUTTA": "AMAROGUTTA - 1000ML",
  "APEROL": "APEROL - 750ML",
  "ANGOSTURA": "BITTER ANGOSTURA - 200ML (RESERVA)",
  "BITTER LARANJA": "BITTER ORANGE - 200ML",
  "BANANINHA": "CACHAÇA BANANINHA - 750ML",
  "CACHACA SPIRAL": "CACHAÇA SPIRAL - 1000ML",
  "CAMPARI": "CAMPARI - 998 ML",
  "DOMEC": "CONHAQUE DOMECQ - 1000ML",
  "COPO BAIXO XTRA": "COPO BAIXO XTRA",
  "COPO BOODY MARY": "COPO BLOOD MARY",
  "CANECA DE COBRE": "COPO CANECA COBRE",
  "COPO LONG ELYSIA": "COPO LONGO ELYSIA",
  "COPO LONG LISO MODELO NOVO": "COPO LONGO LISO NOVO",
  "COPO LONG LISO MODELO VELHO": "COPO LONGO LISO VELHO",
  "COPO LONG REVEL": "COPO LONGO REVEL",
  "COPO LONG XTRA": "COPO LONGO XTRA",
  "EMULSIFICANTE": "EMULSIFICANTE - 200ml",
  "ESPUMA DE GENGIBRE": "ESPUMA DE GENGIBRE - 1000ML",
  "ESPUMA DE SICILIANO": "ESPUMA DE LIMAO SICILIANO - 1000ML",
  "ESPUMA DE TANGERINA": "ESPUMA DE TANGERINA - 1000ML",
  "ESPUMANTE BRUT": "ESPUMANTE BRUT - 750ML",
  "ESPUMANTE 0%": "ESPUMANTE FREIXENET 0% - 750ML",
  "FERNET": "FERNET BRANCA - 750ML",
  "FIREBALL": "FIREBALL - 750ML",
  "GIN BEEFEATER": "GIN BEEFEATER - 750ML",
  "GIN BOMBAY": "GIN BOMBAY - 750ML",
  "GIN HENDRICKS": "GIN HENDRICKS - 750ML",
  "GIN MARTIN MILLER": "GIN MARTIN MILLER - 750ML",
  "GIN ROKU": "GIN ROKU - 750ML",
  "GIN SPIRAL": "GIN SPIRAL - 1000ML",
  "GIN TANQUERAY": "GIN TANQUERAY - 750ML",
  "GIN YVY CERRADO": "GIN YVY CERRADO - 500ML",
  "GIN YVY MATA ATLANTICA": "GIN YVY MATA ATLANTICA - 500ML",
  "GIN ZURR": "GIN ZURR - 750ML",
  "JAGERMEISTER": "JAGERMEISTER - 750ML",
  "LICOR 43": "LICOR 43 - 700ML",
  "LILLET": "LILLET BLANC - 750ML",
  "LILLET ROSE": "LILLET ROSE - 750ML",
  "MANZA": "MANZA - 330ML",
  "MARACUJA PROD": "MARACUJA",
  "MEL": "MEL",
  "NEGRONI ROMERO": "NEGRONI",
  "PISCO CHI CAPEL RESERVADO 700 ML": "PISCO CAPEL - 750ML",
  "PURE MAÇA VERDE 1883 1L": "PURE 1883 MAÇA - 1000ML",
  "PURE DE MARACUJA": "PURE 1883 MARACUJA - 1000ML",
  "PURE DE ABACAXI": "PURE DE FRUTA ABACAXI",
  "PURE DE BANANA": "PURE DE FRUTA BANANA",
  "PURE DE FRUTAS VERMELHAS": "PURE DE FRUTAS VERMELHAS",
  "PURE DE JABUTICABA": "PURE MONIN JABUTICABA - 1000ML",
  "PURE DE PERA": "PURE MONIN PERA - 1000ML",
  "PURE DE TORANJA": "PURE MONIN TORANJA - 1000ML",
  "RUM HAVANA": "RUM HAVANA CLUB ANEJO - 700ML",
  "SAQUE": "SAQUE - 600ML",
  "GINGER ALE": "SODA GINGER ALE - 1000ML",
  "SODA DE GRAPEFRUIT": "SODA GRAPEFRUIT - 1000ML",
  "SUCO LARANJA": "SUCO DE LARANJA",
  "SUCO DE LIMAO": "SUCO DE LIMAO",
  "SUCO DE PESSEGO": "SUCO DE PESSEGO",
  "TAÇA DE VINHO BRUNELLO": "TAÇA BRUNELLO",
  "TAÇA CALISE AMERICA (RECEPTIVO)": "TAÇA CALISE AMERICA",
  "TAÇA COUPE AMERICA": "TAÇA COUPE AMÉRICA",
  "TAÇA COUPE TIMELEES": "TAÇA COUPE TIMELESS",
  "TAÇA MARTINI": "TAÇA MARTINI AMERICA",
  "TAÇA DE VINHO XTRA": "TAÇA XTRA",
  "TEQUILA DON JULIO": "TEQUILA DON JULIO - 750ML",
  "TEQUILA 1800 BLANCO": "TEQUILA JOSE CUERVO 1800 BLANCO - 750ML",
  "TEQUILA 1800 CRISTALINO": "TEQUILA JOSE CUERVO 1800 CRISTALINO - 750ML",
  "TEQUILA 1800 CRISTALINO AURORA": "TEQUILA JOSE CUERVO CRISTALINO (AURORA) - 700ML",
  "TEQUILA JOSE CUERVO ESPECIAL": "TEQUILA JOSE CUERVO ESPECIAL OURO - 750ML",
  "MAESTRO DOBEL": "TEQUILA MAESTRO DOBEL - 750ML",
  "1757": "VERMUTE 1757 - 750ML",
  "VERMUTE ARG CARPANO ROSSO": "VERMUTE CARPANO ROSSO - 950ML",
  "CINZANO": "VERMUTE ROSSO CINZANO - 1000ML",
  "VINHO DO PORTO BRANCO": "VINHO DO PORTO BRANCO - 750ML",
  "VODKA ABSOLUT": "VODKA ABSOLUT - 1000ML",
  "VODKA GREY GOOSE": "VODKA GREY GOOSE - 750ML",
  "VODKA IMPERIAL GOLD": "VODKA IMPERIAL GOLD - 750ML",
  "VODKA KETEL ONE": "VODKA KETEL ONE - 750ML",
  "VODKA RCV": "VODKA RCV - 750ML",
  "VODKA ROBERTO CAVALLI": "VODKA ROBERTO CAVALLI - 1000ML",
  "VODKA WYBOROWA": "VODKA WYBOROWA - 750ML",
  "WHISKY 3 LOBOS SINGLE MALT 750 ML": "WHISKEY 3 LOBOS - 750ML",
  "BLACK LABEL": "WHISKEY BLACK LABEL - 750ML",
  "WHISKY BUFFALO TRACE BOURBON - 750 ML": "WHISKEY BUFALO TRACE - 750ML",
  "BULLEIT": "WHISKEY BULLEIT - 750ML",
  "CHIVAS 12": "WHISKEY CHIVAS 12 - 750ML",
  "JACK DANIELS": "WHISKEY JACK DANIELS - 750ML",
  "WHISKY JAMESON - 750ML": "WHISKEY JAMESON - 750ML",
  "RED LABEL": "WHISKEY RED LABEL - 750ML",
  "SINGLETON": "WHISKEY SINGLETON - 750ML",
  "THE GLENLIVET": "WHISKEY THE GLENLIVET - 750ML",
  "ABACAXI XP": "XAROPE 1883 ABACAXI - 1000ML",
  "AMARETO": "XAROPE 1883 AMARETO - 1000ML",
  "XAROPE 1883 DE AMORA": "XAROPE 1883 AMORA - 1000ML",
  "CARAMELO": "XAROPE 1883 CARAMELO - 1000ML",
  "CARAMELO SALGADO": "XAROPE 1883 CARAMELO SALGADO - 1000ML",
  "CRAMBERRY": "XAROPE 1883 CRAMBERRY - 1000ML",
  "BLUE CURACAO": "XAROPE 1883 CURAÇAU BLUE - 1000ML",
  "XAROPE 1883 DE FRAMBOESA": "XAROPE 1883 FRAMBOESA - 1000ML",
  "GRENADINE": "XAROPE 1883 GRENADINE - 1000ML",
  "XAROPE LARANJA VERMELHA 1L": "XAROPE 1883 LARANJA VERMELHA - 1000ML",
  "XAROPE 1883 DE LICHIA": "XAROPE 1883 LICHIA - 1000ML",
  "XAROPE DE MAÇA VERDE": "XAROPE 1883 MAÇA VERDE - 1000ML",
  "MAPLE": "XAROPE 1883 MAPLE - 1000ML",
  "MARACUJA VERMELHO": "XAROPE 1883 MARACUJÁ VERMELHO - 1000ML",
  "MELANCIA": "XAROPE 1883 MELANCIA - 1000ML",
  "POMEGRANATE ROMA": "XAROPE 1883 ROMA/POMEGRANATE - 1000ML",
  /* Apelidos removidos de propósito: "PEPINO", "LIMAO SICILIANO", "GENGIBRE",
     "MENTA", "PIMENTA" também são o nome do insumo hortifruti (limão, pepino,
     gengibre, hortelã, pimenta frescos), usado direto no drink — não são o
     xarope 1883. A padronização casava por nome exato e renomeava o
     hortifruti pra xarope em dezenas de festas. Se algum xarope estiver
     cadastrado com o nome curto, renomeie ele individualmente. */
  "XAROPE 1883 DE TANGERINA": "XAROPE 1883 TANGERINE - 1000ML",
  "TONIC XP": "XAROPE 1883 TONIC - 1000ML",
  "XAROPE DE ACUCAR": "XAROPE DE AÇUCAR",
  "FLOR DE SABUGUEIRO": "XAROPE FABRI FLOR DE SABUGUEIRO - 1000ML",
  "MANDARIN": "XAROPE FABRI MANDARIM - 1000ML",
  "AGAVE": "XAROPE MONIN AGAVEA - 1000ML",
  "MELON": "XAROPE MONIN MELON - 1000ML",
  "MENTA VERDE": "XAROPE MONIN MENTA VERDE - 1000ML",
  "MORANGO XP": "XAROPE MONIN MORANGO - 1000ML",
  "PIPOCA": "XAROPE MONIN PIPOCA - 1000ML",
  "PISTACHIO": "XAROPE MONIN PISTACHO - 1000ML",
  "PURE DE YUZU": "XAROPE MONIN YUZU - 1000ML",
};
const LISTA3_PARA_PADRAO = {
  "AGUA COM GAS - 500ML": "AGUA COM GAS - 500ML",
  "AGUA TONICA LATA ZERO - 350 ML": "AGUA TONICA LATA TRADICIONAL - 350ML",
  "APEROL - 750ML": "APEROL - 750ML",
  "BIQUEIRA BITTER ANGOSTURA": "BIQUEIRA BITTER ANGOSTURA",
  "BITTER ANGOSTURA - 200ML": "BITTER ANGOSTURA - 200ML (RESERVA)",
  "CACHAÇA SPIRAL - 1000ML": "CACHAÇA SPIRAL - 1000ML",
  "CAMPARI - 998 ML": "CAMPARI - 998 ML",
  "COPO BAIXO XTRA": "COPO BAIXO XTRA",
  "COPO CANECA COBRE": "COPO CANECA COBRE",
  "COPO LONGO ELYSIA": "COPO LONGO ELYSIA",
  "COPO LONGO LISO NOVO": "COPO LONGO LISO NOVO",
  "COPO LONGO LISO ANTIGO": "COPO LONGO LISO VELHO",
  "COPO LONGO XTRA": "COPO LONGO XTRA",
  "EMULSIFICANTE - 200ml": "EMULSIFICANTE - 200ml",
  "ESPUMA DE GENGIBRE - 1000ML": "ESPUMA DE GENGIBRE - 1000ML",
  "ESPUMA DE LIMAO SICILIANO - 1000ML": "ESPUMA DE LIMAO SICILIANO - 1000ML",
  "ESPUMANTE BRUT - 750ML": "ESPUMANTE BRUT - 750ML",
  "FIREBALL - 750ML": "FIREBALL - 750ML",
  "GIN BEEFEATER - 750ML": "GIN BEEFEATER - 750ML",
  "GIN TANQUERAY - 750ML": "GIN TANQUERAY - 750ML",
  "LICOR 43 - 700ML": "LICOR 43 - 700ML",
  "MANZA - 330ML": "MANZA - 330ML",
  "MARACUJA": "MARACUJA",
  "MEL": "MEL",
  "RUM HAVANA CLUB ANEJO - 700ML": "RUM HAVANA CLUB ANEJO - 700ML",
  "SODA GINGER ALE - 1000ML": "SODA GINGER ALE - 1000ML",
  "SODA GRAPEFRUIT - 1000ML": "SODA GRAPEFRUIT - 1000ML",
  "SUCO DE LARANJA": "SUCO DE LARANJA",
  "SUCO DE LIMAO": "SUCO DE LIMAO",
  "TAÇA COUPE AMÉRICA": "TAÇA COUPE AMÉRICA",
  "TAÇA COUPE TIMELESS": "TAÇA COUPE TIMELESS",
  "TAÇA XTRA": "TAÇA XTRA",
  "TEQUILA JOSE CUERVO ESPECIAL OURO- 750ML": "TEQUILA JOSE CUERVO ESPECIAL OURO - 750ML",
  "VERMUTE CARPANO- 950ML": "VERMUTE CARPANO ROSSO - 950ML",
  "Vermute cinzano": "VERMUTE ROSSO CINZANO - 1000ML",
  "VODKA ABSOLUT - 1000ML": "VODKA ABSOLUT - 1000ML",
  "WHISKEY JAMESON - 750ML": "WHISKEY JAMESON - 750ML",
  "XAROPE 1883 CRAMBERRY - 1000ML": "XAROPE 1883 CRAMBERRY - 1000ML",
  "XAROPE 1883 GENGIBRE - 1000ML": "XAROPE 1883 GENGIBRE - 1000ML",
  "XAROPE 1883 LICHIA - 1000ML": "XAROPE 1883 LICHIA - 1000ML",
  /* "LIMAO SICILIANO" removido — é o hortifruti, não o xarope (ver LISTA2) */
  "XAROPE 1883 MARACUJÁ VERMELHO- 1000ML": "XAROPE 1883 MARACUJÁ VERMELHO - 1000ML",
  "XAROPE 1883 TANGERINE - 1000ML": "XAROPE 1883 TANGERINE - 1000ML",
  "XAROPE DE AÇUCAR": "XAROPE DE AÇUCAR",
};
/* lista3 vence em caso de apelido repetido entre as duas — é a que já reflete
   os nomes atuais do sistema */
const MAPA_PADRONIZACAO_NOMES = { ...LISTA2_PARA_PADRAO, ...LISTA3_PARA_PADRAO };

let _padronizacaoPendente      = []; /* [{id, nomeKey, nomeAtual, nomeNovo}] — Cadastro */
let _padronizacaoPendenteFesta = []; /* [{festaId, festaNome, itemIdx, nomeAtual, nomeNovo, oldKey, newKey}] — itens de festas ativas */
let _padronizacaoPendenteNovos = []; /* [{nomeNovo}] — produtos a cadastrar do zero */
let _padronizacaoFestasSnapshot = []; /* festas ativas no momento do preview, reusadas na confirmação p/ os itemIdx baterem */

/* Chave de comparação da Padronização de Nomes — igual/maiúsculas/espaços
   nas pontas não distingue (como o comentário da função já dizia), mas até
   09-16 acento distinguia: "Água com Gás" (como o item costuma vir digitado
   na festa) não batia com o apelido "AGUA COM GAS" (sem acento) da lista,
   então a ferramenta nunca oferecia essa troca — Cadastro ficava padronizado
   e a festa continuava divergente sem ela nunca aparecer pra corrigir. */
function _chaveComparacaoNomePadrao(s) {
  return (s || '').trim().toUpperCase().normalize('NFD').replace(/[̀-ͯ]/g, '');
}

async function abrirModalPadronizarNomes() {
  const configs = Object.values(itemConfigsCache);
  const porNomeAtualCfg = {};
  configs.forEach(c => { porNomeAtualCfg[_chaveComparacaoNomePadrao(c.nome)] = c; });

  const festasTodas = await buscarTodasFestas();
  _padronizacaoFestasSnapshot = festasTodas.filter(festaAtiva);

  const porNomeAtualFesta = {};
  _padronizacaoFestasSnapshot.forEach(f => (f.itens || []).forEach((it, idx) => {
    const chave = _chaveComparacaoNomePadrao(it.nome);
    if (!chave) return;
    if (!porNomeAtualFesta[chave]) porNomeAtualFesta[chave] = [];
    porNomeAtualFesta[chave].push({ festaId: f.id, festaNome: f.nome, itemIdx: idx, nomeAtual: it.nome });
  }));

  /* Agrupa todos os apelidos (das duas listas) por nome canônico — o próprio
     nome canônico também conta como "apelido de si mesmo" */
  const porCanonico = {};
  Object.entries(MAPA_PADRONIZACAO_NOMES).forEach(([alias, canonicoRaw]) => {
    const canonico = canonicoRaw.trim();
    if (!porCanonico[canonico]) porCanonico[canonico] = new Set();
    porCanonico[canonico].add(alias.trim());
    porCanonico[canonico].add(canonico);
  });

  _padronizacaoPendente      = [];
  _padronizacaoPendenteFesta = [];
  _padronizacaoPendenteNovos = [];

  Object.entries(porCanonico).forEach(([canonico, aliasesSet]) => {
    let achouEmAlgumLugar = false;
    aliasesSet.forEach(alias => {
      const chave = _chaveComparacaoNomePadrao(alias);

      const cfg = porNomeAtualCfg[chave];
      if (cfg) {
        achouEmAlgumLugar = true;
        if ((cfg.nome || '').trim() !== canonico) {
          _padronizacaoPendente.push({ id: cfg.id, nomeKey: cfg.nomeKey, nomeAtual: cfg.nome, nomeNovo: canonico });
        }
      }

      const ocorrenciasFesta = porNomeAtualFesta[chave];
      if (ocorrenciasFesta) {
        achouEmAlgumLugar = true;
        ocorrenciasFesta.forEach(oc => {
          if (oc.nomeAtual.trim() === canonico) return;
          _padronizacaoPendenteFesta.push({
            ...oc,
            nomeNovo: canonico,
            oldKey: nomeBaseKey(normalizarNomeItem(oc.nomeAtual)),
            newKey: nomeBaseKey(normalizarNomeItem(canonico)),
          });
        });
      }
    });
    if (!achouEmAlgumLugar) _padronizacaoPendenteNovos.push({ nomeNovo: canonico });
  });

  /* Aviso preventivo: se dois itens diferentes do Cadastro forem terminar
     com o mesmo nome (ex.: dois apelidos da lista, cada um já usado por um
     item separado, apontando pro mesmo nome padrão), isso cria um
     duplicado visual — nomeKey continua diferente, então não é bug, mas
     ela precisa saber antes de aplicar (depois dá pra corrigir em
     "Resolver duplicados"). */
  const nomeNovoPorId = {};
  _padronizacaoPendente.forEach(p => { nomeNovoPorId[p.id] = p.nomeNovo; });
  const resultanteContagem = {};
  configs.forEach(c => {
    const nomeResultante = (nomeNovoPorId[c.id] || c.nome || '').trim().toUpperCase();
    if (!nomeResultante) return;
    resultanteContagem[nomeResultante] = (resultanteContagem[nomeResultante] || 0) + 1;
  });
  const avisosColisao = Object.entries(resultanteContagem).filter(([, qtd]) => qtd > 1).map(([nome]) => nome);

  const listaEl    = document.getElementById('padronizar-nomes-lista');
  const btnAplicar = document.getElementById('btn-aplicar-padronizacao');
  const total = _padronizacaoPendente.length + _padronizacaoPendenteFesta.length + _padronizacaoPendenteNovos.length;

  const htmlAviso = avisosColisao.length ? `
    <div style="background:#FEF2F2;border:1px solid #FECACA;border-radius:6px;padding:10px 14px;margin-bottom:12px;font-size:12px;color:#991B1B">
      <strong>Isso vai deixar ${avisosColisao.length} nome(s) duplicado(s) no Cadastro:</strong>
      ${avisosColisao.map(_escHtml).join(', ')}. São itens diferentes (vínculo com estoque/festa diferente) que vão ficar com o mesmo nome exibido — depois de aplicar, use "Resolver duplicados" pra escolher qual manter.
    </div>` : '';

  if (!total) {
    listaEl.innerHTML = htmlAviso + '<p style="font-size:13px;color:#6B7280;padding:12px 0">Nenhuma mudança pendente — tudo já está com o nome padrão.</p>';
    if (btnAplicar) btnAplicar.classList.add('hidden');
  } else {
    /* Cada linha tem um checkbox marcado (data-marca="<prefixo>-<indice>").
       Só as marcadas são aplicadas em confirmarPadronizarNomes() — assim ela
       pode desmarcar uma troca errada (ex.: "PEPINO" que é o hortifruti, não
       o xarope) sem abrir mão do resto da lista. */
    const linhaTroca = (p, marca) => `
      <label style="display:flex;justify-content:space-between;align-items:baseline;gap:10px;padding:6px 0;border-bottom:1px solid #F3F4F6;font-size:13px;cursor:pointer">
        <span style="display:flex;align-items:baseline;gap:8px;min-width:0">
          <input type="checkbox" class="padr-chk" data-marca="${marca}" checked style="flex:none">
          <span style="color:#9CA3AF;text-decoration:line-through">${_escHtml(p.nomeAtual)}</span>
        </span>
        <span style="color:#111827;font-weight:600;text-align:right">&#8594; ${_escHtml(p.nomeNovo)}${p.festaNome ? `<br><span style="font-weight:400;color:#9CA3AF;font-size:11px">${_escHtml(p.festaNome)}</span>` : ''}</span>
      </label>`;
    const linhaNovo = (p, marca) => `
      <label style="display:flex;align-items:baseline;gap:8px;padding:6px 0;border-bottom:1px solid #F3F4F6;font-size:13px;color:#111827;font-weight:600;cursor:pointer">
        <input type="checkbox" class="padr-chk" data-marca="${marca}" checked style="flex:none">
        <span>+ ${_escHtml(p.nomeNovo)}</span>
      </label>`;
    const secao = (titulo, itens, render, prefixo) => !itens.length ? '' : `
      <div style="margin-bottom:14px">
        <div style="font-size:12px;font-weight:700;color:#374151;margin-bottom:6px">${_escHtml(titulo)} (${itens.length}):</div>
        ${itens.map((it, i) => render(it, `${prefixo}-${i}`)).join('')}
      </div>`;

    listaEl.innerHTML = htmlAviso +
      '<p style="font-size:12px;color:#6B7280;margin:0 0 6px">Desmarque as linhas que <strong>não</strong> devem ser alteradas — só as marcadas serão aplicadas.</p>' +
      '<div style="margin:0 0 10px;font-size:12px"><a href="#" onclick="_padronizarMarcarTodos(true);return false" style="color:#2563EB">Marcar todos</a> · <a href="#" onclick="_padronizarMarcarTodos(false);return false" style="color:#2563EB">Desmarcar todos</a></div>' +
      secao('Cadastro de Itens', _padronizacaoPendente, linhaTroca, 'cad') +
      secao('Controle de Estoque (festas ativas)', _padronizacaoPendenteFesta, linhaTroca, 'festa') +
      secao('Novos produtos a cadastrar (sem categoria)', _padronizacaoPendenteNovos, linhaNovo, 'novo');
    if (btnAplicar) btnAplicar.classList.remove('hidden');
  }

  document.getElementById('modal-padronizar-nomes').classList.remove('hidden');
}

function fecharModalPadronizarNomes() {
  document.getElementById('modal-padronizar-nomes').classList.add('hidden');
}

function _padronizarMarcarTodos(marcar) {
  document.querySelectorAll('#padronizar-nomes-lista .padr-chk').forEach(chk => { chk.checked = marcar; });
}

async function confirmarPadronizarNomes() {
  /* Só aplica as linhas que continuam marcadas no preview */
  const marcados = new Set(
    [...document.querySelectorAll('#padronizar-nomes-lista .padr-chk')]
      .filter(chk => chk.checked)
      .map(chk => chk.dataset.marca)
  );
  const pendenteCad   = _padronizacaoPendente.filter((_, i) => marcados.has(`cad-${i}`));
  const pendenteFesta = _padronizacaoPendenteFesta.filter((_, i) => marcados.has(`festa-${i}`));
  const pendenteNovos = _padronizacaoPendenteNovos.filter((_, i) => marcados.has(`novo-${i}`));

  const total = pendenteCad.length + pendenteFesta.length + pendenteNovos.length;
  if (!total) return toast('Marque ao menos uma linha para aplicar.', 'aviso');
  const btnAplicar = document.getElementById('btn-aplicar-padronizacao');
  if (btnAplicar) { btnAplicar.disabled = true; btnAplicar.textContent = 'Aplicando...'; }
  try {
    const [estoqueAtual, comprasAtuais] = await Promise.all([buscarEstoque(), listarCompras()]);
    const conflitosEstoque = [];

    /* 1) Cadastro — só troca o nome de exibição, nomeKey preservado */
    for (const p of pendenteCad) {
      await salvarItemConfigDB({ id: p.id, nome: p.nomeNovo });
      if (estoqueAtual[p.nomeKey]) {
        await salvarItemEstoque(p.nomeKey, { nome: p.nomeNovo });
      }
    }

    /* 2) Produtos novos — cadastro do zero, sem categoria (revisão manual depois) */
    for (const p of pendenteNovos) {
      await salvarItemConfigDB({
        nome: p.nomeNovo,
        nomeKey: normalizarNomeItem(p.nomeNovo),
        grupo: '',
        ordemSeparacao: 999,
        prioridade: '',
        eProducao: false,
        exibirSeparacao: true,
        exigeFoto: false,
        conferirCoord: true,
        setor: '',
        prateleira: '',
        refrigerado: false,
        diasAntesEvento: 1,
        estoqueMinimo: null,
        qtdSugerida: null,
      });
    }

    /* 3) Itens dentro das festas ativas — reescreve o array itens de cada festa afetada */
    const mudancasPorFesta = {};
    pendenteFesta.forEach(p => {
      if (!mudancasPorFesta[p.festaId]) mudancasPorFesta[p.festaId] = [];
      mudancasPorFesta[p.festaId].push(p);
    });
    for (const [festaId, mudancas] of Object.entries(mudancasPorFesta)) {
      const festa = _padronizacaoFestasSnapshot.find(f => f.id === festaId);
      if (!festa) continue;
      const itens = (festa.itens || []).map(it => ({ ...it }));
      mudancas.forEach(m => {
        if (itens[m.itemIdx] && (itens[m.itemIdx].nome || '').trim() === m.nomeAtual.trim()) {
          itens[m.itemIdx].nome = m.nomeNovo;
        }
      });
      await editarQtdFesta(festaId, itens);
    }

    /* 4) Migra a chave de estoque + compras pendentes/em andamento da chave antiga
       pra chave nova (uma vez por par oldKey→newKey, mesmo que várias festas usem o mesmo item) */
    const paresJaMigrados = new Set();
    for (const m of pendenteFesta) {
      if (m.oldKey === m.newKey) continue;
      const par = `${m.oldKey}→${m.newKey}`;
      if (paresJaMigrados.has(par)) continue;
      paresJaMigrados.add(par);

      const docAntigo = estoqueAtual[m.oldKey];
      const docNovo   = estoqueAtual[m.newKey];
      if (docAntigo && docNovo) {
        conflitosEstoque.push(m.nomeNovo); /* já existe estoque nas duas chaves — não mescla sozinho */
      } else if (docAntigo && !docNovo) {
        await renomearChaveEstoque(docAntigo.id, m.newKey, m.nomeNovo);
      }

      const comprasParaMigrar = comprasAtuais.filter(c => c.nomeKey === m.oldKey && (c.status === 'pendente' || c.status === 'pedido'));
      for (const c of comprasParaMigrar) {
        await atualizarCompraDB(c.id, { nomeKey: m.newKey, nome: m.nomeNovo });
      }
    }

    toast(`${total} mudança(s) aplicada(s)!${conflitosEstoque.length ? ` ${conflitosEstoque.length} item(ns) com estoque nas duas chaves — revise manualmente: ${conflitosEstoque.join(', ')}` : ''}`, 'sucesso');
    if (conflitosEstoque.length) console.warn('Padronizar nomes — conflitos de estoque (revisar manualmente):', conflitosEstoque);

    _padronizacaoPendente      = [];
    _padronizacaoPendenteFesta = [];
    _padronizacaoPendenteNovos = [];
    _padronizacaoFestasSnapshot = [];
    fecharModalPadronizarNomes();

    const [cfgsFrescos, festasFrescas, comprasFrescas] = await Promise.all([
      listarItemConfigs(), buscarTodasFestas(), listarCompras(),
    ]);
    itemConfigsCache = {};
    cfgsFrescos.forEach(c => { itemConfigsCache[c.nomeKey] = c; });
    todasFestasCache = festasFrescas;
    comprasCache      = comprasFrescas;
    renderizarCadastroItens();
  } catch (e) {
    console.error(e);
    toast('Erro ao aplicar padronização. Tente novamente.', 'erro');
  } finally {
    if (btnAplicar) { btnAplicar.disabled = false; btnAplicar.textContent = 'Aplicar'; }
  }
}

/* ════════════════════════════════════════
   RESOLVER DUPLICADOS — itens do Cadastro que são o MESMO produto cadastrado
   mais de uma vez. Pega três casos:
     • nome de exibição idêntico, nomeKey diferente (sobra de "Padronizar nomes");
     • mesmas palavras em ordem trocada
       ("... (MORANGO E TANGERINA)" x "... (TANGERINA E MORANGO)");
     • erro de digitação de 1 letra ("MIX PINICILLIN" x "MIX PENICILLIN").
   Mostra qual entrada está de fato vinculada a uma festa ativa / tem estoque
   (a "certa" pra manter). Ao aplicar: copia pro vencedor qualquer config que
   só o duplicado tinha (Produção, categoria, prioridade), renomeia o item nas
   festas ativas que usavam o nome antigo, migra estoque e compras pendentes, e
   remove os extras. Grupos de "nome parecido" começam em "não mexer" — só age
   se ela escolher explicitamente qual manter.
════════════════════════════════════════ */
let _duplicadosPendente = []; /* [{tipo, titulo, itens:[{id,nome,nomeKey,eProducao,grupo,prioridade,temEstoque,qtdEstoque,usadoEmFesta}]}] */

/* true se a e b diferem por no máximo 1 inserção/remoção/troca de caractere */
function _distNivel1(a, b) {
  if (a === b) return true;
  const la = a.length, lb = b.length;
  if (Math.abs(la - lb) > 1) return false;
  let i = 0, j = 0, difs = 0;
  while (i < la && j < lb) {
    if (a[i] === b[j]) { i++; j++; continue; }
    if (++difs > 1) return false;
    if (la > lb) i++;
    else if (lb > la) j++;
    else { i++; j++; }
  }
  if (i < la || j < lb) difs++;
  return difs <= 1;
}

const _assinaturaPalavras = nomeKey => (nomeKey || '').split('_').filter(Boolean).sort().join(' ');

async function abrirModalResolverDuplicados() {
  const configs = Object.values(itemConfigsCache);

  /* União (find/union) de configs que são "o mesmo produto" por qualquer critério */
  const pai = {};
  configs.forEach(c => { pai[c.id] = c.id; });
  const raiz = x => { while (pai[x] !== x) x = pai[x] = pai[pai[x]]; return x; };
  const unir = (a, b) => { const ra = raiz(a), rb = raiz(b); if (ra !== rb) pai[ra] = rb; };

  /* 1) nome de exibição idêntico */
  const porNome = {};
  configs.forEach(c => {
    const k = (c.nome || '').trim().toUpperCase();
    if (k) (porNome[k] = porNome[k] || []).push(c);
  });
  Object.values(porNome).forEach(arr => arr.slice(1).forEach(c => unir(c.id, arr[0].id)));

  /* 2) mesmas palavras, ordem trocada */
  const porPalavras = {};
  configs.forEach(c => {
    const k = _assinaturaPalavras(c.nomeKey);
    if (k) (porPalavras[k] = porPalavras[k] || []).push(c);
  });
  Object.values(porPalavras).forEach(arr => arr.slice(1).forEach(c => unir(c.id, arr[0].id)));

  /* 3) erro de digitação de 1 letra (nomeKey longo, pra não colidir à toa) */
  for (let i = 0; i < configs.length; i++) {
    for (let j = i + 1; j < configs.length; j++) {
      const a = configs[i].nomeKey || '', b = configs[j].nomeKey || '';
      if (a.length < 8 || b.length < 8) continue;
      if (raiz(configs[i].id) === raiz(configs[j].id)) continue;
      if (_distNivel1(a, b)) unir(configs[i].id, configs[j].id);
    }
  }

  /* Grupos: >= 2 itens e >= 2 nomeKeys distintos */
  const porRaiz = {};
  configs.forEach(c => { (porRaiz[raiz(c.id)] = porRaiz[raiz(c.id)] || []).push(c); });
  const gruposBrutos = Object.values(porRaiz)
    .filter(arr => arr.length > 1 && new Set(arr.map(c => c.nomeKey)).size > 1);

  const listaEl    = document.getElementById('resolver-duplicados-lista');
  const btnAplicar = document.getElementById('btn-aplicar-resolver-duplicados');

  if (!gruposBrutos.length) {
    _duplicadosPendente = [];
    listaEl.innerHTML = '<p style="font-size:13px;color:#6B7280;padding:12px 0">Nenhum duplicado encontrado no Cadastro.</p>';
    if (btnAplicar) btnAplicar.classList.add('hidden');
    document.getElementById('modal-resolver-duplicados').classList.remove('hidden');
    return;
  }

  const [festasTodas, estoqueAtual] = await Promise.all([buscarTodasFestas(), buscarEstoque()]);
  const chavesUsadasEmFestas = new Set();
  festasTodas.filter(festaAtiva).forEach(f => (f.itens || []).forEach(it => {
    const k = normalizarNomeItem(it.nome);
    chavesUsadasEmFestas.add(k);
    chavesUsadasEmFestas.add(nomeBaseKey(k));
  }));

  _duplicadosPendente = gruposBrutos.map(arr => {
    const nomesDistintos = new Set(arr.map(c => (c.nome || '').trim().toUpperCase()));
    const tipo = nomesDistintos.size === 1 ? 'exato' : 'similar';
    return {
      tipo,
      titulo: tipo === 'exato' ? (arr[0].nome || '') : 'Nomes parecidos',
      itens: arr.map(c => ({
        id: c.id,
        nome: c.nome || '',
        nomeKey: c.nomeKey,
        eProducao: c.eProducao === true,
        grupo: c.grupo || '',
        prioridade: c.prioridade || '',
        temEstoque: !!estoqueAtual[c.nomeKey],
        qtdEstoque: estoqueAtual[c.nomeKey]?.qtd,
        usadoEmFesta: chavesUsadasEmFestas.has(c.nomeKey),
      })),
    };
  });

  listaEl.innerHTML = _duplicadosPendente.map((grupo, gi) => {
    /* Sugestão de qual manter: vinculado a festa ativa, depois com estoque, senão o primeiro */
    let sugeridoIdx = grupo.itens.findIndex(it => it.usadoEmFesta);
    if (sugeridoIdx === -1) sugeridoIdx = grupo.itens.findIndex(it => it.temEstoque);
    if (sugeridoIdx === -1) sugeridoIdx = 0;
    const ignorarPadrao = grupo.tipo === 'similar'; /* nome parecido não age sozinho */

    return `
      <div style="border:1px solid #E5E7EB;border-radius:8px;padding:10px 12px;margin-bottom:10px">
        <div style="font-weight:700;font-size:14px;margin-bottom:2px">${_escHtml(grupo.titulo)}</div>
        ${grupo.tipo === 'similar' ? '<div style="font-size:11px;color:#B45309;margin-bottom:6px">Confira se são o mesmo produto antes de aplicar.</div>' : ''}
        ${grupo.itens.map((it, ii) => `
          <label style="display:flex;align-items:flex-start;gap:8px;padding:5px 0;font-size:13px;cursor:pointer">
            <input type="radio" name="dup-group-${gi}" value="${ii}" ${!ignorarPadrao && ii === sugeridoIdx ? 'checked' : ''} style="margin-top:3px">
            <span>
              <span style="color:#111827;font-weight:600">${_escHtml(it.nome)}</span>${it.eProducao ? ' <span style="background:#DCFCE7;color:#15803d;font-size:10px;padding:1px 5px;border-radius:4px;font-weight:700">Produção</span>' : ''}<br>
              <span style="color:#6B7280;font-size:11px">nomeKey: <code>${_escHtml(it.nomeKey)}</code></span><br>
              ${it.usadoEmFesta ? '<span style="background:#DCFCE7;color:#15803d;font-size:10px;padding:2px 6px;border-radius:4px;font-weight:700;margin-right:4px">VINCULADO A FESTA ATIVA</span>' : ''}
              ${it.temEstoque ? `<span style="background:#DBEAFE;color:#1D4ED8;font-size:10px;padding:2px 6px;border-radius:4px;font-weight:700">ESTOQUE: ${it.qtdEstoque ?? 0}</span>` : '<span style="color:#9CA3AF;font-size:11px">sem estoque registrado</span>'}
            </span>
          </label>
        `).join('')}
        <label style="display:flex;align-items:center;gap:8px;padding:5px 0 0;font-size:12px;color:#6B7280;cursor:pointer;border-top:1px solid #F3F4F6;margin-top:4px">
          <input type="radio" name="dup-group-${gi}" value="-1" ${ignorarPadrao ? 'checked' : ''}>
          Não são o mesmo produto — não mexer
        </label>
      </div>`;
  }).join('');

  if (btnAplicar) btnAplicar.classList.remove('hidden');
  document.getElementById('modal-resolver-duplicados').classList.remove('hidden');
}

function fecharModalResolverDuplicados() {
  document.getElementById('modal-resolver-duplicados').classList.add('hidden');
}

async function confirmarResolverDuplicados() {
  if (!_duplicadosPendente.length) return;
  const btnAplicar = document.getElementById('btn-aplicar-resolver-duplicados');
  if (btnAplicar) { btnAplicar.disabled = true; btnAplicar.textContent = 'Aplicando...'; }
  try {
    const [estoqueAtual, comprasAtuais, festasTodas] = await Promise.all([
      buscarEstoque(), listarCompras(), buscarTodasFestas(),
    ]);
    const festasAtivasSnap = festasTodas.filter(festaAtiva);
    const conflitosEstoque = [];
    const renomeiosFesta = {}; /* festaId -> array itens já modificado */
    let totalRemovidos = 0;

    for (let gi = 0; gi < _duplicadosPendente.length; gi++) {
      const grupo = _duplicadosPendente[gi];
      const radioMarcado = document.querySelector(`input[name="dup-group-${gi}"]:checked`);
      if (!radioMarcado) continue;
      const winnerIdx = parseInt(radioMarcado.value);
      if (isNaN(winnerIdx) || winnerIdx < 0) continue; /* "não mexer" */
      const winner = grupo.itens[winnerIdx];
      const losers = grupo.itens.filter((_, i) => i !== winnerIdx);

      /* Completa no vencedor o que só o duplicado tinha configurado (nunca sobrescreve) */
      const patchWinner = {};
      losers.forEach(l => {
        if (l.eProducao && !winner.eProducao && patchWinner.eProducao === undefined) patchWinner.eProducao = true;
        if (l.grupo && !winner.grupo && !patchWinner.grupo) patchWinner.grupo = l.grupo;
        if (l.prioridade && !winner.prioridade && !patchWinner.prioridade) patchWinner.prioridade = l.prioridade;
      });
      if (Object.keys(patchWinner).length) await salvarItemConfigDB({ id: winner.id, ...patchWinner });

      for (const loser of losers) {
        if (loser.nomeKey !== winner.nomeKey) {
          /* Renomeia o item nas festas ativas que usam o nome/chave do duplicado */
          festasAtivasSnap.forEach(f => {
            const itens = renomeiosFesta[f.id] || (f.itens || []).map(it => ({ ...it }));
            let mexeu = false;
            itens.forEach(it => {
              const k = normalizarNomeItem(it.nome);
              if (k === loser.nomeKey || nomeBaseKey(k) === loser.nomeKey) { it.nome = winner.nome; mexeu = true; }
            });
            if (mexeu) renomeiosFesta[f.id] = itens;
          });
        }

        /* Migra o estoque do perdedor pro vencedor, se o vencedor ainda não tiver doc */
        const docPerdedor = estoqueAtual[loser.nomeKey];
        const docVencedor = estoqueAtual[winner.nomeKey];
        if (docPerdedor && docVencedor) {
          conflitosEstoque.push(`${winner.nome} (${loser.nomeKey})`);
        } else if (docPerdedor && !docVencedor) {
          await renomearChaveEstoque(docPerdedor.id, winner.nomeKey, winner.nome);
          estoqueAtual[winner.nomeKey] = { ...docPerdedor, nomeKey: winner.nomeKey };
        }

        /* Migra compras pendentes/em andamento do perdedor pro vencedor */
        const comprasParaMigrar = comprasAtuais.filter(c => c.nomeKey === loser.nomeKey && (c.status === 'pendente' || c.status === 'pedido'));
        for (const c of comprasParaMigrar) {
          await atualizarCompraDB(c.id, { nomeKey: winner.nomeKey, nome: winner.nome });
        }

        await deletarItemConfigDB(loser.id);
        totalRemovidos++;
      }
    }

    for (const [festaId, itens] of Object.entries(renomeiosFesta)) {
      await editarQtdFesta(festaId, itens);
    }

    if (!totalRemovidos) {
      toast('Nada aplicado — todos os grupos ficaram em "não mexer".', 'aviso');
    } else {
      toast(`${totalRemovidos} duplicado(s) removido(s).${conflitosEstoque.length ? ` ${conflitosEstoque.length} com estoque nas duas chaves — revise manualmente: ${conflitosEstoque.join(', ')}` : ''}`, 'sucesso');
    }
    if (conflitosEstoque.length) console.warn('Resolver duplicados — conflitos de estoque (revisar manualmente):', conflitosEstoque);

    _duplicadosPendente = [];
    fecharModalResolverDuplicados();

    const [cfgsFrescos, festasFrescas] = await Promise.all([listarItemConfigs(), buscarTodasFestas()]);
    itemConfigsCache = {};
    cfgsFrescos.forEach(c => { itemConfigsCache[c.nomeKey] = c; });
    todasFestasCache = festasFrescas;
    renderizarCadastroItens();
  } catch (e) {
    console.error(e);
    toast('Erro ao resolver duplicados. Tente novamente.', 'erro');
  } finally {
    if (btnAplicar) { btnAplicar.disabled = false; btnAplicar.textContent = 'Aplicar'; }
  }
}

/* ══════════════════════════════════════════════════
   CORRIGIR UNIDADES — itens em festas ativas cuja unidade (ex: "un")
   diverge da "Unidade de Medida" cadastrada no item (ex: "cx"). Troca só
   o rótulo — a quantidade digitada nunca é alterada (confirmado com a
   Juliana: o número já reflete o que ela quis dizer, só o rótulo estava
   errado). Mesmo padrão de preview + confirmar do Padronizar Nomes.
════════════════════════════════════════ */
let _corrigirUnidadesPendente  = []; /* [{nomeKey, nome, unidadeCerta, ocorrencias:[{festaId,itemIdx,unidadeAtual,qtd}]}] */
let _corrigirUnidadesFestasSnapshot = []; /* festas no momento do preview, reusadas na confirmação p/ os itemIdx baterem */

async function abrirModalCorrigirUnidades() {
  const festas = todasFestasCache.length ? todasFestasCache : await buscarTodasFestas();
  _corrigirUnidadesFestasSnapshot = festas.filter(festaAtiva);

  const porItem = {};
  _corrigirUnidadesFestasSnapshot.forEach(f => {
    (f.itens || []).forEach((item, itemIdx) => {
      const key = normalizarNomeItem(item.nome);
      const cfg = itemConfigsCache[key] || itemConfigsCache[nomeBaseKey(key)];
      if (!cfg || !cfg.unidade) return;
      const unAtual = item.unidade || 'un';
      if (unAtual === cfg.unidade) return; /* já bate, nada a fazer */
      if (!porItem[cfg.nomeKey]) {
        porItem[cfg.nomeKey] = { nomeKey: cfg.nomeKey, nome: cfg.nome, unidadeCerta: cfg.unidade, ocorrencias: [] };
      }
      porItem[cfg.nomeKey].ocorrencias.push({
        festaId: f.id, festaNome: f.nome, itemIdx, unidadeAtual: unAtual, qtd: item.qtdNecessaria,
      });
    });
  });

  _corrigirUnidadesPendente = Object.values(porItem);

  const listaEl    = document.getElementById('corrigir-unidades-lista');
  const btnAplicar = document.getElementById('btn-aplicar-corrigir-unidades');

  if (!_corrigirUnidadesPendente.length) {
    listaEl.innerHTML = '<p style="font-size:13px;color:#6B7280;padding:12px 0">Nenhuma divergência de unidade encontrada nas festas ativas.</p>';
    if (btnAplicar) btnAplicar.classList.add('hidden');
    document.getElementById('modal-corrigir-unidades').classList.remove('hidden');
    return;
  }
  if (btnAplicar) btnAplicar.classList.remove('hidden');

  listaEl.innerHTML = _corrigirUnidadesPendente.map(it => `
    <div style="padding:10px 0;border-bottom:1px solid #F3F4F6">
      <div style="font-weight:700;font-size:13px">${_escHtml(it.nome)}</div>
      <div style="font-size:12px;color:#6B7280;margin-top:2px">
        ${it.ocorrencias.length} item(ns) em festa(s) ativa(s)
        <ul style="margin:4px 0 0 16px">
          ${it.ocorrencias.map(o => `<li>${_escHtml(o.festaNome)}: ${o.qtd} <s>${_escHtml(o.unidadeAtual)}</s> → <strong>${_escHtml(it.unidadeCerta)}</strong></li>`).join('')}
        </ul>
      </div>
    </div>
  `).join('');

  document.getElementById('modal-corrigir-unidades').classList.remove('hidden');
}

function fecharModalCorrigirUnidades() {
  document.getElementById('modal-corrigir-unidades').classList.add('hidden');
}

async function confirmarCorrigirUnidades() {
  if (!_corrigirUnidadesPendente.length) return;
  const btnAplicar = document.getElementById('btn-aplicar-corrigir-unidades');
  if (btnAplicar) { btnAplicar.disabled = true; btnAplicar.textContent = 'Aplicando...'; }

  try {
    /* Agrupar por festa pra fazer 1 gravação por festa, não 1 por item */
    const porFesta = {};
    _corrigirUnidadesPendente.forEach(it => {
      it.ocorrencias.forEach(o => {
        if (!porFesta[o.festaId]) porFesta[o.festaId] = [];
        porFesta[o.festaId].push({ itemIdx: o.itemIdx, unidadeCerta: it.unidadeCerta });
      });
    });

    let totalItens = 0;
    for (const [festaId, correcoes] of Object.entries(porFesta)) {
      const festa = _corrigirUnidadesFestasSnapshot.find(f => f.id === festaId);
      if (!festa) continue;
      const itens = (festa.itens || []).map((item, idx) => {
        const c = correcoes.find(c => c.itemIdx === idx);
        if (!c) return item;
        totalItens++;
        return { ...item, unidade: c.unidadeCerta };
      });
      await atualizarFesta(festaId, { itens });
    }

    toast(`${totalItens} item(ns) corrigido(s) em ${Object.keys(porFesta).length} festa(s).`, 'sucesso');
    _corrigirUnidadesPendente = [];
    _corrigirUnidadesFestasSnapshot = [];
    fecharModalCorrigirUnidades();
  } catch (e) {
    console.error(e);
    toast('Erro ao corrigir unidades. Tente novamente.', 'erro');
  } finally {
    if (btnAplicar) { btnAplicar.disabled = false; btnAplicar.textContent = 'Aplicar'; }
  }
}

/* ════════════════════════════════════════
   LIMPAR ITENS SEM USO (Cadastro)
   Remove do Cadastro os itens que nenhuma festa usa. Mesmo padrão de
   preview + confirmar dos outros utilitários. Itens criados pelo import de
   PDF (origemAuto) vêm pré-marcados; os configurados à mão vêm
   desmarcados, com aviso.
════════════════════════════════════════ */
let _limparSemUsoCandidatos = []; /* [{id, nome, grupo, pareceAuto}] */

/* Item que nunca foi revisado na tela de cadastro (só existe por causa de
   um import). origemAuto explícito manda; senão, heurística de "tudo no
   padrão". */
function _configPareceAuto(c) {
  if (c.origemAuto === true)  return true;
  if (c.origemAuto === false) return false;
  return (c.ordemSeparacao == null || c.ordemSeparacao === 999)
    && !c.prioridade
    && c.eProducao !== true
    && !c.setor && !c.prateleira
    && c.estoqueMinimo == null
    && c.qtdSugerida == null
    && c.unidadesPorEmbalagem == null
    && c.exigeFoto !== true
    && (!c.unidade || c.unidade === 'un');
}

async function abrirModalLimparItensSemUso() {
  const listaEl    = document.getElementById('limpar-sem-uso-lista');
  const btnAplicar = document.getElementById('btn-aplicar-limpar-sem-uso');
  if (btnAplicar) { btnAplicar.disabled = false; btnAplicar.textContent = 'Remover selecionados'; btnAplicar.classList.remove('hidden'); }
  if (listaEl) listaEl.innerHTML = '<p style="font-size:13px;color:#6B7280;padding:12px 0">Carregando...</p>';
  document.getElementById('modal-limpar-sem-uso').classList.remove('hidden');

  let festas, configs;
  try {
    [festas, configs] = await Promise.all([buscarTodasFestas(), listarItemConfigs()]);
  } catch (e) {
    console.error(e);
    if (listaEl) listaEl.innerHTML = '<p style="font-size:13px;color:var(--vermelho);padding:12px 0">Erro ao carregar. Tente de novo.</p>';
    return;
  }

  const usados = new Set();
  festas.forEach(f => (f.itens || []).forEach(it => {
    const k = normalizarNomeItem(nomeBasDisplay(it.nome || ''));
    usados.add(k); usados.add(nomeBaseKey(k));
  }));

  _limparSemUsoCandidatos = configs
    .filter(c => {
      const ck = c.nomeKey, cb = nomeBaseKey(c.nomeKey || '');
      return !usados.has(ck) && !usados.has(cb);
    })
    .map(c => ({ id: c.id, nome: nomeBasDisplay(c.nome || ''), grupo: c.grupo || '', pareceAuto: _configPareceAuto(c) }))
    .sort((a, b) => a.nome.localeCompare(b.nome, 'pt-BR'));

  if (!_limparSemUsoCandidatos.length) {
    if (listaEl) listaEl.innerHTML = '<p style="font-size:13px;color:#6B7280;padding:12px 0">Nenhum item sem uso. Todos os itens do Cadastro estão em pelo menos uma festa.</p>';
    if (btnAplicar) btnAplicar.classList.add('hidden');
    return;
  }
  if (btnAplicar) btnAplicar.classList.remove('hidden');

  listaEl.innerHTML = _limparSemUsoCandidatos.map(c => `
    <label style="display:flex;gap:8px;align-items:flex-start;padding:8px 0;border-bottom:1px solid #F3F4F6;cursor:pointer">
      <input type="checkbox" class="limpar-su-chk" data-id="${_escHtml(c.id)}" ${c.pareceAuto ? 'checked' : ''} style="margin-top:3px">
      <span>
        <span style="font-weight:600;font-size:13px">${_escHtml(c.nome)}</span>
        ${c.grupo ? `<span style="font-size:12px;color:#6B7280"> — ${_escHtml(c.grupo)}</span>` : ''}
        ${c.pareceAuto
          ? '<span style="font-size:11px;color:#6B7280;display:block">criado no import</span>'
          : '<span style="font-size:11px;color:#B45309;display:block">configurado à mão — confira antes de remover</span>'}
      </span>
    </label>
  `).join('');
}

function fecharModalLimparItensSemUso() {
  document.getElementById('modal-limpar-sem-uso').classList.add('hidden');
}

function _limparSemUsoMarcarTodos(marcar) {
  document.querySelectorAll('#limpar-sem-uso-lista .limpar-su-chk').forEach(chk => { chk.checked = marcar; });
}

async function confirmarLimparItensSemUso() {
  const ids = [...document.querySelectorAll('#limpar-sem-uso-lista .limpar-su-chk')]
    .filter(chk => chk.checked)
    .map(chk => chk.dataset.id);
  if (!ids.length) { toast('Marque ao menos um item.', 'aviso'); return; }
  if (!confirm(`Remover ${ids.length} item${ids.length !== 1 ? 's' : ''} do Cadastro?\n\nNão afeta nenhuma festa (esses itens não estão em nenhuma).`)) return;

  const btnAplicar = document.getElementById('btn-aplicar-limpar-sem-uso');
  if (btnAplicar) { btnAplicar.disabled = true; btnAplicar.textContent = 'Removendo...'; }

  let n = 0;
  for (const id of ids) {
    try {
      await deletarItemConfigDB(id);
      const cacheKey = Object.keys(itemConfigsCache).find(kk => itemConfigsCache[kk]?.id === id);
      if (cacheKey) delete itemConfigsCache[cacheKey];
      n++;
    } catch (e) { console.error('Limpar item sem uso:', e); }
  }

  if (btnAplicar) { btnAplicar.disabled = false; btnAplicar.textContent = 'Remover selecionados'; }
  toast(`${n} item(ns) removido(s) do Cadastro.`, 'sucesso');
  fecharModalLimparItensSemUso();
  if (typeof renderizarCadastroItens === 'function') renderizarCadastroItens();
}

function onClickItemCadastro(id) {
  if (_modoSelecaoCadastro) toggleSelecaoItemCadastro(id);
}

async function abrirFormItemConfig(id, nomePreenchido) {
  _itemConfigEditId = id || null;
  await preencherSugestoesItemConfig();

  const resetForm = (cfg) => {
    document.getElementById('ic-nome').value    = (cfg?.nome ? nomeBasDisplay(cfg.nome) : nomePreenchido) || '';
    _setGrupoItemConfig(cfg?.grupo || '', true);
    document.getElementById('ic-ordem').value   = (cfg?.ordemSeparacao && cfg.ordemSeparacao !== 999) ? cfg.ordemSeparacao : '';
    document.getElementById('ic-unidade').value = cfg?.unidade || 'un';
    document.getElementById('ic-un-embalagem').value = cfg?.unidadesPorEmbalagem != null ? cfg.unidadesPorEmbalagem : '';
    document.getElementById('ic-dias-antes').value = cfg?.diasAntesEvento ?? (cfg?.refrigerado ? 0 : 1);
    document.getElementById('ic-refrigerado').checked    = !!cfg?.refrigerado;
    document.getElementById('ic-producao').checked        = !!cfg?.eProducao;
    document.getElementById('ic-separacao').checked       = cfg?.exibirSeparacao !== false;
    document.getElementById('ic-compras').checked          = cfg?.exibirCompras   !== false;
    document.getElementById('ic-exige-foto').checked      = !!cfg?.exigeFoto;
    document.getElementById('ic-conferir-coord').checked  = cfg?.conferirCoord !== false;
    document.getElementById('ic-setor').value        = cfg?.setor        || '';
    document.getElementById('ic-prateleira').value   = cfg?.prateleira   || '';
    document.getElementById('ic-estoque-min').value  = cfg?.estoqueMinimo != null ? cfg.estoqueMinimo : '';
    document.getElementById('ic-qtd-sugerida').value = cfg?.qtdSugerida  != null ? cfg.qtdSugerida  : '';
    toggleStandByForm();
    document.querySelectorAll('input[name="ic-prioridade"]').forEach(r => {
      r.checked = r.value === (cfg?.prioridade || '');
    });
  };

  if (id) {
    const configs = await listarItemConfigs();
    const cfg = configs.find(c => c.id === id);
    if (!cfg) return toast('Item não encontrado.', 'erro');
    resetForm(cfg);
    historico.push('tela-form-item-config');
    mostrarTela('tela-form-item-config', 'Editar Item');
  } else {
    resetForm(null);
    /* Pré-preencher grupo só se a categoria detectada já estiver cadastrada;
       caso contrário fica em "Sem categoria" (não cria categoria nova). */
    if (nomePreenchido) {
      const keyBusca = normalizarNomeItem(nomePreenchido);
      let sugestao = '';
      todasFestasCache.forEach(f => {
        if (sugestao) return;
        (f.itens || []).forEach(it => {
          if (sugestao) return;
          const k = normalizarNomeItem(it.nome);
          if (k === keyBusca || nomeBaseKey(k) === keyBusca) sugestao = it.categoria || '';
        });
      });
      if (sugestao) _setGrupoItemConfig(sugestao);
    }
    historico.push('tela-form-item-config');
    mostrarTela('tela-form-item-config', nomePreenchido ? `Configurar: ${nomePreenchido}` : 'Novo Item');
  }
}

/* Seleciona a categoria no <select> #ic-grupo.
   - vazio  -> "Sem categoria"
   - categoria já cadastrada -> seleciona
   - categoria desconhecida:
       preservarSeDesconhecida = true  -> mantém como opção temporária (edição
         de item antigo, pra não apagar o dado sem a pessoa perceber)
       preservarSeDesconhecida = false -> cai em "Sem categoria" */
function _setGrupoItemConfig(valor, preservarSeDesconhecida) {
  const sel = document.getElementById('ic-grupo');
  if (!sel) return;
  const v = (valor || '').trim();
  /* limpa qualquer opção temporária de uma abertura anterior */
  sel.querySelectorAll('option[data-temp="1"]').forEach(o => o.remove());
  if (!v) { sel.value = ''; return; }
  const existe = [...sel.options].some(o => o.value === v);
  if (!existe) {
    if (!preservarSeDesconhecida) { sel.value = ''; return; }
    const opt = document.createElement('option');
    opt.value = v;
    opt.textContent = `${v} (categoria não cadastrada)`;
    opt.dataset.temp = '1';
    sel.appendChild(opt);
  }
  sel.value = v;
}

async function preencherSugestoesItemConfig() {
  try {
    const festas = todasFestasCache.length ? todasFestasCache : await buscarTodasFestas();
    const nomesSet  = new Set();

    festas.forEach(f => (f.itens || []).forEach(it => {
      if (it.nome) nomesSet.add(nomeBasDisplay(it.nome));
    }));

    const dlNomes = document.getElementById('ic-nomes-lista');
    if (dlNomes) dlNomes.innerHTML = [...nomesSet].sort().map(n => `<option value="${_escHtml(n)}">`).join('');

    /* Categoria: só permite escolher uma categoria já cadastrada (tela de
       Categorias). Item que não se encaixa em nenhuma fica sem categoria —
       nunca cria categoria nova a partir do cadastro do item. */
    const selGrupo = document.getElementById('ic-grupo');
    if (selGrupo) {
      let cats = categoriasCache;
      if (!cats.length) {
        try { cats = await listarCategorias(); categoriasCache = cats; } catch(e) { cats = []; }
      }
      const opcoes = cats.slice()
        .sort((a, b) => (a.nome || '').localeCompare(b.nome || '', 'pt-BR'))
        .map(c => `<option value="${_escHtml(c.nome)}">${_escHtml(c.nome)}</option>`)
        .join('');
      selGrupo.innerHTML = `<option value="">Sem categoria</option>` + opcoes;
    }
  } catch(e) { console.error(e); }
}

function toggleStandByForm() {
  const refrig  = document.getElementById('ic-refrigerado')?.checked;
  const prod    = document.getElementById('ic-producao')?.checked;
  const section = document.getElementById('ic-standby-config');
  if (section) section.classList.toggle('hidden', !refrig && !prod);
}
/* Refrigerado fica em Stand-by até o dia do evento (0 dias) — Juliana,
   12-03. Ao ligar o Refrig. o campo já vem 0; ela muda se quiser. */
function toggleRefrigeradoForm(checked) {
  if (checked) { const d = document.getElementById('ic-dias-antes'); if (d) d.value = 0; }
  toggleStandByForm();
}

async function salvarItemConfig() {
  const nome = document.getElementById('ic-nome').value.trim();
  if (!nome) return toast('Informe o nome do item.', 'erro');

  const grupo       = document.getElementById('ic-grupo').value.trim();
  const ordemStr    = document.getElementById('ic-ordem').value.trim();
  const diasStr     = document.getElementById('ic-dias-antes').value.trim();
  const refrigerado = document.getElementById('ic-refrigerado').checked;
  const prioEl      = document.querySelector('input[name="ic-prioridade"]:checked');
  const prioridade  = prioEl ? prioEl.value : '';

  const eProducao       = document.getElementById('ic-producao').checked;
  const exibirSeparacao = document.getElementById('ic-separacao').checked;
  const exibirCompras   = document.getElementById('ic-compras').checked;
  const exigeFoto       = document.getElementById('ic-exige-foto').checked;
  const conferirCoord   = document.getElementById('ic-conferir-coord').checked;
  const setor           = document.getElementById('ic-setor').value.trim();
  const prateleira      = document.getElementById('ic-prateleira').value.trim();

  const dados = {
    nome,
    nomeKey:          normalizarNomeItem(nome),
    grupo:            grupo || '',
    unidade:          document.getElementById('ic-unidade').value || 'un',
    ordemSeparacao:   ordemStr ? parseInt(ordemStr) : 999,
    prioridade,
    eProducao,
    exibirSeparacao,
    exibirCompras,
    exigeFoto,
    conferirCoord,
    setor,
    prateleira,
    refrigerado,
    diasAntesEvento: (refrigerado || eProducao) ? (diasStr !== '' && !isNaN(parseInt(diasStr)) ? parseInt(diasStr) : 1) : 1,
    estoqueMinimo: (() => { const v = parseFloat(document.getElementById('ic-estoque-min').value); return isNaN(v) ? null : v; })(),
    qtdSugerida:   (() => { const v = parseFloat(document.getElementById('ic-qtd-sugerida').value); return isNaN(v) ? null : v; })(),
    unidadesPorEmbalagem: (() => { const v = parseFloat(document.getElementById('ic-un-embalagem').value); return isNaN(v) || v <= 0 ? null : v; })(),
    origemAuto:       false,   /* salvou pela tela = item revisado pela CEO, não é mais "auto" */
  };

  if (_itemConfigEditId) dados.id = _itemConfigEditId;

  /* Verificar duplicado: outro item já tem o mesmo nomeKey */
  const todosConfigs = await listarItemConfigs();
  const duplicado = todosConfigs.find(c => c.nomeKey === dados.nomeKey && c.id !== _itemConfigEditId);
  if (duplicado) {
    if (!confirm(`Já existe um produto cadastrado com o nome "${duplicado.nome}".\n\nDeseja substituí-lo?`)) return;
  }

  try {
    const savedId = await salvarItemConfigDB(dados);
    if (savedId) dados.id = savedId;   /* item novo: guarda o id gerado, senão "Editar" some */
    /* Se o nomeKey mudou durante edição, remove a entrada antiga do cache */
    if (_itemConfigEditId) {
      const oldKey = Object.keys(itemConfigsCache).find(k => itemConfigsCache[k].id === _itemConfigEditId);
      if (oldKey && oldKey !== dados.nomeKey) delete itemConfigsCache[oldKey];
    }
    itemConfigsCache[dados.nomeKey] = { ...(itemConfigsCache[dados.nomeKey] || {}), ...dados };
    toast('Item salvo com sucesso.', 'sucesso');
    goBack();
    /* Recarregar lista se voltou para tela de cadastro */
    setTimeout(async () => {
      if (historico[historico.length - 1] === 'tela-cadastro-itens') {
        await renderizarCadastroItens();
      }
    }, 100);
  } catch(e) {
    console.error(e);
    toast('Erro ao salvar item.', 'erro');
  }
}

/* Uma festa só impede a remoção de um item do Cadastro se ainda estiver ativa
   (agendada..galpão) E a data dela ainda não tiver passado. Festas antigas
   presas em algum status (ex.: "Em Conferência" nunca concluída) não devem
   travar a limpeza do Cadastro. */
function festaBloqueiaRemocaoItem(f) {
  if (!festaAtiva(f)) return false;
  const fd = toDate(f.data);
  if (isNaN(fd)) return true;              /* data inválida: mantém o bloqueio por segurança */
  fd.setHours(0, 0, 0, 0);
  const hoje = new Date(); hoje.setHours(0, 0, 0, 0);
  return fd >= hoje;
}

/* Festas futuras ainda não concluídas cujos itens usam este item do Cadastro */
async function _festasUsandoItemCadastro(nomeKey) {
  const festas = await buscarTodasFestas();
  return festas.filter(f => {
    if (!festaBloqueiaRemocaoItem(f)) return false;
    return (f.itens || []).some(it => {
      const cfg = buscarConfigItem(normalizarNomeItem(it.nome));
      return cfg && cfg.nomeKey === nomeKey;
    });
  });
}

async function confirmarDeletarItemConfig(id, nome) {
  const cfg = Object.values(itemConfigsCache).find(c => c.id === id);
  if (cfg) {
    let festasEmUso;
    try {
      festasEmUso = await _festasUsandoItemCadastro(cfg.nomeKey);
    } catch (e) {
      console.error(e);
      toast('Não foi possível verificar o uso do item. Tente novamente.', 'erro');
      return;
    }
    if (festasEmUso.length) {
      alert(`Não é possível remover "${nome}": está em uso em ${festasEmUso.length} festa${festasEmUso.length !== 1 ? 's' : ''} futura${festasEmUso.length !== 1 ? 's' : ''} ainda não concluída${festasEmUso.length !== 1 ? 's' : ''}:\n\n${festasEmUso.map(f => `- ${f.nome} (${STATUS_LABELS[f.status] || f.status})`).join('\n')}`);
      return;
    }
  }
  if (!confirm(`Remover configuração de "${nome}"?\n\nIsso não afeta as festas já cadastradas.`)) return;
  try {
    await deletarItemConfigDB(id);
    const nomeKey = Object.keys(itemConfigsCache).find(k => itemConfigsCache[k].id === id);
    if (nomeKey) delete itemConfigsCache[nomeKey];
    toast('Item removido.', 'sucesso');
    await renderizarCadastroItens();
  } catch(e) {
    console.error(e);
    toast('Erro ao remover item.', 'erro');
  }
}

/* ── Seleção em massa no Cadastro ── */
function toggleModoSelecaoCadastro() {
  _modoSelecaoCadastro = !_modoSelecaoCadastro;
  _itensSelecionados.clear();

  const lista   = document.getElementById('cadastro-itens-lista');
  const barra   = document.getElementById('barra-selecao-cadastro');
  const btnSel  = document.getElementById('btn-selecionar-itens');
  const btnNovo = document.getElementById('btn-novo-item-config');

  if (_modoSelecaoCadastro) {
    lista?.classList.add('modo-selecao');
    barra?.classList.remove('hidden');
    if (btnSel)  btnSel.textContent = 'Cancelar';
    if (btnNovo) btnNovo.classList.add('hidden');
  } else {
    lista?.classList.remove('modo-selecao');
    barra?.classList.add('hidden');
    if (btnSel)  btnSel.textContent = 'Selecionar';
    if (btnNovo) btnNovo.classList.remove('hidden');
    /* Limpa checkboxes visualmente */
    lista?.querySelectorAll('.chk-item-cadastro').forEach(c => c.checked = false);
    lista?.querySelectorAll('.config-item-row').forEach(r => r.classList.remove('selecionado'));
  }
  _atualizarBarraSelecao();
}

function toggleSelecaoItemCadastro(id) {
  if (_itensSelecionados.has(id)) {
    _itensSelecionados.delete(id);
  } else {
    _itensSelecionados.add(id);
  }
  const sel = _itensSelecionados.has(id);
  const row = document.querySelector(`.config-item-row[data-item-id="${id}"]`);
  if (row) {
    row.classList.toggle('selecionado', sel);
    const chk = row.querySelector('.chk-item-cadastro');
    if (chk) chk.checked = sel;
  }
  _atualizarBarraSelecao();
}

function toggleSelecionarTudoCadastro(marcar) {
  document.querySelectorAll('#cadastro-itens-lista .config-item-row[data-item-id]').forEach(row => {
    const id = row.dataset.itemId;
    if (!id) return;
    if (marcar) {
      _itensSelecionados.add(id);
    } else {
      _itensSelecionados.delete(id);
    }
    row.classList.toggle('selecionado', marcar);
    const chk = row.querySelector('.chk-item-cadastro');
    if (chk) chk.checked = marcar;
  });
  _atualizarBarraSelecao();
}

function _atualizarBarraSelecao() {
  const n       = _itensSelecionados.size;
  const cont    = document.getElementById('selecao-contagem');
  const btnDel  = document.getElementById('btn-excluir-selecionados');
  const chkTudo = document.getElementById('chk-selecionar-tudo');
  if (cont)   cont.textContent = `${n} selecionado${n !== 1 ? 's' : ''}`;
  if (btnDel) btnDel.disabled  = n === 0;
  if (chkTudo) {
    const total = document.querySelectorAll('#cadastro-itens-lista .config-item-row[data-item-id]').length;
    chkTudo.indeterminate = n > 0 && n < total;
    chkTudo.checked       = total > 0 && n === total;
  }
}

async function excluirSelecionadosCadastro() {
  const ids = [..._itensSelecionados];
  if (!ids.length) return;
  const btnDel = document.getElementById('btn-excluir-selecionados');

  if (btnDel) { btnDel.disabled = true; btnDel.textContent = 'Verificando...'; }
  let festas;
  try {
    festas = await buscarTodasFestas();
  } catch (e) {
    console.error(e);
    toast('Não foi possível verificar o uso dos itens. Tente novamente.', 'erro');
    if (btnDel) { btnDel.disabled = false; btnDel.textContent = 'Excluir'; }
    return;
  }
  const festasAtivas = festas.filter(festaBloqueiaRemocaoItem);
  const bloqueados = ids
    .map(id => Object.values(itemConfigsCache).find(c => c.id === id))
    .filter(cfg => cfg && festasAtivas.some(f => (f.itens || []).some(it => {
      const c = buscarConfigItem(normalizarNomeItem(it.nome));
      return c && c.nomeKey === cfg.nomeKey;
    })));

  if (bloqueados.length) {
    alert(`Não é possível remover ${bloqueados.length} ite${bloqueados.length !== 1 ? 'ns' : 'm'} porque ${bloqueados.length !== 1 ? 'estão' : 'está'} em uso em festas futuras ainda não concluídas:\n\n${bloqueados.map(c => c.nome).join(', ')}\n\nDesmarque ${bloqueados.length !== 1 ? 'esses itens' : 'esse item'} para remover o restante.`);
    if (btnDel) { btnDel.disabled = false; btnDel.textContent = 'Excluir'; }
    return;
  }

  if (!confirm(`Remover ${ids.length} item${ids.length !== 1 ? 's' : ''} do cadastro?\n\nIsso não afeta as festas já cadastradas.`)) {
    if (btnDel) { btnDel.disabled = false; btnDel.textContent = 'Excluir'; }
    return;
  }
  if (btnDel) { btnDel.textContent = 'Removendo...'; }
  try {
    await Promise.all(ids.map(id => deletarItemConfigDB(id)));
    ids.forEach(id => {
      const nomeKey = Object.keys(itemConfigsCache).find(k => itemConfigsCache[k].id === id);
      if (nomeKey) delete itemConfigsCache[nomeKey];
    });
    _itensSelecionados.clear();
    toast(`${ids.length} item${ids.length !== 1 ? 's' : ''} removido${ids.length !== 1 ? 's' : ''}.`, 'sucesso');
    toggleModoSelecaoCadastro();
  } catch(e) {
    console.error(e);
    toast('Erro ao remover itens. Tente novamente.', 'erro');
    if (btnDel) { btnDel.disabled = false; btnDel.textContent = 'Excluir'; }
  }
}

/* ══════════════════════════════════════════════════
   ANÁLISE DE DESEMPENHO
══════════════════════════════════════════════════ */

let _analiseAno   = new Date().getFullYear();
let _analiseMes   = new Date().getMonth();
let _analiseCache = [];

const MESES_FULL = ['Janeiro','Fevereiro','Março','Abril','Maio','Junho',
                    'Julho','Agosto','Setembro','Outubro','Novembro','Dezembro'];

function _fmtMin(mins) {
  if (!isFinite(mins) || mins < 0) return '—';
  if (mins < 60) return `${mins} min`;
  const h = Math.floor(mins / 60), m = mins % 60;
  return m > 0 ? `${h}h ${m}min` : `${h}h`;
}

function _classeVelocidade(mins, media) {
  if (!isFinite(mins) || !isFinite(media) || media === 0) return '';
  const ratio = mins / media;
  if (ratio <= 0.8)  return 'analise-rapido';
  if (ratio >= 1.3)  return 'analise-lento';
  return 'analise-medio';
}

async function abrirAnalise() {
  historico.push(telaListaAtual());
  mostrarTela('tela-analise', 'Análise de Desempenho');
  _analiseAno = new Date().getFullYear();
  _analiseMes = new Date().getMonth();
  await carregarAnalise();
}

async function carregarAnalise() {
  document.getElementById('analise-conteudo').innerHTML =
    '<div class="estado-vazio"><p>Carregando...</p></div>';
  try {
    _analiseCache = todasFestasCache.length ? todasFestasCache : await buscarTodasFestas();
    renderizarAnalise();
  } catch(e) {
    console.error(e);
    document.getElementById('analise-conteudo').innerHTML =
      estadoVazio('Erro ao carregar dados.');
  }
}

function navMesAnalise(delta) {
  _analiseMes += delta;
  if (_analiseMes < 0)  { _analiseMes = 11; _analiseAno--; }
  if (_analiseMes > 11) { _analiseMes = 0;  _analiseAno++; }
  document.getElementById('analise-mes-label').textContent =
    `${MESES_FULL[_analiseMes]} ${_analiseAno}`;
  renderizarAnalise();
}

function renderizarAnalise() {
  const label = document.getElementById('analise-mes-label');
  if (label) label.textContent = `${MESES_FULL[_analiseMes]} ${_analiseAno}`;

  /* Festas com separação concluída no período */
  const registros = _analiseCache
    .filter(f => {
      if (!f.separacaoInicio || !f.separacaoFim) return false;
      const d = toDate(f.separacaoFim);
      return d.getMonth() === _analiseMes && d.getFullYear() === _analiseAno;
    })
    .map(f => {
      const ini  = toDate(f.separacaoInicio);
      const fim  = toDate(f.separacaoFim);
      const mins = Math.round((fim - ini) / 60000);
      const totalItens = (f.itens || []).length;
      const sepItens   = (f.itens || []).filter(it => it.separado).length;
      return {
        festaId: f.id, nome: f.nome, cliente: f.cliente || '—',
        colaborador: f.colaborador || '—',
        data: f.data, dataFim: f.separacaoFim,
        ini, fim, mins, totalItens, sepItens,
        status: f.status,
      };
    })
    .filter(r => r.mins > 0)
    .sort((a, b) => toDate(b.dataFim) - toDate(a.dataFim));

  const el = document.getElementById('analise-conteudo');
  if (!el) return;

  if (!registros.length) {
    el.innerHTML = estadoVazio(`Nenhuma separação concluída em ${MESES_FULL[_analiseMes]} ${_analiseAno}.`);
    return;
  }

  /* Métricas globais */
  const mediaMins = Math.round(registros.reduce((s, r) => s + r.mins, 0) / registros.length);
  const maisRapido = registros.reduce((a, b) => a.mins < b.mins ? a : b);
  const maisLento  = registros.reduce((a, b) => a.mins > b.mins ? a : b);
  const totalItens = registros.reduce((s, r) => s + r.totalItens, 0);

  /* Por colaborador */
  const porColab = {};
  registros.forEach(r => {
    if (!porColab[r.colaborador]) porColab[r.colaborador] = [];
    porColab[r.colaborador].push(r);
  });
  const ranking = Object.entries(porColab)
    .map(([nome, regs]) => ({
      nome,
      total:   regs.length,
      media:   Math.round(regs.reduce((s, r) => s + r.mins, 0) / regs.length),
      melhor:  Math.min(...regs.map(r => r.mins)),
      pior:    Math.max(...regs.map(r => r.mins)),
      itens:   regs.reduce((s, r) => s + r.totalItens, 0),
    }))
    .sort((a, b) => a.media - b.media);

  el.innerHTML = `
    <!-- Cards de resumo -->
    <div class="analise-cards">
      <div class="analise-card">
        <div class="analise-card-valor">${registros.length}</div>
        <div class="analise-card-label">Separações no período</div>
      </div>
      <div class="analise-card">
        <div class="analise-card-valor">${_fmtMin(mediaMins)}</div>
        <div class="analise-card-label">Tempo médio</div>
      </div>
      <div class="analise-card analise-card-verde">
        <div class="analise-card-valor">${_fmtMin(maisRapido.mins)}</div>
        <div class="analise-card-label">Mais rápida<br><span class="analise-card-sub">${_escHtml(maisRapido.nome || maisRapido.cliente)}</span></div>
      </div>
      <div class="analise-card analise-card-laranja">
        <div class="analise-card-valor">${_fmtMin(maisLento.mins)}</div>
        <div class="analise-card-label">Mais demorada<br><span class="analise-card-sub">${_escHtml(maisLento.nome || maisLento.cliente)}</span></div>
      </div>
    </div>

    <!-- Ranking colaboradores -->
    <h3 class="analise-secao-titulo">Desempenho por Colaborador</h3>
    <div class="analise-ranking">
      ${ranking.map((c, i) => `
        <div class="analise-colab-card ${c.media <= mediaMins * 0.9 ? 'analise-colab-top' : ''}">
          <div class="analise-colab-pos">${i + 1}º</div>
          <div class="analise-colab-info">
            <div class="analise-colab-nome">${_escHtml(c.nome)}</div>
            <div class="analise-colab-stats">
              ${c.total} separação${c.total > 1 ? 'ões' : ''} &nbsp;·&nbsp;
              ${c.itens} itens no total
            </div>
          </div>
          <div class="analise-colab-tempos">
            <div class="analise-tempo-bloco">
              <div class="analise-tempo-val analise-rapido">${_fmtMin(c.melhor)}</div>
              <div class="analise-tempo-legenda">melhor</div>
            </div>
            <div class="analise-tempo-bloco">
              <div class="analise-tempo-val">${_fmtMin(c.media)}</div>
              <div class="analise-tempo-legenda">média</div>
            </div>
            <div class="analise-tempo-bloco">
              <div class="analise-tempo-val analise-lento">${_fmtMin(c.pior)}</div>
              <div class="analise-tempo-legenda">pior</div>
            </div>
          </div>
        </div>
      `).join('')}
    </div>

    <!-- Lista de separações -->
    <h3 class="analise-secao-titulo">Todas as Separações</h3>
    <div class="analise-lista">
      <div class="analise-lista-header">
        <span>Festa / Cliente</span>
        <span>Colaborador</span>
        <span>Data evento</span>
        <span>Duração</span>
      </div>
      ${registros.map(r => {
        const cls  = _classeVelocidade(r.mins, mediaMins);
        const dataEvento = r.data
          ? toDate(r.data).toLocaleDateString('pt-BR', { day:'2-digit', month:'2-digit' })
          : '—';
        const horaIni = r.ini.toLocaleTimeString('pt-BR', { hour:'2-digit', minute:'2-digit' });
        const horaFim = r.fim.toLocaleTimeString('pt-BR', { hour:'2-digit', minute:'2-digit' });
        return `
          <div class="analise-lista-row">
            <div>
              <div class="analise-lista-nome">${_escHtml(r.nome || '—')}</div>
              <div class="analise-lista-cliente">${_escHtml(r.cliente)}</div>
            </div>
            <div class="analise-lista-colab">${_escHtml(r.colaborador)}</div>
            <div class="analise-lista-data">${dataEvento}</div>
            <div>
              <span class="analise-duracao ${cls}">${_fmtMin(r.mins)}</span>
              <div class="analise-horario">${horaIni} → ${horaFim}</div>
            </div>
          </div>`;
      }).join('')}
    </div>
  `;
}

/* ══════════════════════════════════════════════════
   LISTA DE COMPRAS
══════════════════════════════════════════════════ */

let _lcPeriodo      = 'semana';   /* 'semana' | '15dias' | 'mes' | 'tudo' | 'custom' */
let _lcAba          = 'sintetico';
let _lcFornecimento = 'todos';    /* 'todos' | 'romero' | 'consignado' | 'cliente' */

let _lcSecaoAtual = 'evento'; /* 'evento' | 'alertas' | 'pedidos' | 'simular' */

let _lcSimQtds = {}; /* nomeKey -> qtd digitada na Simulação de Compra (só na sessão, nunca salvo) */

async function abrirListaCompras(secao) {
  historico.push('tela-lista-compras');
  mostrarTela('tela-lista-compras', 'Compras & Lista');

  const secaoAlvo = secao || 'evento';

  /* Popular dropdowns de categoria (evento + simular) */
  const cats = categoriasCache.length ? categoriasCache : await listarCategorias();
  ['lc-filtro-cat', 'lc-sim-filtro-cat'].forEach(id => {
    const sel = document.getElementById(id);
    if (!sel) return;
    sel.innerHTML = '<option value="">Todas as categorias</option>';
    cats.filter(c => c.exibirEstoque !== false).forEach(c => {
      const opt = document.createElement('option');
      opt.value = c.nome;
      opt.textContent = c.nome;
      sel.appendChild(opt);
    });
  });

  /* Ativar seção correta */
  document.querySelectorAll('.lc-secao-tabs .tab').forEach(b => b.classList.remove('ativo'));
  const tabIdx = { evento: 0, alertas: 1, pedidos: 2, simular: 3 }[secaoAlvo] ?? 0;
  const tabs = document.querySelectorAll('.lc-secao-tabs .tab');
  if (tabs[tabIdx]) tabs[tabIdx].classList.add('ativo');
  ['evento','alertas','pedidos','simular'].forEach(s => {
    const el = document.getElementById(`lc-secao-${s}`);
    if (el) el.classList.toggle('hidden', s !== secaoAlvo);
  });
  _lcSecaoAtual = secaoAlvo;

  if (secaoAlvo === 'evento') {
    _lcAba          = 'sintetico';
    _lcFornecimento = 'todos';
    document.querySelectorAll('#lc-tabs .tab').forEach((b, i) => b.classList.toggle('ativo', i === 0));
    document.querySelectorAll('#lc-forn-tabs .tab').forEach((b, i) => b.classList.toggle('ativo', i === 0));
    lcSetPeriodo('semana', document.querySelector('#lc-periodo-tabs .tab[data-lc-periodo="semana"]'));
    await lcRenderizar();
  } else if (secaoAlvo === 'simular') {
    await lcAbrirSimulacao();
  } else {
    await recarregarCompras();
    if (secaoAlvo === 'pedidos') {
      _abaCompras = 'andamento';
      trocarAbaCompras('andamento', document.querySelector('#compras-tabs .tab'));
    }
  }
}

function lcAtualizar() {
  if (_lcSecaoAtual === 'evento') {
    lcRenderizar();
  } else if (_lcSecaoAtual === 'simular') {
    lcAbrirSimulacao();
  } else {
    recarregarCompras();
  }
}

function lcTrocarSecao(secao, btn) {
  _lcSecaoAtual = secao;
  document.querySelectorAll('.lc-secao-tabs .tab').forEach(b => b.classList.remove('ativo'));
  if (btn) btn.classList.add('ativo');
  ['evento','alertas','pedidos','simular'].forEach(s => {
    const el = document.getElementById(`lc-secao-${s}`);
    if (el) el.classList.toggle('hidden', s !== secao);
  });
  if (secao === 'evento') {
    lcRenderizar();
  } else if (secao === 'simular') {
    lcAbrirSimulacao();
  } else {
    recarregarCompras();
    if (secao === 'pedidos') {
      _abaCompras = 'andamento';
      trocarAbaCompras('andamento', document.querySelector('#compras-tabs .tab'));
    }
  }
}

function lcSetPeriodo(periodo, btn) {
  _lcPeriodo = periodo;
  document.querySelectorAll('#lc-periodo-tabs .tab').forEach(b => b.classList.remove('ativo'));
  if (btn) btn.classList.add('ativo');

  const range = document.getElementById('lc-custom-range');
  if (range) range.classList.toggle('hidden', periodo !== 'custom');

  if (periodo !== 'custom') lcRenderizarConteudo();
}

function lcTrocarAba(aba, btn) {
  _lcAba = aba;
  document.querySelectorAll('#lc-tabs .tab').forEach(b => b.classList.remove('ativo'));
  if (btn) btn.classList.add('ativo');
  lcRenderizarConteudo();
}

function lcSetFornecimento(forn, btn) {
  _lcFornecimento = forn;
  document.querySelectorAll('#lc-forn-tabs .tab').forEach(b => b.classList.remove('ativo'));
  if (btn) btn.classList.add('ativo');
  lcRenderizarConteudo();
}

async function _lcCarregarBase() {
  const [, festas, cfgs, cats] = await Promise.all([
    garantirListenerEstoque(),
    todasFestasCache.length ? Promise.resolve(todasFestasCache) : buscarTodasFestas(),
    Object.keys(itemConfigsCache).length ? Promise.resolve(Object.values(itemConfigsCache)) : listarItemConfigs(),
    categoriasCache.length ? Promise.resolve(categoriasCache) : listarCategorias(),
  ]);
  todasFestasCache = festas;
  if (!Object.keys(itemConfigsCache).length) {
    itemConfigsCache = {};
    cfgs.forEach(c => { itemConfigsCache[c.nomeKey] = c; });
  }
  if (!categoriasCache.length) categoriasCache = cats;
}

async function lcRenderizar() {
  const el = document.getElementById('lc-conteudo');
  if (el) el.innerHTML = '<div class="estado-vazio"><p>Calculando...</p></div>';

  try {
    await _lcCarregarBase();
    lcRenderizarConteudo();
  } catch(e) {
    console.error(e);
    const el2 = document.getElementById('lc-conteudo');
    if (el2) el2.innerHTML = estadoVazio('Erro ao carregar. Tente novamente.');
  }
}

function _lcFiltrarFestas() {
  const ativas = todasFestasCache.filter(festaAtiva);

  if (_lcPeriodo === 'tudo') return ativas;

  const hoje = new Date(); hoje.setHours(0,0,0,0);

  if (_lcPeriodo === 'custom') {
    const ini = document.getElementById('lc-data-inicio')?.value;
    const fim = document.getElementById('lc-data-fim')?.value;
    if (!ini || !fim) return ativas;
    const dIni = new Date(ini + 'T00:00:00');
    const dFim = new Date(fim + 'T23:59:59');
    return ativas.filter(f => {
      const d = toDate(f.data);
      return !isNaN(d) && d >= dIni && d <= dFim;
    });
  }

  let diasFuturo = 7;
  if (_lcPeriodo === '15dias') diasFuturo = 15;
  if (_lcPeriodo === 'mes') {
    const ini = new Date(hoje.getFullYear(), hoje.getMonth(), 1);
    const fim = new Date(hoje.getFullYear(), hoje.getMonth() + 1, 0, 23, 59, 59);
    return ativas.filter(f => {
      const d = toDate(f.data);
      return !isNaN(d) && d >= ini && d <= fim;
    });
  }

  const fim = new Date(hoje); fim.setDate(hoje.getDate() + diasFuturo); fim.setHours(23,59,59);
  return ativas.filter(f => {
    const d = toDate(f.data);
    return !isNaN(d) && d >= hoje && d <= fim;
  });
}

/* Agrega os itens de uma lista de festas com estoque calculado (usado em
   "Por Evento" e em "Simular Compra" — cada um passa seu próprio recorte
   de festas). "A Comprar" considera apenas qtd ROMERO+OUTRO (itens que
   precisamos comprar). Consignado e Cliente não precisam de compra. */
function _lcConstruirItens(festas) {
  /* Estoque lido pelo MESMO critério do Controle de Estoque (estoqueDoItem:
     chave exata → chave base → variante mais recente). Antes isto SOMAVA
     todos os docs que caíam na mesma chave base ("jameson" + "jameson
     consignado" + ...), então um doc antigo/duplicado inflava o número aqui
     (ex.: 130 un) enquanto o Controle de Estoque mostrava o real (11 un). */

  /* Busca config por chave base, com fallback para busca linear pelo base key do catálogo */
  function _lcCfg(baseKey) {
    if (itemConfigsCache[baseKey]) return itemConfigsCache[baseKey];
    return Object.values(itemConfigsCache).find(c => nomeBaseKey(c.nomeKey) === baseKey) || null;
  }

  /* Agregar todos os itens das festas informadas, rastreando fornecimento por item */
  const mapa = {};
  festas.forEach(festa => {
    (festa.itens || []).forEach(item => {
      const key = nomeBaseKey(normalizarNomeItem(item.nome));
      const cfg = _lcCfg(key);
      if (!deveExibirNaListaCompras(cfg)) return;
      if (!mapa[key]) {
        mapa[key] = {
          nomeKey: key,
          nome:    nomeBasDisplay(item.nome),
          unidade: item.unidade || 'un',
          necessario: 0, necessarioBase: 0,
          qtdRomero: 0, qtdConsignado: 0, qtdCliente: 0, qtdOutro: 0,
          qtdRomeroBase: 0, qtdConsignadoBase: 0, qtdClienteBase: 0, qtdOutroBase: 0,
          festas:  [],
          cfg,
        };
      }
      const qtd     = item.qtdNecessaria || 0;
      /* O estoque é sempre contado em unidade solta — converte pra poder
         comparar (ver qtdEmUnidadeBase). Sem "Unidades por Caixa/Embalagem"
         cadastrado, qtdBase é igual a qtd. */
      const qtdBase = qtdEmUnidadeBase(item.nome, qtd);
      /* Detecta fornecimento: campo explícito → sufixo no nome → padrão romero */
      const forn = item.fornecimento || extrairFornDoNome(item.nome) || 'romero';
      mapa[key].necessario     += qtd;
      mapa[key].necessarioBase += qtdBase;
      if (forn === 'consignado') {
        mapa[key].qtdConsignado     += qtd;
        mapa[key].qtdConsignadoBase += qtdBase;
      } else if (forn === 'cliente') {
        mapa[key].qtdCliente     += qtd;
        mapa[key].qtdClienteBase += qtdBase;
      } else if (forn === 'romero') {
        mapa[key].qtdRomero     += qtd;
        mapa[key].qtdRomeroBase += qtdBase;
      } else {
        mapa[key].qtdOutro     += qtd;
        mapa[key].qtdOutroBase += qtdBase;
      }
      mapa[key].festas.push({
        festaId:         festa.id,
        festaNome:       festa.nome,
        festaData:       festa.data,
        festaStatus:     festa.status,
        festaTipoEvento: festa.tipoEvento || '',
        festaConvidados: festa.convidados ?? null,
        qtd, qtdBase, forn,
      });
    });
  });

  return Object.values(mapa).map(it => {
    const estoque  = estoqueDoItem(it.nomeKey)?.qtd || 0;
    const qtdComprarBase = it.qtdRomeroBase + it.qtdOutroBase; /* só o que precisamos comprar, em unidade solta */
    const aComprar = Math.max(0, qtdComprarBase - estoque);
    return { ...it, estoque, qtdComprar: it.qtdRomero + it.qtdOutro, qtdComprarBase, aComprar };
  });
}

function lcRenderizarConteudo() {
  const el = document.getElementById('lc-conteudo');
  if (!el) return;

  const festas   = _lcFiltrarFestas();
  const busca    = (document.getElementById('lc-busca')?.value || '').toLowerCase().trim();
  const catFiltro = document.getElementById('lc-filtro-cat')?.value  || '';
  const statusFiltro = document.getElementById('lc-filtro-status')?.value || 'todos';

  let todosItens = _lcConstruirItens(festas);

  /* Filtro de fornecimento */
  if (_lcFornecimento !== 'todos') {
    todosItens = todosItens.filter(it => {
      if (_lcFornecimento === 'romero')     return it.qtdRomero     > 0 || it.qtdOutro > 0;
      if (_lcFornecimento === 'consignado') return it.qtdConsignado > 0;
      if (_lcFornecimento === 'cliente')    return it.qtdCliente    > 0;
      return true;
    });
  }

  /* Na visão "Por Evento" os itens aparecem independente da configuração
     exibirEstoque da categoria (esse flag só vale pro Controle de Estoque e
     Inventário) — mas já respeitam o exibirCompras (categoria + item),
     filtrado dentro de _lcConstruirItens/deveExibirNaListaCompras. */

  /* Sumário calculado ANTES dos filtros de busca/status — mostra o quadro real */
  const elSum = document.getElementById('lc-sumario');
  if (elSum) {
    const totalItens = todosItens.length;
    const faltando   = todosItens.filter(i => i.aComprar > 0).length;
    const estoqueOk  = todosItens.filter(i => i.aComprar === 0).length;
    elSum.innerHTML = `
      <div class="container lc-sumario-inner">
        <div class="rel-pill"><span class="rel-pill-num">${festas.length}</span><span class="rel-pill-lab">Festas no período</span></div>
        <div class="rel-pill"><span class="rel-pill-num">${totalItens}</span><span class="rel-pill-lab">Itens totais</span></div>
        <div class="rel-pill"><span class="rel-pill-num deficit-text">${faltando}</span><span class="rel-pill-lab">A Comprar</span></div>
        <div class="rel-pill"><span class="rel-pill-num ok-text">${estoqueOk}</span><span class="rel-pill-lab">Estoque OK</span></div>
      </div>
    `;
  }

  /* Filtros de visualização aplicados na lista exibida */
  let itens = [...todosItens];
  if (busca)      itens = itens.filter(it => it.nome.toLowerCase().includes(busca));
  if (catFiltro)  itens = itens.filter(it => it.cfg?.grupo === catFiltro);
  if (statusFiltro === 'comprar') itens = itens.filter(it => it.aComprar > 0);

  if (!itens.length) {
    let msg = 'Nenhum item encontrado para o período selecionado.';
    if (!todosItens.length && festas.length > 0) {
      msg = 'As festas deste período não têm itens cadastrados.';
    } else if (todosItens.length > 0 && statusFiltro === 'comprar') {
      msg = `Estoque OK! Todos os ${todosItens.length} itens têm quantidade suficiente. Mude o filtro para "Todos os itens" para ver a lista completa.`;
    } else if (todosItens.length > 0 && busca) {
      msg = `Nenhum item com "${_escHtml(busca)}" encontrado. Limpe a busca para ver todos os ${todosItens.length} itens.`;
    } else if (!festas.length) {
      msg = 'Nenhuma festa ativa no período selecionado. Tente "Todos Ativos".';
    }
    el.innerHTML = estadoVazio(msg);
    return;
  }

  /* Agrupar por categoria */
  const catOrdem = {};
  categoriasCache.forEach((c, i) => { catOrdem[c.nome] = c.ordem != null ? c.ordem : i + 1; });

  const grupos = {};
  itens.forEach(it => {
    const g = it.cfg?.grupo || 'Sem Categoria';
    if (!grupos[g]) grupos[g] = { ordem: catOrdem[g] ?? 999, itens: [] };
    grupos[g].itens.push(it);
  });

  const gruposOrdenados = Object.entries(grupos)
    .sort(([,a],[,b]) => a.ordem - b.ordem)
    .map(([nome, g]) => ({ nome, ...g }));

  if (_lcAba === 'sintetico') {
    el.innerHTML = gruposOrdenados.map(g => lcHtmlGrupoSintetico(g)).join('');
  } else {
    el.innerHTML = gruposOrdenados.map(g => lcHtmlGrupoAnalitico(g)).join('');
  }
}

/* ══════════════════════════════════════════════════
   SIMULAR COMPRA — estoque + o que está sendo pedido pelas
   festas ativas, com um campo de "quanto pretendo comprar" que
   calcula ao vivo a quantidade final. Não grava nada no Firestore.
══════════════════════════════════════════════════ */

async function lcAbrirSimulacao() {
  const el = document.getElementById('lc-simular-conteudo');
  if (el) el.innerHTML = '<div class="estado-vazio"><p>Calculando...</p></div>';

  try {
    await _lcCarregarBase();
    lcRenderizarSimulacao();
  } catch(e) {
    console.error(e);
    const el2 = document.getElementById('lc-simular-conteudo');
    if (el2) el2.innerHTML = estadoVazio('Erro ao carregar. Tente novamente.');
  }
}

function lcRenderizarSimulacao() {
  const el = document.getElementById('lc-simular-conteudo');
  if (!el) return;

  /* Todas as festas ativas (não concluídas) — a simulação olha para toda a
     necessidade futura, não só o recorte de período usado em "Por Evento". */
  const festas    = todasFestasCache.filter(festaAtiva);
  const busca     = (document.getElementById('lc-sim-busca')?.value || '').toLowerCase().trim();
  const catFiltro = document.getElementById('lc-sim-filtro-cat')?.value || '';

  let itens = _lcConstruirItens(festas);
  if (busca)     itens = itens.filter(it => it.nome.toLowerCase().includes(busca));
  if (catFiltro) itens = itens.filter(it => it.cfg?.grupo === catFiltro);

  if (!itens.length) {
    let msg = 'Nenhuma festa ativa no momento — nada para simular.';
    if (busca || catFiltro) msg = 'Nenhum item encontrado com esse filtro.';
    el.innerHTML = estadoVazio(msg);
    return;
  }

  const catOrdem = {};
  categoriasCache.forEach((c, i) => { catOrdem[c.nome] = c.ordem != null ? c.ordem : i + 1; });

  const grupos = {};
  itens.forEach(it => {
    const g = it.cfg?.grupo || 'Sem Categoria';
    if (!grupos[g]) grupos[g] = { ordem: catOrdem[g] ?? 999, itens: [] };
    grupos[g].itens.push(it);
  });

  const gruposOrdenados = Object.entries(grupos)
    .sort(([,a],[,b]) => a.ordem - b.ordem)
    .map(([nome, g]) => ({ nome, ...g }));

  el.innerHTML = gruposOrdenados.map(g => lcHtmlGrupoSimulacao(g)).join('');
}

function lcHtmlGrupoSimulacao(g) {
  const grupoKey = g.nome.replace(/[^a-z0-9]/gi,'_').toLowerCase();
  const rows = g.itens
    .slice()
    .sort((a,b) => {
      const oA = a.cfg?.ordemSeparacao ?? 999;
      const oB = b.cfg?.ordemSeparacao ?? 999;
      return oA - oB || a.nome.localeCompare(b.nome, 'pt-BR');
    })
    .map(it => {
      /* "Compra" é digitada na unidade da festa (ex: CX, do jeito que se
         compra do fornecedor) — convertida pra unidade solta antes de somar
         com o estoque, que é sempre contado em unidade solta. */
      const compraAtual = _lcSimQtds[it.nomeKey] || 0;
      const ficaria      = it.estoque + qtdEmUnidadeBase(it.nome, compraAtual);
      const badgeR = it.cfg?.refrigerado ? `<span class="badge-refrigerado">Refrig.</span>` : '';

      return `
        <div class="lc-row lc-sim-row">
          <div class="lc-row-nome">${_escHtml(nomeBasDisplay(it.nome))} ${badgeR}</div>
          <div class="lc-row-num">${it.estoque} <span class="lc-row-un">un</span>${htmlConversaoCaixas(it.nome, it.estoque)}</div>
          <div class="lc-row-num">${it.qtdComprar} <span class="lc-row-un">${it.unidade}</span>${htmlConversaoUnidades(it.nome, it.qtdComprar)}</div>
          <div class="lc-row-comprar">
            <input type="number" class="lc-sim-input" min="0" step="0.1" placeholder="0"
              value="${compraAtual || ''}"
              oninput="lcSimAtualizarQtd('${_esc(it.nomeKey)}', this.value, ${it.estoque}, ${it.qtdComprarBase}, '${_esc(it.nome)}')" />
          </div>
          <div class="lc-row-num lc-sim-ficaria ${ficaria >= it.qtdComprarBase ? 'ok-text' : 'deficit-text'}" id="lc-sim-ficaria-${it.nomeKey}">
            ${ficaria} <span class="lc-row-un">un</span>${htmlConversaoCaixas(it.nome, ficaria)}
          </div>
        </div>
      `;
    }).join('');

  return `
    <div class="lc-grupo">
      <div class="lc-grupo-header" onclick="toggleGrupo('lc_${grupoKey}')">
        <span class="producao-grupo-seta">&#9660;</span>
        <span class="lc-grupo-nome">${_escHtml(g.nome)}</span>
      </div>
      <div class="lc-grupo-corpo" id="grupo-lc_${grupoKey}">
        <div class="lc-table-header">
          <span class="lc-row-nome">Item</span>
          <span class="lc-row-num">Estoque</span>
          <span class="lc-row-num">Pedindo</span>
          <span class="lc-row-comprar">Compra</span>
          <span class="lc-row-num">Ficaria</span>
        </div>
        ${rows}
      </div>
    </div>
  `;
}

function lcSimAtualizarQtd(nomeKey, valor, estoqueAtual, necessarioBase, nomeItem) {
  const n = parseFloat(valor);
  if (isNaN(n) || n <= 0) delete _lcSimQtds[nomeKey];
  else _lcSimQtds[nomeKey] = n;

  const compra  = _lcSimQtds[nomeKey] || 0;
  const ficaria = estoqueAtual + qtdEmUnidadeBase(nomeItem, compra);
  const el = document.getElementById(`lc-sim-ficaria-${nomeKey}`);
  if (el) {
    el.className   = `lc-row-num lc-sim-ficaria ${ficaria >= necessarioBase ? 'ok-text' : 'deficit-text'}`;
    el.innerHTML   = `${ficaria} <span class="lc-row-un">un</span>${htmlConversaoCaixas(nomeItem, ficaria)}`;
  }
}

function lcSimLimpar() {
  _lcSimQtds = {};
  lcRenderizarSimulacao();
}

function lcHtmlGrupoSintetico(g) {
  const grupoKey = g.nome.replace(/[^a-z0-9]/gi,'_').toLowerCase();
  const rows = g.itens
    .slice()
    .sort((a,b) => {
      const oA = a.cfg?.ordemSeparacao ?? 999;
      const oB = b.cfg?.ordemSeparacao ?? 999;
      return oA - oB || a.nome.localeCompare(b.nome, 'pt-BR');
    })
    .map(it => {
      /* Quantidade visível (na unidade da festa, ex: CX) depende do filtro
         de fornecimento — só para exibição. A versão "Base" (sempre em
         unidade solta) é usada pra comparar com o estoque, que é contado em
         unidade solta. */
      let qtdVis     = it.necessario;
      let qtdVisBase = it.necessarioBase;
      if (_lcFornecimento === 'romero')     { qtdVis = it.qtdRomero + it.qtdOutro; qtdVisBase = it.qtdRomeroBase + it.qtdOutroBase; }
      if (_lcFornecimento === 'consignado') { qtdVis = it.qtdConsignado; qtdVisBase = it.qtdConsignadoBase; }
      if (_lcFornecimento === 'cliente')    { qtdVis = it.qtdCliente;    qtdVisBase = it.qtdClienteBase; }

      const diff    = it.estoque - qtdVisBase;
      const pct     = qtdVisBase > 0 ? Math.min(100, Math.round((it.estoque / qtdVisBase) * 100)) : 100;
      const diffCls = diff < 0 ? 'deficit-text' : 'ok-text';
      const diffTxt = diff < 0 ? `− ${Math.abs(diff)}` : `+${diff}`;
      const badgeR  = it.cfg?.refrigerado ? `<span class="badge-refrigerado">Refrig.</span>` : '';
      const badgeP  = it.cfg?.prioridade  ? `<span class="badge-prioridade prior-${it.cfg.prioridade}">${it.cfg.prioridade}</span>` : '';

      /* Badges de fornecimento — mostra breakdown quando houver mais de um tipo */
      const fornParts = [];
      if (it.qtdRomero     > 0) fornParts.push(`<span class="lc-forn-badge lc-forn-romero">R ${it.qtdRomero}</span>`);
      if (it.qtdConsignado > 0) fornParts.push(`<span class="lc-forn-badge lc-forn-cons">C ${it.qtdConsignado}</span>`);
      if (it.qtdCliente    > 0) fornParts.push(`<span class="lc-forn-badge lc-forn-cli">Cl ${it.qtdCliente}</span>`);
      if (it.qtdOutro      > 0) fornParts.push(`<span class="lc-forn-badge lc-forn-outro">? ${it.qtdOutro}</span>`);
      const fornHtml = fornParts.length > 1 ? `<div class="lc-forn-row">${fornParts.join('')}</div>` : '';

      /* "A Comprar" só conta quando filtro é todos ou romero */
      const mostraCompra = _lcFornecimento === 'todos' || _lcFornecimento === 'romero';
      const compraHtml = mostraCompra
        ? `<div class="lc-row-comprar ${it.aComprar > 0 ? 'lc-falta' : 'lc-ok'}">
             ${it.aComprar > 0 ? `<strong>${it.aComprar} un</strong>${htmlConversaoCaixas(it.nome, it.aComprar)}` : `OK`}
           </div>`
        : `<div class="lc-row-comprar" style="color:var(--cinza-400);font-size:12px">—</div>`;

      return `
        <div class="lc-row">
          <div class="lc-row-nome">${_escHtml(nomeBasDisplay(it.nome))} ${badgeR}${badgeP}${fornHtml}</div>
          <div class="lc-row-num">${qtdVis} <span class="lc-row-un">${it.unidade}</span>${htmlConversaoUnidades(it.nome, qtdVis)}</div>
          <div class="lc-row-num">${it.estoque} <span class="lc-row-un">un</span>${htmlConversaoCaixas(it.nome, it.estoque)}</div>
          <div class="lc-row-num ${diffCls}">${diffTxt}</div>
          ${compraHtml}
        </div>
        <div class="lc-row-bar">
          <div class="lc-bar-fill ${diff < 0 ? 'deficit' : 'ok'}" style="width:${pct}%"></div>
        </div>
      `;
    }).join('');

  const totalFalta = g.itens.reduce((s, it) => s + it.aComprar, 0);
  const badge = totalFalta > 0 ? `<span class="lc-grupo-badge lc-falta">${g.itens.filter(i=>i.aComprar>0).length} faltam</span>` : `<span class="lc-grupo-badge lc-ok">OK</span>`;

  return `
    <div class="lc-grupo">
      <div class="lc-grupo-header" onclick="toggleGrupo('lc_${grupoKey}')">
        <span class="producao-grupo-seta">&#9660;</span>
        <span class="lc-grupo-nome">${_escHtml(g.nome)}</span>
        ${badge}
      </div>
      <div class="lc-grupo-corpo" id="grupo-lc_${grupoKey}">
        <div class="lc-table-header">
          <span class="lc-row-nome">Item</span>
          <span class="lc-row-num">Necessário</span>
          <span class="lc-row-num">Estoque</span>
          <span class="lc-row-num">Diferença</span>
          <span class="lc-row-comprar">A Comprar</span>
        </div>
        ${rows}
      </div>
    </div>
  `;
}

const LC_FORN_LABEL = {
  romero:     { label: 'Romero',     cls: 'lc-forn-romero' },
  consignado: { label: 'Consignado', cls: 'lc-forn-cons'   },
  cliente:    { label: 'Cliente',    cls: 'lc-forn-cli'    },
  outro:      { label: 'Outro',      cls: 'lc-forn-outro'  },
};

function lcHtmlGrupoAnalitico(g) {
  const grupoKey = g.nome.replace(/[^a-z0-9]/gi,'_').toLowerCase();
  const rows = g.itens
    .slice()
    .sort((a,b) => a.nome.localeCompare(b.nome, 'pt-BR'))
    .map(it => {
      /* Mesma lógica do Sintético: o filtro de Fornecimento recalcula a
         quantidade visível e restringe as linhas de festa exibidas. A
         versão "Base" (sempre em unidade solta) é usada pra comparar com o
         estoque, que é contado em unidade solta — ver qtdEmUnidadeBase. */
      let qtdVis     = it.necessario;
      let qtdVisBase = it.necessarioBase;
      if (_lcFornecimento === 'romero')     { qtdVis = it.qtdRomero + it.qtdOutro; qtdVisBase = it.qtdRomeroBase + it.qtdOutroBase; }
      if (_lcFornecimento === 'consignado') { qtdVis = it.qtdConsignado; qtdVisBase = it.qtdConsignadoBase; }
      if (_lcFornecimento === 'cliente')    { qtdVis = it.qtdCliente;    qtdVisBase = it.qtdClienteBase; }

      const diff    = it.estoque - qtdVisBase;
      const diffCls = diff < 0 ? 'deficit-text' : 'ok-text';
      const badgeR  = it.cfg?.refrigerado ? `<span class="badge-refrigerado">Refrig.</span>` : '';
      const mostraCompra = _lcFornecimento === 'todos' || _lcFornecimento === 'romero';

      const festasFiltradas = _lcFornecimento === 'todos'
        ? it.festas
        : it.festas.filter(f => f.forn === _lcFornecimento);

      const subRows = festasFiltradas
        .slice()
        .sort((a, b) => {
          const dA = toDate(a.festaData), dB = toDate(b.festaData);
          return (isNaN(dA) ? 0 : dA) - (isNaN(dB) ? 0 : dB);
        })
        .map(f => {
          let dataTxt = '—';
          if (f.festaData) {
            const d = toDate(f.festaData);
            if (!isNaN(d)) dataTxt = `${String(d.getDate()).padStart(2,'0')}/${String(d.getMonth()+1).padStart(2,'0')}`;
          }
          const fornInfo = LC_FORN_LABEL[f.forn] || LC_FORN_LABEL.outro;
          return `
            <tr>
              <td>${_escHtml(f.festaNome)}</td>
              <td>${dataTxt}</td>
              <td>${f.festaTipoEvento ? _escHtml(f.festaTipoEvento) : '—'}</td>
              <td class="lc-analitico-num">${f.festaConvidados != null ? f.festaConvidados : '—'}</td>
              <td><span class="lc-forn-badge ${fornInfo.cls}">${fornInfo.label}</span></td>
              <td class="lc-analitico-num">${f.qtd} ${it.unidade}</td>
            </tr>
          `;
        }).join('');

      return `
        <div class="lc-analitico-item">
          <div class="lc-analitico-resumo">
            <div class="lc-row-nome">${_escHtml(nomeBasDisplay(it.nome))} ${badgeR}</div>
            <div class="lc-analitico-nums">
              <span>Necessário: <strong>${qtdVis}</strong> ${it.unidade}${htmlConversaoUnidades(it.nome, qtdVis)}</span>
              <span>Estoque: <strong>${it.estoque}</strong> un${htmlConversaoCaixas(it.nome, it.estoque)}</span>
              <span class="${diffCls}">Dif: ${diff < 0 ? '−'+Math.abs(diff) : '+'+diff} un${htmlConversaoCaixas(it.nome, Math.abs(diff))}</span>
              ${mostraCompra
                ? `<span class="lc-analitico-comprar ${it.aComprar > 0 ? 'lc-falta' : 'lc-ok'}">
                     ${it.aComprar > 0 ? `Comprar: <strong>${it.aComprar} un</strong>${htmlConversaoCaixas(it.nome, it.aComprar)}` : `Estoque OK`}
                   </span>`
                : ''}
            </div>
          </div>
          <div class="lc-analitico-tabela-wrap">
            <table class="lc-analitico-tabela">
              <colgroup>
                <col style="width:26%"><col style="width:9%"><col style="width:23%">
                <col style="width:12%"><col style="width:14%"><col style="width:16%">
              </colgroup>
              <thead>
                <tr>
                  <th>Festa</th>
                  <th>Data</th>
                  <th>Tipo de Evento</th>
                  <th class="lc-analitico-num">Convidados</th>
                  <th>De quem</th>
                  <th class="lc-analitico-num">Qtd.</th>
                </tr>
              </thead>
              <tbody>${subRows}</tbody>
            </table>
          </div>
        </div>
      `;
    }).join('');

  const totalFalta = g.itens.reduce((s, it) => s + it.aComprar, 0);
  const badge = totalFalta > 0 ? `<span class="lc-grupo-badge lc-falta">${g.itens.filter(i=>i.aComprar>0).length} faltam</span>` : `<span class="lc-grupo-badge lc-ok">OK</span>`;

  return `
    <div class="lc-grupo">
      <div class="lc-grupo-header" onclick="toggleGrupo('lc_${grupoKey}')">
        <span class="producao-grupo-seta">&#9660;</span>
        <span class="lc-grupo-nome">${_escHtml(g.nome)}</span>
        ${badge}
      </div>
      <div class="lc-grupo-corpo" id="grupo-lc_${grupoKey}">
        ${rows}
      </div>
    </div>
  `;
}

/* Reaproveita exatamente os mesmos dados/filtros da tela (_lcConstruirItens,
   filtro de Fornecimento, busca, categoria, status) pra que o CSV exportado
   sempre bata com o que está sendo exibido — nunca recalcula por conta própria. */
function lcExportarCSV() {
  const festas   = _lcFiltrarFestas();
  const busca    = (document.getElementById('lc-busca')?.value || '').toLowerCase().trim();
  const catFiltro = document.getElementById('lc-filtro-cat')?.value || '';
  const statusFiltro = document.getElementById('lc-filtro-status')?.value || 'todos';

  let todosItens = _lcConstruirItens(festas);

  if (_lcFornecimento !== 'todos') {
    todosItens = todosItens.filter(it => {
      if (_lcFornecimento === 'romero')     return it.qtdRomero     > 0 || it.qtdOutro > 0;
      if (_lcFornecimento === 'consignado') return it.qtdConsignado > 0;
      if (_lcFornecimento === 'cliente')    return it.qtdCliente    > 0;
      return true;
    });
  }

  let itens = todosItens;
  if (busca)      itens = itens.filter(it => it.nome.toLowerCase().includes(busca));
  if (catFiltro)  itens = itens.filter(it => it.cfg?.grupo === catFiltro);
  if (statusFiltro === 'comprar') itens = itens.filter(it => it.aComprar > 0);

  itens = itens.slice().sort((a,b) => {
    const ga = a.cfg?.grupo || 'ZZZ';
    const gb = b.cfg?.grupo || 'ZZZ';
    return ga.localeCompare(gb,'pt-BR') || a.nome.localeCompare(b.nome,'pt-BR');
  });

  const mostraCompra = _lcFornecimento === 'todos' || _lcFornecimento === 'romero';

  let header, rows;

  if (_lcAba === 'sintetico') {
    /* Estoque e A Comprar são sempre em unidade solta (un) — a coleta física
       do estoque é feita assim, mesmo quando o item é pedido em caixa na
       festa (ver "Unidades por Caixa/Embalagem" no Cadastro). */
    header = ['Categoria','Item','Necessário','Unidade Necessário','Estoque (un)','A Comprar (un)'];
    rows   = itens.map(it => {
      let qtdVis = it.necessario;
      if (_lcFornecimento === 'romero')     qtdVis = it.qtdRomero + it.qtdOutro;
      if (_lcFornecimento === 'consignado') qtdVis = it.qtdConsignado;
      if (_lcFornecimento === 'cliente')    qtdVis = it.qtdCliente;
      return [
        it.cfg?.grupo || 'Sem Categoria',
        nomeBasDisplay(it.nome),
        qtdVis,
        it.unidade,
        it.estoque,
        mostraCompra ? it.aComprar : '—',
      ];
    });
  } else {
    header = ['Categoria','Item','Festa','Data','Tipo de Evento','Convidados','De Quem','Qtd','Unidade'];
    rows   = [];
    itens.forEach(it => {
      const festasFiltradas = _lcFornecimento === 'todos'
        ? it.festas
        : it.festas.filter(f => f.forn === _lcFornecimento);
      festasFiltradas
        .slice()
        .sort((a, b) => {
          const dA = toDate(a.festaData), dB = toDate(b.festaData);
          return (isNaN(dA) ? 0 : dA) - (isNaN(dB) ? 0 : dB);
        })
        .forEach(f => {
          const d = toDate(f.festaData);
          const dataTxt = !isNaN(d) ? `${String(d.getDate()).padStart(2,'0')}/${String(d.getMonth()+1).padStart(2,'0')}` : '—';
          rows.push([
            it.cfg?.grupo || 'Sem Categoria',
            nomeBasDisplay(it.nome),
            f.festaNome,
            dataTxt,
            f.festaTipoEvento || '—',
            f.festaConvidados != null ? f.festaConvidados : '—',
            (LC_FORN_LABEL[f.forn] || LC_FORN_LABEL.outro).label,
            f.qtd,
            it.unidade,
          ]);
        });
    });
  }

  const csv  = [header, ...rows].map(r => r.map(c => `"${String(c).replace(/"/g,'""')}"`).join(',')).join('\n');
  const blob = new Blob(['﻿' + csv], { type: 'text/csv;charset=utf-8;' });
  const url  = URL.createObjectURL(blob);
  const a    = document.createElement('a');
  const now  = new Date();
  a.href     = url;
  a.download = `lista-compras-${now.getFullYear()}${String(now.getMonth()+1).padStart(2,'0')}${String(now.getDate()).padStart(2,'0')}.csv`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
  toast('CSV exportado!', 'ok');
}

/* ══════════════════════════════════════════════════
   RELATÓRIO POR PERÍODO
══════════════════════════════════════════════════ */

let relPeriodoAno = new Date().getFullYear();
let relPeriodoMes = new Date().getMonth();
let abaRelAtual   = 'item';

async function abrirRelatorio() {
  historico.push('tela-relatorio');
  mostrarTela('tela-relatorio', 'Relatório por Período');
  relPeriodoAno = new Date().getFullYear();
  relPeriodoMes = new Date().getMonth();
  abaRelAtual   = 'item';
  document.querySelectorAll('#rel-tabs .tab').forEach((b, i) => b.classList.toggle('ativo', i === 0));
  await renderizarRelatorio();
}

async function renderizarRelatorio() {
  atualizarLabelRelPeriodo();
  const elC = document.getElementById('rel-conteudo');
  if (elC) elC.innerHTML = '<div class="estado-vazio"><p>Calculando...</p></div>';

  try {
    const [, festas] = await Promise.all([
      garantirListenerEstoque(),
      todasFestasCache.length ? Promise.resolve(todasFestasCache) : buscarTodasFestas(),
    ]);
    todasFestasCache = festas;

    const inicio = new Date(relPeriodoAno, relPeriodoMes, 1);
    const fim    = new Date(relPeriodoAno, relPeriodoMes + 1, 0, 23, 59, 59);
    const festasNoPeriodo = festas.filter(f => {
      const d = toDate(f.data);
      return !isNaN(d) && d >= inicio && d <= fim;
    });

    renderizarSumarioRelatorio(festasNoPeriodo);
    if (abaRelAtual === 'item') {
      renderizarRelPorItem(festasNoPeriodo, festas, estoqueCache);
    } else {
      renderizarRelPorFesta(festasNoPeriodo);
    }
  } catch(e) {
    console.error(e);
    const elC = document.getElementById('rel-conteudo');
    if (elC) elC.innerHTML = estadoVazio('Erro ao carregar. Tente novamente.');
  }
}

function atualizarLabelRelPeriodo() {
  const MESES = ['Janeiro','Fevereiro','Março','Abril','Maio','Junho','Julho','Agosto','Setembro','Outubro','Novembro','Dezembro'];
  const el = document.getElementById('rel-mes-label');
  if (el) el.textContent = `${MESES[relPeriodoMes]} ${relPeriodoAno}`;
}

function navMesRelatorio(delta) {
  relPeriodoMes += delta;
  if (relPeriodoMes < 0)  { relPeriodoMes = 11; relPeriodoAno--; }
  if (relPeriodoMes > 11) { relPeriodoMes = 0;  relPeriodoAno++; }
  renderizarRelatorio();
}

function trocarAbaRelatorio(aba, btn) {
  abaRelAtual = aba;
  document.querySelectorAll('#rel-tabs .tab').forEach(b => b.classList.remove('ativo'));
  if (btn) btn.classList.add('ativo');
  renderizarRelatorio();
}

function renderizarSumarioRelatorio(festas) {
  const el = document.getElementById('rel-sumario');
  if (!el) return;

  const nomeKeys   = new Set(festas.flatMap(f => (f.itens||[]).map(it => normalizarNomeItem(it.nome))));
  const totSaida   = festas.reduce((s,f) => s+(f.itens||[]).reduce((ss,it) => ss+(it.qtdConferida??it.qtdSeparada??0),0),0);
  const totRetorno = festas.reduce((s,f) => s+(f.itens||[]).reduce((ss,it) => ss+(it.qtdRetorno||0),0),0);
  const totAvarias = festas.reduce((s,f) => s+(f.itens||[]).reduce((ss,it) => ss+(it.qtdDanificada||0),0),0);

  el.innerHTML = [
    { num: festas.length,  lab: 'Festas' },
    { num: nomeKeys.size,  lab: 'Itens únicos' },
    { num: totSaida,       lab: 'Total Saída' },
    { num: totRetorno,     lab: 'Total Retorno' },
    { num: totAvarias||'—', lab: 'Avarias', red: totAvarias > 0 },
  ].map(p => `
    <div class="rel-pill">
      <span class="rel-pill-num${p.red?' deficit-text':''}">${p.num}</span>
      <span class="rel-pill-lab">${p.lab}</span>
    </div>
  `).join('');
}

function renderizarRelPorItem(festasNoPeriodo, todasFestas, estoqueMap) {
  const el = document.getElementById('rel-conteudo');
  if (!el) return;

  if (!festasNoPeriodo.length) {
    el.innerHTML = estadoVazio('Nenhuma festa neste período. Use as setas para navegar entre meses.');
    return;
  }

  /* Agregar por nomeKey */
  const mapa = {};
  festasNoPeriodo.forEach(festa => {
    (festa.itens || []).forEach(item => {
      const key = normalizarNomeItem(item.nome);
      if (!mapa[key]) mapa[key] = {
        nomeKey: key, nome: item.nome, unidade: item.unidade||'un',
        solicitado:0, saida:0, retorno:0, avarias:0, festasDetalhe:[],
      };
      const saida = (item.qtdConferida ?? item.qtdSeparada ?? 0) + (item.qtdReposta || 0);
      mapa[key].solicitado += item.qtdNecessaria || 0;
      mapa[key].saida      += saida;
      mapa[key].retorno    += item.qtdRetorno    || 0;
      mapa[key].avarias    += item.qtdDanificada || 0;
      mapa[key].festasDetalhe.push({
        festaNome: festa.nome, festaData: festa.data, festaStatus: festa.status,
        solicitado: item.qtdNecessaria||0, saida,
        retorno: item.qtdRetorno||0, avarias: item.qtdDanificada||0,
      });
    });
  });

  /* Solicitado pendente para cálculo "Após Pendentes" — sempre em unidade
     solta, porque é comparado com o estoque (contado em unidade solta). */
  const solPend = {};
  todasFestas.filter(festaAtiva).forEach(f => {
    (f.itens||[]).forEach(it => {
      const k = normalizarNomeItem(it.nome);
      solPend[k] = (solPend[k]||0) + qtdEmUnidadeBase(it.nome, it.qtdNecessaria||0);
    });
  });

  const itens = Object.values(mapa).map(it => ({
    ...it,
    extra:        Math.max(0, it.saida - it.solicitado),
    estoqueAtual: estoqueMap[it.nomeKey]?.qtd || 0,
    esperado:     (estoqueMap[it.nomeKey]?.qtd || 0) - (solPend[it.nomeKey] || 0),
    cfg:          itemConfigsCache[it.nomeKey],
  }));

  /* Agrupar por categoria */
  const grupos = {};
  itens.forEach(it => {
    const g = it.cfg?.grupo || 'Sem Categoria';
    if (!grupos[g]) grupos[g] = { ordem: 999, itens: [] };
    const cat = categoriasCache.find(c => c.nome === g);
    if (cat) grupos[g].ordem = cat.ordem || 999;
    grupos[g].itens.push(it);
  });

  el.innerHTML = Object.entries(grupos)
    .sort(([,a],[,b]) => a.ordem - b.ordem)
    .map(([grupo, gData]) => `
      <div class="rel-grupo-bloco">
        <div class="rel-grupo-titulo">${_escHtml(grupo)}</div>
        ${gData.itens.sort((a,b) => a.nome.localeCompare(b.nome,'pt-BR')).map(it => htmlRelItemCard(it)).join('')}
      </div>
    `).join('');
}

function htmlRelItemCard(it) {
  const aproveit   = it.saida > 0 ? Math.round((it.retorno / it.saida) * 100) : null;
  const espCls     = it.esperado < 0 ? 'deficit-text' : 'ok-text';
  const badgeRefrig = it.cfg?.refrigerado ? `<span class="badge-refrigerado">Refrig.</span>` : '';

  return `
    <div class="rel-card">
      <div class="rel-card-header">
        <div class="rel-card-nome">${_escHtml(it.nome)} ${badgeRefrig}</div>
        <div class="rel-card-badges">
          ${it.cfg?.prioridade ? `<span class="badge-prioridade prior-${it.cfg.prioridade}">${it.cfg.prioridade}</span>` : ''}
        </div>
      </div>
      <div class="rel-grid">
        <div class="rel-cell">
          <div class="rel-cell-valor">${it.solicitado}</div>
          <div class="rel-cell-label">Solicitado</div>
        </div>
        <div class="rel-cell">
          <div class="rel-cell-valor">${it.saida}</div>
          <div class="rel-cell-label">Saída</div>
        </div>
        <div class="rel-cell">
          <div class="rel-cell-valor ${it.extra>0?'ok-text':'rel-cinza'}">${it.extra>0?'+'+it.extra:'—'}</div>
          <div class="rel-cell-label">Extra</div>
        </div>
        <div class="rel-cell">
          <div class="rel-cell-valor">${it.retorno}</div>
          <div class="rel-cell-label">Retorno</div>
        </div>
        <div class="rel-cell">
          <div class="rel-cell-valor ${it.avarias>0?'deficit-text':'rel-cinza'}">${it.avarias>0?it.avarias:'—'}</div>
          <div class="rel-cell-label">Avarias</div>
        </div>
        <div class="rel-cell">
          <div class="rel-cell-valor">${aproveit!==null?aproveit+'%':'—'}</div>
          <div class="rel-cell-label">Aproveit.</div>
        </div>
        <div class="rel-cell">
          <div class="rel-cell-valor">${it.estoqueAtual}</div>
          <div class="rel-cell-label">Est. Atual</div>
        </div>
        <div class="rel-cell">
          <div class="rel-cell-valor ${espCls}">${it.esperado}</div>
          <div class="rel-cell-label">Após Pend.</div>
        </div>
      </div>
      <details class="rel-card-detalhe">
        <summary>Ver festas deste período (${it.festasDetalhe.length})</summary>
        ${htmlRelDetalhesFestas(it.festasDetalhe, it.unidade)}
      </details>
    </div>
  `;
}

function htmlRelDetalhesFestas(detalhes, unidade) {
  const MESES_ABR = ['Jan','Fev','Mar','Abr','Mai','Jun','Jul','Ago','Set','Out','Nov','Dez'];
  return detalhes.map(d => {
    let dataTxt = '';
    if (d.festaData) {
      const dt = toDate(d.festaData);
      if (!isNaN(dt)) dataTxt = `${String(dt.getDate()).padStart(2,'0')} ${MESES_ABR[dt.getMonth()]}`;
    }
    return `
      <div class="rel-detalhe-row">
        <div class="rel-detalhe-festa">
          ${_escHtml(d.festaNome)}${dataTxt?' — '+dataTxt:''}
          <span class="badge badge-${d.festaStatus}" style="font-size:9px;margin-left:4px">${_escHtml(STATUS_LABELS[d.festaStatus]||d.festaStatus)}</span>
        </div>
        <div class="rel-detalhe-nums">
          <span>Solicitado: <strong>${d.solicitado}</strong></span>
          <span>Saída: <strong>${d.saida}</strong></span>
          <span>Retorno: <strong>${d.retorno}</strong></span>
          ${d.avarias?`<span class="deficit-text">Avarias: <strong>${d.avarias}</strong></span>`:''}
        </div>
      </div>
    `;
  }).join('');
}

function renderizarRelPorFesta(festasNoPeriodo) {
  const el = document.getElementById('rel-conteudo');
  if (!el) return;

  if (!festasNoPeriodo.length) {
    el.innerHTML = estadoVazio('Nenhuma festa neste período.');
    return;
  }

  el.innerHTML = festasNoPeriodo.map(f => {
    const itens  = f.itens || [];
    const totSol = itens.reduce((s,it) => s+(it.qtdNecessaria||0), 0);
    const totSai = itens.reduce((s,it) => s+(it.qtdConferida??it.qtdSeparada??0), 0);
    const totRet = itens.reduce((s,it) => s+(it.qtdRetorno||0), 0);
    const totAva = itens.reduce((s,it) => s+(it.qtdDanificada||0), 0);
    const saldo  = totSai - totRet;
    const apr    = totSai > 0 ? Math.round((totRet/totSai)*100) : null;

    return `
      <div class="rel-festa-card">
        <div class="rel-festa-header">
          <div>
            <div class="rel-festa-nome">${_escHtml(f.nome)}</div>
            <div class="rel-festa-meta">${formatarData(f.data)}${f.cliente?' · '+_escHtml(f.cliente):''}${_infoEventoTexto(f)?' · '+_infoEventoTexto(f):''}</div>
          </div>
          <span class="badge badge-${f.status}">${_escHtml(STATUS_LABELS[f.status]||f.status)}</span>
        </div>
        <div class="rel-grid" style="grid-template-columns:repeat(4,1fr)">
          <div class="rel-cell"><div class="rel-cell-valor">${totSol}</div><div class="rel-cell-label">Solicitado</div></div>
          <div class="rel-cell"><div class="rel-cell-valor">${totSai}</div><div class="rel-cell-label">Saída</div></div>
          <div class="rel-cell"><div class="rel-cell-valor">${totRet}</div><div class="rel-cell-label">Retorno</div></div>
          <div class="rel-cell">
            <div class="rel-cell-valor ${totAva>0?'deficit-text':'rel-cinza'}">${totAva||'—'}</div>
            <div class="rel-cell-label">Avarias</div>
          </div>
        </div>
        <div class="rel-festa-saldo">
          Saldo líquido: <strong class="${saldo>0?'deficit-text':'ok-text'}">${saldo} itens consumidos</strong>
          ${apr!==null?`&nbsp;·&nbsp; Aproveit.: <strong>${apr}%</strong>`:''}
        </div>
      </div>
    `;
  }).join('');
}

function exportarCSVRelatorio() {
  const MESES_ABR = ['Jan','Fev','Mar','Abr','Mai','Jun','Jul','Ago','Set','Out','Nov','Dez'];
  const inicio = new Date(relPeriodoAno, relPeriodoMes, 1);
  const fim    = new Date(relPeriodoAno, relPeriodoMes + 1, 0, 23, 59, 59);
  const festas = todasFestasCache.filter(f => {
    const d = toDate(f.data); return !isNaN(d) && d >= inicio && d <= fim;
  });

  const mapa = {};
  festas.forEach(festa => {
    (festa.itens||[]).forEach(item => {
      const key = normalizarNomeItem(item.nome);
      if (!mapa[key]) mapa[key] = { nome:item.nome, unidade:item.unidade||'un', solicitado:0, saida:0, retorno:0, avarias:0 };
      mapa[key].solicitado += item.qtdNecessaria||0;
      mapa[key].saida      += item.qtdConferida??item.qtdSeparada??0;
      mapa[key].retorno    += item.qtdRetorno||0;
      mapa[key].avarias    += item.qtdDanificada||0;
    });
  });

  const solPend = {};
  todasFestasCache.filter(f=>f.status!=='concluida').forEach(f=>{
    (f.itens||[]).forEach(it=>{
      const k=normalizarNomeItem(it.nome);
      solPend[k]=(solPend[k]||0)+(it.qtdNecessaria||0);
    });
  });

  const linhas = [['Item','Unidade','Categoria','Solicitado','Saída','Extra','Retorno','Avarias','Aproveit%','Est.Atual','AposPend']];
  Object.entries(mapa).forEach(([key, it]) => {
    const cfg  = itemConfigsCache[key];
    const est  = estoqueDoItem(key)?.qtd || 0;
    const apr  = it.saida>0 ? Math.round(it.retorno/it.saida*100) : 0;
    const ext  = Math.max(0, it.saida-it.solicitado);
    linhas.push([it.nome, it.unidade, cfg?.grupo||'', it.solicitado, it.saida, ext, it.retorno, it.avarias, apr+'%', est, est-(solPend[key]||0)]);
  });

  const csv  = linhas.map(r => r.join(';')).join('\n');
  const blob = new Blob(['﻿'+csv], { type:'text/csv;charset=utf-8;' });
  const url  = URL.createObjectURL(blob);
  const a    = Object.assign(document.createElement('a'), { href:url, download:`relatorio-${MESES_ABR[relPeriodoMes]}-${relPeriodoAno}.csv` });
  a.click();
  URL.revokeObjectURL(url);
}

/* ══════════════════════════════════════════════════
   LOCALIZAÇÕES (Setor / Prateleira por item)
══════════════════════════════════════════════════ */

/* Aplica categorias e fornecimento do item_config nos itens das festas já existentes */
async function backfillCategoriasNasFestas() {
  if (!confirm(
    'Aplicar classificações nas festas já importadas?\n\n' +
    'O sistema vai ler os cadastros de itens e preencher a categoria nos itens de todas as festas que ainda não têm categoria. ' +
    'Itens que já têm categoria não serão alterados.\n\nDeseja continuar?'
  )) return;

  toast('Carregando festas e configurações...', 'info');
  try {
    const [configs, festas] = await Promise.all([
      listarItemConfigs(),
      buscarTodasFestas(),
    ]);

    const cfgMap = {};
    configs.forEach(c => { cfgMap[c.nomeKey] = c; });

    let festasAtualizadas = 0;
    let itensAtualizados  = 0;

    for (const festa of festas) {
      const itens = festa.itens || [];
      let modificado = false;

      const novosItens = itens.map(item => {
        const key = normalizarNomeItem(item.nome);
        const cfg = cfgMap[key] || cfgMap[nomeBaseKey(key)];

        const novoItem = { ...item };
        /* Aplicar categoria se o item não tiver */
        if (!novoItem.categoria && cfg?.grupo) {
          novoItem.categoria = cfg.grupo;
          modificado = true;
          itensAtualizados++;
        }
        /* Detectar fornecimento se não tiver */
        if (!novoItem.fornecimento) {
          for (const suf of SUFIXOS_FORNECIMENTO) {
            if (key.endsWith('_' + suf)) {
              novoItem.fornecimento = suf;
              modificado = true;
              break;
            }
          }
        }
        return novoItem;
      });

      if (modificado) {
        await atualizarFesta(festa.id, { itens: novosItens });
        festasAtualizadas++;
      }
    }

    toast(
      itensAtualizados
        ? `Concluído: ${itensAtualizados} item(ns) em ${festasAtualizadas} festa(s) atualizados.`
        : 'Nenhum item precisou de atualização.',
      'sucesso'
    );
  } catch(e) {
    console.error(e);
    toast('Erro ao aplicar classificações. Tente novamente.', 'erro');
  }
}

async function abrirCadastroLocalizacoes() {
  /* Abre Itens & Configurações já na aba de Localizações */
  await abrirCadastroItens('localizacoes');
}

async function renderizarLocalizacoes() {
  const el = document.getElementById('cadastro-itens-loc');
  if (!el) return;
  el.innerHTML = '<div class="estado-vazio"><p>Carregando...</p></div>';
  try {
    const configs = Object.keys(itemConfigsCache).length ? Object.values(itemConfigsCache) : await listarItemConfigs();
    if (!configs.length) {
      el.innerHTML = '<div class="estado-vazio"><p>Nenhum item configurado. Cadastre itens primeiro.</p></div>';
      return;
    }
    /* Agrupar por categoria */
    const grupos = {};
    configs.forEach(c => {
      const g = c.grupo || 'Sem Categoria';
      if (!grupos[g]) grupos[g] = [];
      grupos[g].push(c);
    });

    el.innerHTML = Object.entries(grupos)
      .sort(([a], [b]) => {
        const oa = categoriasCache.find(cat => cat.nome === a)?.ordem ?? 999;
        const ob = categoriasCache.find(cat => cat.nome === b)?.ordem ?? 999;
        return oa - ob;
      })
      .map(([grupo, itens]) => `
        <div class="config-grupo-bloco">
          <div class="config-grupo-titulo">${_escHtml(grupo)}</div>
          ${itens.sort((a,b) => a.nome.localeCompare(b.nome,'pt-BR')).map(c => `
            <div class="loc-item-row">
              <div class="loc-item-info">
                <div class="loc-item-nome">${_escHtml(c.nome)}</div>
                <div class="loc-item-grupo">${_escHtml(c.grupo || '—')}</div>
              </div>
              <div class="loc-campos">
                <input class="loc-input" id="loc-setor-${c.id}"
                  placeholder="Setor / Ambiente" value="${_escHtml(c.setor || '')}" />
                <input class="loc-input" id="loc-prat-${c.id}"
                  placeholder="Prateleira" value="${_escHtml(c.prateleira || '')}" style="width:90px" />
                <button class="btn-loc-salvar" onclick="salvarLocalizacaoItem('${c.id}','${_esc(c.nomeKey)}')">
                  Salvar
                </button>
              </div>
            </div>
          `).join('')}
        </div>
      `).join('');
  } catch(e) {
    console.error(e);
    el.innerHTML = '<div class="estado-vazio"><p>Erro ao carregar. Tente novamente.</p></div>';
  }
}

async function salvarLocalizacaoItem(configId, nomeKey) {
  const setor      = document.getElementById(`loc-setor-${configId}`)?.value.trim() || '';
  const prateleira = document.getElementById(`loc-prat-${configId}`)?.value.trim() || '';
  try {
    await db.collection('item_config').doc(configId).update({ setor, prateleira });
    if (itemConfigsCache[nomeKey]) {
      itemConfigsCache[nomeKey].setor      = setor;
      itemConfigsCache[nomeKey].prateleira = prateleira;
    }
    toast('Localização salva.', 'sucesso');
  } catch(e) {
    console.error(e);
    toast('Erro ao salvar localização.', 'erro');
  }
}

/* ══════════════════════════════════════════════════
   CATEGORIAS CRUD
══════════════════════════════════════════════════ */

async function abrirCadastroCategorias() {
  /* Redireciona para a aba Categorias dentro de Cadastro */
  abrirCadastroItens('categorias');
}

async function renderizarCategorias() {
  const el = document.getElementById('cadastro-itens-cat') || document.getElementById('categorias-lista');
  if (!el) return;
  el.innerHTML = '<div class="estado-vazio"><p>Carregando...</p></div>';
  try {
    const cats = await listarCategorias();
    categoriasCache = cats;
    if (!cats.length) {
      el.innerHTML = estadoVazio('Nenhuma categoria cadastrada. Clique em "+ Nova" para criar a primeira.');
      return;
    }
    el.innerHTML = cats.map(c => `
      <div class="config-item-row">
        <div class="config-item-info">
          <div class="config-item-nome">${_escHtml(c.nome)}</div>
          <div class="config-item-meta">${c.ordem ? `Ordem: #${c.ordem}` : 'Sem ordem definida'}</div>
        </div>
        <div class="config-item-acoes">
          <button class="btn-icone" title="Editar" onclick="abrirFormCategoria('${c.id}')">Editar</button>
          <button class="btn-icone btn-icone-del" title="Remover" onclick="confirmarDeletarCategoria('${_esc(c.id)}','${_esc(c.nome)}')">Remover</button>
        </div>
      </div>
    `).join('');
  } catch(e) {
    console.error(e);
    el.innerHTML = estadoVazio('Erro ao carregar. Tente novamente.');
  }
}

async function abrirFormCategoria(id) {
  _categoriaEditId = id || null;
  if (id) {
    const cats = await listarCategorias();
    const cat  = cats.find(c => c.id === id);
    if (!cat) return toast('Categoria não encontrada.', 'erro');
    document.getElementById('cat-nome').value       = cat.nome  || '';
    document.getElementById('cat-ordem').value      = cat.ordem || '';
    document.getElementById('cat-separacao').checked = cat.exibirSeparacao !== false;
    document.getElementById('cat-estoque').checked   = cat.exibirEstoque   !== false;
    document.getElementById('cat-compras').checked   = cat.exibirCompras   !== false;
    historico.push('tela-form-categoria');
    mostrarTela('tela-form-categoria', 'Editar Categoria');
  } else {
    document.getElementById('cat-nome').value        = '';
    document.getElementById('cat-ordem').value       = '';
    document.getElementById('cat-separacao').checked = true;
    document.getElementById('cat-estoque').checked   = true;
    document.getElementById('cat-compras').checked   = true;
    historico.push('tela-form-categoria');
    mostrarTela('tela-form-categoria', 'Nova Categoria');
  }
}

async function salvarCategoria() {
  const nome = document.getElementById('cat-nome').value.trim();
  if (!nome) return toast('Informe o nome da categoria.', 'erro');
  const ordemStr        = document.getElementById('cat-ordem').value.trim();
  const exibirSeparacao = document.getElementById('cat-separacao').checked;
  const exibirEstoque   = document.getElementById('cat-estoque').checked;
  const exibirCompras   = document.getElementById('cat-compras').checked;
  const dados = {
    nome,
    nomeKey:          normalizarNomeItem(nome),
    ordem:            ordemStr ? parseInt(ordemStr) : 999,
    exibirSeparacao,
    exibirEstoque,
    exibirCompras,
  };
  try {
    await salvarCategoriaDB(dados);
    toast('Categoria salva.', 'sucesso');
    goBack();
    setTimeout(async () => {
      const tela = historico[historico.length - 1];
      if (tela === 'tela-cadastro-categorias' || tela === 'tela-cadastro-itens') {
        await renderizarCategorias();
      }
    }, 100);
  } catch(e) {
    console.error(e);
    toast('Erro ao salvar categoria.', 'erro');
  }
}

async function confirmarDeletarCategoria(id, nome) {
  if (!confirm(`Remover a categoria "${nome}"?\n\nItens que usam essa categoria não serão afetados.`)) return;
  try {
    await deletarCategoriaDB(id);
    categoriasCache = categoriasCache.filter(c => c.id !== id);
    toast('Categoria removida.', 'sucesso');
    await renderizarCategorias();
  } catch(e) {
    console.error(e);
    toast('Erro ao remover categoria.', 'erro');
  }
}

/* ══════════════════════════════════════════════════
   FICHAS TÉCNICAS CRUD — receita (rendimento-base + insumos) usada em
   Registrar Produção pra converter automaticamente a quantidade.
══════════════════════════════════════════════════ */
let fichasTecnicasCache = [];
let _fichaEditId        = null;
let _fichaInsumosForm   = []; /* [{nomeKey, nome, unidade, qtd}] montado no form antes de salvar */

async function renderizarFichasTecnicas() {
  const el = document.getElementById('cadastro-itens-fichas');
  if (!el) return;
  el.innerHTML = '<div class="estado-vazio"><p>Carregando...</p></div>';
  try {
    const fichas = await listarFichasTecnicas();
    fichasTecnicasCache = fichas;
    if (!Object.keys(itemConfigsCache).length) { try { (await listarItemConfigs()).forEach(c => { itemConfigsCache[c.nomeKey] = c; }); } catch (e) {} }
    const painelSemFicha = _fichasPainelSemFicha(fichas);
    if (!fichas.length) {
      el.innerHTML = painelSemFicha + estadoVazio('Nenhuma ficha técnica cadastrada. Clique em "+ Nova Ficha" para criar a primeira.');
      return;
    }
    el.innerHTML = painelSemFicha + '<div style="font-size:12px;font-weight:700;color:var(--cinza-600);margin:4px 0 6px">Fichas cadastradas (' + fichas.length + ')</div>' + fichas.map(f => `
      <div class="config-item-row">
        <div class="config-item-info">
          <div class="config-item-nome">${_escHtml(f.nome)}</div>
          <div class="config-item-meta">Rendimento: ${f.rendimento} ${_escHtml(f.unidadeRendimento || '')} &nbsp;·&nbsp; ${(f.ingredientes || []).length} insumo(s)</div>
        </div>
        <div class="config-item-acoes">
          <button class="btn-icone" title="Editar" onclick="abrirFormFicha('${f.id}')">Editar</button>
          <button class="btn-icone btn-icone-del" title="Remover" onclick="confirmarDeletarFicha('${_esc(f.id)}','${_esc(f.nome)}')">Remover</button>
        </div>
      </div>
    `).join('');
  } catch(e) {
    console.error(e);
    el.innerHTML = estadoVazio('Erro ao carregar. Tente novamente.');
  }
}

/* Produções sem ficha (12-17): produto do Cadastro que parece produção interna
   (pelo nome, ou de uma categoria escolhida) e ainda não tem Ficha Técnica —
   sem ficha, a Lista de compras da Gestão não puxa os insumos dele. */
const _FICHA_NOME_PRODUCAO = /\b(mix|pre[\s-]?mix|syrup|pure|espuma|cordial|calda|infusao|infusionad[oa]|shrub|batch)\b/;
function _fichaSemFichaModo() { try { return localStorage.getItem('fichaSemFichaModo') || 'nome'; } catch (e) { return 'nome'; } }
function fichaSemFichaTrocarModo(v) { try { localStorage.setItem('fichaSemFichaModo', v); } catch (e) {} renderizarFichasTecnicas(); }
function _fichasPainelSemFicha(fichas) {
  const configs = Object.values(itemConfigsCache || {});
  if (!configs.length) return '';
  const semAcento = t => String(t || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
  const comFicha = new Set();
  (fichas || []).forEach(f => { if (f.nomeKey) comFicha.add(f.nomeKey); if (f.nome) comFicha.add(normalizarNomeItem(f.nome)); });
  const modo = _fichaSemFichaModo();
  const cats = [...new Set(configs.map(c => c.grupo).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'pt-BR'));
  const ehProducao = c => modo === 'nome' ? _FICHA_NOME_PRODUCAO.test(semAcento(c.nome)) : c.grupo === modo;
  const faltam = configs
    .filter(c => c.nome && ehProducao(c) && !comFicha.has(c.nomeKey) && !comFicha.has(normalizarNomeItem(c.nome)))
    .sort((a, b) => (a.nome || '').localeCompare(b.nome || '', 'pt-BR'));
  const opt = (v, t) => `<option value="${_esc(v)}"${v === modo ? ' selected' : ''}>${_escHtml(t)}</option>`;
  const linhas = faltam.map(c => `
      <div class="config-item-row">
        <div class="config-item-info">
          <div class="config-item-nome">${_escHtml(c.nome)}</div>
          <div class="config-item-meta">${_escHtml(c.grupo || 'Sem categoria')}${c.unidade ? ' · ' + _escHtml(c.unidade) : ''}</div>
        </div>
        <div class="config-item-acoes">
          <button class="btn-icone" onclick="fichaCriarPara('${_esc(c.nomeKey)}')">Criar ficha</button>
        </div>
      </div>`).join('');
  return `
    <div style="border:1px solid var(--cinza-200);border-radius:10px;padding:12px;margin-bottom:16px">
      <div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap;margin-bottom:6px">
        <strong style="font-size:13px">Produções sem ficha técnica (${faltam.length})</strong>
        <select onchange="fichaSemFichaTrocarModo(this.value)" style="margin-left:auto;padding:6px 8px;border-radius:8px;border:1px solid var(--cinza-300);font-size:12px">
          ${opt('nome', 'Pelo nome (Mix, Syrup, Purê, Espuma…)')}${cats.map(g => opt(g, 'Categoria: ' + g)).join('')}
        </select>
      </div>
      <p class="form-hint" style="margin:0 0 8px">Sem ficha, a Lista de compras não sabe quais insumos comprar para produzir o item.</p>
      ${faltam.length ? linhas : '<div style="font-size:12px;color:var(--cinza-500);padding:6px 0">Nenhuma — todos os itens deste filtro já têm ficha.</div>'}
    </div>`;
}
async function fichaCriarPara(nomeKey) {
  const cfg = Object.values(itemConfigsCache || {}).find(c => c.nomeKey === nomeKey);
  await abrirFormFicha();
  const el = document.getElementById('ficha-nome');
  if (el && cfg) el.value = cfg.nome;
  const un = document.getElementById('ficha-rendimento-un');
  if (un && cfg && !un.value) un.value = cfg.unidade || 'un';
}

async function abrirFormFicha(id) {
  _fichaEditId      = id || null;
  _fichaInsumosForm = [];

  /* Sugestão de nome pro produto final (livre — pode ser algo ainda não
     cadastrado, já que é o que vai ser produzido). Insumos, não: sempre um
     select dos itens já cadastrados, pra nunca criar um produto órfão. */
  const configs = Object.values(itemConfigsCache).length ? Object.values(itemConfigsCache) : await listarItemConfigs();
  const dlNome = document.getElementById('ficha-nome-datalist');
  if (dlNome) dlNome.innerHTML = configs.map(c => `<option value="${_esc(c.nome)}">`).join('');
  const selInsumo = document.getElementById('ficha-insumo-select');
  if (selInsumo) {
    const configsOrdenados = [...configs].sort((a, b) => (a.nome || '').localeCompare(b.nome || '', 'pt-BR'));
    selInsumo.innerHTML = '<option value="">Selecione o produto...</option>' +
      configsOrdenados.map(c => `<option value="${_esc(c.nomeKey)}">${_escHtml(c.nome)}</option>`).join('');
  }

  if (id) {
    const fichas = fichasTecnicasCache.length ? fichasTecnicasCache : await listarFichasTecnicas();
    const ficha  = fichas.find(f => f.id === id);
    if (!ficha) return toast('Ficha não encontrada.', 'erro');
    document.getElementById('ficha-nome').value           = ficha.nome || '';
    document.getElementById('ficha-rendimento').value     = ficha.rendimento ?? '';
    document.getElementById('ficha-rendimento-un').value  = ficha.unidadeRendimento || '';
    document.getElementById('ficha-validade').value       = ficha.validade || '';
    document.getElementById('ficha-armazenamento').value  = ficha.localArmazenamento || '';
    document.getElementById('ficha-tempo-producao').value = ficha.tempoProducao || '';
    document.getElementById('ficha-responsavel').value    = ficha.responsavel || '';
    _fichaInsumosForm = (ficha.ingredientes || []).map(i => ({ ...i }));
    historico.push('tela-form-ficha');
    mostrarTela('tela-form-ficha', 'Editar Ficha Técnica');
    document.getElementById('form-ficha-titulo').textContent = 'Editar Ficha Técnica';
  } else {
    ['ficha-nome','ficha-rendimento','ficha-rendimento-un','ficha-validade','ficha-armazenamento','ficha-tempo-producao','ficha-responsavel']
      .forEach(id2 => { const el = document.getElementById(id2); if (el) el.value = ''; });
    historico.push('tela-form-ficha');
    mostrarTela('tela-form-ficha', 'Nova Ficha Técnica');
    document.getElementById('form-ficha-titulo').textContent = 'Nova Ficha Técnica';
  }
  const qtdI   = document.getElementById('ficha-insumo-qtd');   if (qtdI)   qtdI.value   = '';
  const precoI = document.getElementById('ficha-insumo-preco'); if (precoI) precoI.value = '';
  const unEl   = document.getElementById('ficha-insumo-un');    if (unEl)   unEl.textContent = '';
  renderizarFichaInsumosForm();
}

function fichaInsumoSelecionado(nomeKey) {
  const cfg  = Object.values(itemConfigsCache).find(c => c.nomeKey === nomeKey);
  const unEl = document.getElementById('ficha-insumo-un');
  if (unEl) unEl.textContent = cfg?.unidade || '';
}

function fichaAdicionarInsumo() {
  const selInsumo = document.getElementById('ficha-insumo-select');
  const qtdInput  = document.getElementById('ficha-insumo-qtd');
  const precoInput= document.getElementById('ficha-insumo-preco');
  const nomeKey   = selInsumo?.value || '';
  if (!nomeKey) return toast('Selecione o produto do insumo.', 'erro');
  const qtd = parseFloat(qtdInput?.value) || 0;
  if (qtd <= 0) return toast('Informe a quantidade do insumo.', 'erro');
  const preco = parseFloat(precoInput?.value) || 0;

  const cfg      = Object.values(itemConfigsCache).find(c => c.nomeKey === nomeKey);
  const unidade  = cfg?.unidade || 'un';
  const nomeReal = cfg?.nome || nomeKey;

  const existente = _fichaInsumosForm.find(i => i.nomeKey === nomeKey);
  if (existente) { existente.qtd += qtd; if (preco) existente.preco = preco; }
  else _fichaInsumosForm.push({ nomeKey, nome: nomeReal, unidade, qtd, preco });

  if (selInsumo)  selInsumo.value = '';
  if (qtdInput)   qtdInput.value  = '';
  if (precoInput) precoInput.value = '';
  const unEl = document.getElementById('ficha-insumo-un');
  if (unEl) unEl.textContent = '';
  renderizarFichaInsumosForm();
}

function fichaRemoverInsumo(nomeKey) {
  _fichaInsumosForm = _fichaInsumosForm.filter(i => i.nomeKey !== nomeKey);
  renderizarFichaInsumosForm();
}

function renderizarFichaInsumosForm() {
  const el   = document.getElementById('ficha-insumos-lista');
  const hint = document.getElementById('ficha-custo-total-hint');
  if (!el) return;
  if (!_fichaInsumosForm.length) {
    el.innerHTML = '<p style="font-size:12px;color:var(--cinza-500);padding:6px 0">Nenhum insumo adicionado ainda.</p>';
    if (hint) hint.textContent = '';
    return;
  }
  el.innerHTML = _fichaInsumosForm.map(i => {
    const custo = (i.preco || 0) * i.qtd;
    return `
    <div style="display:flex;justify-content:space-between;align-items:center;padding:6px 10px;border:1px solid #F3F4F6;border-radius:6px;margin-bottom:6px;font-size:13px">
      <span>${_escHtml(i.nome)} — <strong>${i.qtd}</strong> ${_escHtml(i.unidade)}
        ${i.preco ? `<span style="color:var(--cinza-500)"> · R$ ${i.preco.toFixed(2)}/un · custo R$ ${custo.toFixed(2)}</span>` : ''}
      </span>
      <button class="btn-secundario btn-sm" onclick="fichaRemoverInsumo('${_esc(i.nomeKey)}')" style="padding:2px 8px">Remover</button>
    </div>`;
  }).join('');

  if (hint) {
    const custoTotal = _fichaInsumosForm.reduce((soma, i) => soma + (i.preco || 0) * i.qtd, 0);
    const rendimento = parseFloat(document.getElementById('ficha-rendimento')?.value) || 0;
    hint.textContent = custoTotal
      ? `Custo total: R$ ${custoTotal.toFixed(2)}${rendimento ? ` — R$ ${(custoTotal / rendimento).toFixed(2)} por unidade de rendimento` : ''}`
      : '';
  }
}

async function salvarFichaTecnica() {
  const nome = document.getElementById('ficha-nome').value.trim();
  if (!nome) return toast('Informe o nome do produto final.', 'erro');
  const rendimento = parseFloat(document.getElementById('ficha-rendimento').value);
  if (!rendimento || rendimento <= 0) return toast('Informe o rendimento (maior que zero).', 'erro');
  const unidadeRendimento = document.getElementById('ficha-rendimento-un').value.trim() || 'un';
  if (!_fichaInsumosForm.length) return toast('Adicione pelo menos um insumo.', 'erro');

  const cfgNome  = Object.values(itemConfigsCache).find(c => normalizarNomeItem(c.nome) === normalizarNomeItem(nome));
  const nomeKey  = cfgNome ? (cfgNome.nomeKey || normalizarNomeItem(cfgNome.nome)) : normalizarNomeItem(nome);
  const nomeReal = cfgNome?.nome || nome;

  const dados = {
    nome: nomeReal,
    nomeKey,
    rendimento,
    unidadeRendimento,
    ingredientes:      _fichaInsumosForm,
    validade:          document.getElementById('ficha-validade').value.trim(),
    localArmazenamento:document.getElementById('ficha-armazenamento').value.trim(),
    tempoProducao:     document.getElementById('ficha-tempo-producao').value.trim(),
    responsavel:       document.getElementById('ficha-responsavel').value.trim(),
  };
  if (_fichaEditId) dados.id = _fichaEditId;

  try {
    await salvarFichaTecnicaDB(dados);
    toast('Ficha técnica salva.', 'sucesso');
    goBack();
    setTimeout(async () => {
      if (historico[historico.length - 1] === 'tela-cadastro-itens') await renderizarFichasTecnicas();
    }, 100);
  } catch(e) {
    console.error(e);
    toast('Erro ao salvar ficha técnica.', 'erro');
  }
}

async function confirmarDeletarFicha(id, nome) {
  if (!confirm(`Remover a ficha técnica "${nome}"?`)) return;
  try {
    await deletarFichaTecnicaDB(id);
    fichasTecnicasCache = fichasTecnicasCache.filter(f => f.id !== id);
    toast('Ficha técnica removida.', 'sucesso');
    await renderizarFichasTecnicas();
  } catch(e) {
    console.error(e);
    toast('Erro ao remover ficha técnica.', 'erro');
  }
}

/* ══════════════════════════════════════════════════
   TELA COMPRAS
══════════════════════════════════════════════════ */

async function abrirCompras() {
  await abrirListaCompras('alertas');
}

async function recarregarCompras() {
  try {
    const [cfgs, , compras] = await Promise.all([
      Object.keys(itemConfigsCache).length ? Promise.resolve(Object.values(itemConfigsCache)) : listarItemConfigs(),
      garantirListenerEstoque(),
      listarCompras(),
    ]);
    if (!Object.keys(itemConfigsCache).length) {
      itemConfigsCache = {};
      cfgs.forEach(c => { itemConfigsCache[c.nomeKey] = c; });
    }
    comprasCache = compras;
    renderizarCompras();
    atualizarBadgeCompras();
  } catch(e) { console.error(e); toast('Erro ao carregar compras.', 'erro'); }
}

function atualizarBadgeCompras() {
  const alertas = _contarAlertasCompras();
  const badge   = document.getElementById('badge-compras');
  if (!badge) return;
  if (alertas > 0) {
    badge.textContent = alertas;
    badge.classList.remove('hidden');
  } else {
    badge.classList.add('hidden');
  }
}

function _contarAlertasCompras() {
  return Object.values(itemConfigsCache).filter(cfg => {
    if (cfg.estoqueMinimo == null) return false;
    if (!deveExibirNaListaCompras(cfg)) return false;
    const qtd = estoqueCache[cfg.nomeKey]?.qtd || 0;
    return qtd < cfg.estoqueMinimo;
  }).length;
}

function _alertasCompras() {
  return Object.values(itemConfigsCache)
    .filter(cfg => cfg.estoqueMinimo != null && deveExibirNaListaCompras(cfg))
    .map(cfg => {
      const qtdAtual = estoqueCache[cfg.nomeKey]?.qtd || 0;
      const falta    = cfg.estoqueMinimo - qtdAtual;
      const pct      = cfg.estoqueMinimo > 0 ? Math.min(100, Math.round((qtdAtual / cfg.estoqueMinimo) * 100)) : 100;
      /* estoqueMinimo é digitado pensando no estoque físico (sempre em
         unidade solta) — não na unidade de compra/separação do item. */
      return { nomeKey: cfg.nomeKey, nome: cfg.nome, unidade: estoqueCache[cfg.nomeKey]?.unidade || 'un',
               qtdAtual, estoqueMinimo: cfg.estoqueMinimo, qtdSugerida: cfg.qtdSugerida || 0,
               falta, pct };
    })
    .sort((a, b) => b.falta - a.falta);
}

function trocarAbaCompras(aba, btn) {
  _abaCompras = aba;
  document.querySelectorAll('#compras-tabs .tab').forEach(b => b.classList.remove('ativo'));
  if (btn) btn.classList.add('ativo');
  /* Controla só andamento/historico (alertas é seção separada) */
  ['andamento','historico'].forEach(id => {
    const el = document.getElementById(`compras-${id}`);
    if (el) el.classList.toggle('hidden', id !== aba);
  });
}

function filtrarCompras(valor) {
  _buscaCompras = valor;
  renderizarCompras();
}

function renderizarCompras() {
  trocarAbaCompras(_abaCompras, document.querySelector(`#compras-tabs .tab.ativo`));
  _renderAlertas();
  _renderAndamento();
  _renderHistorico();
}

function _renderAlertas() {
  const el = document.getElementById('compras-alertas');
  if (!el) return;
  const busca    = _buscaCompras.toLowerCase().trim();
  const todos    = busca ? _alertasCompras().filter(a => (a.nome || '').toLowerCase().includes(busca)) : _alertasCompras();
  const urgentes = todos.filter(a => a.falta > 0);
  const ok       = todos.filter(a => a.falta <= 0);
  const badge    = document.getElementById('badge-alertas-tab');
  if (badge) badge.textContent = urgentes.length || '';

  if (!todos.length) {
    el.innerHTML = '<p class="vazio-sep">Nenhum item com estoque mínimo configurado.</p>';
    return;
  }

  const renderCard = (a) => {
    const cor   = a.falta > 0 ? '' : ' ok';
    const label = a.falta > 0
      ? `<span class="compra-falta-destaque">${a.falta} ${a.unidade}${htmlConversaoCaixas(a.nome, a.falta)} abaixo do mínimo</span>`
      : `<span style="color:#15803d;font-weight:700">Estoque ok</span>`;
    const jaTemPedido = comprasCache.some(c => c.nomeKey === a.nomeKey && (c.status === 'pendente' || c.status === 'pedido'));
    return `
      <div class="compra-alerta-card${cor}">
        <div class="compra-alerta-nome">${_escHtml(a.nome)}</div>
        <div class="compra-alerta-nums">
          <span>Atual: <strong>${a.qtdAtual} ${a.unidade}</strong>${htmlConversaoCaixas(a.nome, a.qtdAtual)}</span>
          <span>Mínimo: <strong>${a.estoqueMinimo} ${a.unidade}</strong>${htmlConversaoCaixas(a.nome, a.estoqueMinimo)}</span>
          ${a.qtdSugerida ? `<span>Sugerido: <strong>${a.qtdSugerida} ${a.unidade}</strong>${htmlConversaoCaixas(a.nome, a.qtdSugerida)}</span>` : ''}
        </div>
        ${label}
        <div class="compra-alerta-barra-wrap">
          <div class="compra-alerta-barra-fill${a.falta > 0 ? ' deficit' : ''}" style="width:${a.pct}%"></div>
        </div>
        <div class="compra-alerta-acoes">
          ${a.falta > 0 && !jaTemPedido
            ? `<button class="btn-primario" style="font-size:13px;padding:8px 14px" onclick="abrirModalSolicitar('${a.nomeKey}')">+ Solicitar Compra</button>`
            : jaTemPedido ? `<span style="font-size:12px;color:#1d4ed8;font-weight:600">Pedido em andamento</span>` : ''}
        </div>
      </div>`;
  };

  el.innerHTML = (urgentes.length ? `<h3 style="font-size:13px;font-weight:700;color:#DC2626;margin-bottom:8px">Precisam Comprar (${urgentes.length})</h3>` + urgentes.map(renderCard).join('') : '')
               + (ok.length       ? `<h3 style="font-size:13px;font-weight:700;color:#15803d;margin:16px 0 8px">Estoque OK (${ok.length})</h3>` + ok.map(renderCard).join('') : '');
}

function _renderAndamento() {
  const el = document.getElementById('compras-andamento');
  if (!el) return;
  const busca  = _buscaCompras.toLowerCase().trim();
  const lista  = comprasCache.filter(c => (c.status === 'pendente' || c.status === 'pedido') && (!busca || (c.nome || '').toLowerCase().includes(busca)));
  const badge  = document.getElementById('badge-andamento-tab');
  if (badge) badge.textContent = lista.length || '';

  if (!lista.length) {
    el.innerHTML = '<p class="vazio-sep">Nenhum pedido em andamento.</p>';
    return;
  }

  el.innerHTML = lista.map(c => {
    const statusLabel = c.status === 'pedido' ? 'Pedido feito' : 'Pendente';
    const statusClass = c.status === 'pedido' ? 'compra-status-pedido' : 'compra-status-pendente';
    const data        = c.criadoEm?.toDate ? c.criadoEm.toDate().toLocaleDateString('pt-BR') : '—';
    return `
      <div class="compra-pedido-card">
        <div class="compra-pedido-topo">
          <div class="compra-pedido-nome">${_escHtml(c.nome)}</div>
          <span class="compra-status-badge ${statusClass}">${statusLabel}</span>
        </div>
        <div class="compra-pedido-detalhe">
          Qtd solicitada: <strong>${c.qtdSolicitada} ${c.unidade || 'un'}</strong>
          &nbsp;|&nbsp; Solicitado em: ${data}
          ${c.observacao ? `<br>Obs: ${_escHtml(c.observacao)}` : ''}
        </div>
        <div class="compra-pedido-acoes">
          ${c.status === 'pendente'
            ? `<button class="btn-primario"   style="font-size:13px;padding:8px 14px" onclick="marcarComoPedido('${c.id}')">Pedido Feito</button>`
            : ''}
          <button class="btn-primario" style="font-size:13px;padding:8px 14px;background:#15803d;border-color:#15803d" onclick="abrirModalReceber('${c.id}')">Registrar Recebimento</button>
          <button class="btn-secundario" style="font-size:12px;padding:6px 10px" onclick="cancelarCompra('${c.id}')">Cancelar</button>
        </div>
      </div>`;
  }).join('');
}

function _renderHistorico() {
  const el = document.getElementById('compras-historico');
  if (!el) return;
  const busca = _buscaCompras.toLowerCase().trim();
  const lista = comprasCache.filter(c => c.status === 'recebido' && (!busca || (c.nome || '').toLowerCase().includes(busca)));

  if (!lista.length) {
    el.innerHTML = '<p class="vazio-sep">Nenhuma compra concluída ainda.</p>';
    return;
  }

  el.innerHTML = lista.map(c => {
    const dataRec = c.recebidoEm?.toDate ? c.recebidoEm.toDate().toLocaleDateString('pt-BR') : '—';
    return `
      <div class="compra-pedido-card">
        <div class="compra-pedido-topo">
          <div class="compra-pedido-nome">${_escHtml(c.nome)}</div>
          <span class="compra-status-badge compra-status-recebido">Recebido</span>
        </div>
        <div class="compra-pedido-detalhe">
          Recebido: <strong>${c.qtdRecebida || c.qtdSolicitada} ${c.unidade || 'un'}</strong>
          &nbsp;|&nbsp; Data: ${dataRec}
          ${c.observacao ? `<br>Obs: ${_escHtml(c.observacao)}` : ''}
        </div>
      </div>`;
  }).join('');
}

/* ── Modais ── */

function abrirModalSolicitar(nomeKey) {
  const cfg  = itemConfigsCache[nomeKey];
  if (!cfg) return;
  _solicitarContext = { nomeKey, nome: cfg.nome, unidade: cfg.unidade || 'un' };
  document.getElementById('modal-solicitar-titulo').textContent = `Solicitar: ${cfg.nome}`;
  document.getElementById('modal-solicitar-qty').value  = cfg.qtdSugerida || '';
  document.getElementById('modal-solicitar-obs').value  = '';
  document.getElementById('modal-solicitar-compra').classList.remove('hidden');
}

function fecharModalSolicitarCompra() {
  document.getElementById('modal-solicitar-compra').classList.add('hidden');
  _solicitarContext = null;
}

async function confirmarSolicitacaoCompra() {
  if (!_solicitarContext) return;
  const qty = parseFloat(document.getElementById('modal-solicitar-qty').value);
  if (isNaN(qty) || qty <= 0) return toast('Informe uma quantidade válida.', 'erro');
  const obs = document.getElementById('modal-solicitar-obs').value.trim();
  const { nomeKey, nome, unidade } = _solicitarContext;
  try {
    await salvarCompraDB({
      nomeKey, nome, unidade,
      qtdSolicitada: qty,
      qtdAtual:      estoqueCache[nomeKey]?.qtd || 0,
      estoqueMinimo: itemConfigsCache[nomeKey]?.estoqueMinimo || 0,
      status:        'pendente',
      observacao:    obs,
    });
    fecharModalSolicitarCompra();
    toast(`Compra de "${nome}" solicitada!`, 'sucesso');
    await recarregarCompras();
    trocarAbaCompras('andamento', document.querySelectorAll('#compras-tabs .tab')[1]);
  } catch(e) { console.error(e); toast('Erro ao solicitar compra.', 'erro'); }
}

async function marcarComoPedido(id) {
  try {
    await atualizarCompraDB(id, { status: 'pedido', pedidoEm: new Date() });
    toast('Marcado como pedido feito!', 'sucesso');
    await recarregarCompras();
  } catch(e) { console.error(e); toast('Erro ao atualizar.', 'erro'); }
}

function abrirModalReceber(id) {
  const compra = comprasCache.find(c => c.id === id);
  if (!compra) return;
  _receberContext = compra;
  document.getElementById('modal-receber-info').textContent = `${compra.nome} — Solicitado: ${compra.qtdSolicitada} ${compra.unidade || 'un'}`;
  document.getElementById('modal-receber-qty').value = compra.qtdSolicitada;
  document.getElementById('modal-receber-compra').classList.remove('hidden');
}

function fecharModalReceberCompra() {
  document.getElementById('modal-receber-compra').classList.add('hidden');
  _receberContext = null;
}

async function confirmarRecebimentoCompra() {
  if (!_receberContext) return;
  const qty = parseFloat(document.getElementById('modal-receber-qty').value);
  if (isNaN(qty) || qty <= 0) return toast('Informe a quantidade recebida.', 'erro');
  const { id, nomeKey, nome, unidade } = _receberContext;
  try {
    await lancarMovimentacaoEstoque({
      nomeKey, nome, unidade, tipo: 'entrada', qtd: qty,
      obs: 'recebimento de compra', por: usuarioAtual?.nome || '—',
    });
    await atualizarCompraDB(id, { status: 'recebido', qtdRecebida: qty, recebidoEm: new Date() });
    fecharModalReceberCompra();
    toast(`+${qty} ${unidade} de "${nome}" adicionados ao estoque!`, 'sucesso');
    await recarregarCompras();
  } catch(e) { console.error(e); toast('Erro ao registrar recebimento.', 'erro'); }
}

async function cancelarCompra(id) {
  if (!confirm('Cancelar este pedido?')) return;
  try {
    await deletarCompraDB(id);
    toast('Pedido cancelado.', 'sucesso');
    await recarregarCompras();
  } catch(e) { console.error(e); toast('Erro ao cancelar.', 'erro'); }
}

