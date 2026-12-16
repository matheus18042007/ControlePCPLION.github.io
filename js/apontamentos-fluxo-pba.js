/* =========================================================
   APONTAMENTOS > FLUXO-PBA (js/apontamentos-fluxo-pba.js)

   O Fluxo de Producao PBA vem so daqui. O lider de cada setor
   lanca as maquinas feitas no dia e o montador que fez:
   setor do fluxo, data, montador, maquina e quantidade.
   O banco grava em fluxo_pba_lancamentos e recalcula o dia do
   setor em fluxo_producao_pba (o que o modulo Fluxo le).
   Excluir um lancamento errado tira ele do Fluxo na hora.

   Sugestoes de montador e maquina: o catalogo da planilha do
   setor (pba_catalogo), se existir, mais o que ja foi lancado.
   Texto livre e aceito.

   Ver supabase/patch_fluxo_pba_app.sql.
   ========================================================= */
window.ApontamentosFluxoPba = (function () {
  'use strict';

  var INTERVALO_MS = 30000;      /* atualizacao automatica da lista */
  var DIAS_ATRAS = 60;           /* o banco recusa datas mais antigas */
  var DIAS_LISTA = 3;            /* lancamentos recentes mostrados */
  var CHAVE_SETOR = 'pcp-fluxo-pba-setor';

  /* setores do Fluxo PBA; cat = setor de Apontamentos cuja planilha
     ja manda montadores e maquinas (so sugestao) */
  var SETORES = [
    { k: 'pre_montagem',          n: 'Pré-montagem',          cat: 'pre-montagem-pba' },
    { k: 'montagem_final',       n: 'Montagem final',        cat: 'montagem-pba' },
    { k: 'montagem_paineis',      n: 'Montagem painéis',      cat: 'montagem-paineis-pba' },
    { k: 'preparacao_rolamentos', n: 'Preparação rolamentos', cat: 'montagem-rolamentos-pba' }
  ];
  /* itens da planilha que nao sao maquina (nao entram na sugestao) */
  var NAO_MAQ = ['PARADA', 'EMPRESTIMO', 'FALTA', 'HORA EXTRA'];

  function pad2(n) { return (n < 10 ? '0' : '') + n; }
  function isoDe(d) { return d.getFullYear() + '-' + pad2(d.getMonth() + 1) + '-' + pad2(d.getDate()); }
  function hojeISO() { return isoDe(new Date()); }
  function diasAtras(n) { var d = new Date(); d.setDate(d.getDate() - n); return isoDe(d); }
  function dataBR(iso) {
    var p = String(iso || '').split('-');
    return p.length === 3 ? p[2] + '/' + p[1] : '';
  }
  function semAcento(s) {
    return String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toUpperCase().trim();
  }

  /* id gerado no aparelho: reenviar o mesmo lancamento nao duplica */
  function novoId() {
    if (window.crypto && window.crypto.randomUUID) return window.crypto.randomUUID();
    var b = new Uint8Array(16);
    window.crypto.getRandomValues(b);
    b[6] = (b[6] & 0x0f) | 0x40;
    b[8] = (b[8] & 0x3f) | 0x80;
    var h = [];
    for (var i = 0; i < 16; i++) h.push((b[i] + 256).toString(16).slice(1));
    return h.slice(0, 4).join('') + '-' + h.slice(4, 6).join('') + '-' + h.slice(6, 8).join('') +
      '-' + h.slice(8, 10).join('') + '-' + h.slice(10).join('');
  }

  function usuarioAtual() {
    return (typeof Auth !== 'undefined' && Auth.usuario) ? Auth.usuario() : '';
  }

  function nomeSetor(k) {
    for (var i = 0; i < SETORES.length; i++) if (SETORES[i].k === k) return SETORES[i].n;
    return k;
  }
  function setorDe(k) {
    for (var i = 0; i < SETORES.length; i++) if (SETORES[i].k === k) return SETORES[i];
    return SETORES[0];
  }

  function unicos(arr) {
    var vistos = {}, res = [];
    arr.forEach(function (v) {
      var s = String(v == null ? '' : v).trim();
      var k = s.toUpperCase();
      if (!s || vistos[k]) return;
      vistos[k] = true; res.push(s);
    });
    return res.sort(function (a, b) { return a.localeCompare(b, 'pt-BR'); });
  }

  /* cfg: { id: modulo, view: nome da view } */
  function criar(corpo, cfg) {
    var P = window.PCP;
    var $ = P.$, esc = P.esc, toast = P.toast;
    var pre = 'fp' + cfg.id;
    var montado = false;
    var lista = [];
    var cats = {};             /* setor do fluxo -> {montadores, maquinas} */
    var ultimaOk = null;
    var erroLista = '';
    var carregando = false;
    var timer = null;
    var enviando = false;

    var setor = '';
    try { setor = localStorage.getItem(CHAVE_SETOR) || ''; } catch (e) { setor = ''; }
    if (!SETORES.some(function (s) { return s.k === setor; })) setor = SETORES[0].k;
    var regId = null;

    function achar(aid) {
      for (var i = 0; i < lista.length; i++) if (lista[i].id === aid) return lista[i];
      return null;
    }

    /* ---------- HTML ---------- */
    function htmlCorpo() {
      return [
        '<div class="card">',
        '  <label class="lbl">Setor do fluxo</label>',
        '  <div id="' + pre + 'Setores" class="lz-opts"></div>',
        '</div>',
        '<button id="' + pre + 'Reg" class="btn primary big block" type="button">+ Lançar máquina</button>',
        '<div id="' + pre + 'Status" class="muted small kits-status"></div>',
        '<div id="' + pre + 'Resumo" class="card"></div>',
        '<div class="section-title">Lançamentos recentes (' + DIAS_LISTA + ' dias)</div>',
        '<div id="' + pre + 'Hist" class="card"></div>'
      ].join('\n');
    }

    function htmlSheets() {
      return [
        '<div id="' + pre + 'SheetReg" class="sheet-wrap janela-pc" data-modulo="' + cfg.id + '">',
        '  <div class="sheet lz-sheet">',
        '    <div class="sheet-handle"></div>',
        '    <button class="janela-x" type="button" aria-label="Fechar">&times;</button>',
        '    <h3 id="' + pre + 'Titulo">Lançar máquina</h3>',
        '    <label class="lbl">Data</label>',
        '    <input id="' + pre + 'RData" type="date">',
        '    <label class="lbl">Montador</label>',
        '    <input id="' + pre + 'RMont" type="text" autocomplete="off" list="' + pre + 'LMont" placeholder="Nome do montador">',
        '    <datalist id="' + pre + 'LMont"></datalist>',
        '    <label class="lbl">Máquina</label>',
        '    <input id="' + pre + 'RMaq" type="text" autocomplete="off" list="' + pre + 'LMaq" placeholder="Digite para buscar a máquina">',
        '    <datalist id="' + pre + 'LMaq"></datalist>',
        '    <label class="lbl">Quantidade</label>',
        '    <input id="' + pre + 'RQtd" type="number" inputmode="numeric" min="1" step="1" value="1">',
        '    <div class="sheet-actions">',
        '      <button id="' + pre + 'RCancela" class="btn ghost" type="button">Cancelar</button>',
        '      <button id="' + pre + 'RSalvar" class="btn primary" type="button">Lançar</button>',
        '    </div>',
        '  </div>',
        '</div>'
      ].join('\n');
    }

    /* ---------- pintura ---------- */
    function pintarSetores() {
      var box = $(pre + 'Setores');
      if (!box) return;
      box.innerHTML = SETORES.map(function (s) {
        return '<button type="button" data-fp-setor="' + s.k + '"' + (s.k === setor ? ' class="on"' : '') + '>' + esc(s.n) + '</button>';
      }).join('');
      var t = $(pre + 'Titulo');
      if (t) t.textContent = 'Lançar máquina - ' + nomeSetor(setor);
    }

    function pintarStatus() {
      var el = $(pre + 'Status');
      if (!el) return;
      var hora = ultimaOk ? pad2(ultimaOk.getHours()) + ':' + pad2(ultimaOk.getMinutes()) : '';
      if (erroLista) {
        el.className = 'muted small kits-status kits-status-erro';
        el.textContent = erroLista + (hora ? ' Mostrando a última lista, de ' + hora + '.' : '');
      } else {
        el.className = 'muted small kits-status';
        el.textContent = hora ? 'Atualizado às ' + hora + '. Vai direto para o Fluxo de Produção PBA.' : 'Carregando...';
      }
    }

    function doSetor() {
      return lista.filter(function (l) { return l.setor === setor; });
    }

    /* total de hoje do setor escolhido, por montador */
    function pintarResumo() {
      var box = $(pre + 'Resumo');
      if (!box) return;
      var hoje = hojeISO();
      var por = {}, total = 0;
      doSetor().forEach(function (l) {
        if (l.data !== hoje) return;
        por[l.montador] = (por[l.montador] || 0) + Number(l.qtd || 0);
        total += Number(l.qtd || 0);
      });
      var nomes = Object.keys(por).sort(function (a, b) { return por[b] - por[a]; });
      box.innerHTML =
        '<div class="lz-hi-l"><b>Hoje em ' + esc(nomeSetor(setor)) + ': ' + total + '</b></div>' +
        (nomes.length
          ? nomes.map(function (n) { return '<div class="lz-meta">' + esc(n) + ': ' + por[n] + '</div>'; }).join('')
          : '<div class="muted small">Nada lançado hoje neste setor.</div>');
    }

    function htmlItem(l) {
      return '<div class="lz-hi">' +
        '<div class="lz-hi-l"><b>' + esc(l.maquina) + '</b>' +
        (Number(l.qtd) !== 1 ? ' <span class="lz-qtd">x' + Number(l.qtd) + '</span>' : '') + '</div>' +
        '<div class="lz-meta">' + esc(l.montador) + ' - ' + dataBR(l.data) +
        (l.usuario ? ' - lançado por ' + esc(l.usuario) : '') + '</div>' +
        '<button type="button" class="pill lz-reenviar" data-fp-excluir="' + esc(l.id) + '">Excluir</button>' +
        '</div>';
    }

    function pintarHist() {
      var box = $(pre + 'Hist');
      if (!box) return;
      var desde = diasAtras(DIAS_LISTA - 1);
      var l = doSetor().filter(function (x) { return x.data >= desde; });
      box.innerHTML = l.length ? l.map(htmlItem).join('')
        : '<div class="muted small">Nenhum lançamento recente neste setor.</div>';
    }

    function pintar() { pintarSetores(); pintarStatus(); pintarResumo(); pintarHist(); }

    /* ---------- leitura ---------- */
    function carregarCat(k) {
      if (cats[k]) return Promise.resolve(cats[k]);
      var s = setorDe(k);
      return Nuvem.pba.catalogo(s.cat).then(function (r) {
        var d = (r && r.dados) || {};
        var maqs = Array.isArray(d.descricoes) ? d.descricoes : [];
        cats[k] = {
          montadores: Array.isArray(d.montadores) ? d.montadores : [],
          maquinas: maqs.filter(function (m) { return NAO_MAQ.indexOf(semAcento(m)) === -1; })
        };
        return cats[k];
      }).catch(function () { return { montadores: [], maquinas: [] }; });
    }

    function carregar() {
      if (carregando) return Promise.resolve();
      if (!Nuvem.ativa()) {
        erroLista = 'Nuvem não configurada: o lançamento depende da nuvem.';
        pintar();
        return Promise.resolve();
      }
      carregando = true;
      return Nuvem.fluxoPba.listar(diasAtras(DIAS_LISTA - 1))
        .then(function (l) { lista = l; ultimaOk = new Date(); erroLista = ''; })
        .catch(function (e) { erroLista = (e && e.message) || 'Sem conexão.'; })
        .then(function () { carregando = false; pintar(); });
    }

    function tick() {
      if (document.hidden || enviando) return;
      carregar();
    }

    /* ---------- lancar ---------- */
    function fechar() {
      var s = $(pre + 'SheetReg');
      if (s) s.classList.remove('open');
    }

    function travar(sim) {
      enviando = sim;
      var b = $(pre + 'RSalvar');
      if (b) b.disabled = sim;
    }

    function preencherSugestoes() {
      var k = setor;
      return carregarCat(k).then(function (c) {
        if (k !== setor) return;
        var ja = lista.filter(function (l) { return l.setor === k; });
        var monts = unicos(c.montadores.concat(ja.map(function (l) { return l.montador; })));
        var maqs = unicos(c.maquinas.concat(ja.map(function (l) { return l.maquina; })));
        $(pre + 'LMont').innerHTML = monts.map(function (m) { return '<option value="' + esc(m) + '"></option>'; }).join('');
        $(pre + 'LMaq').innerHTML = maqs.map(function (m) { return '<option value="' + esc(m) + '"></option>'; }).join('');
      });
    }

    function abrirLancar() {
      if (enviando) return;
      if (!Nuvem.ativa()) { toast('Nuvem não configurada.', 'err'); return; }
      regId = novoId();
      var d = $(pre + 'RData');
      d.value = hojeISO(); d.max = hojeISO(); d.min = diasAtras(DIAS_ATRAS);
      $(pre + 'RMaq').value = '';
      $(pre + 'RQtd').value = '1';
      /* montador fica preenchido: o lider costuma lancar varias do mesmo */
      pintarSetores();
      preencherSugestoes();
      $(pre + 'SheetReg').classList.add('open');
    }

    function lancar() {
      if (enviando) return;
      var data = $(pre + 'RData').value;
      var mont = $(pre + 'RMont').value.trim();
      var maq = $(pre + 'RMaq').value.trim();
      var qtd = Number($(pre + 'RQtd').value);
      if (!data) { toast('Informe a data.', 'err'); return; }
      if (data > hojeISO()) { toast('A data não pode ser no futuro.', 'err'); return; }
      if (data < diasAtras(DIAS_ATRAS)) { toast('Data muito antiga (até ' + DIAS_ATRAS + ' dias atrás).', 'err'); return; }
      if (!mont) { toast('Informe o montador.', 'err'); return; }
      if (!maq) { toast('Informe a máquina.', 'err'); return; }
      if (!(qtd >= 1 && qtd <= 9999 && Math.floor(qtd) === qtd)) { toast('Informe a quantidade (número inteiro).', 'err'); return; }
      travar(true);
      Nuvem.fluxoPba.lancar({ id: regId, setor: setor, data: data, montador: mont, maquina: maq, qtd: qtd, usuario: usuarioAtual() })
        .then(function () {
          travar(false);
          fechar();
          toast('Lançado no Fluxo PBA.', 'ok');
          carregar();
        })
        .catch(function (e) {
          travar(false);
          toast((e && e.message) || 'Não foi possível lançar.', 'err');
        });
    }

    function excluir(aid) {
      var a = achar(aid);
      if (!a || enviando) return;
      if (!window.confirm('Excluir ' + a.maquina + ' (' + a.montador + ', ' + dataBR(a.data) + ')? Sai do Fluxo também.')) return;
      enviando = true;
      Nuvem.fluxoPba.excluir(aid)
        .then(function () { enviando = false; toast('Lançamento excluído.', 'ok'); carregar(); })
        .catch(function (e) { enviando = false; toast((e && e.message) || 'Não foi possível excluir.', 'err'); carregar(); });
    }

    /* ---------- montagem ---------- */
    function montar() {
      if (montado) return;
      montado = true;
      corpo.innerHTML = htmlCorpo();
      var sheets = document.createElement('div');
      sheets.innerHTML = htmlSheets();
      while (sheets.firstChild) document.body.appendChild(sheets.firstChild);

      $(pre + 'Reg').addEventListener('click', abrirLancar);
      corpo.addEventListener('click', function (ev) {
        var s = ev.target.closest('[data-fp-setor]');
        if (s) {
          setor = s.getAttribute('data-fp-setor');
          try { localStorage.setItem(CHAVE_SETOR, setor); } catch (e) { /* sem armazenamento */ }
          pintar();
          return;
        }
        var x = ev.target.closest('[data-fp-excluir]');
        if (x) excluir(x.getAttribute('data-fp-excluir'));
      });
      var sr = $(pre + 'SheetReg');
      sr.addEventListener('click', function (ev) {
        if (ev.target === sr || ev.target.closest('.janela-x')) fechar();
      });
      $(pre + 'RCancela').addEventListener('click', fechar);
      $(pre + 'RSalvar').addEventListener('click', lancar);
      document.addEventListener('visibilitychange', function () {
        if (!document.hidden) tick();
      });
      pintar();
    }

    return {
      mostrar: function () {
        montar();
        carregar();
        if (!timer) timer = setInterval(tick, INTERVALO_MS);
      },
      parar: function () {
        if (timer) { clearInterval(timer); timer = null; }
      },
      fecharSheets: function () {
        if (!montado) return;
        fechar();
      }
    };
  }

  return { criar: criar, SETORES: SETORES };
})();
