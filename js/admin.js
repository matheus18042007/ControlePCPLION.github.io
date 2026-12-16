(function () {
'use strict';

function $(id) { return document.getElementById(id); }
var tmr = null;
function toast(msg, kind) {
  var t = $('toast');
  t.className = 'toast show ' + (kind || '');
  t.textContent = msg;
  clearTimeout(tmr);
  tmr = setTimeout(function () { t.className = 'toast'; }, 3000);
}
function mostrar(id, sim) { $(id).classList.toggle('oculto', !sim); }

var MODS = window.MODULOS || [];

var cofre = null;         // objeto em edicao
var mestraBytes = null;   // chave-mestra aberta (Uint8Array)
var mestra = null;        // CryptoKey

var existente = (typeof COFRE !== 'undefined' && COFRE && COFRE.usuarios && COFRE.usuarios.length);

if (!window.crypto || !window.crypto.subtle) {
  document.querySelector('.wrap').innerHTML =
    '<div class="card"><h3>Navegador sem suporte</h3><p class="muted">' +
    'Abra esta página por <b>http://localhost</b> ou <b>https://</b> ' +
    '(a criptografia do navegador não funciona em arquivo solto <code>file://</code>).</p></div>';
  return;
}

if (existente) {
  $('tituloAbrir').textContent = 'Destrancar o cofre';
  $('ajudaAbrir').textContent = 'Entre com um usuário já cadastrado para poder incluir outros.';
  mostrar('boxAbrir', true);
} else {
  $('tituloAbrir').textContent = 'Criar o cofre (primeira vez)';
  $('ajudaAbrir').textContent = 'Ainda não há usuários. Informe os dados do Supabase e crie o primeiro acesso.';
  mostrar('boxCriar', true);
}

function abriuCofre() {
  mostrar('secAbrir', false);
  mostrar('secUsuarios', true);
  mostrar('secNuvem', true);
  mostrar('secGerar', true);
  pintarModsNovo();
  pintarUsuarios();
  gerar();
}

/* ---------- painel de permissoes ----------
   Um componente so, usado no "novo usuario" e no card de cada usuario:
   modulos (Ver / Editar) + setores de Apontamentos em blocos VG e PBA,
   com Todos/Nenhum por bloco e Marcar/Desmarcar tudo no topo.
   Modulos de Auth.MODULOS_COM_EDICAO ganham "editar": desmarcar Ver
   desmarca Editar; marcar Editar marca Ver.
   Elo setor <-> Apontamentos: com qualquer setor marcado, Apontamentos
   fica marcado e travado (sem o modulo o usuario nao chega ao setor).
   Desmarcar o ultimo setor tira Apontamentos; marcar Apontamentos sem
   setor nenhum libera todos os setores. */
var MOD_APONT = 'apontamentos';

function comEdicao(id) { return Auth.MODULOS_COM_EDICAO.indexOf(id) !== -1; }
/* permissoes extras por modulo, gravadas junto em "edita" (ex.: kits_liberar
   = pode marcar a coluna KIT pelo app). Marcar a extra marca Ver do modulo. */
var PERM_EXTRA = { kits: { id: 'kits_liberar', nome: 'liberar kits' } };

/* mesmo criterio da aba PBA em js/apontamentos.js (id terminado em -pba) */
function grupoSetor(s) { return /-pba$/.test(s.id) ? 'pba' : 'vg'; }

function setoresApont() {
  return (window.ModuloApontamentos && window.ModuloApontamentos.SETORES) || [];
}

function marcados(raiz, k) {
  var sel = [];
  Array.prototype.forEach.call(raiz.querySelectorAll('[data-k="' + k + '"]'), function (o) {
    if (o.checked) sel.push(o.value);
  });
  return sel;
}

function caixa(k, id, nome, on) {
  return '<label><input type="checkbox" data-k="' + k + '" value="' + id + '"' + (on ? ' checked' : '') + '> ' + nome + '</label>';
}

function htmlBloco(tipo, titulo, itens) {
  if (!itens) return '';
  return '<div class="bloco" data-bloco="' + tipo + '"><div class="bloco-tit"><span>' + titulo + '</span>' +
         '<span><button class="mini" type="button" data-acao="on">Todos</button> ' +
         '<button class="mini" type="button" data-acao="off">Nenhum</button></span></div>' +
         '<div class="grade">' + itens + '</div></div>';
}

/* p = { mods: [], edita: [], setores: [] ou null (= todos), setor: '' } */
function htmlPainel(p) {
  var temApont = p.mods.indexOf(MOD_APONT) !== -1 || p.edita.indexOf(MOD_APONT) !== -1;
  var mods = MODS.map(function (m) {
    var ed = p.edita.indexOf(m.id) !== -1;
    var ver = ed || p.mods.indexOf(m.id) !== -1;
    return '<div class="it">' + caixa('ver', m.id, m.nome, ver) +
           (comEdicao(m.id) ? '<label class="ed"><input type="checkbox" data-k="ed" value="' + m.id + '"' + (ed ? ' checked' : '') + '> editar</label>' : '') +
           (PERM_EXTRA[m.id] ? '<label class="ed"><input type="checkbox" data-k="lib" data-mod="' + m.id + '" value="' + PERM_EXTRA[m.id].id + '"' +
             (p.edita.indexOf(PERM_EXTRA[m.id].id) !== -1 ? ' checked' : '') + '> ' + PERM_EXTRA[m.id].nome + '</label>' : '') +
           '</div>';
  }).join('');
  var grupos = { vg: '', pba: '' };
  setoresApont().forEach(function (s) {
    var on = temApont && (!p.setores || !p.setores.length || p.setores.indexOf(s.id) !== -1);
    grupos[grupoSetor(s)] += '<div class="it">' + caixa('set', s.id, s.nome, on) + '</div>';
  });
  return '<div class="perm-topo">' +
         '<button class="mini forte" type="button" data-tudo="on">Marcar tudo</button>' +
         '<button class="mini" type="button" data-tudo="off">Desmarcar tudo</button></div>' +
         htmlBloco('mods', 'Módulos que pode ver', mods) +
         htmlBloco('set', 'Apontamentos: setores VG', grupos.vg) +
         htmlBloco('set', 'Apontamentos: setores PBA', grupos.pba) +
         '<label class="lbl">Setor em que abre o Apontamentos</label>' +
         '<select data-k="padrao" data-atual="' + (p.setor || '') + '"></select>' +
         '<p class="muted small nota-ap oculto">Apontamentos fica marcado enquanto houver setor marcado.</p>';
}

/* motivo: 'set' (mexeu em setor), 'ap' (mexeu em Apontamentos) ou null */
function sincPainel(raiz, motivo) {
  var ap = raiz.querySelector('[data-k="ver"][value="' + MOD_APONT + '"]');
  var sets = raiz.querySelectorAll('[data-k="set"]');
  if (motivo === 'ap' && ap && ap.checked && !marcados(raiz, 'set').length) {
    Array.prototype.forEach.call(sets, function (c) { c.checked = true; });
  }
  var algum = marcados(raiz, 'set').length > 0;
  if (ap) {
    if (algum) ap.checked = true;
    else if (motivo === 'set') ap.checked = false;
    ap.disabled = algum;
    ap.parentNode.classList.toggle('travado', algum);
    raiz.querySelector('.nota-ap').classList.toggle('oculto', !algum);
  }
  /* setor de abertura: so entre os setores marcados */
  var sel = raiz.querySelector('[data-k="padrao"]');
  var atual = sel.value || sel.dataset.atual || '';
  sel.dataset.atual = '';
  var lista = setoresApont().filter(function (s) {
    var c = raiz.querySelector('[data-k="set"][value="' + s.id + '"]');
    return c && c.checked;
  });
  if (!lista.some(function (s) { return s.id === atual; })) atual = '';
  sel.innerHTML = '<option value="">Tela de escolha (sem padrão)</option>' + lista.map(function (s) {
    return '<option value="' + s.id + '"' + (s.id === atual ? ' selected' : '') + '>' + s.nome + '</option>';
  }).join('');
  sel.disabled = !lista.length;
}

function sincVerEdita(c) {
  var raiz = c.closest('.perm');
  if (c.dataset.k === 'lib') {
    var v = raiz.querySelector('[data-k="ver"][value="' + c.dataset.mod + '"]');
    if (v && c.checked) v.checked = true;
    return;
  }
  if (c.dataset.k === 'ver' && !c.checked) {
    Array.prototype.forEach.call(raiz.querySelectorAll('[data-k="lib"][data-mod="' + c.value + '"]'),
      function (x) { x.checked = false; });
  }
  var ver = c.dataset.k === 'ver';
  var outro = raiz.querySelector('[data-k="' + (ver ? 'ed' : 'ver') + '"][value="' + c.value + '"]');
  if (!outro) return;
  if (ver && !c.checked) outro.checked = false;
  if (!ver && c.checked) outro.checked = true;
}

/* liga os eventos; aoMudar(raiz) roda depois de cada alteracao */
function ligarPainel(raiz, aoMudar) {
  sincPainel(raiz, null);
  raiz.addEventListener('change', function (ev) {
    var c = ev.target, k = c.dataset.k;
    if (k === 'ver' || k === 'ed' || k === 'lib') {
      sincVerEdita(c);
      sincPainel(raiz, c.value === MOD_APONT ? 'ap' : null);
    } else if (k === 'set') sincPainel(raiz, 'set');
    aoMudar(raiz);
  });
  raiz.addEventListener('click', function (ev) {
    var b = ev.target.closest('button[data-acao], button[data-tudo]');
    if (!b) return;
    var on, alvo, motivo;
    if (b.dataset.tudo) {
      on = b.dataset.tudo === 'on';
      if (!on && raiz.dataset.confirmar && !confirm('Tirar todas as permissões deste usuário? Ele não verá nenhum módulo.')) return;
      alvo = raiz.querySelectorAll('input[type="checkbox"]');
      motivo = on ? 'ap' : 'set';
    } else {
      var bloco = b.closest('.bloco');
      on = b.dataset.acao === 'on';
      /* "Todos" dos modulos marca so Ver; Editar continua escolha manual */
      alvo = bloco.querySelectorAll(bloco.dataset.bloco === 'mods' && on ? '[data-k="ver"]' : 'input[type="checkbox"]');
      motivo = bloco.dataset.bloco === 'set' ? 'set' : (on ? 'ap' : null);
    }
    Array.prototype.forEach.call(alvo, function (c) {
      if (!on && c.disabled && motivo !== 'set') return; /* Apontamentos travado por setor */
      c.checked = on;
    });
    sincPainel(raiz, motivo);
    aoMudar(raiz);
  });
}

function lerPainel(raiz) {
  var sel = marcados(raiz, 'set');
  return {
    mods: marcados(raiz, 'ver'),
    edita: marcados(raiz, 'ed').concat(marcados(raiz, 'lib')),
    /* todos marcados (ou sem Apontamentos) = lista vazia, sem restricao */
    setores: sel.length === setoresApont().length ? [] : sel,
    setor: raiz.querySelector('[data-k="padrao"]').value
  };
}

function resumo(p) {
  var temAp = p.mods.indexOf(MOD_APONT) !== -1;
  var total = setoresApont().length;
  var set = !temAp ? 'sem Apontamentos' : (p.setores.length ? p.setores.length + ' de ' + total + ' setores' : 'todos os setores');
  return p.mods.length + ' de ' + MODS.length + ' módulos · ' + set;
}

function pintarModsNovo() {
  var raiz = $('painelNovo');
  raiz.innerHTML = htmlPainel({ mods: MODS.map(function (m) { return m.id; }), edita: [], setores: null, setor: '' });
  if (!raiz.dataset.ligado) { raiz.dataset.ligado = '1'; ligarPainel(raiz, function () {}); }
  else sincPainel(raiz, null);
}

function pintarUsuarios() {
  var box = $('listaUsuarios');
  if (!cofre.usuarios.length) {
    box.innerHTML = '<div class="vazio">Nenhum usuário.</div>';
    return;
  }
  box.innerHTML = cofre.usuarios.map(function (u) {
    return '<details class="u" data-login="' + u.login + '"><summary>' +
           '<span class="grow"><b>' + u.login + '</b> <small>' + (u.nome || '') + '</small><br>' +
           '<small class="res"></small></span><span class="abre">editar</span></summary>' +
           '<div class="perm" data-confirmar="1"></div>' +
           '<button class="x" data-rm="' + u.login + '" type="button">Remover usuário</button></details>';
  }).join('');
  Array.prototype.forEach.call(box.querySelectorAll('details.u'), function (d) {
    var lg = d.dataset.login, u = null;
    cofre.usuarios.forEach(function (x) { if (x.login === lg) u = x; });
    var raiz = d.querySelector('.perm');
    raiz.innerHTML = htmlPainel({
      mods: u.mods || MODS.map(function (m) { return m.id; }),
      edita: u.edita || [],
      setores: u.setores || null,
      setor: u.setor || ''
    });
    var res = d.querySelector('.res');
    ligarPainel(raiz, function () {
      var p = lerPainel(raiz);
      Auth.admin.setMods(cofre, lg, p.mods, p.edita);
      Auth.admin.setSetores(cofre, lg, p.setores);
      Auth.admin.setSetor(cofre, lg, p.setor);
      res.textContent = resumo(p);
      gerar();
      toast('Permissões de ' + lg + ' atualizadas.', 'ok');
    });
    res.textContent = resumo(lerPainel(raiz));
  });
  Array.prototype.forEach.call(box.querySelectorAll('[data-rm]'), function (b) {
    b.addEventListener('click', function () {
      if (cofre.usuarios.length <= 1) { toast('Precisa sobrar pelo menos um usuário.', 'err'); return; }
      if (!confirm('Remover ' + b.dataset.rm + '? Ele perde o acesso no próximo update do app.')) return;
      Auth.admin.removerUsuario(cofre, b.dataset.rm);
      pintarUsuarios(); gerar();
    });
  });
}

/* ---------- criar ---------- */
$('btnCriar').addEventListener('click', function () {
  var url = $('novoUrl').value.trim().replace(/\/+$/, '');
  var key = $('novoKey').value.trim();
  var lg = $('admLogin').value.trim();
  var nm = $('admNome').value.trim() || lg;
  var sn = $('admSenha').value;

  if (!/^https?:\/\/.+/.test(url)) { toast('URL inválida (precisa começar com https://).', 'err'); return; }
  if (key.length < 20) { toast('Chave anon parece curta demais.', 'err'); return; }
  if (!lg) { toast('Informe o login.', 'err'); return; }
  if (sn.length < 6) { toast('Senha muito curta (mínimo 6).', 'err'); return; }

  this.disabled = true; this.textContent = 'Criando...';
  var btn = this;
  Auth.admin.criar(url, key)
    .then(function (r) {
      cofre = r.cofre; mestra = r.mestra; mestraBytes = r.mestraBytes;
      return Auth.admin.addUsuario(cofre, mestraBytes, { login: lg, nome: nm, senha: sn });
    })
    .then(function () {
      $('cfgUrl').value = url; $('cfgKey').value = key;
      toast('Cofre criado.', 'ok');
      abriuCofre();
    })
    .catch(function (e) { toast('Erro: ' + e.message, 'err'); })
    .then(function () { btn.disabled = false; btn.textContent = 'Criar cofre'; });
});

/* ---------- abrir ---------- */
$('btnAbrir').addEventListener('click', function () {
  var btn = this;
  btn.disabled = true; btn.textContent = 'Destrancando...';
  cofre = JSON.parse(JSON.stringify(COFRE));
  Auth.admin.abrir(cofre, $('abrLogin').value, $('abrSenha').value)
    .then(function (r) {
      mestra = r.mestra; mestraBytes = r.mestraBytes;
      /* mostra a config atual em claro para conferencia */
      return crypto.subtle.decrypt(
        { name: 'AES-GCM', iv: Uint8Array.from(atob(cofre.cfg.iv), function (c) { return c.charCodeAt(0); }) },
        mestra,
        Uint8Array.from(atob(cofre.cfg.ct), function (c) { return c.charCodeAt(0); })
      );
    })
    .then(function (buf) {
      var c = JSON.parse(new TextDecoder().decode(buf));
      $('cfgUrl').value = c.url; $('cfgKey').value = c.key;
      toast('Cofre aberto.', 'ok');
      abriuCofre();
    })
    .catch(function (e) { toast(e.message, 'err'); })
    .then(function () { btn.disabled = false; btn.textContent = 'Destrancar'; });
});

/* ---------- adicionar usuario ---------- */
$('btnAddUser').addEventListener('click', function () {
  var lg = $('uLogin').value.trim();
  var nm = $('uNome').value.trim() || lg;
  var sn = $('uSenha').value;
  if (!lg) { toast('Informe o login.', 'err'); return; }
  if (sn.length < 6) { toast('Senha muito curta (mínimo 6).', 'err'); return; }
  var perm = lerPainel($('painelNovo'));
  if (!perm.mods.length) { toast('Marque pelo menos um módulo.', 'err'); return; }

  var btn = this;
  btn.disabled = true; btn.textContent = 'Salvando...';
  Auth.admin.addUsuario(cofre, mestraBytes, { login: lg, nome: nm, senha: sn, mods: perm.mods, edita: perm.edita, setor: perm.setor, setores: perm.setores })
    .then(function () {
      $('uLogin').value = ''; $('uNome').value = ''; $('uSenha').value = '';
      pintarModsNovo();
      pintarUsuarios(); gerar();
      toast('Usuário salvo: ' + lg, 'ok');
    })
    .catch(function (e) { toast('Erro: ' + e.message, 'err'); })
    .then(function () { btn.disabled = false; btn.textContent = 'Salvar usuário'; });
});

/* ---------- trocar nuvem ---------- */
$('btnTrocarNuvem').addEventListener('click', function () {
  var url = $('cfgUrl').value.trim().replace(/\/+$/, '');
  var key = $('cfgKey').value.trim();
  if (!/^https?:\/\/.+/.test(url) || key.length < 20) { toast('URL ou chave inválida.', 'err'); return; }
  Auth.admin.trocarNuvem(cofre, mestra, url, key).then(function () {
    gerar(); toast('Dados da nuvem atualizados.', 'ok');
  });
});

/* ---------- gerar arquivo ---------- */
var conteudo = '';
function gerar() {
  conteudo = Auth.admin.serializar(cofre);
  /* mostra o arquivo INTEIRO: cortar aqui fazia quem copiava a mao
     levar um cofre truncado (a partir do 2o usuario ja passava). */
  $('previa').textContent = conteudo;
}

/* Salvar por cima: no Chrome/Edge do PC (File System Access API) o admin
   escolhe js/usuarios.js uma vez; o "handle" fica no IndexedDB e os proximos
   cliques gravam direto nele. Sem a API (Firefox, Safari, celular) cai no
   download comum. */
var PODE_GRAVAR = typeof window.showSaveFilePicker === 'function';
var arqHandle = null;

function idbHandle(modo, valor) {
  return new Promise(function (ok, falha) {
    var req = indexedDB.open('pcp-admin', 1);
    req.onupgradeneeded = function () { req.result.createObjectStore('arquivos'); };
    req.onerror = function () { falha(req.error); };
    req.onsuccess = function () {
      var tx = req.result.transaction('arquivos', modo);
      var st = tx.objectStore('arquivos');
      var r = modo === 'readonly' ? st.get('usuarios')
            : valor ? st.put(valor, 'usuarios') : st.delete('usuarios');
      r.onsuccess = function () { ok(r.result); };
      r.onerror = function () { falha(r.error); };
    };
  });
}

function pintarDestino() {
  $('arqDestino').textContent = !PODE_GRAVAR
    ? 'Este navegador só baixa o arquivo: coloque-o em js/usuarios.js na mão.'
    : arqHandle ? 'Grava direto em: ' + arqHandle.name + ' (o que você escolheu antes).'
    : 'No 1º clique, escolha o arquivo js/usuarios.js da pasta do app.';
  $('btnTrocarArq').classList.toggle('oculto', !arqHandle);
}

if (PODE_GRAVAR) {
  idbHandle('readonly').then(function (h) { arqHandle = h || null; pintarDestino(); })
    .catch(function () { pintarDestino(); });
}
pintarDestino();

function baixarComum() {
  var blob = new Blob([conteudo], { type: 'text/javascript' });
  var a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = 'usuarios.js';
  document.body.appendChild(a); a.click();
  setTimeout(function () { URL.revokeObjectURL(a.href); a.remove(); }, 1500);
  toast('Baixado. Coloque em js/usuarios.js e publique.', 'ok');
}

function escolherArquivo() {
  return window.showSaveFilePicker({
    suggestedName: 'usuarios.js',
    types: [{ description: 'JavaScript', accept: { 'text/javascript': ['.js'] } }]
  }).then(function (h) {
    arqHandle = h;
    return idbHandle('readwrite', h).catch(function () {}).then(function () { return h; });
  });
}

function gravar(h) {
  return h.requestPermission({ mode: 'readwrite' }).then(function (p) {
    if (p !== 'granted') throw new Error('Permissão negada para gravar no arquivo.');
    return h.createWritable();
  }).then(function (w) {
    return w.write(conteudo).then(function () { return w.close(); });
  });
}

function salvar(trocar) {
  if (!PODE_GRAVAR) { baixarComum(); return; }
  var p = (!trocar && arqHandle) ? Promise.resolve(arqHandle) : escolherArquivo();
  p.then(gravar).then(function () {
    pintarDestino();
    toast('Salvo em ' + arqHandle.name + '. Agora é só publicar.', 'ok');
  }).catch(function (e) {
    if (e && e.name === 'AbortError') return; /* fechou o seletor */
    if (e && e.name === 'NotFoundError') {    /* arquivo movido/apagado */
      arqHandle = null; idbHandle('readwrite', null).catch(function () {}); pintarDestino();
      toast('Não achei mais o arquivo. Clique de novo e escolha js/usuarios.js.', 'err');
      return;
    }
    toast('Erro ao salvar: ' + (e && e.message || e), 'err');
  });
}

$('btnBaixar').addEventListener('click', function () { salvar(false); });
$('btnTrocarArq').addEventListener('click', function () { salvar(true); });

$('btnCopiar').addEventListener('click', function () {
  navigator.clipboard.writeText(conteudo)
    .then(function () { toast('Copiado.', 'ok'); })
    .catch(function () { toast('Não consegui copiar - use o botão Salvar.', 'err'); });
});

})();
