/* =========================================================
   APONTAMENTOS > SETORES PBA (js/apontamentos-pba.js)

   Usado por Montagem-PBA (e pelos proximos -PBA). O lider lanca
   quando a maquina termina: data, montador, maquina (descricao),
   processo e quantidade. Nao tem hora: o lancamento ja nasce pronto,
   entra na fila e o Apps Script da planilha do setor grava a linha
   na aba "LANÇAMENTOS" (colunas A, B, C, D e H).

   As listas (montadores, maquinas e processos de cada maquina) vem
   da propria planilha: o script envia a validacao de dados das
   colunas B, C e D e a aba "BASE DE DADOS" para pba_catalogo. Quem
   manda na base e a planilha; o app so le.

   Ver supabase/patch_apontamentos_pba.sql e
   apps-script/apontamentos-pba-sync.gs.
   ========================================================= */
window.ApontamentosPba = (function () {
  'use strict';

  var INTERVALO_MS = 30000;      /* atualizacao automatica da lista */
  var DIAS_ATRAS = 60;           /* o banco recusa datas mais antigas */

  function pad2(n) { return (n < 10 ? '0' : '') + n; }
  function isoDe(d) { return d.getFullYear() + '-' + pad2(d.getMonth() + 1) + '-' + pad2(d.getDate()); }
  function hojeISO() { return isoDe(new Date()); }
  function minISO() { var d = new Date(); d.setDate(d.getDate() - DIAS_ATRAS); return isoDe(d); }
  function dataBR(iso) {
    var p = String(iso || '').split('-');
    return p.length === 3 ? p[2] + '/' + p[1] : '';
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

  function lista_(v) { return Array.isArray(v) ? v.filter(function (x) { return typeof x === 'string' && x.trim(); }) : []; }

  /* cfg: { id: modulo, view: nome da view, setor: id do setor (ex.: 'montagem-pba') } */
  function criar(corpo, cfg) {
    var P = window.PCP;
    var $ = P.$, esc = P.esc, toast = P.toast;
    var pre = 'pb' + cfg.id + cfg.setor.replace(/[^a-z0-9]/gi, '');
    /* nome do item lancado (padrao: maquina; Rolamentos: peca) e de quem faz */
    var ITEM = cfg.item || 'máquina';
    var ITEM_UP = ITEM.charAt(0).toUpperCase() + ITEM.slice(1);
    var QUEM = cfg.quem || 'Montador';
    var montado = false;
    var lista = [];
    var cat = null;            /* {montadores, descricoes, processos, pares} */
    var catEm = null;
    var ultimaOk = null;
    var erroLista = '';
    var carregando = false;
    var timer = null;
    var enviando = false;

    var regId = null;
    var regMont = '';
    var regProc = '';
    var regTipo = 'maq';   // 'maq' = maquina pronta | 'hora' = parada, emprestimo, falta, hora extra
    var regHDesc = '';     // item por hora escolhido nos botoes

    function achar(aid) {
      for (var i = 0; i < lista.length; i++) if (lista[i].id === aid) return lista[i];
      return null;
    }

    function montadores() { return cat ? lista_(cat.montadores) : []; }
    function descricoes() { return cat ? lista_(cat.descricoes) : []; }
    /* PARADA, EMPRESTIMO, FALTA, HORA EXTRA: lancados por hora (J/K), sem quantidade */
    function porHora(desc) { return !!desc && !!cat && lista_(cat.por_hora).indexOf(desc) !== -1; }
    function horaOk(h) { return /^([01]\d|2[0-3]):[0-5]\d$/.test(h || ''); }
    /* processos da maquina (aba BASE DE DADOS); sem par cadastrado, a lista geral */
    function processosDe(desc) {
      if (!cat) return [];
      var p = cat.pares && desc ? lista_(cat.pares[desc]) : [];
      if (p.length) return p;
      // por hora sem linha na BASE (EMPRESTIMO, FALTA, HORA EXTRA): sem codigo
      return porHora(desc) ? [] : lista_(cat.processos);
    }

    /* ---------- HTML ---------- */
    function htmlCorpo() {
      return [
        '<button id="' + pre + 'Reg" class="btn primary big block" type="button">Registrar Lançamento</button>',
        '<div id="' + pre + 'Status" class="muted small kits-status"></div>',
        '<div id="' + pre + 'Aviso" class="lz-aviso" hidden></div>',
        '<div class="section-title">Lançamentos recentes</div>',
        '<div id="' + pre + 'Hist" class="card"></div>'
      ].join('\n');
    }

    function htmlSheets() {
      return [
        '<div id="' + pre + 'SheetReg" class="sheet-wrap janela-pc" data-modulo="' + cfg.id + '">',
        '  <div class="sheet lz-sheet">',
        '    <div class="sheet-handle"></div>',
        '    <button class="janela-x" type="button" aria-label="Fechar">&times;</button>',
        '    <h3>Lançar</h3>',
        '    <label class="lbl">Tipo</label>',
        '    <div id="' + pre + 'RTipo" class="lz-opts lz-mini"></div>',
        '    <label class="lbl">Data</label>',
        '    <input id="' + pre + 'RData" type="date">',
        '    <label class="lbl">' + esc(QUEM) + '</label>',
        '    <div id="' + pre + 'RMont" class="lz-opts"></div>',
        '    <div id="' + pre + 'RDescBox">',
        '      <label class="lbl">' + esc(cfg.itemLbl || ITEM_UP + ' (descrição)') + '</label>',
        '      <input id="' + pre + 'RDesc" type="text" autocomplete="off" list="' + pre + 'RDescs" placeholder="Digite para buscar a ' + esc(ITEM) + '">',
        '      <datalist id="' + pre + 'RDescs"></datalist>',
        '      <p id="' + pre + 'RDescInfo" class="muted small lz-info"></p>',
        '    </div>',
        '    <div id="' + pre + 'RHDescBox" hidden>',
        '      <label class="lbl">O que lançar</label>',
        '      <div id="' + pre + 'RHDesc" class="lz-opts lz-mini"></div>',
        '    </div>',
        '    <div id="' + pre + 'RProcBox">',
        '      <label id="' + pre + 'RProcLbl" class="lbl">Processo</label>',
        '      <div id="' + pre + 'RProc" class="lz-opts lz-mini"></div>',
        '    </div>',
        '    <div id="' + pre + 'RQtdBox">',
        '      <label class="lbl">' + esc(cfg.qtdLbl || 'Quantidade de máquinas') + '</label>',
        '      <input id="' + pre + 'RQtd" type="number" inputmode="numeric" min="1" step="1" value="1">',
        '    </div>',
        '    <div id="' + pre + 'RHoraBox" hidden>',
        '      <label class="lbl">Hora de início</label>',
        '      <input id="' + pre + 'RIni" type="time" step="60">',
        '      <label class="lbl">Hora de fim</label>',
        '      <input id="' + pre + 'RFim" type="time" step="60">',
        '    </div>',
        '    <div class="sheet-actions">',
        '      <button id="' + pre + 'RCancela" class="btn ghost" type="button">Cancelar</button>',
        '      <button id="' + pre + 'RSalvar" class="btn primary" type="button">Lançar</button>',
        '    </div>',
        '  </div>',
        '</div>'
      ].join('\n');
    }

    /* ---------- pintura da tela ---------- */
    function pintarStatus() {
      var el = $(pre + 'Status');
      if (el) {
        var hora = ultimaOk ? pad2(ultimaOk.getHours()) + ':' + pad2(ultimaOk.getMinutes()) : '';
        if (erroLista) {
          el.className = 'muted small kits-status kits-status-erro';
          el.textContent = erroLista + (hora ? ' Mostrando a última lista, de ' + hora + '.' : '');
        } else {
          el.className = 'muted small kits-status';
          el.textContent = hora ? 'Atualizado às ' + hora + '. A lista se atualiza sozinha.' : 'Carregando...';
        }
      }
      var av = $(pre + 'Aviso');
      if (av) {
        var sem = ultimaOk && !montadores().length;
        av.hidden = !sem;
        av.textContent = sem
          ? 'As listas da planilha (montadores, máquinas e processos) ainda não chegaram ao app. Rode o script da planilha (sincronizarAgora).'
          : '';
      }
    }

    function htmlHist(a) {
      var badge, extra = '';
      if (a.sync === 'feito') {
        badge = '<span class="badge lz-ok">Na planilha</span>';
      } else if (a.sync === 'erro') {
        badge = '<span class="badge lz-erro">Erro</span>';
        extra = '<span class="lz-meta lz-velho">' + esc(a.erro || 'Falha ao gravar na planilha.') + '</span>' +
          '<button type="button" class="pill lz-reenviar" data-pb-reenviar="' + esc(a.id) + '">Reenviar</button> ' +
          '<button type="button" class="pill lz-reenviar" data-pb-excluir="' + esc(a.id) + '">Excluir</button>';
      } else {
        badge = '<span class="badge lz-pend">Enviando</span>';
        extra = '<button type="button" class="pill lz-reenviar" data-pb-excluir="' + esc(a.id) + '">Excluir (lançado por engano)</button>';
      }
      return '<div class="lz-hi">' +
        '<div class="lz-hi-l"><b>' + esc(a.descricao) + '</b>' +
        (a.qtd != null && Number(a.qtd) !== 1 ? '<span class="lz-qtd">x' + Number(a.qtd) + '</span>' : '') +
        '<span class="lz-meta">' + esc(a.processo || 'sem processo') + ' · ' + esc(a.montador) + ' · ' + dataBR(a.data) +
        (a.ini ? ' · ' + esc(a.ini) + (a.fim ? ' às ' + esc(a.fim) : '') : '') +
        (a.usuario ? ' · lançado por ' + esc(a.usuario) : '') + '</span>' + extra + '</div>' +
        badge + '</div>';
    }

    function pintarHist() {
      var box = $(pre + 'Hist');
      if (!box) return;
      box.innerHTML = lista.length
        ? lista.map(htmlHist).join('')
        : '<div class="muted small">Nenhum lançamento recente.</div>';
    }

    function pintar() {
      pintarStatus();
      pintarHist();
    }

    /* ---------- leitura ---------- */
    function carregar() {
      if (carregando) return Promise.resolve();
      if (!Nuvem.ativa()) {
        erroLista = 'Nuvem não configurada: o lançamento depende da nuvem.';
        pintar();
        return Promise.resolve();
      }
      carregando = true;
      return Promise.all([Nuvem.pba.listar(cfg.setor), Nuvem.pba.catalogo(cfg.setor)])
        .then(function (r) {
          lista = r[0];
          cat = r[1] ? (r[1].dados || null) : null;
          catEm = r[1] ? r[1].atualizado_em : null;
          ultimaOk = new Date();
          erroLista = '';
        })
        .catch(function (e) { erroLista = (e && e.message) || 'Sem conexão.'; })
        .then(function () { carregando = false; pintar(); });
    }

    function tick() {
      if (document.hidden || enviando) return;
      var v = $('view-' + cfg.view);
      if (!v || !v.classList.contains('active')) return;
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

    /* itens do tipo escolhido: maquinas (sem os por hora) ou so os por hora */
    function descricoesTipo() {
      var hora = regTipo === 'hora';
      return descricoes().filter(function (d) { return porHora(d) === hora; });
    }

    function descValida() {
      if (regTipo === 'hora') return descricoesTipo().indexOf(regHDesc) !== -1 ? regHDesc : '';
      var v = $(pre + 'RDesc').value.trim();
      return descricoesTipo().indexOf(v) !== -1 ? v : '';
    }

    function pintarOpcoes() {
      var tipos = [['maq', ITEM_UP + ' pronta'], ['hora', 'Parada / empréstimo / falta / hora extra']];
      $(pre + 'RTipo').innerHTML = tipos.map(function (t) {
        return '<button type="button" data-pb-tipo="' + t[0] + '"' + (t[0] === regTipo ? ' class="on"' : '') + '>' + t[1] + '</button>';
      }).join('');
      $(pre + 'RDescBox').hidden = regTipo === 'hora';
      $(pre + 'RHDescBox').hidden = regTipo !== 'hora';
      if (regTipo === 'hora') {
        $(pre + 'RHDesc').innerHTML = descricoesTipo().map(function (d) {
          return '<button type="button" data-pb-hdesc="' + esc(d) + '"' + (d === regHDesc ? ' class="on"' : '') + '>' + esc(d) + '</button>';
        }).join('') || '<span class="muted small">A planilha não tem itens por hora.</span>';
      }

      $(pre + 'RMont').innerHTML = montadores().map(function (m) {
        return '<button type="button" data-pb-mont="' + esc(m) + '"' + (m === regMont ? ' class="on"' : '') + '>' + esc(m) + '</button>';
      }).join('') || '<span class="muted small">Sem lista de montadores.</span>';

      var desc = descValida();
      var digitou = $(pre + 'RDesc').value.trim();
      $(pre + 'RDescInfo').textContent = digitou && !desc ? 'Escolha uma ' + ITEM + ' da lista.' : '';

      var procs = desc ? processosDe(desc) : [];
      if (procs.indexOf(regProc) === -1) regProc = procs.length === 1 ? procs[0] : '';
      // parada: codigos numa lista suspensa (sao muitos e com nome longo)
      var sel = regTipo === 'hora' && procs.length;
      $(pre + 'RProc').classList.toggle('lz-opts', !sel);
      $(pre + 'RProc').classList.toggle('lz-mini', !sel);
      $(pre + 'RProc').innerHTML = sel
        ? '<select class="lz-select" data-pb-procsel>' +
            '<option value="">Escolha o código da parada</option>' +
            procs.map(function (p) {
              return '<option value="' + esc(p) + '"' + (p === regProc ? ' selected' : '') + '>' + esc(p) + '</option>';
            }).join('') + '</select>'
        : desc
        ? (procs.map(function (p) {
            return '<button type="button" data-pb-proc="' + esc(p) + '"' + (p === regProc ? ' class="on"' : '') + '>' + esc(p) + '</button>';
          }).join('') || '<span class="muted small">Sem processos para esta ' + ITEM + '.</span>')
        : '<span class="muted small">' + (regTipo === 'hora' ? 'Escolha o que lançar primeiro.' : 'Escolha a ' + ITEM + ' primeiro.') + '</span>';

      var hora = porHora(desc);
      // por hora: so a PARADA tem codigo; os outros escondem o campo
      $(pre + 'RProcBox').hidden = regTipo === 'hora' && !procs.length;
      $(pre + 'RProcLbl').textContent = regTipo === 'hora' ? 'Código da parada' : 'Processo';
      $(pre + 'RQtdBox').hidden = hora;
      $(pre + 'RHoraBox').hidden = !hora;
    }

    function abrirLancar() {
      if (enviando) return;
      if (!Nuvem.ativa()) { toast('Nuvem não configurada.', 'err'); return; }
      if (!montadores().length) { toast('As listas da planilha ainda não chegaram ao app.', 'err'); return; }
      regId = novoId();
      regProc = '';
      regTipo = 'maq';
      regHDesc = '';
      if (montadores().indexOf(regMont) === -1) regMont = '';
      var d = $(pre + 'RData');
      d.max = hojeISO();
      d.min = minISO();
      if (!d.value || d.value > d.max || d.value < d.min) d.value = hojeISO();
      $(pre + 'RDescs').innerHTML = descricoes().filter(function (x) { return !porHora(x); }).map(function (x) {
        return '<option value="' + esc(x) + '"></option>';
      }).join('');
      $(pre + 'RDesc').value = '';
      $(pre + 'RQtd').value = '1';
      $(pre + 'RIni').value = '';
      $(pre + 'RFim').value = '';
      pintarOpcoes();
      $(pre + 'SheetReg').classList.add('open');
    }

    function lancar() {
      if (enviando) return;
      var data = $(pre + 'RData').value;
      if (!data) { toast('Informe a data.', 'err'); return; }
      if (data > hojeISO()) { toast('A data não pode ser no futuro.', 'err'); return; }
      if (data < minISO()) { toast('Data muito antiga (até ' + DIAS_ATRAS + ' dias atrás).', 'err'); return; }
      if (!regMont) { toast('Escolha o ' + QUEM.toLowerCase() + '.', 'err'); return; }
      var desc = descValida();
      if (!desc) { toast(regTipo === 'hora' ? 'Escolha o que lançar.' : 'Escolha a ' + ITEM + ' da lista.', 'err'); return; }
      if (processosDe(desc).length && !regProc) { toast('Escolha o processo.', 'err'); return; }
      var qtd = null, ini = null, fim = null;
      if (porHora(desc)) {
        ini = $(pre + 'RIni').value;
        fim = $(pre + 'RFim').value;
        if (!horaOk(ini)) { toast('Informe a hora de início.', 'err'); return; }
        if (!horaOk(fim)) { toast('Informe a hora de fim.', 'err'); return; }
        if (fim <= ini) { toast('A hora de fim precisa ser depois do início.', 'err'); return; }
      } else {
        qtd = Number($(pre + 'RQtd').value);
        if (!(qtd >= 1 && qtd <= 9999 && Math.floor(qtd) === qtd)) { toast('Informe a quantidade (número inteiro).', 'err'); return; }
      }

      travar(true);
      Nuvem.pba.lancar({
        id: regId, setor: cfg.setor, data: data, montador: regMont,
        descricao: desc, processo: regProc, qtd: qtd, ini: ini, fim: fim, usuario: usuarioAtual()
      }).then(function () {
        travar(false);
        fechar();
        toast('Lançado. Vai para a planilha em instantes.', 'ok');
        carregar();
      }).catch(function (e) {
        travar(false);
        toast((e && e.message) || 'Não foi possível lançar.', 'err');
      });
    }

    function excluir(aid) {
      var a = achar(aid);
      if (!a || enviando) return;
      if (!window.confirm('Excluir o lançamento de ' + a.descricao + ' (' + a.montador + ')?')) return;
      enviando = true;
      Nuvem.pba.excluir(aid).then(function () {
        enviando = false;
        toast('Lançamento excluído.', 'ok');
        carregar();
      }).catch(function (e) {
        enviando = false;
        toast((e && e.message) || 'Não foi possível excluir.', 'err');
        carregar();
      });
    }

    function reenviar(aid) {
      if (enviando) return;
      Nuvem.pba.reenviar(aid).then(function () {
        toast('Reenvio pedido. O script tenta no próximo ciclo.', 'ok');
        carregar();
      }).catch(function (e) {
        toast((e && e.message) || 'Não foi possível reenviar.', 'err');
      });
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
        var x = ev.target.closest('[data-pb-excluir]');
        if (x) { excluir(x.getAttribute('data-pb-excluir')); return; }
        var r = ev.target.closest('[data-pb-reenviar]');
        if (r) reenviar(r.getAttribute('data-pb-reenviar'));
      });

      var sr = $(pre + 'SheetReg');
      sr.addEventListener('click', function (ev) {
        if (ev.target === sr || ev.target.closest('.janela-x')) { fechar(); return; }
        var m = ev.target.closest('[data-pb-mont]');
        if (m) { regMont = m.getAttribute('data-pb-mont'); pintarOpcoes(); return; }
        var t = ev.target.closest('[data-pb-tipo]');
        if (t) {
          var novo = t.getAttribute('data-pb-tipo');
          if (novo !== regTipo) { regTipo = novo; regHDesc = ''; regProc = ''; }
          pintarOpcoes(); return;
        }
        var h = ev.target.closest('[data-pb-hdesc]');
        if (h) { regHDesc = h.getAttribute('data-pb-hdesc'); regProc = ''; pintarOpcoes(); return; }
        var p = ev.target.closest('[data-pb-proc]');
        if (p) { regProc = p.getAttribute('data-pb-proc'); pintarOpcoes(); }
      });
      sr.addEventListener('change', function (ev) {
        if (ev.target.matches('[data-pb-procsel]')) regProc = ev.target.value;
      });
      $(pre + 'RDesc').addEventListener('input', pintarOpcoes);
      $(pre + 'RCancela').addEventListener('click', fechar);
      $(pre + 'RSalvar').addEventListener('click', lancar);

      document.addEventListener('visibilitychange', function () {
        if (!document.hidden) tick();
      });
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

  return { criar: criar };
})();
