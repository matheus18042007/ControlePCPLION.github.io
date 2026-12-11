/* =========================================================
   MODULO TVs (js/tvs.js)
   Controle remoto do app "Indicador LION" que roda nas TVs.
   Tudo via RPC no Supabase (Nuvem.tvs), contrato em
   Indicador LION/CONTRATO.md:
     tv_aprovar, tv_listar, tv_salvar, tv_recarregar,
     tv_revogar, tv_excluir.
   Só administradores: o módulo só aparece para quem tem "tvs"
   em "mods" no cofre (admin.html) e as ações exigem "Editar".
   ========================================================= */
window.ModuloTvs = (function () {
  'use strict';

  var TIPOS = [
    { k: 'fluxo_operadores', n: 'Produção por montador' },
    { k: 'fluxo_maquinas', n: 'Produção por máquina' },
    { k: 'relogio', n: 'Relógio' },
    { k: 'imagem', n: 'Imagem (aviso)' },
    { k: 'ind_linha', n: 'Máquinas por linha' },
    { k: 'ind_montador', n: 'Máquinas por montador (hoje)' },
    { k: 'ind_faltam', n: 'Faltam na semana' },
    { k: 'ind_media', n: 'Produtividade por setor' }
  ];
  function ehInd(k) { return typeof k === 'string' && k.indexOf('ind_') === 0; }
  var previas = {};           // id da imagem -> data URL (prévia no editor)
  var ONLINE_MS = 150000;     // online = visto nos últimos 150 s (TV consulta a cada 60 s; tolera 1 ciclo perdido)
  var CICLO_MS = 15000;       // atualiza a lista a cada 15 s com o módulo aberto

  function nomeTipo(k) {
    for (var i = 0; i < TIPOS.length; i++) if (TIPOS[i].k === k) return TIPOS[i].n;
    return k;
  }
  function setores() { return (window.ModuloFluxo && ModuloFluxo.SETORES) || []; }
  function nomeSetor(k) {
    var s = setores().filter(function (x) { return x.k === k; })[0];
    return s ? s.n : (k || 'Todos');
  }
  /* ponytail: usa o relógio do aparelho; se estiver muito errado o "online" erra junto */
  function vistoHa(iso) {
    if (!iso) return 'nunca conectou';
    var s = Math.max(0, (Date.now() - new Date(iso).getTime()) / 1000);
    if (s < 60) return 'visto agora';
    if (s < 3600) return 'visto há ' + Math.floor(s / 60) + ' min';
    if (s < 172800) return 'visto há ' + Math.floor(s / 3600) + ' h';
    return 'visto em ' + window.PCP.fmtDataHora(iso);
  }

  function criarInstancia(cfg) {
    var P = window.PCP;
    var $ = P.$, qsa = P.qsa, esc = P.esc, toast = P.toast;
    var id = cfg.id;                      // 'tvs'
    var montado = false;
    var estado = { lista: [], erro: '', carregando: false, timer: null, editando: null, telas: [], prod: [] };

    function nv() {
      if (!(window.Nuvem && Nuvem.ativa())) throw new Error('Nuvem nao configurada');
      return Nuvem.tvs;
    }
    function podeEditar() {
      var A = window.Auth;
      if (!A || !A.podeEditar) return true;
      return !!A.podeEditar(id);
    }
    function porId(tvId) {
      return estado.lista.filter(function (t) { return t.id === tvId; })[0];
    }

    /* =================== montagem =================== */
    function montarUI() {
      if (montado) return;
      montado = true;

      var wrap = document.createElement('div');
      wrap.innerHTML = [
        '<section id="view-' + id + '-lista" class="view" data-modulo="' + id + '">',
        '  <div id="' + id + 'Aprovar" class="card">',
        '    <h3>Aprovar TV</h3>',
        '    <p class="muted small">Abra o Indicador LION na TV e digite aqui o código de 6 dígitos que aparece na tela.</p>',
        '    <label class="lbl">Código da TV</label>',
        '    <input id="' + id + 'Codigo" type="text" inputmode="numeric" maxlength="6" autocomplete="off" placeholder="000000">',
        '    <label class="lbl">Nome</label>',
        '    <input id="' + id + 'Nome" type="text" maxlength="60" autocomplete="off" placeholder="ex.: TV Produção">',
        '    <button id="' + id + 'AprovarOk" class="btn primary block" type="button">Aprovar TV</button>',
        '  </div>',
        '  <div id="' + id + 'Espera" class="card">',
        '    <h3>Tela de espera</h3>',
        '    <p class="muted small">Imagem das TVs em espera, com a data e a hora embaixo. A mesma imagem vale para todas. Use "Colocar em espera" em cada TV.</p>',
        '    <div id="' + id + 'EspPrev" class="tv-esp-prev muted small">Carregando...</div>',
        '    <input id="' + id + 'EspArq" type="file" accept="image/*" class="hidden">',
        '    <div class="tv-acoes">',
        '      <button id="' + id + 'EspTrocar" class="btn primary" type="button">Trocar imagem</button>',
        '      <button id="' + id + 'EspRemover" class="btn ghost" type="button">Remover imagem</button>',
        '    </div>',
        '  </div>',
        '  <div id="' + id + 'Efic" class="card">',
        '    <h3>Eficiência mensal da fábrica</h3>',
        '    <p class="muted small">Aparece no topo fixo de todas as telas de todas as TVs. Por enquanto é digitada à mão; deixe vazio para mostrar "-".</p>',
        '    <div class="row">',
        '      <div class="col"><label class="lbl">Eficiência mensal (%)</label>',
        '        <input id="' + id + 'EficVal" type="number" min="0" max="100" step="0.1" placeholder="ex.: 82,5"></div>',
        '      <div class="col"><label class="lbl">&nbsp;</label>',
        '        <button id="' + id + 'EficSalvar" class="btn primary block" type="button">Salvar</button></div>',
        '    </div>',
        '  </div>',
        '  <div class="kits-topo">',
        '    <h3 class="section-title">TVs</h3>',
        '    <button id="' + id + 'Atualizar" class="pill" type="button">&#8635; Atualizar</button>',
        '  </div>',
        '  <div id="' + id + 'Status" class="muted small kits-status"></div>',
        '  <div id="' + id + 'Lista"></div>',
        '</section>'
      ].join('\n');
      var main = $('main');
      while (wrap.firstChild) main.appendChild(wrap.firstChild);

      /* janela de edição (nome + telas) */
      var sheets = document.createElement('div');
      sheets.innerHTML = [
        '<div id="' + id + 'Sheet" class="sheet-wrap janela-pc" data-modulo="' + id + '">',
        '  <div class="sheet">',
        '    <div class="sheet-handle"></div>',
        '    <button class="janela-x" data-' + id + '-fechar="1" type="button" aria-label="Fechar">&times;</button>',
        '    <h3>Editar TV</h3>',
        '    <label class="lbl">Nome</label>',
        '    <input id="' + id + 'EdNome" type="text" maxlength="60" autocomplete="off">',
        '    <label class="lbl">Telas (na ordem em que giram)</label>',
        '    <label class="lbl">Setor do indicador "Entregues" (topo fixo desta TV)</label>',
        '    <select id="' + id + 'EdSetorTopo" class="kits-select"></select>',
        '    <label class="lbl">Telas (na ordem em que giram)</label>',
        '    <div id="' + id + 'EdTelas"></div>',
        '    <button id="' + id + 'EdAdd" class="btn ghost block" type="button">+ Adicionar tela</button>',
        '    <div class="sheet-actions">',
        '      <button class="btn ghost" data-' + id + '-fechar="1" type="button">Cancelar</button>',
        '      <button id="' + id + 'EdSalvar" class="btn primary" type="button">Salvar</button>',
        '    </div>',
        '  </div>',
        '</div>'
      ].join('\n');
      while (sheets.firstChild) document.body.appendChild(sheets.firstChild);

      ligarEventos();
    }

    function ligarEventos() {
      $(id + 'AprovarOk').addEventListener('click', aprovar);
      $(id + 'Codigo').addEventListener('keydown', function (ev) { if (ev.key === 'Enter') $(id + 'Nome').focus(); });
      $(id + 'Nome').addEventListener('keydown', function (ev) { if (ev.key === 'Enter') aprovar(); });
      $(id + 'Atualizar').addEventListener('click', carregar);

      /* tela de espera: trocar / remover a imagem */
      $(id + 'EspTrocar').addEventListener('click', function () {
        if (exigirEdicao()) $(id + 'EspArq').click();
      });
      $(id + 'EspArq').addEventListener('change', function (ev) {
        var arq = ev.target.files && ev.target.files[0];
        ev.target.value = '';
        if (arq) trocarImagem(arq);
      });
      $(id + 'EspRemover').addEventListener('click', function () {
        if (!exigirEdicao()) return;
        if (!confirm('Remover a imagem de espera?\n\nAs TVs em espera mostram só o logo LION, a data e a hora.')) return;
        salvarImagem(null, 'Imagem removida');
      });

      /* eficiência mensal global */
      $(id + 'EficSalvar').addEventListener('click', salvarEficiencia);
      $(id + 'EficVal').addEventListener('keydown', function (ev) { if (ev.key === 'Enter') salvarEficiencia(); });

      /* ações de cada TV (delegação: a lista é redesenhada a cada 15 s) */
      $(id + 'Lista').addEventListener('click', function (ev) {
        var b = ev.target.closest('[data-acao]');
        if (b) acao(b.getAttribute('data-acao'), b.getAttribute('data-id'));
      });

      /* editor de telas */
      $(id + 'EdAdd').addEventListener('click', function () {
        lerEditor();
        estado.telas.push({ tipo: 'fluxo_operadores', segundos: 20, setor: null, limite: 10 });
        pintarEditor();
      });
      $(id + 'EdTelas').addEventListener('click', function (ev) {
        var b = ev.target.closest('[data-mov]');
        if (!b) return;
        lerEditor();
        var i = +b.getAttribute('data-i'), m = b.getAttribute('data-mov'), t = estado.telas;
        if (m === 'rm') t.splice(i, 1);
        else {
          var j = m === 'up' ? i - 1 : i + 1;
          if (j < 0 || j >= t.length) return;
          var x = t[i]; t[i] = t[j]; t[j] = x;
        }
        pintarEditor();
      });
      /* tela de imagem: o botão abre o seletor de arquivo daquela tela */
      $(id + 'EdTelas').addEventListener('click', function (ev) {
        var b = ev.target.closest('[data-img]');
        if (!b) return;
        var arq = b.parentNode.querySelector('[data-c="arquivo"]');
        if (arq) arq.click();
      });
      /* relógio não usa setor nem limite; imagem só usa o arquivo */
      $(id + 'EdTelas').addEventListener('change', function (ev) {
        var c = ev.target.getAttribute('data-c');
        if (c === 'tipo') {
          lerEditor();
          pintarEditor();
        }
        else if (c === 'arquivo') {
          var el = ev.target.closest('.tv-tela'), f = ev.target.files && ev.target.files[0];
          ev.target.value = '';
          if (el && f) enviarImagemTela(+el.getAttribute('data-i'), f);
        }
      });
      $(id + 'EdSalvar').addEventListener('click', salvar);

      var w = $(id + 'Sheet');
      qsa('[data-' + id + '-fechar]').forEach(function (b) { b.addEventListener('click', fecharSheets); });
      w.addEventListener('click', function (ev) { if (ev.target === w) fecharSheets(); });
    }

    function fecharSheets() {
      var w = $(id + 'Sheet');
      if (w) w.classList.remove('open');
      estado.editando = null;
    }

    /* =================== lista =================== */
    function ativo() {
      var v = $('view-' + id + '-lista');
      return !!v && v.classList.contains('active') && !$('main').classList.contains('hidden');
    }

    /* roda a cada 15 s enquanto a tela está aberta; ao sair do módulo para sozinho */
    function ciclo() {
      clearTimeout(estado.timer);
      estado.timer = setTimeout(function () {
        if (!ativo()) return;
        if (document.visibilityState !== 'hidden') carregar();
        ciclo();
      }, CICLO_MS);
    }

    function carregar() {
      if (estado.carregando) return;
      var api;
      try { api = nv(); } catch (e) { estado.erro = e.message; render(); return; }
      estado.carregando = true;
      render();
      api.listar().then(function (l) {
        estado.lista = Array.isArray(l) ? l : [];
        estado.erro = '';
      }).catch(function (e) {
        console.warn('[tvs] falha ao listar', e);
        estado.erro = 'Falha ao carregar: ' + (e && e.message);
      }).then(function () {
        estado.carregando = false;
        render();
      });
    }

    function render() {
      if (!montado) return;
      var pode = podeEditar();
      $(id + 'Aprovar').classList.toggle('hidden', !pode);
      $(id + 'Espera').classList.toggle('hidden', !pode);
      $(id + 'Efic').classList.toggle('hidden', !pode);
      var st = $(id + 'Status');
      st.textContent = estado.erro || (estado.carregando ? 'Carregando...' :
        estado.lista.length + ' TV(s). Atualiza sozinho a cada 15 s.');
      st.classList.toggle('kits-status-erro', !!estado.erro);

      var agora = Date.now();
      $(id + 'Lista').innerHTML = estado.lista.length ? estado.lista.map(function (t) {
        var rev = t.status === 'revogada';
        var on = !rev && t.visto_em && agora - new Date(t.visto_em).getTime() < ONLINE_MS;
        var telas = Array.isArray(t.telas) ? t.telas : [];
        var b = function (ac, txt, cls) {
          return '<button class="btn ' + (cls || 'ghost') + '" type="button" data-acao="' + ac + '" data-id="' + esc(t.id) + '">' + txt + '</button>';
        };
        return '<div class="card">' +
          '<div class="tv-topo"><b>' + esc(t.nome) + '</b>' +
            (!rev && t.em_espera ? '<span class="badge parcial">Em espera</span>' : '') +
            (rev ? '<span class="badge s">Revogada</span>'
                 : (on ? '<span class="badge e">Online</span>' : '<span class="badge z">Offline</span>')) +
          '</div>' +
          '<div class="li-sub">' + esc(vistoHa(t.visto_em)) +
            ' &middot; app ' + esc(t.app_versao || '-') +
            ' &middot; ' + telas.length + ' tela(s): ' +
            esc(telas.map(function (x) {
              return nomeTipo(x.tipo) + (x.tipo.indexOf('fluxo_') === 0 ? ' (' + nomeSetor(x.setor) + ')' : '');
            }).join(', ') || '-') +
          '</div>' +
          (pode ? '<div class="tv-acoes">' +
            (rev ? '' : (t.em_espera ? b('espera', '&#9654; Sair da espera', 'primary') : b('espera', '&#10074;&#10074; Colocar em espera')) +
              b('editar', 'Editar') + b('recarregar', '&#8635; Recarregar TV') + b('revogar', 'Revogar acesso', 'danger')) +
            b('excluir', 'Excluir', 'danger') +
          '</div>' : '') +
        '</div>';
      }).join('') : (estado.carregando || estado.erro ? '' : '<p class="muted small">Nenhuma TV aprovada ainda.</p>');
    }

    /* =================== ações =================== */
    function exigirEdicao() {
      if (podeEditar()) return true;
      toast('Seu usuário não pode editar este módulo', 'err');
      return false;
    }

    function aprovar() {
      if (!exigirEdicao()) return;
      var codigo = $(id + 'Codigo').value.replace(/\D/g, '');
      var nome = $(id + 'Nome').value.trim();
      if (!/^\d{6}$/.test(codigo)) { toast('Código inválido: são 6 dígitos, como aparece na TV', 'err'); return; }
      if (!nome) { toast('Dê um nome para a TV (ex.: TV Produção)', 'err'); return; }
      var btn = $(id + 'AprovarOk');
      btn.disabled = true;
      Promise.resolve().then(function () { return nv().aprovar(codigo, nome); }).then(function () {
        toast('TV "' + nome + '" aprovada', 'ok');
        $(id + 'Codigo').value = '';
        $(id + 'Nome').value = '';
        carregar();
      }).catch(function (e) {
        console.warn('[tvs] falha ao aprovar', e);
        var m = String(e && e.message || '');
        toast(/expir|inv[aá]lid|n[aã]o encontr/i.test(m)
          ? 'Código inválido ou expirado. Confira na TV (o código vale 5 min e troca sozinho).'
          : 'Falha ao aprovar: ' + m, 'err');
      }).then(function () { btn.disabled = false; });
    }

    /* executa uma RPC de ação e recarrega a lista; resolve true se deu certo */
    function executar(promessa, ok) {
      return Promise.resolve().then(promessa).then(function () {
        toast(ok, 'ok');
        carregar();
        return true;
      }).catch(function (e) {
        console.warn('[tvs] falha na ação', e);
        toast('Falha: ' + (e && e.message), 'err');
        return false;
      });
    }

    function acao(ac, tvId) {
      var t = porId(tvId);
      if (!t || !exigirEdicao()) return;
      if (ac === 'editar') return abrirEditor(t);
      if (ac === 'espera') {
        var ligar = !t.em_espera;
        return executar(function () { return nv().definirEspera(t.id, ligar); },
          ligar ? 'TV em espera: aplica em até 15 s' : 'TV voltou às telas: aplica em até 15 s');
      }
      if (ac === 'recarregar') return executar(function () { return nv().recarregar(t.id); }, 'Pedido enviado: a TV recarrega em até 15 s');
      if (ac === 'revogar') {
        if (!confirm('Revogar o acesso de "' + t.nome + '"?\n\nA TV volta para a tela de código e precisa ser aprovada de novo.')) return;
        return executar(function () { return nv().revogar(t.id); }, 'Acesso revogado');
      }
      if (ac === 'excluir') {
        if (!confirm('Excluir "' + t.nome + '"?\n\nEsta ação não pode ser desfeita.')) return;
        return executar(function () { return nv().excluir(t.id); }, 'TV excluída');
      }
    }

    /* =================== eficiência mensal (global) =================== */
    function carregarEficiencia() {
      var api;
      try { api = nv(); } catch (e) { return; }
      api.obterEficiencia().then(function (v) {
        $(id + 'EficVal').value = typeof v === 'number' ? v : '';
      }).catch(function (e) { console.warn('[tvs] falha ao ler eficiência', e); });
    }

    function salvarEficiencia() {
      if (!exigirEdicao()) return;
      var txt = $(id + 'EficVal').value.trim().replace(',', '.');
      var v = txt === '' ? null : Number(txt);
      if (v !== null && !(v >= 0 && v <= 100)) { toast('Eficiência mensal deve ser de 0 a 100', 'err'); return; }
      var btn = $(id + 'EficSalvar');
      btn.disabled = true;
      Promise.resolve().then(function () { return nv().salvarEficiencia(v); }).then(function () {
        toast('Eficiência salva: as TVs atualizam em até 15 s', 'ok');
      }).catch(function (e) {
        console.warn('[tvs] falha ao salvar eficiência', e);
        toast('Falha ao salvar: ' + (e && e.message), 'err');
      }).then(function () { btn.disabled = false; });
    }

    /* =================== tela de espera =================== */
    var IMG_OK = /^data:image\/(jpeg|png);base64,/;

    function pintarEspera(texto) {
      var p = $(id + 'EspPrev');
      if (!p) return;
      p.innerHTML = '';
      if (texto) { p.textContent = texto; return; }
      if (!estado.espImg) { p.textContent = 'Sem imagem: a TV em espera mostra o logo LION, a data e a hora.'; return; }
      var img = document.createElement('img');
      img.alt = 'Imagem de espera';
      img.src = estado.espImg;
      p.appendChild(img);
    }

    function carregarEspera() {
      var api;
      try { api = nv(); } catch (e) { pintarEspera(e.message); return; }
      api.obterImagemEspera().then(function (r) {
        estado.espImg = r && typeof r.imagem === 'string' && IMG_OK.test(r.imagem) ? r.imagem : null;
        pintarEspera();
      }).catch(function (e) {
        console.warn('[tvs] falha ao ler imagem de espera', e);
        pintarEspera('Falha ao carregar a imagem: ' + (e && e.message));
      });
    }

    /* Reduz para caber em 1920x1080 e vira JPEG; diminui até ficar abaixo de ~650 KB (limite do banco: ~730 KB). */
    function reduzirImagem(arq) {
      return new Promise(function (ok, falha) {
        var leitor = new FileReader();
        leitor.onerror = function () { falha(new Error('Não foi possível ler o arquivo')); };
        leitor.onload = function () {
          var img = new Image();
          img.onerror = function () { falha(new Error('O arquivo não é uma imagem válida')); };
          img.onload = function () {
            var larg = 1920, alt = 1080, q = 0.85;
            for (var i = 0; i < 8; i++) {
              var s = Math.min(1, larg / img.width, alt / img.height);
              var c = document.createElement('canvas');
              c.width = Math.max(1, Math.round(img.width * s));
              c.height = Math.max(1, Math.round(img.height * s));
              var g = c.getContext('2d');
              g.fillStyle = '#0f1419';   // fundo da TV no lugar da transparência
              g.fillRect(0, 0, c.width, c.height);
              g.drawImage(img, 0, 0, c.width, c.height);
              var url = c.toDataURL('image/jpeg', q);
              if (url.length <= 900000) { ok(url); return; }
              larg = Math.round(larg * 0.8);
              alt = Math.round(alt * 0.8);
              q = Math.max(0.6, q - 0.1);
            }
            falha(new Error('Imagem grande demais, mesmo reduzida'));
          };
          img.src = leitor.result;
        };
        leitor.readAsDataURL(arq);
      });
    }

    function trocarImagem(arq) {
      if (!/^image\//.test(arq.type || '')) { toast('Escolha um arquivo de imagem (JPG ou PNG)', 'err'); return; }
      pintarEspera('Preparando imagem...');
      reduzirImagem(arq).then(function (url) {
        return salvarImagem(url, 'Imagem de espera trocada: as TVs atualizam em até 15 s');
      }).catch(function (e) {
        console.warn('[tvs] falha ao preparar imagem', e);
        toast('Falha: ' + (e && e.message), 'err');
        pintarEspera();
      });
    }

    function salvarImagem(url, ok) {
      var bts = [$(id + 'EspTrocar'), $(id + 'EspRemover')];
      bts.forEach(function (b) { b.disabled = true; });
      if (url) pintarEspera('Enviando...');
      return Promise.resolve().then(function () { return nv().salvarImagemEspera(url); }).then(function () {
        estado.espImg = url || null;
        toast(ok, 'ok');
      }).catch(function (e) {
        console.warn('[tvs] falha ao salvar imagem', e);
        toast('Falha ao salvar a imagem: ' + (e && e.message), 'err');
      }).then(function () {
        bts.forEach(function (b) { b.disabled = false; });
        pintarEspera();
      });
    }

    /* =================== editor de telas =================== */
    function abrirEditor(t) {
      estado.editando = t.id;
      estado.telas = [];
      (Array.isArray(t.telas) ? t.telas : []).forEach(function (x) {
        if (x.tipo === 'painel_eficiencia') {
          /* tela antiga (4 indicadores numa só): vira 4 telas separadas */
          ['ind_linha', 'ind_montador', 'ind_faltam', 'ind_media'].forEach(function (k) {
            estado.telas.push({ tipo: k, segundos: x.segundos_corpo || 15, setor: null, limite: 10, imagem: null });
          });
          return;
        }
        estado.telas.push({ tipo: x.tipo, segundos: x.segundos, setor: x.setor || null, limite: x.limite || 10, imagem: x.imagem || null });
      });
      $(id + 'EdSetorTopo').innerHTML = opcoes(setores(), t.setor_topo || 'montagem_final');
      $(id + 'EdNome').value = t.nome || '';
      pintarEditor();
      nv().produtividadeSetores().then(function (l) { estado.prod = l; if (estado.editando) { lerEditor(); pintarEditor(); } })
        .catch(function (e) { console.warn('[tvs] setores de produtividade', e); });
      $(id + 'Sheet').classList.add('open');
    }

    function opcoes(lista, atual) {
      return lista.map(function (o) {
        return '<option value="' + esc(o.k) + '"' + (o.k === atual ? ' selected' : '') + '>' + esc(o.n) + '</option>';
      }).join('');
    }

    function pintarEditor() {
      var n = estado.telas.length;
      $(id + 'EdTelas').innerHTML = n ? estado.telas.map(function (x, i) {
        var rel = x.tipo === 'relogio' || x.tipo === 'imagem' || ehInd(x.tipo);
        var img = x.tipo !== 'imagem' ? '' :
          '<div class="tv-esp-prev muted small" data-prev="' + esc(x.imagem || '') + '">' +
            (x.enviando ? 'Enviando...' : x.imagem ? (previas[x.imagem] ? '' : 'Carregando...') : 'Nenhuma imagem escolhida') + '</div>' +
          '<div class="row"><input type="file" data-c="arquivo" accept="image/*" hidden>' +
            '<button class="btn ghost" type="button" data-img="' + i + '"' + (x.enviando ? ' disabled' : '') + '>' +
              (x.imagem ? 'Trocar imagem' : 'Escolher imagem') + '</button></div>';
        return '<div class="card tv-tela" data-i="' + i + '">' +
          '<div class="tv-topo"><b>' + (i + 1) + '.</b>' +
            '<select class="kits-select" data-c="tipo" aria-label="Tipo">' + opcoes(TIPOS, x.tipo) + '</select>' +
            '<button class="pill" type="button" data-mov="up" data-i="' + i + '"' + (i === 0 ? ' disabled' : '') + ' aria-label="Subir">&uarr;</button>' +
            '<button class="pill" type="button" data-mov="down" data-i="' + i + '"' + (i === n - 1 ? ' disabled' : '') + ' aria-label="Descer">&darr;</button>' +
            '<button class="pill" type="button" data-mov="rm" data-i="' + i + '" aria-label="Remover">&times;</button>' +
          '</div>' +
          '<div class="row">' +
            '<div class="col"><label class="lbl">Tempo (s)</label>' +
              '<input type="number" data-c="segundos" min="5" max="600" step="1" value="' + esc(x.segundos) + '"></div>' +
            (x.tipo !== 'ind_media' ? '' :
            '<div class="col"><label class="lbl">Setor da planilha</label>' +
              '<select class="kits-select" data-c="setor">' +
                opcoes([{ k: '', n: estado.prod.length ? 'Escolha o setor' : 'Sem setores (rode a sincronização)' }]
                  .concat(estado.prod.map(function (p) { return { k: p.chave, n: p.nome }; })), x.setor || '') +
              '</select></div>') +
            (rel ? '' :
            '<div class="col"><label class="lbl">Setor</label>' +
              '<select class="kits-select" data-c="setor">' + opcoes([{ k: '', n: 'Todos' }].concat(setores()), x.setor || '') + '</select></div>' +
            '<div class="col"><label class="lbl">Top N</label>' +
              '<input type="number" data-c="limite" min="1" max="30" step="1" value="' + esc(x.limite) + '"></div>') +
          '</div>' + img +
        '</div>';
      }).join('') : '<p class="muted small">Nenhuma tela. Adicione pelo menos uma.</p>';
      pintarPrevias();
    }

    /* prévias das telas de imagem: usa o cache ou busca no banco uma vez */
    function pintarPrevias() {
      qsa('#' + id + 'EdTelas [data-prev]').forEach(function (el) {
        var k = el.getAttribute('data-prev');
        if (!k) return;
        if (previas[k]) {
          el.innerHTML = '';
          var im = document.createElement('img');
          im.src = previas[k];
          im.alt = 'Imagem da tela';
          el.appendChild(im);
          return;
        }
        if (previas[k] === null) return;     // já buscando
        previas[k] = null;
        nv().obterImagem(k).then(function (url) {
          if (typeof url === 'string' && url) { previas[k] = url; pintarPrevias(); }
          else { delete previas[k]; el.textContent = 'Imagem não encontrada: escolha outra'; }
        }).catch(function (e) {
          delete previas[k];
          el.textContent = 'Falha ao carregar a prévia';
          console.warn('[tvs] falha na prévia', e);
        });
      });
    }

    /* reduz, envia e guarda só o id na tela; a TV salva depois em "Salvar" */
    function enviarImagemTela(i, arq) {
      if (!exigirEdicao()) return;
      if (!/^image\//.test(arq.type || '')) { toast('Escolha um arquivo de imagem (JPG ou PNG)', 'err'); return; }
      lerEditor();
      var x = estado.telas[i];
      if (!x) return;
      x.enviando = true;
      pintarEditor();
      reduzirImagem(arq).then(function (url) {
        return nv().salvarImagem(url).then(function (novoId) {
          previas[novoId] = url;
          x.imagem = novoId;
        });
      }).catch(function (e) {
        console.warn('[tvs] falha ao enviar imagem', e);
        toast('Falha ao enviar a imagem: ' + (e && e.message), 'err');
      }).then(function () {
        x.enviando = false;
        if (estado.editando) { lerEditor(); pintarEditor(); }
      });
    }

    /* copia o que está nos campos para estado.telas (antes de reordenar/salvar) */
    function lerEditor() {
      qsa('#' + id + 'EdTelas .tv-tela').forEach(function (el) {
        var x = estado.telas[+el.getAttribute('data-i')];
        var c = function (k) { var e = el.querySelector('[data-c="' + k + '"]'); return e ? e.value : null; };
        x.tipo = c('tipo');
        x.segundos = c('segundos') === '' ? NaN : Number(c('segundos'));
        if (c('setor') !== null) x.setor = c('setor') || null;
        if (c('limite') !== null) x.limite = c('limite') === '' ? NaN : Number(c('limite'));
      });
    }

    function inteiroEntre(v, a, b) { return Number.isInteger(v) && v >= a && v <= b; }

    function salvar() {
      if (!exigirEdicao() || !estado.editando) return;
      lerEditor();
      var nome = $(id + 'EdNome').value.trim();
      if (!nome) { toast('Dê um nome para a TV', 'err'); return; }
      if (!estado.telas.length) { toast('Adicione pelo menos uma tela', 'err'); return; }
      var telas = [];
      for (var i = 0; i < estado.telas.length; i++) {
        var x = estado.telas[i];
        if (!inteiroEntre(x.segundos, 5, 600)) { toast('Tela ' + (i + 1) + ': tempo deve ser de 5 a 600 segundos', 'err'); return; }
        if (x.tipo === 'ind_media') {
          if (!x.setor) { toast('Tela ' + (i + 1) + ': escolha o setor da produtividade', 'err'); return; }
          telas.push({ tipo: x.tipo, segundos: x.segundos, setor: x.setor });
          continue;
        }
        if (x.tipo === 'relogio' || ehInd(x.tipo)) { telas.push({ tipo: x.tipo, segundos: x.segundos }); continue; }
        if (x.tipo === 'imagem') {
          if (x.enviando) { toast('Tela ' + (i + 1) + ': aguarde o envio da imagem', 'err'); return; }
          if (!x.imagem) { toast('Tela ' + (i + 1) + ': escolha uma imagem', 'err'); return; }
          telas.push({ tipo: x.tipo, segundos: x.segundos, imagem: x.imagem });
          continue;
        }
        if (!inteiroEntre(x.limite, 1, 30)) { toast('Tela ' + (i + 1) + ': top N deve ser de 1 a 30', 'err'); return; }
        telas.push({ tipo: x.tipo, segundos: x.segundos, setor: x.setor || null, limite: x.limite });
      }
      var tvId = estado.editando, btn = $(id + 'EdSalvar');
      btn.disabled = true;
      var setorTopo = $(id + 'EdSetorTopo').value;
      executar(function () {
        return nv().salvar(tvId, nome, telas).then(function () { return nv().definirSetorTopo(tvId, setorTopo); });
      }, 'TV salva: a TV aplica em até 15 s')
        .then(function (ok) {
          btn.disabled = false;
          if (ok) fecharSheets();
        });
    }

    var promessa = null;
    return {
      cfg: cfg,
      preparar: function () {
        if (!promessa) promessa = Promise.resolve().then(montarUI);
        return promessa;
      },
      aoMostrarView: function (nome) {
        if (!montado || nome !== id + '-lista') return;
        carregar();
        if (podeEditar()) { carregarEspera(); carregarEficiencia(); }
        ciclo();
      },
      fecharSheets: fecharSheets
    };
  }

  var instancias = {};
  return {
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
