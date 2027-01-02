/* ============================================================
   FIRESTORE — operações com o banco de dados
   ============================================================ */

const TS = () => firebase.firestore.FieldValue.serverTimestamp();
const ARR_UNION = val => firebase.firestore.FieldValue.arrayUnion(val);

/* ── Helpers de data ── */
function toDate(val) {
  if (!val) return new Date(0);
  if (val.toDate) return val.toDate();
  return new Date(val);
}

function formatarData(val) {
  if (!val) return '—';
  return toDate(val).toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit', year: 'numeric' });
}

/* ════════════════════════════════════════
   USUÁRIOS — autenticação via Firebase Authentication
   O login continua sendo por "nome de usuário" na tela, mas por trás
   cada pessoa tem uma conta real no Firebase Auth, com um e-mail
   sintético derivado do nome (ex.: "joao.silva@sistema-separacao.local").
   A senha é validada e guardada pelo próprio Firebase — nunca mais
   trafega nem fica salva como hash dentro do Firestore.
════════════════════════════════════════ */

const AUTH_DOMINIO_USUARIO = 'sistema-separacao.local';

function normalizarNomeUsuario(nome) {
  return (nome || '')
    .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, '.')
    .replace(/^\.+|\.+$/g, '');
}

function _emailDoUsuario(nome) {
  return `${normalizarNomeUsuario(nome)}@${AUTH_DOMINIO_USUARIO}`;
}

/* O Firebase Auth exige senha com pelo menos 6 caracteres, mas o app
   sempre permitiu 4 (e várias contas antigas usam senha de 4 dígitos).
   Em vez de forçar todo mundo a redefinir a senha agora, completamos de
   forma determinística senhas curtas até 6 caracteres antes de qualquer
   chamada ao Firebase Auth — quem digita continua digitando a senha
   original de sempre; o preenchimento é só um detalhe interno. */
function _senhaFirebase(senha) {
  if (!senha || senha.length >= 6) return senha;
  let s = senha;
  while (s.length < 6) s += senha;
  return s.slice(0, 6);
}

/* App secundário do Firebase — usado só para criar a conta de OUTRA
   pessoa (ex.: CEO cadastrando um colaborador). createUserWithEmailAndPassword
   loga automaticamente como o usuário recém-criado quando chamado no app
   principal, o que derrubaria a sessão de quem está cadastrando; rodando
   num app secundário isso não acontece. */
function _appSecundario() {
  const NOME_APP = 'secundario';
  const existente = firebase.apps.find(a => a.name === NOME_APP);
  if (existente) return existente;

  const app = firebase.initializeApp(firebaseConfig, NOME_APP);
  /* Replica a ativação do App Check do app principal — sem isso, chamadas
     de Auth/Firestore pelo app secundário seriam rejeitadas se o App Check
     estiver com enforcement ligado no projeto. */
  if (typeof APPCHECK_SITE_KEY !== 'undefined' && APPCHECK_SITE_KEY) {
    app.appCheck().activate(APPCHECK_SITE_KEY, true);
  }
  return app;
}

/* roles: array de strings, ex: ['separador', 'coordenador'].
   Cria a conta no Firebase Auth (via app secundário, sem afetar a sessão
   atual) e o perfil em usuarios/{uid}. Desde 01/2027 quem grava o perfil é
   a sessão do CEO: as regras não aceitam mais a pessoa criar o próprio
   perfil (qualquer um podia se cadastrar de fora, até como CEO). */
async function criarUsuario(nome, senha, roles) {
  /* papel principal: ceo > coordenador > separador */
  const role = roles.includes('ceo') ? 'ceo'
    : roles.includes('coordenador') ? 'coordenador' : 'separador';

  const appSec   = _appSecundario();
  const cred     = await appSec.auth().createUserWithEmailAndPassword(_emailDoUsuario(nome), _senhaFirebase(senha));
  const uid      = cred.user.uid;

  const dados = {
    nome,
    nomeKey:  normalizarNomeUsuario(nome),
    role,           /* campo legado — mantido para compat */
    roles,          /* array com todos os papéis */
    ativo:     true,
    criadoEm: TS(),
  };
  await appSec.auth().signOut();
  await db.collection('usuarios').doc(uid).set(dados);

  return { id: uid, ...dados };
}

const CODIGOS_CREDENCIAL_INVALIDA = [
  'auth/user-not-found', 'auth/wrong-password', 'auth/invalid-credential',
  'auth/invalid-login-credentials',
];

/* Entra com um e-mail do Auth e lê o perfil. null = conta sem perfil
   (ex.: conta antiga aposentada por uma redefinição de senha).
   Perfil bloqueado pela administração → erro com code 'usuario/bloqueado'. */
async function _entrarComEmail(email, senha) {
  const cred = await firebase.auth().signInWithEmailAndPassword(email, _senhaFirebase(senha));
  const doc  = await db.collection('usuarios').doc(cred.user.uid).get();
  if (!doc.exists) { await firebase.auth().signOut(); return null; }
  const usuario = { id: cred.user.uid, ...doc.data() };
  if (usuario.ativo === false) {
    await firebase.auth().signOut();
    const err = new Error('Acesso bloqueado.');
    err.code = 'usuario/bloqueado';
    throw err;
  }
  if (!usuario.roles) usuario.roles = [usuario.role];
  return usuario;
}

async function autenticarUsuario(nome, senha) {
  let usuario = null;
  try {
    usuario = await _entrarComEmail(_emailDoUsuario(nome), senha);
  } catch (e) {
    if (!CODIGOS_CREDENCIAL_INVALIDA.includes(e.code)) throw e;
  }
  if (usuario) return usuario;

  /* Conta com login próprio (authEmail): a senha foi redefinida pela
     administração ou o nome foi alterado — o e-mail do Auth deixou de ser
     o derivado do nome digitado. */
  return _autenticarPorAuthEmail(nome, senha);
}

/* login_alias/<nomeKey> = { authEmail }: só diz com qual e-mail do Auth
   aquele nome entra. Antes o login lia o perfil inteiro em "usuarios" sem
   estar logado, o que deixava qualquer visitante ler a lista de usuários. */
async function salvarAliasLogin(nome, authEmail) {
  const key = normalizarNomeUsuario(nome);
  if (!key) return;
  const ref = db.collection('login_alias').doc(key);
  if (authEmail && authEmail !== _emailDoUsuario(nome)) await ref.set({ authEmail });
  else await ref.delete();
}

/* CEO abriu Usuários: cria os alias que faltam (contas de antes de 01/2027). */
async function garantirAliasLogin(usuarios) {
  const snap = await db.collection('login_alias').get();
  const tem = {};
  snap.docs.forEach(d => { tem[d.id] = d.data().authEmail; });
  for (const u of usuarios) {
    if (!u.authEmail || u.authEmail === _emailDoUsuario(u.nome)) continue;
    if (tem[normalizarNomeUsuario(u.nome)] !== u.authEmail) await salvarAliasLogin(u.nome, u.authEmail);
  }
}

async function _autenticarPorAuthEmail(nome, senha) {
  if (!firebase.auth().currentUser) await firebase.auth().signInAnonymously();
  const key = normalizarNomeUsuario(nome);
  if (!key) return null;
  const alias = await db.collection('login_alias').doc(key).get().catch(e => {
    if (e.code === 'permission-denied') return null;
    throw e;
  });
  if (!alias || !alias.exists) return null;
  const authEmail = alias.data().authEmail;
  if (!authEmail || authEmail === _emailDoUsuario(nome)) return null;
  try {
    return await _entrarComEmail(authEmail, senha);
  } catch (e) {
    if (CODIGOS_CREDENCIAL_INVALIDA.includes(e.code)) return null;
    throw e;
  }
}

/* E-mail do Auth com que a pessoa entra hoje. */
function emailAuthDoUsuario(usuario) {
  return usuario.authEmail || _emailDoUsuario(usuario.nome);
}

/* CEO altera nome, funções e se o acesso está liberado. Ao mudar o nome,
   o e-mail do Auth continua o mesmo — fica guardado em authEmail para o
   login pelo nome novo achar a conta. */
async function atualizarAcessoUsuario(usuario, { nome, roles, ativo }) {
  const role = roles.includes('ceo') ? 'ceo'
    : roles.includes('coordenador') ? 'coordenador' : 'separador';
  const dados = { roles, role, ativo, atualizadoEm: TS() };
  if (nome && nome !== usuario.nome) {
    dados.authEmail = emailAuthDoUsuario(usuario);
    dados.nome      = nome;
    dados.nomeKey   = normalizarNomeUsuario(nome);
  }
  await db.collection('usuarios').doc(usuario.id).update(dados);
  if (dados.nomeKey) {
    if (normalizarNomeUsuario(usuario.nome) !== dados.nomeKey) await db.collection('login_alias').doc(normalizarNomeUsuario(usuario.nome)).delete();
    await salvarAliasLogin(nome, dados.authEmail);
  }
}

/* CEO define uma senha nova para outra pessoa. Sem servidor, o Firebase
   não deixa trocar a senha de outra conta; então criamos uma conta nova
   no Auth (e-mail próprio, guardado em authEmail), copiamos o perfil para
   ela e apagamos o perfil antigo. A conta antiga fica sem perfil e deixa
   de entrar no app. Devolve o id novo. */
async function redefinirSenhaUsuario(usuario, novaSenha) {
  const base  = normalizarNomeUsuario(usuario.nome) || 'usuario';
  const email = `${base}.r${Date.now().toString(36)}@${AUTH_DOMINIO_USUARIO}`;

  const appSec = _appSecundario();
  const cred   = await appSec.auth().createUserWithEmailAndPassword(email, _senhaFirebase(novaSenha));
  const uid    = cred.user.uid;

  await appSec.auth().signOut();

  const { id, senhaHash, ...perfil } = usuario;   /* senhaHash: esquema antigo, não vai junto */
  if (!perfil.criadoEm) delete perfil.criadoEm;
  await db.collection('usuarios').doc(uid).set({
    ...perfil,
    authEmail:         email,
    senhaRedefinidaEm: TS(),
    festaLinkAtivaId:  null,
  });
  await salvarAliasLogin(usuario.nome, email);

  await db.collection('usuarios').doc(id).delete();
  return uid;
}

/* Troca a senha do usuário atualmente logado. Reautentica com a senha
   atual antes (o Firebase exige login "recente" para trocar senha, e
   isso já serve para validar que a senha atual está correta). Como não
   há e-mail real nem backend, esta é a única forma de redefinição de
   senha disponível hoje — quem esquecer a senha precisa que o CEO
   cadastre um usuário novo. */
async function trocarSenhaUsuarioAtual(senhaAtual, novaSenha) {
  const user = firebase.auth().currentUser;
  if (!user || !user.email) throw new Error('Sem sessão ativa.');

  const cred = firebase.auth.EmailAuthProvider.credential(user.email, _senhaFirebase(senhaAtual));
  await user.reauthenticateWithCredential(cred);
  await user.updatePassword(_senhaFirebase(novaSenha));
}

async function listarUsuarios() {
  const snap = await db.collection('usuarios').orderBy('nome').get();
  return snap.docs.map(d => {
    const data = d.data();
    if (!data.roles) data.roles = [data.role];
    return { id: d.id, ...data };
  });
}

async function deletarUsuario(id, nome) {
  if (nome) await db.collection('login_alias').doc(normalizarNomeUsuario(nome)).delete();
  return db.collection('usuarios').doc(id).delete();
}

/* Festa que o coordenador ganhou acesso via link — fica "grudado" na conta
   dele até a festa ser concluída, pra não precisar abrir o link de novo a
   cada login (ver firestore.rules: só esse campo pode ser autoeditado). */
async function salvarFestaLinkAtiva(uid, festaId) {
  return db.collection('usuarios').doc(uid).update({ festaLinkAtivaId: festaId });
}

async function limparFestaLinkAtiva(uid) {
  return db.collection('usuarios').doc(uid).update({ festaLinkAtivaId: null });
}

/* ════════════════════════════════════════
   FESTAS
════════════════════════════════════════ */

/* ── Festas ao vivo x festas antigas (Juliana, 12-03) ──
   Só as festas dos últimos FESTAS_AO_VIVO_DIAS dias e as futuras ficam
   "ao vivo" (atualizam sozinhas). As antigas são lidas 1 vez por sessão
   (no máximo a cada 30 min) e guardadas aqui — continuam aparecendo em
   histórico, agenda e relatórios, só não são reatualizadas a cada marcação
   de item. Quando ESTE aparelho altera/exclui uma festa antiga, só ela é
   relida (_festaAntigaAtualizar). A festa aberta na tela usa escutarFesta
   (documento próprio), que continua ao vivo sempre. */
const FESTAS_AO_VIVO_DIAS = 10;
const _festasAntigas = { mapa: null, carregadoEm: 0, promessa: null, ouvintes: new Set() };

function _limiteFestasAoVivo() {
  const d = new Date();
  d.setHours(0, 0, 0, 0);
  d.setDate(d.getDate() - FESTAS_AO_VIVO_DIAS);
  return d;
}
/* Festa com data gravada como data de verdade (Timestamp) e dentro da janela
   ao vivo. Data em outro formato (texto antigo) nunca entra na consulta ao
   vivo — fica sempre do lado das antigas, pra não sumir da lista. */
function _festaNaJanelaAoVivo(f, limite) {
  const v = f && f.data;
  if (!v || typeof v.toDate !== 'function') return false;
  return v.toDate() >= limite;
}

function _carregarFestasAntigas() {
  const A = _festasAntigas;
  if (A.promessa) return A.promessa;
  if (A.mapa && Date.now() - A.carregadoEm < 30 * 60 * 1000) return Promise.resolve(A.mapa);
  A.promessa = db.collection('festas').get().then(snap => {
    const m = new Map();
    snap.docs.forEach(d => m.set(d.id, { id: d.id, ...d.data() }));
    A.mapa = m;
    /* veio só da cópia do aparelho (internet ruim): pode estar incompleta,
       então relê na próxima vez que precisar */
    A.carregadoEm = snap.metadata.fromCache ? 0 : Date.now();
    return m;
  }).catch(e => {
    console.error('Erro ao carregar festas antigas:', e);
    if (!A.mapa) A.mapa = new Map();
    return A.mapa;
  }).finally(() => { A.promessa = null; });
  return A.promessa;
}

/* Relê só esta festa se ela estiver na lista das antigas (chamado depois de
   atualizarFesta/deletarFesta) e avisa as listas abertas */
async function _festaAntigaAtualizar(id) {
  const A = _festasAntigas;
  if (!A.mapa || !A.mapa.has(id)) return;
  try {
    const d = await db.collection('festas').doc(id).get();
    if (d.exists) A.mapa.set(id, { id: d.id, ...d.data() });
    else A.mapa.delete(id);
    A.ouvintes.forEach(fn => fn());
  } catch (e) { console.error('Erro ao reler festa antiga:', e); }
}

/* Toda gravação em festas/<id> feita neste aparelho (update/set/delete, de
   qualquer função) relê a festa se ela for uma das antigas — assim a lista
   não fica com status velho depois de concluir um fechamento atrasado. */
(function () {
  const proto = firebase.firestore.DocumentReference.prototype;
  ['update', 'set', 'delete'].forEach(m => {
    const orig = proto[m];
    proto[m] = function (...args) {
      const p = orig.apply(this, args);
      if (this.parent && this.parent.id === 'festas' && !this.parent.parent) {
        const id = this.id;
        Promise.resolve(p).then(() => _festaAntigaAtualizar(id), () => {});
      }
      return p;
    };
  });
})();

function escutarFestas(filtro, callback) {
  /* Coordenador (filtro por etapa): lista já pequena, segue como era */
  const porStatus = !!(filtro.status && filtro.status !== 'todas');
  let q = db.collection('festas');
  let limite = null;
  if (porStatus) {
    q = q.where('status', '==', filtro.status);
  } else {
    limite = _limiteFestasAoVivo();
    q = q.where('data', '>=', firebase.firestore.Timestamp.fromDate(limite));
  }
  /* Desempenho (12-03): com separadores marcando item atrás de item, cada
     marcação fazia TODO aparelho aberto reconverter e redesenhar as 106
     festas (2,4 MB). Agora a 1ª lista vai na hora e as seguintes são
     juntadas: no máximo 1 redesenho a cada 1,5s, sempre com o dado mais
     novo (a tela da festa aberta usa escutarFesta, que continua imediato). */
  const INTERVALO_MS = 1500;
  let vivos = null, vivosDoCache = false, timer = null, ultimaEntrega = 0, ativo = true;
  const entregar = () => {
    timer = null;
    if (!ativo || vivos === null) return;
    if (!porStatus && !_festasAntigas.mapa) return;   /* espera as antigas chegarem */
    ultimaEntrega = Date.now();
    let festas = vivos;
    if (!porStatus) {
      const ids = new Set(vivos.map(f => f.id));
      festas = vivos.slice();
      _festasAntigas.mapa.forEach((f, id) => {
        if (ids.has(id)) return;
        /* na janela ao vivo mas fora da consulta = excluída ou mudou de data */
        if (_festaNaJanelaAoVivo(f, limite)) return;
        festas.push(f);
      });
    }
    festas.sort((a, b) => toDate(b.data) - toDate(a.data));
    /* 2º argumento: true quando a lista veio só da cópia do aparelho e está
       vazia — ainda não dá pra dizer "nenhuma festa" (11-28: celular com
       internet ruim mostrava "Nenhuma festa cadastrada") */
    callback(festas, vivosDoCache && festas.length === 0);
  };
  const agendar = () => {
    if (timer || !ativo) return;
    const espera = Math.max(0, INTERVALO_MS - (Date.now() - ultimaEntrega));
    if (espera === 0) entregar();
    else timer = setTimeout(entregar, espera);
  };
  const unsub = q.onSnapshot(snap => {
    vivos = snap.docs.map(d => ({ id: d.id, ...d.data() }));
    vivosDoCache = snap.metadata.fromCache;
    agendar();
  }, err => console.error('Firestore listener error:', err));
  if (!porStatus) {
    _festasAntigas.ouvintes.add(agendar);
    _carregarFestasAntigas().then(agendar);
  }
  return () => {
    ativo = false;
    if (timer) clearTimeout(timer);
    _festasAntigas.ouvintes.delete(agendar);
    unsub();
  };
}

/* Todas as festas direto do servidor (nunca a cópia do aparelho, que pode
   estar incompleta). Usado onde decidir com dado incompleto causa estrago:
   a criação automática de festas a partir de Contratos criou 29 festas
   duplicadas em 11-28 porque leu a cópia incompleta de um celular. */
async function buscarTodasFestasServidor() {
  const snap = await db.collection('festas').get({ source: 'server' });
  return snap.docs.map(d => ({ id: d.id, ...d.data() }));
}

function escutarFesta(id, callback) {
  return db.collection('festas').doc(id).onSnapshot(doc => {
    if (doc.exists) callback({ id: doc.id, ...doc.data() });
  });
}

/* Como escutarFesta, mas avisa (com null) quando a festa foi excluída —
   usado onde o chamador precisa detectar e limpar uma referência órfã
   (ex.: festaLinkAtivaId do coordenador apontando pra uma festa apagada). */
function escutarFestaOuNula(id, callback, aoFalhar) {
  return db.collection('festas').doc(id).onSnapshot(doc => {
    /* Sem internet, "não existe" pode ser só "não está na cópia do
       aparelho" — não trata como excluída (senão o coordenador perdia o
       acesso à festa offline) */
    if (!doc.exists && doc.metadata.fromCache) return;
    callback(doc.exists ? { id: doc.id, ...doc.data() } : null);
  }, e => { console.error('Acesso à festa:', e); if (aoFalhar) aoFalhar(e); });
}

async function salvarFesta(dados) {
  return db.collection('festas').add({
    ...dados,
    status:    'agendada',   /* criada → aguardando separação */
    criadoEm: TS(),
    alteracoes: [],
  });
}

async function atualizarFesta(id, dados) {
  return db.collection('festas').doc(id).update(dados);
}

/* Lê uma festa específica fresca do servidor (não do cache/listener) — usado
   onde escrever a partir de um cache possivelmente defasado corromperia o
   array itens (ex.: editar quantidade de uma festa pela tela de Estoque). */
async function buscarFestaPorId(id) {
  const doc = await db.collection('festas').doc(id).get();
  return doc.exists ? { id: doc.id, ...doc.data() } : null;
}

function _slugFesta(nome) {
  return (nome || '')
    .normalize('NFD').replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40);
}

/* Link da festa (24h pra abrir). Desde 01/2027 a equipe da festa entra por
   ele SEM senha: diz o nome e a função (ver "ENTRAR NA FESTA PELO LINK" em
   js/app.js). Como o link sozinho dá acesso, o código é longo e aleatório. */
async function gerarLinkConferencia(festaId, nomeFesta) {
  const sufixo   = crypto.randomUUID().replace(/-/g, '');
  const slug     = _slugFesta(nomeFesta);
  const token    = slug ? `${slug}-${sufixo}` : sufixo;
  const expiraEm = firebase.firestore.Timestamp.fromMillis(Date.now() + 24 * 60 * 60 * 1000);
  await db.collection('links_conferencia').doc(token).set({ festaId, tipo: 'equipe', criadoEm: TS(), expiraEm });
  return token;
}

async function buscarLinkConferencia(token) {
  const doc = await db.collection('links_conferencia').doc(token).get();
  return doc.exists ? doc.data() : null;
}

/* Cancela todos os links da festa: quem entrou por eles perde o acesso. */
async function cancelarLinksFesta(festaId) {
  const snap = await db.collection('links_conferencia').where('festaId', '==', festaId).get({ source: 'server' });
  const vivos = snap.docs.filter(d => !d.data().cancelado);
  for (const d of vivos) await d.ref.update({ cancelado: true });
  return vivos.length;
}

/* Quem entrou pelo link: [{ nome, funcao, em, token }] */
async function listarEquipeDoLink(festaId) {
  const snap = await db.collection('acessos_festa').orderBy(`festas.${festaId}.em`).get({ source: 'server' });
  return snap.docs.map(d => d.data().festas[festaId]);
}

/* Registro de quem entrou: acessos_festa/<uid anônimo do celular> =
   { atual: festaId, festas: { <festaId>: { token, nome, funcao, em } } }.
   As regras conferem o link aqui e é este registro que libera a festa. */
async function registrarAcessoFesta(festaId, token, nome, funcao) {
  if (!firebase.auth().currentUser?.isAnonymous) await firebase.auth().signInAnonymously();
  const uid = firebase.auth().currentUser.uid;
  const entrada = { token, nome, funcao, em: TS() };
  await db.collection('acessos_festa').doc(uid).set({ atual: festaId, festas: { [festaId]: entrada } }, { merge: true });
  /* Confirma no servidor que a festa abriu (a gravação acima não espera) */
  const f = await db.collection('festas').doc(festaId).get({ source: 'server' });
  if (!f.exists) { const e = new Error('Festa não encontrada'); e.code = 'not-found'; throw e; }
  return { id: uid, festa: { id: f.id, ...f.data() } };
}

async function buscarMeuAcessoFesta() {
  const u = firebase.auth().currentUser;
  if (!u || !u.isAnonymous) return null;
  const d = await db.collection('acessos_festa').doc(u.uid).get();
  return d.exists ? { id: u.uid, ...d.data() } : null;
}

async function resetarParaAgendada(id, itens) {
  const DEL = () => firebase.firestore.FieldValue.delete();
  return db.collection('festas').doc(id).update({
    status:             'agendada',
    statusManualEm:     TS(),   /* volta de etapa feita à mão (ver firestore.rules) */
    itens,
    editandoAgora:      null,
    alteracoes:         [],
    colaborador:        DEL(),
    coordenador:        DEL(),
    separacaoInicio:    DEL(),
    separacaoFim:       DEL(),
    primeiroItemEm:     DEL(),
    conferenciaFim:     DEL(),
    retornoFim:         DEL(),
    galpaoFim:          DEL(),
    obsSeparacao:       DEL(),
    obsConferencia:     DEL(),
    obsRetorno:         DEL(),
    obsGalpao:          DEL(),
    fotosSeparacao:     DEL(),
    fotosConferencia:   DEL(),
    fotosRetorno:       DEL(),
    fotosGalpao:        DEL(),
    divergencias:       DEL(),
    recontagens:        DEL(),
    divergenciasGalpao: DEL(),
    ultimaAlteracao:    DEL(),
  });
}

async function deletarFesta(id) {
  return db.collection('festas').doc(id).delete();
}

/* Colaborador inicia a separação: agendada → separando */
async function iniciarSeparacao(id, colaborador) {
  return db.collection('festas').doc(id).update({
    status:           'separando',
    colaborador,
    separacaoInicio: TS(),
  });
}

/* Marca um item como separado; no primeiro item, registra primeiroItemEm para medir tempo */
async function marcarItemSeparado(festaId, itens, ehPrimeiro) {
  const update = { itens };
  if (ehPrimeiro) update.primeiroItemEm = TS();
  return db.collection('festas').doc(festaId).update(update);
}

const PROXIMA_ETAPA = {
  separacao:   'conferencia',
  conferencia: 'festa',
  retorno:     'galpao',
  galpao:      'concluida',
};

async function concluirEtapa(id, etapa, dados) {
  return db.collection('festas').doc(id).update({
    ...dados,
    status:          PROXIMA_ETAPA[etapa],
    [`${etapa}Fim`]: TS(),
  });
}

/* Edição de data/hora/quantidades enquanto agendada ou separando */
async function editarFestaDados(id, { data, hora, tipoEvento, convidados, contrato, itens }, alteracoes, usuarioNome) {
  const registro = {
    alteradoEm:  new Date().toISOString(),
    alteradoPor: usuarioNome,
    campos:      alteracoes,   /* array de { campo, de, para } */
  };

  return db.collection('festas').doc(id).update({
    data,
    hora,
    tipoEvento,
    convidados,
    contrato,
    itens,
    ultimaAlteracao: TS(),
    alteracoes:      ARR_UNION(registro),
  });
}

/* ════════════════════════════════════════
   CATEGORIAS (grupos/setores de separação)
════════════════════════════════════════ */

async function listarCategorias() {
  const snap = await db.collection('categorias').orderBy('ordem').get();
  return snap.docs.map(d => ({ id: d.id, ...d.data() }));
}

async function salvarCategoriaDB(dados) {
  const snap = await db.collection('categorias')
    .where('nomeKey', '==', dados.nomeKey).limit(1).get();
  if (!snap.empty) {
    return db.collection('categorias').doc(snap.docs[0].id).update({ ...dados, updatedAt: TS() });
  }
  return db.collection('categorias').add({ ...dados, criadoEm: TS(), updatedAt: TS() });
}

async function deletarCategoriaDB(id) {
  return db.collection('categorias').doc(id).delete();
}

/* ════════════════════════════════════════
   FICHAS TÉCNICAS — receitas de produção: rendimento-base + insumos, usadas
   pra converter automaticamente a quantidade em Registrar Produção.
════════════════════════════════════════ */

async function listarFichasTecnicas() {
  const snap = await db.collection('fichas_tecnicas').get();
  return snap.docs
    .map(d => ({ id: d.id, ...d.data() }))
    .sort((a, b) => (a.nome || '').localeCompare(b.nome || '', 'pt-BR'));
}

async function salvarFichaTecnicaDB(dados) {
  if (dados.id) {
    const { id, ...resto } = dados;
    return db.collection('fichas_tecnicas').doc(id).update({ ...resto, updatedAt: TS() });
  }
  return db.collection('fichas_tecnicas').add({ ...dados, criadoEm: TS(), updatedAt: TS() });
}

async function deletarFichaTecnicaDB(id) {
  return db.collection('fichas_tecnicas').doc(id).delete();
}

/* ════════════════════════════════════════
   CONFIGURAÇÕES DE ITENS (grupos, prioridade, stand-by)
════════════════════════════════════════ */

async function listarItemConfigs() {
  /* Ordena aqui, não no banco: orderBy('grupo') no Firestore some com todo
     doc SEM o campo grupo (item sem categoria) — e aí a conferência não
     achava o cadastro do item e mostrava até item desligado (Bar Back). */
  const snap = await db.collection('item_config').get();
  return snap.docs.map(d => ({ id: d.id, ...d.data() }))
    .sort((a, b) => String(a.grupo || '').localeCompare(String(b.grupo || ''), 'pt-BR'));
}

/* Devolve SEMPRE o id do doc gravado (novo ou existente) — quem chama precisa
   dele pra guardar no itemConfigsCache; sem isso a linha recém-criada fica com
   id undefined e "Editar" acusa "Item não encontrado" até recarregar a página. */
async function salvarItemConfigDB(dados) {
  /* Edição de doc existente — atualiza pelo ID para evitar duplicata se nomeKey mudou */
  if (dados.id) {
    const { id, ...rest } = dados;
    await db.collection('item_config').doc(id).update({ ...rest, updatedAt: TS() });
    return id;
  }
  /* Criação: upsert por nomeKey */
  const snap = await db.collection('item_config')
    .where('nomeKey', '==', dados.nomeKey).limit(1).get();
  if (!snap.empty) {
    await db.collection('item_config').doc(snap.docs[0].id).update({
      ...dados, updatedAt: TS(),
    });
    return snap.docs[0].id;
  }
  const ref = await db.collection('item_config').add({ ...dados, criadoEm: TS(), updatedAt: TS() });
  return ref.id;
}

async function deletarItemConfigDB(id) {
  return db.collection('item_config').doc(id).delete();
}

/* ════════════════════════════════════════
   ESTOQUE
════════════════════════════════════════ */

async function buscarEstoque() {
  const snap = await db.collection('estoque').get();
  const result = {};
  snap.docs.forEach(d => {
    const data = d.data();
    result[data.nomeKey] = { id: d.id, ...data };
  });
  return result;
}

/* Listener em tempo real do estoque inteiro — mantido vivo pela sessão toda
   (ver garantirListenerEstoque em app.js), pra não precisar de um .get() da
   coleção inteira toda vez que uma tela de estoque abre. */
/* Mesmo nomeKey em 2+ docs: vale o de MENOR id — é o que a gravação usa
   (where nomeKey == x .limit(1) devolve em ordem de id). Antes a tela ficava
   com o último, então a contagem ia pra um doc e a tela mostrava o outro
   (Absolut 97 x contagem 29, 11-21). Os outros ficam em estoqueDuplicados
   pro CEO limpar. */
let estoqueDuplicados = {};   /* nomeKey -> [{ id, ...data }] (o 1º é o que vale) */

function escutarEstoque(callback) {
  return db.collection('estoque').onSnapshot(snap => {
    const result = {};
    const porKey = {};
    snap.docs.slice().sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)).forEach(d => {
      const data = d.data();
      if (!data.nomeKey) return;
      (porKey[data.nomeKey] = porKey[data.nomeKey] || []).push({ id: d.id, ...data });
    });
    const dup = {};
    Object.entries(porKey).forEach(([k, docs]) => {
      result[k] = docs[0];
      if (docs.length > 1) dup[k] = docs;
    });
    estoqueDuplicados = dup;
    callback(result);
  }, err => console.error('Firestore listener error (estoque):', err));
}

/* Apaga os docs extras de cada nomeKey duplicado, mantendo o 1º (o que
   recebe as contagens). O valor de cada doc apagado fica guardado no doc
   mantido (duplicadosRemovidos) pra consulta. */
async function limparEstoqueDuplicado(grupos, por) {
  let n = 0;
  for (const docs of grupos) {
    const [manter, ...extras] = docs;
    if (!manter || !extras.length) continue;
    const batch = db.batch();
    extras.forEach(e => batch.delete(db.collection('estoque').doc(e.id)));
    batch.update(db.collection('estoque').doc(manter.id), {
      duplicadosRemovidos: firebase.firestore.FieldValue.arrayUnion(...extras.map(e => ({
        id: e.id, qtd: e.qtd ?? null, nome: e.nome || '', removidoEm: new Date(), por: por || '—',
      }))),
    });
    await batch.commit();
    n += extras.length;
  }
  return n;
}

async function salvarItemEstoque(nomeKey, dados) {
  const snap = await db.collection('estoque')
    .where('nomeKey', '==', nomeKey).limit(1).get();
  if (!snap.empty) {
    return db.collection('estoque').doc(snap.docs[0].id).update({
      ...dados, nomeKey, updatedAt: TS(),
    });
  }
  return db.collection('estoque').add({
    ...dados, nomeKey, updatedAt: TS(),
  });
}

/* Renomeia a CHAVE de um doc de estoque já existente (in place, mesmo doc,
   preserva qtd e demais campos). Usado só quando um item é renomeado e o
   nomeKey recalculado a partir do nome novo é diferente do antigo — sem
   isso a contagem já feita ficaria "presa" sob a chave antiga. */
async function renomearChaveEstoque(docId, novoNomeKey, novoNome) {
  return db.collection('estoque').doc(docId).update({
    nomeKey: novoNomeKey, nome: novoNome, updatedAt: TS(),
  });
}

async function registrarContagemHistorico({ nomeKey, nome, unidade, qtd, contadoPor, tipo }) {
  return db.collection('historico_contagem').add({
    nomeKey, nome, unidade, qtd, contadoPor,
    tipo: tipo || 'contagem', /* 'contagem' (inventário geral) | 'entrada' (mercadoria recebida) */
    contadoEm: TS(),
  });
}

/* ════════════════════════════════════════
   LIVRO-CAIXA DE ESTOQUE
   Toda mudança de estoque passa por aqui: atualiza o saldo do item E grava
   um lançamento em historico_contagem com o saldo resultante e (quando for
   saída de evento) o vínculo com a festa. É a fonte única de mutação —
   nenhuma tela deve chamar salvarItemEstoque diretamente para MUDAR
   quantidade (só renomear chave / metadados).

   mov = {
     nomeKey, nome, unidade,
     tipo,        // 'entrada' | 'saida' | 'retorno' | 'contagem' | 'producao_baixa' | 'producao_entrada'
     motivo,      // p/ tipo 'saida': 'evento' | 'pedido_cliente' | 'emprestimo' | 'uso_interno' | 'perda'
     qtd,         // magnitude (sempre positiva); p/ 'contagem' é o valor absoluto contado
     festaId, festaNome,   // quando motivo === 'evento'
     obs,         // texto livre (nome do cliente, etc.)
     por,         // quem registrou
     ultimaContagemEm,     // opcional, só p/ 'contagem'
   }
   Retorna o novo saldo do item.
════════════════════════════════════════ */
const _SINAL_MOV = {
  entrada: 1, retorno: 1, producao_entrada: 1,
  saida: -1, producao_baixa: -1,
};

async function lancarMovimentacaoEstoque(mov) {
  const nomeKey  = mov.nomeKey;
  if (!nomeKey) throw new Error('lancarMovimentacaoEstoque: nomeKey obrigatório');
  const absoluto = mov.tipo === 'contagem';

  const snap  = await db.collection('estoque').where('nomeKey', '==', nomeKey).limit(1).get();
  const docRef     = snap.empty ? db.collection('estoque').doc() : snap.docs[0].ref;
  const atual      = snap.empty ? {} : snap.docs[0].data();
  const saldoAntes = Number(atual.qtd) || 0;

  let delta, saldoDepois;
  if (absoluto) {
    saldoDepois = Number(mov.qtd) || 0;
    delta       = saldoDepois - saldoAntes;
  } else {
    delta       = (_SINAL_MOV[mov.tipo] || 0) * Math.abs(Number(mov.qtd) || 0);
    saldoDepois = saldoAntes + delta;
  }

  const nome    = mov.nome    || atual.nome    || nomeKey;
  const unidade = mov.unidade || atual.unidade || 'un';

  const patch = { nomeKey, nome, unidade, updatedAt: TS() };
  /* increment() só é seguro se o campo já for numérico; senão escreve o
     valor absoluto calculado. */
  if (absoluto || snap.empty || typeof atual.qtd !== 'number') {
    patch.qtd = saldoDepois;
  } else {
    patch.qtd = firebase.firestore.FieldValue.increment(delta);
  }
  if (absoluto) patch.ultimaContagemEm = mov.ultimaContagemEm || TS();
  await docRef.set(patch, { merge: true });

  /* Data do lançamento: normalmente "agora"; num lançamento retroativo a tela
     passa mov.data (a data real da saída/entrada) pra aparecer no dia certo. */
  const dataLanc = (mov.data instanceof Date && !isNaN(mov.data))
    ? firebase.firestore.Timestamp.fromDate(mov.data)
    : TS();

  const lanc = {
    nomeKey, nome, unidade,
    tipo:  mov.tipo,
    motivo: mov.motivo || '',
    qtd:   absoluto ? saldoDepois : Math.abs(Number(mov.qtd) || 0),
    delta,
    saldoDepois,
    contadoPor: mov.por || '—',
    contadoEm:  dataLanc,
    ...(mov.data instanceof Date && !isNaN(mov.data) ? { retroativo: true, registradoEm: TS() } : {}),
  };
  if (mov.festaId)   lanc.festaId   = mov.festaId;
  if (mov.festaNome) lanc.festaNome = mov.festaNome;
  if (mov.obs)       lanc.obs       = mov.obs;
  await db.collection('historico_contagem').add(lanc);

  return saldoDepois;
}

/* Saída/retorno de FESTA: fica só no histórico (informativo) — entra no
   "deveria ter" das Movimentações pra mostrar a diferença na próxima
   contagem, mas NÃO mexe no saldo do estoque. Quem manda no saldo é a
   contagem (pedido da Juliana em 10-07: festas de teste estavam deixando o
   estoque real negativo). */
async function registrarMovInformativaEstoque(mov) {
  if (!mov.nomeKey) throw new Error('registrarMovInformativaEstoque: nomeKey obrigatório');
  const dataLanc = (mov.data instanceof Date && !isNaN(mov.data))
    ? firebase.firestore.Timestamp.fromDate(mov.data)
    : TS();
  const lanc = {
    nomeKey: mov.nomeKey, nome: mov.nome || mov.nomeKey, unidade: mov.unidade || 'un',
    tipo:   mov.tipo,
    motivo: mov.motivo || '',
    qtd:    Math.abs(Number(mov.qtd) || 0),
    delta:  0,
    informativo: true,
    contadoPor: mov.por || '—',
    contadoEm:  dataLanc,
    ...(mov.data instanceof Date && !isNaN(mov.data) ? { retroativo: true, registradoEm: TS() } : {}),
  };
  if (mov.festaId)   lanc.festaId   = mov.festaId;
  if (mov.festaNome) lanc.festaNome = mov.festaNome;
  if (mov.obs)       lanc.obs       = mov.obs;
  await db.collection('historico_contagem').add(lanc);
}

/* Lançamento de festa que ainda desconta/soma no saldo (feito antes da v139) */
const movFestaMexeNoSaldo = r => !r.excluido && !r.informativo && !!r.festaId
  && (r.tipo === 'saida' || r.tipo === 'retorno');

/* Converte os lançamentos de festa antigos em informativos: desfaz o efeito
   deles no saldo (mesma propagação da exclusão — para na próxima contagem)
   e mantém o registro no histórico. Retorna quantos foram convertidos. */
async function _movsFestaNoSaldo() {
  const snap = await db.collection('historico_contagem').where('motivo', '==', 'evento').get();
  return snap.docs.map(d => ({ id: d.id, ref: d.ref, ...d.data() })).filter(movFestaMexeNoSaldo);
}

async function contarMovsFestaNoSaldo() {
  return (await _movsFestaNoSaldo()).length;
}

/* Lançamentos de festas que já foram excluídas (ex.: festa de teste apagada
   antes da v139, quando a exclusão ainda não levava os lançamentos junto). */
async function listarMovsDeFestasExcluidas() {
  const [hist, festas] = await Promise.all([
    db.collection('historico_contagem').where('motivo', '==', 'evento').get(),
    db.collection('festas').get(),
  ]);
  const existentes = new Set(festas.docs.map(d => d.id));
  return hist.docs.map(d => ({ id: d.id, ...d.data() }))
    .filter(r => !r.excluido && r.festaId && !existentes.has(r.festaId));
}

/* Por produto, numa passada só (lê os lançamentos do item 1×, grava em
   lote): mesma regra de _propagarDiffEstoque — o efeito de cada festa
   removida corre pelos lançamentos seguintes até a próxima contagem (que só
   ajusta o delta dela); se não houver contagem depois, corrige o saldo.
   Uma execução por vez (início automático + botão não podem somar 2×). */
let _tirandoFestasDoSaldo = null;
function tirarMovsFestaDoSaldo(por) {
  if (!_tirandoFestasDoSaldo) {
    _tirandoFestasDoSaldo = _tirarMovsFestaDoSaldo(por)
      .finally(() => { _tirandoFestasDoSaldo = null; });
  }
  return _tirandoFestasDoSaldo;
}

async function _tirarMovsFestaDoSaldo(por) {
  const pendentes = await _movsFestaNoSaldo();
  const chaves = [...new Set(pendentes.map(r => r.nomeKey).filter(Boolean))];
  let total = 0;
  for (const nomeKey of chaves) {
    const regs = await _lancamentosDoItem(nomeKey);
    const ops = [];
    let acc = 0;   /* quanto o saldo corrido precisa mudar a partir daqui */
    for (const r of regs) {
      if (movFestaMexeNoSaldo(r)) {
        const d = _deltaMov(r) || 0;
        ops.push([r.ref, {
          informativo: true, delta: 0, saldoDepois: null,
          deltaOriginal: d, tiradoDoSaldoPor: por || '—', tiradoDoSaldoEm: TS(),
        }]);
        acc -= d;
        total++;
      } else if ((r.tipo || 'contagem') === 'contagem') {
        if (acc && r.delta != null) ops.push([r.ref, { delta: (Number(r.delta) || 0) - acc }]);
        acc = 0;
      } else if (acc && r.saldoDepois != null) {
        ops.push([r.ref, { saldoDepois: (Number(r.saldoDepois) || 0) + acc }]);
      }
    }
    if (acc) {
      const est = await db.collection('estoque').where('nomeKey', '==', nomeKey).limit(1).get();
      if (!est.empty) ops.push([est.docs[0].ref, {
        qtd: firebase.firestore.FieldValue.increment(acc), updatedAt: TS(),
      }]);
    }
    for (let i = 0; i < ops.length; i += 400) {
      const batch = db.batch();
      ops.slice(i, i + 400).forEach(([ref, patch]) => batch.update(ref, patch));
      await batch.commit();
    }
  }
  return total;
}

/* ════════════════════════════════════════
   EDITAR / EXCLUIR LANÇAMENTO DO LIVRO-CAIXA
   Corrigir um lançamento antigo muda o saldo de tudo que veio DEPOIS dele,
   até a próxima contagem (contagem é valor absoluto — "zera" a cadeia).
   Por isso a correção é propagada como uma diferença (diff):
     • lançamentos seguintes (não-contagem) → saldoDepois += diff;
     • a próxima contagem → só o delta dela muda (o saldo contado não);
     • se não houver contagem depois → o saldo atual do item += diff.
   Excluir não apaga o doc: marca excluido=true (fica a trilha de quem
   excluiu e quando) e some de todas as listagens.
════════════════════════════════════════ */
const _tsMov = r => r.contadoEm?.toMillis ? r.contadoEm.toMillis()
  : (r.contadoEm ? new Date(r.contadoEm).getTime() : 0);

/* Delta efetivo de um lançamento (registros antigos não guardavam delta) */
function _deltaMov(r) {
  if (r.delta != null) return Number(r.delta) || 0;
  if ((r.tipo || 'contagem') === 'contagem') return null; /* desconhecido */
  return (_SINAL_MOV[r.tipo] || 0) * Math.abs(Number(r.qtd) || 0);
}

async function _lancamentosDoItem(nomeKey) {
  const snap = await db.collection('historico_contagem').where('nomeKey', '==', nomeKey).get();
  return snap.docs.map(d => ({ id: d.id, ref: d.ref, ...d.data() }))
    .filter(r => !r.excluido)
    .sort((a, b) => _tsMov(a) - _tsMov(b));
}

/* Aplica diff em tudo que vem a partir de "desdeMs" (exceto o próprio
   lançamento). Retorna true se o saldo atual do item mudou. */
async function _propagarDiffEstoque(nomeKey, desdeMs, diff, excetoId) {
  if (!diff) return false;
  const regs  = await _lancamentosDoItem(nomeKey);
  const batch = db.batch();
  let chegouEmContagem = false;
  for (const r of regs) {
    if (r.id === excetoId || _tsMov(r) < desdeMs) continue;
    if ((r.tipo || 'contagem') === 'contagem') {
      if (r.delta != null) batch.update(r.ref, { delta: (Number(r.delta) || 0) - diff });
      chegouEmContagem = true;
      break;
    }
    if (r.saldoDepois != null) batch.update(r.ref, { saldoDepois: (Number(r.saldoDepois) || 0) + diff });
  }
  if (!chegouEmContagem) {
    const snap = await db.collection('estoque').where('nomeKey', '==', nomeKey).limit(1).get();
    if (!snap.empty) {
      const atual = Number(snap.docs[0].data().qtd) || 0;
      batch.update(snap.docs[0].ref, { qtd: atual + diff, updatedAt: TS() });
    }
  }
  await batch.commit();
  return !chegouEmContagem;
}

/* Junta um nome de estoque que não está no Cadastro (ex.: "agua_com_gas",
   criado por contagem/festa com o nome escrito diferente) no item certo do
   Cadastro: os lançamentos passam pro nomeKey do destino (o antigo fica em
   nomeKeyAntigo), o doc de estoque do nome errado é apagado e o saldo do
   destino fica com o valor que a pessoa escolheu (só gera lançamento se
   mudar). destino = { nomeKey, nome, unidade } */
async function juntarNomeEstoque(origemKey, destino, qtdFinal, por) {
  if (!origemKey || !destino?.nomeKey || origemKey === destino.nomeKey) throw new Error('Junção inválida.');
  const hist = await db.collection('historico_contagem').where('nomeKey', '==', origemKey).get();
  for (let i = 0; i < hist.docs.length; i += 400) {
    const batch = db.batch();
    hist.docs.slice(i, i + 400).forEach(d => batch.update(d.ref, {
      nomeKey: destino.nomeKey, nome: destino.nome, nomeKeyAntigo: origemKey,
    }));
    await batch.commit();
  }

  const estOrig = await db.collection('estoque').where('nomeKey', '==', origemKey).get();
  const batchDel = db.batch();
  estOrig.docs.forEach(d => batchDel.delete(d.ref));
  await batchDel.commit();

  const estDest = await db.collection('estoque').where('nomeKey', '==', destino.nomeKey).limit(1).get();
  const atual   = estDest.empty ? null : estDest.docs[0].data();
  if (!atual || Number(atual.qtd) !== Number(qtdFinal)) {
    await lancarMovimentacaoEstoque({
      nomeKey: destino.nomeKey, nome: destino.nome, unidade: destino.unidade || atual?.unidade || 'un',
      tipo: 'contagem', qtd: Number(qtdFinal) || 0,
      obs: `junção de nomes: "${origemKey}" virou este item`,
      ultimaContagemEm: atual?.ultimaContagemEm || null,
      por,
    });
  }
  return hist.docs.length;
}

/* novo = { qtd, data (Date|null — ignorado em contagem), obs } */
async function editarMovimentacaoEstoque(id, novo, por) {
  const ref  = db.collection('historico_contagem').doc(id);
  const snap = await ref.get();
  if (!snap.exists) throw new Error('Lançamento não encontrado.');
  const r    = snap.data();
  const tipo = r.tipo || 'contagem';
  const tsAntigo = _tsMov(r);
  const qtdNova  = Math.abs(Number(novo.qtd) || 0);

  const auditoria = {
    editadoPor: por || '—', editadoEm: TS(),
    edicoes: firebase.firestore.FieldValue.arrayUnion({
      em: new Date(), por: por || '—',
      antes: { qtd: r.qtd ?? null, contadoEm: r.contadoEm || null, obs: r.obs || '' },
    }),
  };
  const patch = { qtd: qtdNova, obs: novo.obs || '', ...auditoria };

  /* Informativo (festa) não mexe no saldo: corrige só o registro */
  if (r.informativo) {
    const dataNova = (novo.data instanceof Date && !isNaN(novo.data)) ? novo.data : null;
    if (dataNova && Math.abs(dataNova.getTime() - tsAntigo) > 60000) {
      patch.contadoEm  = firebase.firestore.Timestamp.fromDate(dataNova);
      patch.retroativo = true;
    }
    await ref.update(patch);
    return;
  }

  if (tipo === 'contagem') {
    const diff = qtdNova - (Number(r.qtd) || 0);
    patch.saldoDepois = qtdNova;
    if (r.delta != null) patch.delta = (Number(r.delta) || 0) + diff;
    await ref.update(patch);
    await _propagarDiffEstoque(r.nomeKey, tsAntigo, diff, id);
    return;
  }

  const sinal      = _SINAL_MOV[tipo] || 0;
  const deltaVelho = _deltaMov(r);
  const deltaNovo  = sinal * qtdNova;
  const dataNova   = (novo.data instanceof Date && !isNaN(novo.data)) ? novo.data : null;
  const mudouData  = dataNova && Math.abs(dataNova.getTime() - tsAntigo) > 60000;

  if (!mudouData) {
    const diff = deltaNovo - deltaVelho;
    patch.delta = deltaNovo;
    if (r.saldoDepois != null) patch.saldoDepois = (Number(r.saldoDepois) || 0) + diff;
    await ref.update(patch);
    await _propagarDiffEstoque(r.nomeKey, tsAntigo, diff, id);
    return;
  }

  /* Mudou de data: tira da posição antiga e reinsere na nova */
  await _propagarDiffEstoque(r.nomeKey, tsAntigo, -deltaVelho, id);
  const novoMs = dataNova.getTime();
  const anteriores = (await _lancamentosDoItem(r.nomeKey))
    .filter(x => x.id !== id && _tsMov(x) < novoMs);
  const ant = anteriores[anteriores.length - 1];
  const saldoAntes = ant ? (ant.saldoDepois != null ? Number(ant.saldoDepois)
                          : ((ant.tipo || 'contagem') === 'contagem' ? Number(ant.qtd) : null)) : null;
  patch.delta       = deltaNovo;
  patch.saldoDepois = saldoAntes != null ? saldoAntes + deltaNovo : null;
  patch.contadoEm   = firebase.firestore.Timestamp.fromDate(dataNova);
  patch.retroativo  = true;
  await ref.update(patch);
  await _propagarDiffEstoque(r.nomeKey, novoMs, deltaNovo, id);
}

async function excluirMovimentacaoEstoque(id, por) {
  const ref  = db.collection('historico_contagem').doc(id);
  const snap = await ref.get();
  if (!snap.exists) throw new Error('Lançamento não encontrado.');
  const r = snap.data();
  const delta = _deltaMov(r);
  if (delta == null) throw new Error('Contagem antiga sem registro do saldo anterior — corrija editando o valor em vez de excluir.');
  await ref.update({ excluido: true, excluidoPor: por || '—', excluidoEm: TS() });
  await _propagarDiffEstoque(r.nomeKey, _tsMov(r), -delta, id);
}

/* Todos os lançamentos (não excluídos) de um conjunto de chaves — usado no
   histórico por produto (várias chaves = variantes do mesmo produto). */
async function listarMovimentacoesDoItem(nomeKeys) {
  const listas = await Promise.all([...new Set(nomeKeys)].filter(Boolean).map(_lancamentosDoItem));
  return listas.flat().map(({ ref, ...r }) => r).sort((a, b) => _tsMov(b) - _tsMov(a));
}

/* Lançamentos de estoque de uma festa específica (saídas de evento e retornos
   já registrados) — usado na tela de Detalhe da Festa. */
async function listarMovimentacoesDaFesta(festaId) {
  if (!festaId) return [];
  const snap = await db.collection('historico_contagem')
    .where('festaId', '==', festaId)
    .get();
  return snap.docs
    .map(d => ({ id: d.id, ...d.data() }))
    .filter(r => !r.excluido)
    .sort((a, b) => {
      const ta = a.contadoEm?.toMillis ? a.contadoEm.toMillis() : 0;
      const tb = b.contadoEm?.toMillis ? b.contadoEm.toMillis() : 0;
      return tb - ta;
    });
}

async function listarHistoricoContagem(limite = 300) {
  const snap = await db.collection('historico_contagem')
    .orderBy('contadoEm', 'desc')
    .limit(limite)
    .get();
  return snap.docs.map(d => ({ id: d.id, ...d.data() })).filter(r => !r.excluido);
}

/* Lançamentos do livro-caixa a partir de uma data (aba Movimentações) — por
   período em vez de "últimos N", senão uma semana com 2–3 festas (cada uma
   gera ~50 saídas + ~50 retornos) já empurrava a contagem anterior pra fora. */
/* Recalcula o saldo de cada item só pelo histórico, em ordem de data:
   contagem = valor absoluto; entrada/saída/produção somam; informativo
   (festa) e excluído não contam. Devolve os itens cujo saldo gravado não
   bate — ex.: lançamento de festa devolvido 2× ao saldo na v141 (acerto
   automático + botão ao mesmo tempo), ou saldo gravado antes do histórico. */
async function conferirSaldosPeloHistorico() {
  const [hist, est] = await Promise.all([
    db.collection('historico_contagem').get(),
    db.collection('estoque').get(),
  ]);
  const porKey = {};
  hist.docs.forEach(d => {
    const r = d.data();
    if (r.excluido || !r.nomeKey) return;
    (porKey[r.nomeKey] = porKey[r.nomeKey] || []).push(r);
  });
  const out = [];
  est.docs.forEach(d => {
    const e = d.data();
    const regs = (porKey[e.nomeKey] || []).sort((a, b) => _tsMov(a) - _tsMov(b));
    let saldo = 0, temContagem = false;
    for (const r of regs) {
      if ((r.tipo || 'contagem') === 'contagem') { saldo = Number(r.qtd) || 0; temContagem = true; }
      else if (!r.informativo) saldo += (_SINAL_MOV[r.tipo] || 0) * Math.abs(Number(r.qtd) || 0);
    }
    saldo = Math.round(saldo * 1000) / 1000;
    const atual = Number(e.qtd) || 0;
    if (Math.abs(atual - saldo) > 0.001) {
      out.push({ nomeKey: e.nomeKey, nome: e.nome || e.nomeKey, unidade: e.unidade || 'un',
        atual, calculado: saldo, temContagem, nLanc: regs.length, ultimaContagemEm: e.ultimaContagemEm || null });
    }
  });
  return out.sort((a, b) => (a.nome || '').localeCompare(b.nome || '', 'pt-BR'));
}

async function listarHistoricoDesde(desde) {
  const snap = await db.collection('historico_contagem')
    .where('contadoEm', '>=', firebase.firestore.Timestamp.fromDate(desde))
    .orderBy('contadoEm', 'desc')
    .get();
  return snap.docs.map(d => ({ id: d.id, ...d.data() })).filter(r => !r.excluido);
}

/* Atualiza apenas os itens de uma festa (sem registrar alterações no histórico) */
async function buscarTodasFestas() {
  const snap = await db.collection('festas').get();
  return snap.docs
    .map(d => ({ id: d.id, ...d.data() }))
    .sort((a, b) => toDate(b.data) - toDate(a.data));
}

async function editarQtdFesta(festaId, itens) {
  return db.collection('festas').doc(festaId).update({
    itens,
    editandoAgora: null,
    ultimaAlteracao: TS(),
  });
}

/* ════════════════════════════════════════
   COMPRAS
════════════════════════════════════════ */

async function listarCompras() {
  const snap = await db.collection('compras').orderBy('criadoEm', 'desc').get();
  return snap.docs.map(d => ({ id: d.id, ...d.data() }));
}

async function salvarCompraDB(dados) {
  return db.collection('compras').add({ ...dados, criadoEm: TS() });
}

async function atualizarCompraDB(id, dados) {
  return db.collection('compras').doc(id).update({ ...dados, updatedAt: TS() });
}

async function deletarCompraDB(id) {
  return db.collection('compras').doc(id).delete();
}

/* ════════════════════════════════════════
   GESTAO (controle-gestao-main) — leitura read-only
   Nunca escrever aqui: dbGestao só serve para exibir elenco/
   escalação já cadastrados no outro sistema.
════════════════════════════════════════ */

async function _buscarDocGestao(docId) {
  if (!dbGestao) return null;
  const ok = await gestaoAuthPronto();
  if (!ok) return null;
  try {
    const snap = await dbGestao.collection('dados').doc(docId).get();
    return snap.exists ? (snap.data().valor || []) : [];
  } catch (e) {
    console.error(`Erro ao buscar ${docId} (gestao):`, e);
    return null; /* null = indisponível/erro; [] = leu certo mas está vazio */
  }
}

async function buscarEquipeGestao()      { return _buscarDocGestao('equipe'); }
async function buscarEscalasGestao()     { return _buscarDocGestao('escalas'); }
async function buscarContratosGestao()   { return _buscarDocGestao('contratos'); }
async function buscarInsumosGestao()     { return _buscarDocGestao('insumos'); }
async function buscarSeparacoesGestao()  { return _buscarDocGestao('separacoes'); }
async function buscarProducoesGestao()   { return _buscarDocGestao('producoes'); }
async function buscarFichasGestao()      { return _buscarDocGestao('fichas'); }

/* Fotos (Catálogo) — cada foto é 1 documento próprio "fichaFoto_<id>" ou
   "insumoFoto_<id>" (não um array em "valor" como os docs acima), por isso
   não usa _buscarDocGestao. Coquetel sem foto própria cai na foto do copo. */
async function _buscarFotoGestao(docId) {
  if (!dbGestao) return null;
  const ok = await gestaoAuthPronto();
  if (!ok) return null;
  try {
    const snap = await dbGestao.collection('dados').doc(docId).get();
    return snap.exists ? (snap.data().valor || null) : null;
  } catch (e) {
    console.error(`Erro ao buscar foto ${docId} (gestao):`, e);
    return null;
  }
}
async function buscarFotoFichaGestao(fichaId)   { return _buscarFotoGestao('fichaFoto_' + fichaId); }
async function buscarFotoInsumoGestao(insumoId) { return _buscarFotoGestao('insumoFoto_' + insumoId); }

/* ════════════════════════════════════════
   CLOUDINARY — fotos
════════════════════════════════════════ */

/* Foto do celular (3–8 MB) reduzida no aparelho pra no máximo 1600 px
   antes de subir — o envio ficava lento na festa (Juliana, 10-12). Em
   qualquer falha sobe a original. */
async function _reduzirFoto(file) {
  try {
    if (!file || !String(file.type || 'image/').startsWith('image/') || file.size < 500 * 1024) return file;
    const url = URL.createObjectURL(file);
    try {
      const img = await new Promise((res, rej) => { const im = new Image(); im.onload = () => res(im); im.onerror = rej; im.src = url; });
      const k = Math.min(1, 1600 / Math.max(img.naturalWidth, img.naturalHeight));
      const c = document.createElement('canvas');
      c.width = Math.max(1, Math.round(img.naturalWidth * k));
      c.height = Math.max(1, Math.round(img.naturalHeight * k));
      c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
      const blob = await new Promise(res => c.toBlob(res, 'image/jpeg', 0.82));
      return blob && blob.size < file.size ? blob : file;
    } finally { URL.revokeObjectURL(url); }
  } catch (e) {
    console.warn('Não reduziu a foto, envia a original:', e);
    return file;
  }
}

/* limiteMs: com sinal fraco o celular diz "tenho internet" e o envio ficava
   esperando sem fim — a tela parecia travada (11-28). Na tela, desiste
   rápido e a foto vai pra fila; a fila (em segundo plano) espera mais. */
const UPLOAD_LIMITE_TELA_MS = 15000;
const UPLOAD_LIMITE_FILA_MS = 120000;
async function _uploadCloudinary(file, festaId, tipo, limiteMs = UPLOAD_LIMITE_TELA_MS) {
  file = await _reduzirFoto(file);
  const formData = new FormData();
  formData.append('file', file);
  formData.append('upload_preset', CLOUDINARY_UPLOAD_PRESET);
  formData.append('folder', `festas/${festaId}/${tipo}`);

  const ctrl  = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), limiteMs);
  let resp, data;
  try {
    resp = await fetch(`https://api.cloudinary.com/v1_1/${CLOUDINARY_CLOUD_NAME}/image/upload`, {
      method: 'POST',
      body: formData,
      signal: ctrl.signal,
    });
    data = await resp.json();
  } finally { clearTimeout(timer); }
  if (!resp.ok || !data.secure_url) {
    throw new Error(data.error?.message || 'Falha no upload da foto');
  }
  return data.secure_url;
}

async function uploadFotos(files, festaId, tipo) {
  const urls = [];
  for (const file of files.filter(Boolean)) urls.push(await _uploadCloudinary(file, festaId, tipo));
  return urls;
}

/* ════════════════════════════════════════
   FILA DE FOTOS (funciona sem internet)
   Foto que não sobe na hora (sem internet, rede ruim) fica guardada no
   aparelho (IndexedDB — sobrevive a fechar o app) e é enviada sozinha
   quando a conexão volta. Fotos são o registro mais importante da festa
   (Juliana, 10-07): nunca descartar uma foto por falha de envio.

   destino:
     { tipo: 'lista', campo }  → festa[campo] recebe a URL (arrayUnion)
     { tipo: 'item',  chave }  → festa.fotosItensConf[chave] = URL
       (campo próprio, fora do array itens, pra o envio atrasado nunca
       sobrescrever quantidades gravadas nesse meio-tempo)
════════════════════════════════════════ */
const _FILA_FOTOS_DB = 'rc-fila-fotos';

function _abrirFilaFotos() {
  return new Promise((res, rej) => {
    const r = indexedDB.open(_FILA_FOTOS_DB, 1);
    r.onupgradeneeded = () => r.result.createObjectStore('fotos', { keyPath: 'id', autoIncrement: true });
    r.onsuccess = () => res(r.result);
    r.onerror   = () => rej(r.error);
  });
}

async function _filaFotos(modo, fn) {
  const banco = await _abrirFilaFotos();
  return new Promise((res, rej) => {
    const tx  = banco.transaction('fotos', modo);
    const req = fn(tx.objectStore('fotos'));
    let out;
    if (req) req.onsuccess = () => { out = req.result; };
    tx.oncomplete = () => { banco.close(); res(out); };
    tx.onerror    = () => { banco.close(); rej(tx.error); };
    tx.onabort    = () => { banco.close(); rej(tx.error); };
  });
}

async function guardarFotoNaFila(file, festaId, pasta, destino) {
  try { navigator.storage?.persist?.(); } catch (_) {}
  const dados = await file.arrayBuffer();
  await _filaFotos('readwrite', st => st.add({
    dados, tipoArquivo: file.type || 'image/jpeg', nomeArquivo: file.name || 'foto.jpg',
    festaId, pasta, destino, criadoEm: Date.now(), url: null,
  }));
  _avisoFilaFotos();
}

const listarFilaFotos = () => _filaFotos('readonly', st => st.getAll());

async function _aplicarFotoEnviada(f) {
  const ref = db.collection('festas').doc(f.festaId);
  if (f.destino.tipo === 'item') {
    /* campo: 'fotosItensConf' (conferência, padrão) ou 'fotosItensRet' (retorno) */
    return ref.update({ [`${f.destino.campo || 'fotosItensConf'}.${f.destino.chave}`]: f.url });
  }
  return ref.update({ [f.destino.campo]: firebase.firestore.FieldValue.arrayUnion(f.url) });
}

let _enviandoFila = null;
function processarFilaFotos() {
  if (!_enviandoFila) _enviandoFila = _processarFilaFotos().finally(() => { _enviandoFila = null; });
  return _enviandoFila;
}

async function _processarFilaFotos() {
  if (navigator.onLine === false) return 0;
  const auth = firebase.auth().currentUser;
  if (!auth) return 0;
  const fila = await listarFilaFotos();
  if (!fila.length) { _avisoFilaFotos(0); return 0; }
  /* Sessão anônima só envia se entrou por link de festa */
  if (auth.isAnonymous && !(await buscarMeuAcessoFesta().catch(() => null))) return 0;
  /* O que foi gravado offline (ex.: a conclusão da etapa) sobe antes da foto */
  await Promise.race([db.waitForPendingWrites(), new Promise(r => setTimeout(r, 20000))]);
  let enviadas = 0;
  for (const f of fila) {
    try {
      if (!f.url) {
        f.url = await _uploadCloudinary(new Blob([f.dados], { type: f.tipoArquivo }), f.festaId, f.pasta, UPLOAD_LIMITE_FILA_MS);
        await _filaFotos('readwrite', st => st.put(f));   /* não reenvia se gravar falhar */
      }
      await _aplicarFotoEnviada(f);
      await _filaFotos('readwrite', st => st.delete(f.id));
      enviadas++;
    } catch (e) {
      if (e && e.code === 'not-found') {   /* festa excluída: não há onde pôr a foto */
        await _filaFotos('readwrite', st => st.delete(f.id));
        continue;
      }
      console.warn('Foto ainda não enviada (tenta de novo depois):', e);
      if (navigator.onLine === false) break;
    }
  }
  await _avisoFilaFotos();
  if (enviadas && typeof toast === 'function') toast(`${enviadas} foto(s) que estavam no aparelho foram enviadas.`, 'sucesso');
  return enviadas;
}

/* Aviso fixo com quantas fotos estão guardadas aguardando envio */
async function _avisoFilaFotos(qtd) {
  try {
    if (qtd === undefined) qtd = (await listarFilaFotos()).length;
    let el = document.getElementById('aviso-fila-fotos');
    if (!el) {
      el = document.createElement('div');
      el.id = 'aviso-fila-fotos';
      el.style.cssText = 'position:fixed;right:12px;bottom:44px;z-index:9999;padding:8px 12px;border-radius:8px;'
        + 'background:#1D4ED8;color:#fff;font-size:13px;font-weight:600;box-shadow:0 2px 8px rgba(0,0,0,.2);display:none;cursor:pointer';
      el.title = 'Tentar enviar agora';
      el.onclick = () => processarFilaFotos();
      document.body.appendChild(el);
    }
    el.textContent = `${qtd} foto(s) guardada(s) no aparelho — envia quando tiver internet`;
    el.style.display = qtd ? 'block' : 'none';
  } catch (_) {}
}

window.addEventListener('online', () => setTimeout(processarFilaFotos, 3000));
setInterval(() => { processarFilaFotos().catch(() => {}); }, 30000);
window.addEventListener('load', () => setTimeout(() => processarFilaFotos().catch(() => {}), 5000));

/* Envia as fotos de uma etapa; as que não subirem vão pra fila, com destino
   no campo da festa. Devolve as URLs enviadas agora e quantas ficaram na fila. */
/* soFila: não tenta enviar agora — usado ao concluir uma etapa, pra a
   conclusão nunca ficar esperando foto subir (a fila envia depois). */
async function enviarFotosOuGuardar(files, festaId, pasta, campo, soFila) {
  const urls = [];
  let naFila = 0;
  for (const file of files.filter(Boolean)) {
    try {
      if (soFila || navigator.onLine === false) throw new Error('offline');
      urls.push(await _uploadCloudinary(file, festaId, pasta));
    } catch (_) {
      await guardarFotoNaFila(file, festaId, pasta, { tipo: 'lista', campo });
      naFila++;
    }
  }
  return { urls, naFila };
}
