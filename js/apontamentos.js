/* =========================================================
   MODULO APONTAMENTOS (js/apontamentos.js)
   Modulo dentro de modulo: a tela inicial lista os setores e
   cada setor tem a sua propria tela. Quem tem acesso a mais de
   um setor troca entre eles pelo seletor no topo de cada setor.

   Esta etapa e so a ESTRUTURA: os setores existem e navegam,
   o conteudo de cada setor (formulario, tabela, historico)
   entra nas proximas etapas.

   Para acrescentar um setor: incluir uma linha em SETORES.
   Acesso e setor padrao por usuario: ver setoresVisiveis().
   ========================================================= */
window.ModuloApontamentos = (function () {
  'use strict';

  var SETORES = [
    { id: 'usinagem',       nome: 'Usinagem',       icone: '⚙️' },
    { id: 'corte-tubo',     nome: 'Corte Tubo',     icone: '📏' },
    { id: 'corte-chapa',    nome: 'Corte Chapa',    icone: '✂️' },
    { id: 'pre-montagem',   nome: 'Pre Montagem',   icone: '🧩' },
    { id: 'montagem-1',     nome: 'Montagem 1',     icone: '🔧' },
    { id: 'banho',          nome: 'Banho',          icone: '💧' },
    { id: 'pintura',        nome: 'Pintura',        icone: '🎨' },
    { id: 'montagem-final', nome: 'Montagem Final', icone: '✅' },
    { id: 'tapecaria',      nome: 'Tapecaria',      icone: '🧵' }
  ];

  /* Setores que o usuario atual pode abrir: os liberados no cadastro
     (Auth.setoresPermitidos). Sem restricao cadastrada, ve todos.
     O resto do modulo (grade, seletor de troca, views) usa esta funcao. */
  function setoresVisiveis() {
    var lib = (typeof Auth !== 'undefined' && Auth.setoresPermitidos) ? Auth.setoresPermitidos() : null;
    if (!lib) return SETORES.slice();
    return SETORES.filter(function (s) { return lib.indexOf(s.id) !== -1; });
  }

  function setorPorId(sid) {
    for (var i = 0; i < SETORES.length; i++) if (SETORES[i].id === sid) return SETORES[i];
    return null;
  }

  function criarInstancia(cfg) {
    var id = cfg.id;
    var P = window.PCP;
    var $ = P.$, esc = P.esc;
    var montado = false;
    var promessa = null;
    /* true a cada entrada no modulo; o 1o aoMostrarView da grade consome
       e abre direto no setor padrao do usuario (Auth.setorPadrao). */
    var abrirPadrao = false;

    function nomeView(sid) { return id + '-' + sid; }

    /* Corte Chapa: tela de lancamentos do laser (js/apontamentos-laser.js).
       Monta na 1a vez que a view abre; para a atualizacao ao sair dela. */
    var laser = null;
    function laserVista(nome) {
      var v = nomeView('corte-chapa');
      if (nome !== v) { if (laser) laser.parar(); return; }
      if (!laser && window.ApontamentosLaser) {
        var corpo = $(id + 'Corpo-corte-chapa');
        if (corpo) laser = window.ApontamentosLaser.criar(corpo, { id: id, view: v });
      }
      if (laser) laser.mostrar();
    }

    function htmlSetores() {
      return [
        '<section id="view-' + id + '-setores" class="view" data-modulo="' + id + '">',
        '  <div class="muted small kits-status">Escolha o setor para apontar.</div>',
        '  <div id="' + id + 'Grade" class="hub-grid"></div>',
        '</section>'
      ].join('\n');
    }

    function htmlSetor(s) {
      var opcoes = setoresVisiveis().map(function (o) {
        return '<option value="' + o.id + '"' + (o.id === s.id ? ' selected' : '') + '>' + esc(o.nome) + '</option>';
      }).join('');
      return [
        '<section id="view-' + nomeView(s.id) + '" class="view" data-modulo="' + id + '">',
        '  <div class="kits-topo">',
        '    <button class="pill" type="button" data-ap-voltar="1">&lsaquo; Setores</button>',
        '    <select class="kits-select" data-ap-trocar="1" aria-label="Trocar de setor">' + opcoes + '</select>',
        '  </div>',
        '  <div class="card">',
        '    <div class="hc-nome">' + s.icone + ' ' + esc(s.nome) + '</div>',
        (s.id === 'corte-chapa' ? '' : '    <div class="muted small">Apontamentos deste setor ainda em construcao.</div>'),
        '  </div>',
        (s.id === 'corte-chapa' ? '  <div id="' + id + 'Corpo-' + s.id + '" class="ap-corpo"></div>' : ''),
        '</section>'
      ].join('\n');
    }

    function pintarGrade() {
      var g = $(id + 'Grade');
      if (!g) return;
      g.innerHTML = '';
      setoresVisiveis().forEach(function (s) {
        var b = document.createElement('button');
        b.type = 'button';
        b.className = 'hub-card';
        b.innerHTML =
          '<span class="hc-icone">' + s.icone + '</span>' +
          '<span class="hc-txt"><span class="hc-nome">' + esc(s.nome) + '</span></span>' +
          '<span class="hc-seta">&rsaquo;</span>';
        b.addEventListener('click', function () { ir(nomeView(s.id)); });
        g.appendChild(b);
      });
    }

    function ir(view) {
      if (P.mostrarView) P.mostrarView(view);
    }

    function montarUI() {
      if (montado) return;
      montado = true;

      var wrap = document.createElement('div');
      wrap.innerHTML = htmlSetores() + '\n' + setoresVisiveis().map(htmlSetor).join('\n');
      var main = $('main');
      while (wrap.firstChild) main.appendChild(wrap.firstChild);

      var nav = document.createElement('nav');
      nav.className = 'tabbar hidden';
      nav.id = 'tabbar-' + id;
      nav.setAttribute('data-modulo', id);
      nav.innerHTML =
        '<button class="tab active" data-view="' + id + '-setores" type="button"><span>&#128221;</span>Setores</button>';
      document.body.appendChild(nav);

      /* abas e controles proprios: o ligarEventos() do app.js ja rodou antes destes existirem */
      nav.addEventListener('click', function (ev) {
        var b = ev.target.closest('.tab');
        if (b) ir(b.dataset.view);
      });

      main.addEventListener('click', function (ev) {
        var v = ev.target.closest('[data-ap-voltar]');
        if (v) ir(id + '-setores');
      });
      main.addEventListener('change', function (ev) {
        var t = ev.target.closest('[data-ap-trocar]');
        if (t && setorPorId(t.value) && setoresVisiveis().some(function (s) { return s.id === t.value; })) ir(nomeView(t.value));
      });

      pintarGrade();
    }

    return {
      cfg: cfg,
      preparar: function () {
        abrirPadrao = true;
        if (!promessa) promessa = Promise.resolve().then(montarUI);
        return promessa;
      },
      aoMostrarView: function (nome) {
        if (!montado) return;
        laserVista(nome);
        if (nome !== id + '-setores') return;
        var padrao = '';
        var entrando = abrirPadrao;
        if (abrirPadrao && typeof Auth !== 'undefined' && Auth.setorPadrao) padrao = Auth.setorPadrao();
        abrirPadrao = false;
        var vis = setoresVisiveis();
        var ok = vis.some(function (s) { return s.id === padrao; });
        if (padrao && ok) { ir(nomeView(padrao)); return; }
        /* so um setor liberado: abre direto, nao ha o que escolher */
        if (vis.length === 1 && entrando) { ir(nomeView(vis[0].id)); return; }
        pintarGrade();
      },
      fecharSheets: function () { if (laser) laser.fecharSheets(); }
    };
  }

  var instancias = {};
  return {
    SETORES: SETORES,
    obter: function (cfg) {
      if (!instancias[cfg.id]) instancias[cfg.id] = criarInstancia(cfg);
      return instancias[cfg.id];
    },
    aoMostrarView: function (nome) {
      Object.keys(instancias).forEach(function (k) { instancias[k].aoMostrarView(nome); });
    },
    fecharSheets: function () {
      Object.keys(instancias).forEach(function (k) { instancias[k].fecharSheets(); });
    }
  };
})();
