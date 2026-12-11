/* =========================================================
   APONTAMENTOS > CORTE CHAPA (js/apontamentos-laser.js)

   Lancamentos do laser (Glory e Hans). Varios operadores usam ao
   mesmo tempo: o apontamento fica ABERTO na tela (todos os aparelhos
   veem a mesma lista) ate alguem tocar nele e finalizar. So ao
   finalizar ele entra na fila e o Apps Script grava a linha completa
   na planilha (colunas A, B, D, H, I, K e L).

   Ver supabase/patch_apontamentos_laser.sql e
   apps-script/apontamentos-laser-sync.gs.

   Regras (o banco tambem confere):
   - uma maquina so faz uma coisa por vez; ao abrir outro com algo
     aberto, o app pergunta e finaliza o anterior na hora do novo;
   - o fim precisa ser depois do inicio;
   - horas em HHMM (ex.: 1530), como na planilha.
   ========================================================= */
window.ApontamentosLaser = (function () {
  'use strict';

  var MAQUINAS = [
    { cod: 1, nome: 'Laser Glory' },
    { cod: 2, nome: 'Laser Hans' }
  ];

  /* codigos da aba PARADAS da planilha (coluna D dos lancamentos) */
  var GRUPOS = [
    { nome: 'T.P.P', itens: [
      ['P1', 'MANUTENÇÃO MECÂNICA'],
      ['P2', 'MANUTENÇÃO ELÉTRICA'],
      ['P3', 'FALTA DE ENERGIA ELÉTRICA'],
      ['P4', 'FALTA DE AR COMPRIMIDO'],
      ['P5', 'FALTA / MUDANÇA DE PROGRAMAÇÃO'],
      ['P6', 'FALTA DE MATÉRIA-PRIMA'],
      ['P7', 'FALTA DE MATERIAL JÁ TRABALHADO'],
      ['P8', 'PREPARAÇÃO / REGULAGEM INÍCIO OPERAÇÃO'],
      ['P9', 'AJUSTE NO DECORRER DA OPERAÇÃO / PROJETO'],
      ['P10', 'ALIMENTAÇÃO DO POSTO DE TRABALHO'],
      ['P11', 'MOVIMENTAÇÃO INTERNA DE MATERIAL'],
      ['P12', 'EM TREINAMENTO NO SISTEMA'],
      ['P13', 'BANHEIRO / ÁGUA'],
      ['P14', 'LIMPEZA / ARRUMAÇÃO'],
      ['P15', 'TESTANDO PRODUTO'],
      ['P16', 'DANDO / RECEBENDO SUPORTE COLEGA / CHEFIA'],
      ['P17', 'ANALISANDO PEÇA MANUTENÇÃO'],
      ['P18', 'TIRANDO CAVACO MÁQUINA'],
      ['P19', 'REUNIÃO'],
      ['P20', 'CORTANDO SOBRA'],
      ['P21', 'TROCA / MANUTENÇÃO DE BICO / TOCHA / LENTE / ARAME / GÁS / PEDRA'],
      ['P22', 'PROBLEMA NA FONTE'],
      ['P23', 'LUBRIFICAÇÃO / ÓLEO SOLÚVEL (ÁGUA)'],
      ['P24', 'AGUARDANDO LÍDER / T.I'],
      ['P25', 'TROCA DE SERRA'],
      ['P26', 'RH / ACIDENTE / REMÉDIO'],
      ['P27', 'VERIFICAÇÃO DA QUALIDADE'],
      ['P28', 'PARADA ANTECIPADA FINAL PERÍODO (PROCESSO INCOMPLETO)'],
      ['P29', 'AFIAÇÃO DE FERRAMENTA'],
      ['P30', 'LEVANTAMENTO DE ESTOQUE / INVENTÁRIO'],
      ['P31', 'AGUARDANDO SOLDA'],
      ['P32', 'AGUARDANDO JOÃO - PRÉ MONTAGEM'],
      ['P33', 'PROBLEMA NA REDE (INTERNET)'],
      ['P34', 'LIBERANDO MÁQUINA'],
      ['P35', 'FALTA DE MATERIAL (SETOR ANTERIOR)']
    ] },
    { nome: 'T.P.T', itens: [
      ['T1', 'PROBLEMA COM FERRAMENTA'],
      ['T2', 'PROBLEMA COM MAQUINÁRIO'],
      ['T3', 'MATÉRIA-PRIMA IRREGULAR'],
      ['T4', 'FUNCIONÁRIO EM TREINAMENTO'],
      ['T5', 'QUEBRA-GALHO'],
      ['T6', 'RITMO DESCOMPASSADO COM A E/R'],
      ['T7', 'FALTA DE E/R'],
      ['T8', 'EQUIPE INCOMPLETA'],
      ['T9', 'MATERIAL JÁ TRABALHADO IRREGULAR'],
      ['T10', 'RETRABALHO'],
      ['T11', 'PROTÓTIPO / DESENVOLVIMENTO'],
      ['T12', 'REFUGO'],
      ['T13', 'RETRABALHO DE TERCEIROS'],
      ['T14', 'MANUTENÇÃO'],
      ['T15', 'REFORMA'],
      ['T16', 'ASSISTÊNCIA TÉCNICA']
    ] },
    { nome: 'Outros', itens: [
      ['EMP', 'EMPRÉSTIMO'],
      ['FALTA', 'FALTA'],
      ['HORA', 'HORA EXTRA']
    ] }
  ];

  var NOME_PARADA = {};
  GRUPOS.forEach(function (g) {
    g.itens.forEach(function (p) { NOME_PARADA[p[0]] = p[1]; });
  });

  var INTERVALO_MS = 15000;      /* atualizacao automatica da lista */
  var VELHO_MIN = 720;           /* aberto ha mais de 12 h = destaque */

  /* ---------- horas (HHMM) ---------- */
  function pad2(n) { return (n < 10 ? '0' : '') + n; }
  function agora() { var d = new Date(); return d.getHours() * 100 + d.getMinutes(); }
  function hhmm(h) { return pad2(Math.floor(h / 100)) + ':' + pad2(h % 100); }
  function minutos(h) { return Math.floor(h / 100) * 60 + (h % 100); }
  function daInput(v) {
    var m = /^(\d{1,2}):(\d{2})/.exec(String(v || '').trim());
    if (!m) return null;
    var h = Number(m[1]), mi = Number(m[2]);
    if (h > 23 || mi > 59) return null;
    return h * 100 + mi;
  }
  function hojeISO() {
    var d = new Date();
    return d.getFullYear() + '-' + pad2(d.getMonth() + 1) + '-' + pad2(d.getDate());
  }
  function dataBR(iso) {
    var p = String(iso || '').split('-');
    return p.length === 3 ? p[2] + '/' + p[1] : '';
  }
  function duracao(min) {
    if (min < 60) return min + ' min';
    return Math.floor(min / 60) + 'h' + pad2(min % 60);
  }
  function nomeMaquina(cod) {
    for (var i = 0; i < MAQUINAS.length; i++) if (MAQUINAS[i].cod === Number(cod)) return MAQUINAS[i].nome;
    return 'Máquina ' + cod;
  }

  /* id gerado no aparelho: reenviar o mesmo registro nao duplica */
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

  /* texto simples (sem HTML) do que o apontamento e */
  function descricao(a) {
    if (a.tipo === 'parada') return 'Parada ' + a.cod + (NOME_PARADA[a.cod] ? ' - ' + NOME_PARADA[a.cod] : '');
    return 'Chapa ' + a.chapa + ' (qtd ' + Number(a.qtd) + ')';
  }

  function criar(corpo, cfg) {
    var P = window.PCP;
    var $ = P.$, esc = P.esc, toast = P.toast;
    var pre = 'lz' + cfg.id;
    var montado = false;
    var lista = [];
    var ultimaOk = null;
    var erroLista = '';
    var carregando = false;
    var timer = null;
    var enviando = false;

    var regId = null;      /* id do apontamento sendo registrado */
    var regMaq = 0;
    var regTipo = 'producao';
    var fimId = null;      /* apontamento aberto sendo finalizado */

    function achar(aid) {
      for (var i = 0; i < lista.length; i++) if (lista[i].id === aid) return lista[i];
      return null;
    }

    /* ---------- HTML ---------- */
    function opcoesParadas() {
      var h = '<option value="">Escolha o código da parada</option>';
      GRUPOS.forEach(function (g) {
        h += '<optgroup label="' + esc(g.nome) + '">' + g.itens.map(function (p) {
          return '<option value="' + p[0] + '">' + esc(p[0] + ' - ' + p[1]) + '</option>';
        }).join('') + '</optgroup>';
      });
      return h;
    }

    function htmlCorpo() {
      return [
        '<button id="' + pre + 'Reg" class="btn primary big block" type="button">+ Registrar apontamento</button>',
        '<div id="' + pre + 'Status" class="muted small kits-status"></div>',
        '<div class="section-title">Em aberto</div>',
        '<div id="' + pre + 'Abertos"></div>',
        '<div class="section-title">Histórico (últimos 3 dias)</div>',
        '<div id="' + pre + 'Hist"></div>'
      ].join('\n');
    }

    function htmlSheets() {
      var maqs = MAQUINAS.map(function (m) {
        return '<button type="button" data-lz-maq="' + m.cod + '">' + esc(m.nome) + '</button>';
      }).join('');
      return [
        '<div id="' + pre + 'SheetReg" class="sheet-wrap janela-pc" data-modulo="' + cfg.id + '">',
        '  <div class="sheet lz-sheet">',
        '    <div class="sheet-handle"></div>',
        '    <button class="janela-x" type="button" aria-label="Fechar">&times;</button>',
        '    <h3>Registrar apontamento</h3>',
        '    <label class="lbl">Máquina</label>',
        '    <div id="' + pre + 'RMaq" class="lz-opts">' + maqs + '</div>',
        '    <p id="' + pre + 'RMaqInfo" class="muted small lz-info"></p>',
        '    <label class="lbl">Tipo</label>',
        '    <div id="' + pre + 'RTipo" class="lz-opts">',
        '      <button type="button" data-lz-tipo="producao" class="on">Produção</button>',
        '      <button type="button" data-lz-tipo="parada">Parada</button>',
        '    </div>',
        '    <div id="' + pre + 'RProd">',
        '      <label class="lbl">Código da chapa</label>',
        '      <input id="' + pre + 'RChapa" type="text" autocomplete="off" autocapitalize="characters" list="' + pre + 'RChapas" placeholder="Digite o código">',
        '      <datalist id="' + pre + 'RChapas"></datalist>',
        '      <label class="lbl">Quantidade</label>',
        '      <input id="' + pre + 'RQtd" type="number" inputmode="numeric" min="1" step="1" placeholder="Quantidade de chapas">',
        '    </div>',
        '    <div id="' + pre + 'RPar" hidden>',
        '      <label class="lbl">Código da parada</label>',
        '      <select id="' + pre + 'RCod" class="lz-select">' + opcoesParadas() + '</select>',
        '    </div>',
        '    <label class="lbl">Hora de início</label>',
        '    <input id="' + pre + 'RIni" type="time" step="60">',
        '    <p class="muted small lz-info">Já vem com a hora de agora. Pode corrigir se começou antes.</p>',
        '    <div class="sheet-actions">',
        '      <button id="' + pre + 'RCancela" class="btn ghost" type="button">Cancelar</button>',
        '      <button id="' + pre + 'RSalvar" class="btn primary" type="button">Registrar</button>',
        '    </div>',
        '  </div>',
        '</div>',

        '<div id="' + pre + 'SheetFim" class="sheet-wrap janela-pc" data-modulo="' + cfg.id + '">',
        '  <div class="sheet lz-sheet">',
        '    <div class="sheet-handle"></div>',
        '    <button class="janela-x" type="button" aria-label="Fechar">&times;</button>',
        '    <h3>Finalizar apontamento</h3>',
        '    <div id="' + pre + 'FResumo" class="mov-item"></div>',
        '    <label class="lbl">Hora de fim</label>',
        '    <input id="' + pre + 'FFim" type="time" step="60">',
        '    <p class="muted small lz-info">Já vem com a hora de agora. Pode corrigir se terminou antes.</p>',
        '    <div id="' + pre + 'FQtdBox">',
        '      <label class="lbl">Quantidade cortada</label>',
        '      <input id="' + pre + 'FQtd" type="number" inputmode="numeric" min="1" step="1">',
        '      <p class="muted small lz-info">Confira: este é o valor que vai para a planilha.</p>',
        '    </div>',
        '    <p id="' + pre + 'FAviso" class="lz-aviso" hidden></p>',
        '    <button id="' + pre + 'FDescartar" class="btn danger block" type="button">Descartar (lançado por engano)</button>',
        '    <div class="sheet-actions">',
        '      <button id="' + pre + 'FCancela" class="btn ghost" type="button">Cancelar</button>',
        '      <button id="' + pre + 'FSalvar" class="btn primary" type="button">Finalizar</button>',
        '    </div>',
        '  </div>',
        '</div>'
      ].join('\n');
    }

    /* ---------- pintura da tela ---------- */
    function pintarStatus() {
      var el = $(pre + 'Status');
      if (!el) return;
      var hora = ultimaOk ? pad2(ultimaOk.getHours()) + ':' + pad2(ultimaOk.getMinutes()) : '';
      if (erroLista) {
        el.className = 'muted small kits-status kits-status-erro';
        el.textContent = erroLista + (hora ? ' Mostrando a última lista, de ' + hora + '.' : '');
      } else {
        el.className = 'muted small kits-status';
        el.textContent = hora ? 'Atualizado às ' + hora + '. A lista se atualiza sozinha.' : 'Carregando...';
      }
    }

    function htmlAberto(a) {
      var hoje = hojeISO();
      var mesmoDia = a.data === hoje;
      var dec = mesmoDia ? Math.max(0, minutos(agora()) - minutos(a.ini)) : null;
      var velho = !mesmoDia || dec >= VELHO_MIN;
      var tempo = mesmoDia ? 'há ' + duracao(dec) : 'de ' + dataBR(a.data);
      var titulo = a.tipo === 'parada'
        ? esc(a.cod) + ' ' + esc(NOME_PARADA[a.cod] || '')
        : 'Chapa ' + esc(a.chapa) + ' <span class="lz-qtd">qtd ' + esc(String(Number(a.qtd))) + '</span>';
      return '<button type="button" class="lz-item ' + a.tipo + (velho ? ' velho' : '') + '" data-lz-fim="' + esc(a.id) + '">' +
        '<b>' + titulo + '</b>' +
        '<span class="lz-meta">' + (a.tipo === 'parada' ? 'Parada' : 'Produção') + ' · início ' + hhmm(a.ini) +
        ' (' + tempo + ')' + (a.usuario_abriu ? ' · ' + esc(a.usuario_abriu) : '') + '</span>' +
        (velho ? '<span class="lz-meta lz-velho">Aberto há muito tempo: confira e finalize.</span>' : '') +
        '<span class="lz-toque">Toque para finalizar</span>' +
        '</button>';
    }

    function pintarAbertos() {
      var box = $(pre + 'Abertos');
      if (!box) return;
      box.innerHTML = MAQUINAS.map(function (m) {
        var abertos = lista.filter(function (a) { return a.status === 'aberto' && Number(a.maquina) === m.cod; });
        var conteudo = abertos.length
          ? abertos.map(htmlAberto).join('')
          : '<div class="lz-livre">Livre: nenhum apontamento aberto.</div>';
        return '<div class="card"><div class="lz-maq-nome">' + esc(m.nome) + '</div>' + conteudo + '</div>';
      }).join('');
    }

    function htmlHist(a) {
      var dur = duracao(Math.max(0, minutos(a.fim) - minutos(a.ini)));
      var badge, extra = '';
      if (a.sync === 'feito') {
        badge = '<span class="badge lz-ok">Na planilha</span>';
      } else if (a.sync === 'erro') {
        badge = '<span class="badge lz-erro">Erro</span>';
        extra = '<span class="lz-meta lz-velho">' + esc(a.erro || 'Falha ao gravar na planilha.') + '</span>' +
          '<button type="button" class="pill lz-reenviar" data-lz-reenviar="' + esc(a.id) + '">Reenviar</button>';
      } else {
        badge = '<span class="badge lz-pend">Enviando</span>';
      }
      return '<div class="lz-hi">' +
        '<div class="lz-hi-l"><b>' + esc(nomeMaquina(a.maquina)) + '</b> · ' + hhmm(a.ini) + ' às ' + hhmm(a.fim) + ' (' + dur + ')' +
        '<span class="lz-meta">' + esc(descricao(a)) + ' · ' + dataBR(a.data) +
        (a.usuario_finalizou ? ' · ' + esc(a.usuario_finalizou) : '') + '</span>' + extra + '</div>' +
        badge + '</div>';
    }

    function pintarHist() {
      var box = $(pre + 'Hist');
      if (!box) return;
      var fin = lista.filter(function (a) { return a.status === 'finalizado'; });
      fin.sort(function (x, y) { return String(y.finalizado_em).localeCompare(String(x.finalizado_em)); });
      box.innerHTML = fin.length
        ? '<div class="card">' + fin.slice(0, 150).map(htmlHist).join('') + '</div>'
        : '<div class="muted small">Nenhum apontamento finalizado nos últimos 3 dias.</div>';
    }

    function pintar() {
      pintarStatus();
      pintarAbertos();
      pintarHist();
    }

    /* ---------- leitura ---------- */
    function carregar() {
      if (carregando) return Promise.resolve();
      if (!Nuvem.ativa()) {
        erroLista = 'Nuvem não configurada: o apontamento depende da nuvem.';
        pintar();
        return Promise.resolve();
      }
      carregando = true;
      return Nuvem.laser.listar()
        .then(function (l) { lista = l; ultimaOk = new Date(); erroLista = ''; })
        .catch(function (e) { erroLista = (e && e.message) || 'Sem conexão.'; })
        .then(function () { carregando = false; pintar(); });
    }

    function tick() {
      if (document.hidden || enviando) return;
      var h = new Date().getHours();   /* horario de funcionamento: auto-refresh so das 4h as 20h */
      if (h < 4 || h >= 20) return;
      var v = $('view-' + cfg.view);
      if (!v || !v.classList.contains('active')) return;
      carregar();
    }

    /* ---------- registrar ---------- */
    function fechar(sufixo) {
      var s = $(pre + sufixo);
      if (s) s.classList.remove('open');
    }

    function travar(sim, botao) {
      enviando = sim;
      var b = $(pre + botao);
      if (b) b.disabled = sim;
    }

    function pintarOpcoesReg() {
      var bm = $(pre + 'RMaq').querySelectorAll('[data-lz-maq]');
      Array.prototype.forEach.call(bm, function (b) {
        b.classList.toggle('on', Number(b.getAttribute('data-lz-maq')) === regMaq);
      });
      var bt = $(pre + 'RTipo').querySelectorAll('[data-lz-tipo]');
      Array.prototype.forEach.call(bt, function (b) {
        b.classList.toggle('on', b.getAttribute('data-lz-tipo') === regTipo);
      });
      $(pre + 'RProd').hidden = regTipo !== 'producao';
      $(pre + 'RPar').hidden = regTipo !== 'parada';

      var info = '';
      if (regMaq) {
        var ab = lista.filter(function (a) { return a.status === 'aberto' && Number(a.maquina) === regMaq; })[0];
        if (ab) info = 'Esta máquina tem aberto: ' + descricao(ab) + ' (desde ' + hhmm(ab.ini) +
          '). Ao registrar, o app pergunta se finaliza esse agora.';
      }
      $(pre + 'RMaqInfo').textContent = info;
    }

    function abrirRegistrar() {
      if (!Nuvem.ativa()) { toast('Nuvem não configurada.', 'err'); return; }
      regId = novoId();
      regMaq = 0;
      regTipo = 'producao';
      $(pre + 'RChapa').value = '';
      $(pre + 'RQtd').value = '';
      $(pre + 'RCod').value = '';
      $(pre + 'RIni').value = hhmm(agora());

      /* sugestoes: ultimas chapas lancadas */
      var vistos = {}, opts = '';
      lista.forEach(function (a) {
        if (a.tipo === 'producao' && a.chapa && !vistos[a.chapa] && Object.keys(vistos).length < 30) {
          vistos[a.chapa] = true;
          opts += '<option value="' + esc(a.chapa) + '"></option>';
        }
      });
      $(pre + 'RChapas').innerHTML = opts;

      pintarOpcoesReg();
      $(pre + 'SheetReg').classList.add('open');
    }

    function enviarAbrir(d, encerrar) {
      d.encerrar = !!encerrar;
      travar(true, 'RSalvar');
      return Nuvem.laser.abrir(d).then(function (r) {
        travar(false, 'RSalvar');
        if (r && r.conflito) {
          var a = r.aberto || {};
          var msg = nomeMaquina(d.maquina) + ' já tem aberto: ' + descricao(a) + ' (desde ' + hhmm(a.ini) + ').\n\n' +
            'Finalizar esse agora às ' + hhmm(d.ini) + ' e abrir o novo?';
          if (confirm(msg)) return enviarAbrir(d, true);
          return null;
        }
        fechar('SheetReg');
        toast(r && r.encerrados ? 'Registrado. O anterior foi finalizado.' : 'Apontamento registrado.', 'ok');
        return carregar();
      }).catch(function (e) {
        travar(false, 'RSalvar');
        toast((e && e.message) || 'Não foi possível registrar.', 'err');
      });
    }

    function registrar() {
      if (enviando) return;
      if (!regMaq) { toast('Escolha a máquina.', 'err'); return; }
      var ini = daInput($(pre + 'RIni').value);
      if (ini == null) { toast('Informe a hora de início.', 'err'); return; }
      var d = { id: regId, maquina: regMaq, tipo: regTipo, ini: ini, usuario: usuarioAtual() };

      if (regTipo === 'parada') {
        var cod = $(pre + 'RCod').value;
        if (!cod) { toast('Escolha o código da parada.', 'err'); return; }
        d.cod = cod;
      } else {
        var chapa = $(pre + 'RChapa').value.trim().toUpperCase();
        var qtd = Number($(pre + 'RQtd').value);
        if (!chapa) { toast('Informe o código da chapa.', 'err'); return; }
        if (!(qtd > 0)) { toast('Informe a quantidade.', 'err'); return; }
        d.chapa = chapa;
        d.qtd = qtd;
      }
      enviarAbrir(d, false);
    }

    /* ---------- finalizar ---------- */
    function abrirFinalizar(aid) {
      var a = achar(aid);
      if (!a || a.status !== 'aberto') {
        toast('Esse apontamento já foi finalizado. Atualizando.', 'err');
        carregar();
        return;
      }
      fimId = aid;
      $(pre + 'FResumo').innerHTML =
        '<b>' + esc(nomeMaquina(a.maquina)) + '</b>' +
        '<span class="muted small">' + esc(descricao(a)) + '</span><br>' +
        '<span class="muted small">Início ' + hhmm(a.ini) + (a.data !== hojeISO() ? ' de ' + dataBR(a.data) : '') +
        (a.usuario_abriu ? ' · aberto por ' + esc(a.usuario_abriu) : '') + '</span>';
      $(pre + 'FFim').value = hhmm(agora());

      var prod = a.tipo === 'producao';
      $(pre + 'FQtdBox').hidden = !prod;
      $(pre + 'FQtd').value = prod ? String(Number(a.qtd)) : '';

      var av = $(pre + 'FAviso');
      if (a.data !== hojeISO()) {
        av.hidden = false;
        av.textContent = 'Este apontamento é de ' + dataBR(a.data) + '. Informe a hora real em que terminou.';
      } else {
        av.hidden = true;
        av.textContent = '';
      }
      $(pre + 'SheetFim').classList.add('open');
    }

    function finalizar() {
      if (enviando) return;
      var a = achar(fimId);
      if (!a) { fechar('SheetFim'); return; }
      var fim = daInput($(pre + 'FFim').value);
      if (fim == null) { toast('Informe a hora de fim.', 'err'); return; }
      if (minutos(fim) <= minutos(a.ini)) {
        toast('O fim precisa ser depois do início (' + hhmm(a.ini) + ').', 'err');
        return;
      }
      var d = { id: fimId, fim: fim, usuario: usuarioAtual() };
      if (a.tipo === 'producao') {
        var q = Number($(pre + 'FQtd').value);
        if (!(q > 0)) { toast('Informe a quantidade cortada.', 'err'); return; }
        d.qtd = q;
      }
      travar(true, 'FSalvar');
      Nuvem.laser.finalizar(d).then(function () {
        travar(false, 'FSalvar');
        fechar('SheetFim');
        toast('Apontamento finalizado. Vai para a planilha em instantes.', 'ok');
        return carregar();
      }).catch(function (e) {
        travar(false, 'FSalvar');
        toast((e && e.message) || 'Não foi possível finalizar.', 'err');
      });
    }

    function descartar() {
      if (enviando || !fimId) return;
      if (!confirm('Descartar este apontamento? Ele NÃO vai para a planilha.')) return;
      travar(true, 'FDescartar');
      Nuvem.laser.descartar(fimId).then(function () {
        travar(false, 'FDescartar');
        fechar('SheetFim');
        toast('Apontamento descartado.', 'ok');
        return carregar();
      }).catch(function (e) {
        travar(false, 'FDescartar');
        toast((e && e.message) || 'Não foi possível descartar.', 'err');
      });
    }

    function reenviar(aid) {
      Nuvem.laser.reenviar(aid).then(function () {
        toast('Reenvio pedido. O script tenta no próximo ciclo.', 'ok');
        return carregar();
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

      $(pre + 'Reg').addEventListener('click', abrirRegistrar);

      corpo.addEventListener('click', function (ev) {
        var f = ev.target.closest('[data-lz-fim]');
        if (f) { abrirFinalizar(f.getAttribute('data-lz-fim')); return; }
        var r = ev.target.closest('[data-lz-reenviar]');
        if (r) reenviar(r.getAttribute('data-lz-reenviar'));
      });

      var sr = $(pre + 'SheetReg'), sf = $(pre + 'SheetFim');
      sr.addEventListener('click', function (ev) {
        if (ev.target === sr || ev.target.closest('.janela-x')) { sr.classList.remove('open'); return; }
        var m = ev.target.closest('[data-lz-maq]');
        if (m) { regMaq = Number(m.getAttribute('data-lz-maq')); pintarOpcoesReg(); return; }
        var t = ev.target.closest('[data-lz-tipo]');
        if (t) { regTipo = t.getAttribute('data-lz-tipo'); pintarOpcoesReg(); }
      });
      sf.addEventListener('click', function (ev) {
        if (ev.target === sf || ev.target.closest('.janela-x')) sf.classList.remove('open');
      });

      $(pre + 'RCancela').addEventListener('click', function () { fechar('SheetReg'); });
      $(pre + 'RSalvar').addEventListener('click', registrar);
      $(pre + 'FCancela').addEventListener('click', function () { fechar('SheetFim'); });
      $(pre + 'FSalvar').addEventListener('click', finalizar);
      $(pre + 'FDescartar').addEventListener('click', descartar);

      document.addEventListener('visibilitychange', function () {
        if (!document.hidden) tick();
      });
    }

    return {
      /* a view do setor foi aberta: monta (1a vez), le e liga a atualizacao */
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
        fechar('SheetReg');
        fechar('SheetFim');
      }
    };
  }

  return { criar: criar };
})();
