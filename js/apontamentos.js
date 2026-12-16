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
    { id: 'tapecaria',      nome: 'Tapecaria',      icone: '🧵' },
    { id: 'fluxo-pba',               nome: 'FLUXO-PBA',               icone: '📊' },
    { id: 'montagem-rolamentos-pba', nome: 'Preparação Rolamentos-PBA', icone: '🔩' },
    { id: 'pre-montagem-pba',        nome: 'Pre Montagem-PBA',        icone: '🧩' },
    { id: 'montagem-pba',            nome: 'Montagem-PBA',            icone: '🔧' },
    { id: 'montagem-paineis-pba',    nome: 'Montagem Paineis-PBA',    icone: '🔌' }
  ];

  /* Setores que o usuario atual pode abrir: os liberados no cadastro
     (Auth.setoresPermitidos). Sem restricao cadastrada, ve todos.
     O resto do modulo (grade, seletor de troca, views) usa esta funcao. */
  function setoresVisiveis() {
    var lib = (typeof Auth !== 'undefined' && Auth.setoresPermitidos) ? Auth.setoresPermitidos() : null;
    if (!lib) return SETORES.slice();
    return SETORES.filter(function (s) { return lib.indexOf(s.id) !== -1; });
  }

  /* Grupo do setor: os de id terminado em -pba (inclui fluxo-pba) ficam na
     aba PBA; os demais na aba VG. */
  function grupoDe(sid) { return /-pba$/.test(sid) ? 'pba' : 'vg'; }
  function visiveisDoGrupo(gr) {
    return setoresVisiveis().filter(function (s) { return grupoDe(s.id) === gr; });
  }
  var CHAVE_GRUPO = 'pcp.apontamentos.grupo';
  function grupoLembrado() {
    try { return localStorage.getItem(CHAVE_GRUPO) === 'pba' ? 'pba' : 'vg'; } catch (e) { return 'vg'; }
  }
  function lembrarGrupo(gr) {
    try { localStorage.setItem(CHAVE_GRUPO, gr); } catch (e) { /* sem storage: so nao lembra */ }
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

    /* Setores PBA prontos: lancamento por montador (js/apontamentos-pba.js).
       Para ligar outro -PBA basta incluir o id aqui (e o setor no script da planilha). */
    var PBA_PRONTOS = ['montagem-pba', 'montagem-paineis-pba', 'montagem-rolamentos-pba', 'pre-montagem-pba'];
    /* rotulo da quantidade (coluna H) por setor; padrao: maquinas */
    var PBA_QTD = { 'montagem-paineis-pba': 'Quantidade de peças', 'montagem-rolamentos-pba': 'Quantidade de peças',
      'pre-montagem-pba': 'Quantidade de peças' };
    /* item lancado e quem faz, por setor; padrao: maquina / Montador */
    var PBA_ITEM = {
      'montagem-rolamentos-pba': { item: 'peça', itemLbl: 'Peça (código ou nome)', quem: 'Operador' },
      'pre-montagem-pba': { item: 'peça', itemLbl: 'Peça (código ou nome)', quem: 'Operador' }
    };
    var pbas = {};
    function temCorpo(sid) { return sid === 'corte-chapa' || sid === 'fluxo-pba' || PBA_PRONTOS.indexOf(sid) !== -1; }

    /* FLUXO-PBA: o lider lanca maquina + montador e vai direto para o
       Fluxo de Producao PBA (js/apontamentos-fluxo-pba.js). Quem ve o card
       (setores visiveis no cadastro) pode lancar. */
    var fluxoPba = null;
    function fluxoPbaVista(nome) {
      var v = nomeView('fluxo-pba');
      if (nome !== v) { if (fluxoPba) fluxoPba.parar(); return; }
      if (!fluxoPba && window.ApontamentosFluxoPba) {
        var corpo = $(id + 'Corpo-fluxo-pba');
        if (corpo) fluxoPba = window.ApontamentosFluxoPba.criar(corpo, { id: id, view: v });
      }
      if (fluxoPba) fluxoPba.mostrar();
    }
    function pbaVista(nome) {
      PBA_PRONTOS.forEach(function (sid) {
        var v = nomeView(sid);
        if (nome !== v) { if (pbas[sid]) pbas[sid].parar(); return; }
        if (!pbas[sid] && window.ApontamentosPba) {
          var corpo = $(id + 'Corpo-' + sid);
          if (corpo) pbas[sid] = window.ApontamentosPba.criar(corpo, Object.assign({ id: id, view: v, setor: sid, qtdLbl: PBA_QTD[sid] }, PBA_ITEM[sid] || {}));
        }
        if (pbas[sid]) pbas[sid].mostrar();
      });
    }

    /* Uma grade por grupo: VG em <id>-setores (view inicial do modulo) e
       PBA em <id>-setores-pba. */
    function viewGrade(gr) { return gr === 'pba' ? id + '-setores-pba' : id + '-setores'; }
    function idGrade(gr) { return gr === 'pba' ? id + 'GradePba' : id + 'Grade'; }

    function htmlSetores(gr) {
      return [
        '<section id="view-' + viewGrade(gr) + '" class="view" data-modulo="' + id + '">',
        '  <div class="muted small kits-status">Escolha o setor ' + (gr === 'pba' ? 'PBA' : 'VG') + ' para apontar.</div>',
        '  <div id="' + idGrade(gr) + '" class="hub-grid"></div>',
        '</section>'
      ].join('\n');
    }

    function htmlSetor(s) {
      var opcoes = visiveisDoGrupo(grupoDe(s.id)).map(function (o) {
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
        (temCorpo(s.id) ? '' : '    <div class="muted small">Apontamentos deste setor ainda em construcao.</div>'),
        '  </div>',
        (temCorpo(s.id) ? '  <div id="' + id + 'Corpo-' + s.id + '" class="ap-corpo"></div>' : ''),
        '</section>'
      ].join('\n');
    }

    function pintarGrade(gr) {
      var g = $(idGrade(gr));
      if (!g) return;
      g.innerHTML = '';
      var lista = visiveisDoGrupo(gr);
      if (!lista.length) {
        g.innerHTML = '<div class="muted small">Nenhum setor ' + (gr === 'pba' ? 'PBA' : 'VG') + ' liberado para o seu usuario.</div>';
        return;
      }
      lista.forEach(function (s) {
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
      wrap.innerHTML = htmlSetores('vg') + '\n' + htmlSetores('pba') + '\n' + setoresVisiveis().map(htmlSetor).join('\n');
      var main = $('main');
      while (wrap.firstChild) main.appendChild(wrap.firstChild);

      var nav = document.createElement('nav');
      nav.className = 'tabbar hidden';
      nav.id = 'tabbar-' + id;
      nav.setAttribute('data-modulo', id);
      /* aba de um grupo sem nenhum setor liberado nao aparece */
      nav.innerHTML =
        (visiveisDoGrupo('vg').length ? '<button class="tab active" data-view="' + viewGrade('vg') + '" type="button"><span>&#127981;</span>VG</button>' : '') +
        (visiveisDoGrupo('pba').length ? '<button class="tab" data-view="' + viewGrade('pba') + '" type="button"><span>&#128295;</span>PBA</button>' : '');
      document.body.appendChild(nav);

      /* abas e controles proprios: o ligarEventos() do app.js ja rodou antes destes existirem */
      nav.addEventListener('click', function (ev) {
        var b = ev.target.closest('.tab');
        if (b) ir(b.dataset.view);
      });

      main.addEventListener('click', function (ev) {
        /* volta para a grade do grupo do setor aberto */
        var v = ev.target.closest('[data-ap-voltar]');
        if (v) {
          var sec = v.closest('section');
          var sid = sec ? sec.id.replace('view-' + id + '-', '') : '';
          ir(viewGrade(grupoDe(sid)));
        }
      });
      main.addEventListener('change', function (ev) {
        var t = ev.target.closest('[data-ap-trocar]');
        if (t && setorPorId(t.value) && setoresVisiveis().some(function (s) { return s.id === t.value; })) ir(nomeView(t.value));
      });

      pintarGrade('vg');
      pintarGrade('pba');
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
        pbaVista(nome);
        fluxoPbaVista(nome);
        var gr = nome === viewGrade('vg') ? 'vg' : (nome === viewGrade('pba') ? 'pba' : '');
        if (!gr) return;
        var padrao = '';
        var entrando = abrirPadrao;
        if (abrirPadrao && typeof Auth !== 'undefined' && Auth.setorPadrao) padrao = Auth.setorPadrao();
        abrirPadrao = false;
        var vis = setoresVisiveis();
        var ok = vis.some(function (s) { return s.id === padrao; });
        if (padrao && ok) { ir(nomeView(padrao)); return; }
        /* so um setor liberado: abre direto, nao ha o que escolher */
        if (vis.length === 1 && entrando) { ir(nomeView(vis[0].id)); return; }
        /* ao entrar no modulo: abre na ultima aba usada (VG ou PBA); se ela
           nao tiver setor liberado, vai para a outra */
        if (entrando) {
          var alvo = grupoLembrado();
          if (!visiveisDoGrupo(alvo).length) alvo = alvo === 'pba' ? 'vg' : 'pba';
          if (alvo !== gr && visiveisDoGrupo(alvo).length) { ir(viewGrade(alvo)); return; }
        }
        lembrarGrupo(gr);
        pintarGrade(gr);
      },
      fecharSheets: function () {
        if (laser) laser.fecharSheets();
        if (fluxoPba) fluxoPba.fecharSheets();
        Object.keys(pbas).forEach(function (k) { pbas[k].fecharSheets(); });
      }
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
