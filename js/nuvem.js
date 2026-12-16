/* =========================================================
   Nuvem - Supabase (PostgREST via fetch, sem SDK)
   A URL e a chave anon vem SOMENTE do cofre cifrado
   (js/usuarios.js), aberto no login. Nada e guardado no
   aparelho e o operador nao configura nem desliga nada:
   todo mundo que entra usa o mesmo banco oficial.
   ========================================================= */
var Nuvem = (function () {
  'use strict';

  var cfg = { url: '', key: '' };
  var online = false;          // ultima chamada deu certo?

  /* Fonte unica: o cofre. (NUVEM_PADRAO em texto puro so
     sobrevive como legado, para instalacoes antigas.) */
  function padrao() {
    var p = null;
    if (typeof Auth !== 'undefined' && Auth.configNuvem) p = Auth.configNuvem();
    if (!p && typeof NUVEM_PADRAO !== 'undefined') p = NUVEM_PADRAO;
    if (!p) return null;
    var u = (p.url || '').trim().replace(/\/+$/, '');
    var k = (p.key || '').trim();
    return (u && k) ? { url: u, key: k } : null;
  }

  /* chamada a cada login/logout: a config vive so na memoria */
  function carregar() {
    var p = padrao();
    cfg = p ? { url: p.url, key: p.key } : { url: '', key: '' };
    if (!p) online = false;
    /* limpeza de versoes antigas, que copiavam a chave no aparelho */
    try {
      localStorage.removeItem('nuvem_cfg');
      localStorage.removeItem('nuvem_desligada');
    } catch (e) {}
    return cfg;
  }

  function ativa() { return !!(cfg.url && cfg.key); }
  function conectado() { return online; }
  function config() { return { url: cfg.url, key: cfg.key }; }

  /* so o host, para mostrar na tela sem expor a chave */
  function servidor() {
    if (!cfg.url) return '';
    try { return new URL(cfg.url).host; } catch (e) { return cfg.url; }
  }

  /* identifica o aparelho no historico */
  function aparelho() {
    var id = localStorage.getItem('aparelho_id');
    if (!id) {
      id = 'AP-' + Math.random().toString(36).slice(2, 7).toUpperCase();
      localStorage.setItem('aparelho_id', id);
    }
    return id;
  }

  function req(caminho, opcoes) {
    if (!ativa()) return Promise.reject(new Error('Nuvem nao configurada'));
    var o = opcoes || {};
    var h = {
      apikey: cfg.key,
      Authorization: 'Bearer ' + cfg.key,
      'Content-Type': 'application/json'
    };
    if (o.headers) for (var k in o.headers) h[k] = o.headers[k];

    var ctrl = typeof AbortController !== 'undefined' ? new AbortController() : null;
    var timer = ctrl ? setTimeout(function () { ctrl.abort(); }, o.timeout || 15000) : null;

    return fetch(cfg.url + '/rest/v1' + caminho, {
      method: o.method || 'GET',
      headers: h,
      body: o.body ? JSON.stringify(o.body) : undefined,
      signal: ctrl ? ctrl.signal : undefined,
      cache: 'no-store'
    }).then(function (r) {
      if (timer) clearTimeout(timer);
      return r.text().then(function (txt) {
        var dados = null;
        if (txt) { try { dados = JSON.parse(txt); } catch (e) { dados = txt; } }
        if (!r.ok) {
          online = false;
          var msg = (dados && (dados.message || dados.hint || dados.error)) || ('HTTP ' + r.status);
          throw new Error(msg);
        }
        online = true;
        return dados;
      });
    }).catch(function (e) {
      if (timer) clearTimeout(timer);
      if (e.name === 'AbortError') { online = false; throw new Error('Tempo esgotado (sem conexao)'); }
      if (e instanceof TypeError) { online = false; throw new Error('Sem conexao com a nuvem'); }
      throw e;
    });
  }

  /* ---------- leitura ---------- */
  function testar() {
    return req('/itens?select=codigo&limit=1').then(function () { return true; });
  }

  /* O Supabase corta toda resposta em 1000 linhas (db-max-rows), mesmo
     pedindo mais. Entao buscamos de pagina em pagina ate acabar.
     A ordenacao precisa ser estavel para o offset nao repetir/pular linha. */
  var PAGINA = 1000;

  function puxarPaginado(caminho, limiteTotal, aoProgredir) {
    var tudo = [];
    var teto = limiteTotal || Infinity;

    function proxima(offset) {
      var falta = teto - tudo.length;
      if (falta <= 0) return Promise.resolve(tudo);
      var tam = Math.min(PAGINA, falta);

      return req(caminho + '&limit=' + tam + '&offset=' + offset, { timeout: 30000 })
        .then(function (lote) {
          lote = lote || [];
          tudo = tudo.concat(lote);
          if (aoProgredir) aoProgredir(tudo.length);
          /* pagina incompleta = chegou ao fim */
          if (lote.length < tam) return tudo;
          return proxima(offset + lote.length);
        });
    }

    return proxima(0);
  }

  function puxarItens(aoProgredir) {
    return puxarPaginado('/itens?select=*&order=codigo', null, aoProgredir);
  }

  /* saldo oficial de um item só (rápido, usado ao abrir o item) */
  function puxarItem(codigo) {
    return req('/itens?select=*&codigo=eq.' + encodeURIComponent(codigo), { timeout: 8000 })
      .then(function (r) { return (r && r.length) ? r[0] : null; });
  }

  /* historico: so o mais recente vale a pena no celular (o resto fica na nuvem) */
  function puxarMovimentacoes(limite, aoProgredir) {
    return puxarPaginado('/movimentacoes?select=*&order=id.desc', limite || 5000, aoProgredir);
  }

  function puxarTudo(limiteMov, aoProgredir) {
    var nItens = 0, nMov = 0;
    var passo = aoProgredir ? function () { aoProgredir(nItens, nMov); } : null;

    return puxarItens(function (n) { nItens = n; if (passo) passo(); })
      .then(function (itens) {
        return puxarMovimentacoes(limiteMov, function (n) { nMov = n; if (passo) passo(); })
          .then(function (movs) {
            return { itens: itens || [], movimentacoes: movs || [] };
          });
      });
  }

  /* ---------- escrita ---------- */
  function registrarMov(codigo, tipo, qtd, usuario, obs, permitirNegativo) {
    return req('/rpc/registrar_movimentacao', {
      method: 'POST',
      body: {
        p_codigo: codigo,
        p_tipo: tipo,
        p_qtd: qtd,
        p_usuario: usuario || null,
        p_obs: obs || null,
        p_permitir_negativo: !!permitirNegativo,
        p_aparelho: aparelho()
      }
    });
  }

  function cadastrarItem(item, usuario) {
    return req('/rpc/cadastrar_item', {
      method: 'POST',
      body: {
        p_codigo: item.codigo,
        p_nome: item.nome,
        p_descricao: item.descricao || null,
        p_unidade: item.unidade_medida || 'UN',
        p_saldo: Number(item.estoque_atual) || 0,
        p_minimo: Number(item.estoque_minimo) || 0,
        p_usuario: usuario || null
      }
    });
  }

  /* apaga o item e todo o historico dele na nuvem (nao tem volta) */
  function excluirItem(codigo, usuario) {
    return req('/rpc/excluir_item', {
      method: 'POST',
      body: {
        p_codigo: codigo,
        p_usuario: usuario || null,
        p_aparelho: aparelho()
      },
      timeout: 30000
    }).then(function (r) { return (r && r.codigo) ? r : { codigo: codigo, movimentacoes: 0 }; });
  }

  function editarItem(codigo, campos) {
    campos.atualizado_em = new Date().toISOString();
    return req('/itens?codigo=eq.' + encodeURIComponent(codigo), {
      method: 'PATCH',
      headers: { Prefer: 'return=representation' },
      body: campos
    });
  }

  /* importacao em lote (CSV) - insere novos e atualiza existentes */
  function enviarItens(lista, atualizarExistentes) {
    if (!lista.length) return Promise.resolve([]);
    var lotes = [], i;
    for (i = 0; i < lista.length; i += 200) lotes.push(lista.slice(i, i + 200));

    var pref = atualizarExistentes
      ? 'resolution=merge-duplicates,return=minimal'
      : 'resolution=ignore-duplicates,return=minimal';

    return lotes.reduce(function (p, lote) {
      return p.then(function () {
        return req('/itens?on_conflict=codigo', {
          method: 'POST',
          headers: { Prefer: pref },
          body: lote,
          timeout: 30000
        });
      });
    }, Promise.resolve());
  }

  /* =======================================================
     MODULOS DE CONTAGEM (Quadros VG, Carenagens VG, ...)

     Na nuvem todos moram em contagem_itens / contagem_movimentacoes,
     separados pela coluna "modulo". Por isso um modulo novo NAO
     precisa de SQL novo: basta chamar Nuvem.contagem('id_novo').
     Ver supabase_contagem.sql.
  ======================================================= */
  function contagem(modulo) {
    var m = encodeURIComponent(modulo);

    function puxarItens(aoProgredir) {
      return puxarPaginado(
        '/contagem_itens?select=*&modulo=eq.' + m + '&order=codigo', null, aoProgredir);
    }

    function puxarMovs(limite, aoProgredir) {
      return puxarPaginado(
        '/contagem_movimentacoes?select=*&modulo=eq.' + m + '&order=id.desc',
        limite || 5000, aoProgredir);
    }

    function puxarTudo(limiteMov, aoProgredir) {
      var nItens = 0, nMov = 0;
      var passo = aoProgredir ? function () { aoProgredir(nItens, nMov); } : null;
      return puxarItens(function (n) { nItens = n; if (passo) passo(); })
        .then(function (itens) {
          return puxarMovs(limiteMov, function (n) { nMov = n; if (passo) passo(); })
            .then(function (movs) {
              return { itens: itens || [], movimentacoes: movs || [] };
            });
        });
    }

    /* ---------- foto de referencia do item ----------
       Tabela propria (contagem_fotos), fora de contagem_itens,
       porque a sincronizacao apaga e regrava os itens.
       Ver supabase_fotos.sql. */
    function puxarFoto(codigo) {
      return req('/contagem_fotos?select=foto&modulo=eq.' + m +
                 '&codigo=eq.' + encodeURIComponent(codigo) + '&limit=1',
                 { timeout: 30000 })
        .then(function (r) { return (r && r[0]) ? r[0].foto : null; });
    }

    function salvarFotoNuvem(codigo, foto, usuario) {
      return req('/contagem_fotos?on_conflict=modulo,codigo', {
        method: 'POST',
        headers: { Prefer: 'resolution=merge-duplicates,return=minimal' },
        body: [{ modulo: modulo, codigo: codigo, foto: foto,
                 usuario: usuario || null, atualizado_em: new Date().toISOString() }],
        timeout: 60000
      });
    }

    function apagarFoto(codigo) {
      return req('/contagem_fotos?modulo=eq.' + m +
                 '&codigo=eq.' + encodeURIComponent(codigo),
                 { method: 'DELETE', timeout: 30000 });
    }

    /* absoluto = true  -> "a quantidade agora e esta"
       absoluto = false -> "some/subtraia isto" (botoes - e +) */
    function definir(codigo, qtd, absoluto, usuario, obs, cores) {
      return req('/rpc/contagem_definir', {
        method: 'POST',
        body: {
          p_modulo: modulo,
          p_codigo: codigo,
          p_qtd: qtd,
          p_absoluto: !!absoluto,
          p_usuario: usuario || null,
          p_obs: obs || null,
          p_aparelho: aparelho(),
          /* {qtd_onix: 2, ...} - so os modulos com cor mandam isto */
          p_cores: cores || null
        }
      });
    }

    function cadastrar(codigo, nome, qtd, usuario) {
      return req('/rpc/contagem_cadastrar', {
        method: 'POST',
        body: {
          p_modulo: modulo,
          p_codigo: codigo,
          p_nome: nome,
          p_qtd: Number(qtd) || 0,
          p_usuario: usuario || null,
          p_aparelho: aparelho()
        }
      });
    }

    function zerar(usuario, obs) {
      return req('/rpc/contagem_zerar', {
        method: 'POST',
        body: {
          p_modulo: modulo,
          p_usuario: usuario || null,
          p_obs: obs || null,
          p_aparelho: aparelho()
        },
        timeout: 30000
      }).then(function (r) {
        /* contagem_zerar nao conhece as combinacoes de cor; modulo sem
           combinacao nao tem linha pra apagar, entao e inofensivo */
        return req('/rpc/contagem_zerar_combos', {
          method: 'POST', body: { p_modulo: modulo }, timeout: 30000
        }).then(function () { return r; });
      });
    }

    /* ---------- combinacoes (cor do quadro + cor da articulacao) ----------
       Ver supabase/patch_maquinas_cores.sql. Quantidade por combinacao
       em contagem_combos; a qtd total do item e ajustada pela RPC. */
    function puxarCombos(aoProgredir) {
      return puxarPaginado(
        '/contagem_combos?select=*&modulo=eq.' + m + '&order=codigo', null, aoProgredir);
    }

    function definirCombo(codigo, corQuadro, corArticulacao, qtd, usuario, obs) {
      return req('/rpc/contagem_definir_combo', {
        method: 'POST',
        body: {
          p_modulo: modulo,
          p_codigo: codigo,
          p_cor_quadro: corQuadro,
          p_cor_articulacao: corArticulacao,
          p_qtd: qtd,
          p_usuario: usuario || null,
          p_obs: obs || null,
          p_aparelho: aparelho()
        }
      });
    }

    function puxarOpcoes() {
      return req('/contagem_cores_opcoes?select=tipo,nome&modulo=eq.' + m +
                 '&order=nome', { timeout: 30000 });
    }

    function opcaoAdicionar(tipo, nome) {
      return req('/rpc/contagem_opcao_adicionar', {
        method: 'POST',
        body: { p_modulo: modulo, p_tipo: tipo, p_nome: nome }
      });
    }

    function opcaoRemover(tipo, nome) {
      return req('/rpc/contagem_opcao_remover', {
        method: 'POST',
        body: { p_modulo: modulo, p_tipo: tipo, p_nome: nome }
      });
    }

    function excluir(codigo, usuario) {
      return req('/rpc/contagem_excluir', {
        method: 'POST',
        body: {
          p_modulo: modulo,
          p_codigo: codigo,
          p_usuario: usuario || null,
          p_aparelho: aparelho()
        },
        timeout: 30000
      }).then(function (r) {
        return (r && r.codigo) ? r : { codigo: codigo, movimentacoes: 0 };
      });
    }

    /* importacao em lote (CSV) e envio dos itens deste aparelho */
    function enviarItens(lista, atualizarExistentes) {
      if (!lista.length) return Promise.resolve([]);
      var lotes = [], i;
      var comModulo = lista.map(function (it) {
        return { modulo: modulo, codigo: it.codigo, nome: it.nome, qtd: Number(it.qtd) || 0 };
      });
      for (i = 0; i < comModulo.length; i += 200) lotes.push(comModulo.slice(i, i + 200));

      var pref = atualizarExistentes
        ? 'resolution=merge-duplicates,return=minimal'
        : 'resolution=ignore-duplicates,return=minimal';

      return lotes.reduce(function (p, lote) {
        return p.then(function () {
          return req('/contagem_itens?on_conflict=modulo,codigo', {
            method: 'POST',
            headers: { Prefer: pref },
            body: lote,
            timeout: 30000
          });
        });
      }, Promise.resolve());
    }

    return {
      modulo: modulo,
      puxarItens: puxarItens,
      puxarMovs: puxarMovs,
      puxarTudo: puxarTudo,
      definir: definir,
      cadastrar: cadastrar,
      zerar: zerar,
      excluir: excluir,
      enviarItens: enviarItens,
      puxarCombos: puxarCombos,
      definirCombo: definirCombo,
      puxarOpcoes: puxarOpcoes,
      opcaoAdicionar: opcaoAdicionar,
      opcaoRemover: opcaoRemover,
      puxarFoto: puxarFoto,
      salvarFoto: salvarFotoNuvem,
      apagarFoto: apagarFoto
    };
  }

  /* =======================================================
     MODULO EFICIENCIA VG (controle diario de faltas / horas)

     Mesma ideia dos modulos de contagem: tudo mora em
     eficiencia_colaboradores / eficiencia_dias, separados pela
     coluna "modulo". Ver supabase_eficiencia.sql.
  ======================================================= */
  function eficiencia(modulo) {
    var m = encodeURIComponent(modulo);

    function puxarColaboradores(aoProgredir) {
      return puxarPaginado(
        '/eficiencia_colaboradores?select=*&modulo=eq.' + m + '&order=ordem,setor,nome',
        null, aoProgredir);
    }

    function puxarDias(aoProgredir) {
      return puxarPaginado(
        '/eficiencia_dias?select=*&modulo=eq.' + m + '&order=data.desc',
        5000, aoProgredir);
    }

    function puxarTudo(aoProgredir) {
      var nC = 0, nD = 0;
      var passo = aoProgredir ? function () { aoProgredir(nC, nD); } : null;
      return puxarColaboradores(function (n) { nC = n; if (passo) passo(); })
        .then(function (colaboradores) {
          return puxarDias(function (n) { nD = n; if (passo) passo(); })
            .then(function (dias) {
              return { colaboradores: colaboradores || [], dias: dias || [] };
            });
        });
    }

    /* marca a situacao (I / P / "") e as horas do colaborador
       na folha em aberto */
    function marcar(colaboradorId, situacao, hora, usuario) {
      return req('/rpc/eficiencia_marcar', {
        method: 'POST',
        body: {
          p_modulo: modulo,
          p_id: colaboradorId,
          p_situacao: situacao || '',
          p_hora: Number(hora) || 0,
          p_usuario: usuario || null,
          p_aparelho: aparelho()
        }
      });
    }

    function cadastrar(colaboradorId, setor, nome, usuario, ordem) {
      return req('/rpc/eficiencia_cadastrar', {
        method: 'POST',
        body: {
          p_modulo: modulo,
          p_id: colaboradorId,
          p_setor: setor,
          p_nome: nome,
          p_ordem: Number(ordem) || 0,
          p_usuario: usuario || null,
          p_aparelho: aparelho()
        }
      });
    }

    /* arquiva o dia, limpa a folha e poda o historico -
       tudo numa transacao so, para todos os aparelhos */
    function finalizar(data, usuario) {
      return req('/rpc/eficiencia_finalizar', {
        method: 'POST',
        body: {
          p_modulo: modulo,
          p_data: data,
          p_usuario: usuario || null,
          p_aparelho: aparelho()
        },
        timeout: 30000
      });
    }

    function excluir(colaboradorId, usuario) {
      return req('/rpc/eficiencia_excluir', {
        method: 'POST',
        body: {
          p_modulo: modulo,
          p_id: colaboradorId,
          p_usuario: usuario || null,
          p_aparelho: aparelho()
        },
        timeout: 30000
      });
    }

    /* cadastro em lote (CSV / envio deste aparelho).
       Setor, nome e ORDEM de quem ja existe sao atualizados -
       e assim que reimportar a planilha reordena a lista. A
       marcacao do dia (situacao/hora) nao vai no payload, entao
       continua intacta: a folha da nuvem e a oficial. */
    function enviarColaboradores(lista) {
      if (!lista.length) return Promise.resolve([]);
      var lotes = [], i;
      var comModulo = lista.map(function (c) {
        return { modulo: modulo, id: c.id, setor: c.setor, nome: c.nome,
                 ordem: Number(c.ordem) || 0 };
      });
      for (i = 0; i < comModulo.length; i += 200) lotes.push(comModulo.slice(i, i + 200));

      return lotes.reduce(function (p, lote) {
        return p.then(function () {
          return req('/eficiencia_colaboradores?on_conflict=modulo,id', {
            method: 'POST',
            headers: { Prefer: 'resolution=merge-duplicates,return=minimal' },
            body: lote,
            timeout: 30000
          });
        });
      }, Promise.resolve());
    }

    return {
      puxarTudo: puxarTudo,
      puxarColaboradores: puxarColaboradores,
      puxarDias: puxarDias,
      marcar: marcar,
      cadastrar: cadastrar,
      finalizar: finalizar,
      excluir: excluir,
      enviarColaboradores: enviarColaboradores
    };
  }

  /* =======================================================
     MODULO FALTAS VG (registro de faltas de pecas)

     Duas tabelas: faltas_componentes (codigo -> nome vigente,
     importado por CSV) e faltas (o registro em si). Separadas
     pela coluna "modulo", como os outros. Ver supabase_faltas.sql.
  ======================================================= */
  function faltas(modulo) {
    var m = encodeURIComponent(modulo);

    function puxarComponentes(aoProgredir) {
      return puxarPaginado(
        '/faltas_componentes?select=*&modulo=eq.' + m + '&order=codigo',
        null, aoProgredir);
    }

    /* so as faltas em aberto - o que foi suprido fica no banco
       para relatorio, mas nao precisa vir para o aparelho */
    function puxarFaltas(aoProgredir) {
      return puxarPaginado(
        '/faltas?select=*&modulo=eq.' + m + '&suprida_em=is.null&order=criado_em.desc',
        5000, aoProgredir);
    }

    /* o que ja foi suprido - so sob demanda, para a aba de historico */
    function puxarHistorico(limite) {
      return req('/faltas?select=*&modulo=eq.' + m +
        '&suprida_em=not.is.null&order=suprida_em.desc&limit=' + (limite || 300));
    }

    function puxarTudo(aoProgredir) {
      var nC = 0, nF = 0;
      var passo = aoProgredir ? function () { aoProgredir(nC, nF); } : null;
      return puxarComponentes(function (n) { nC = n; if (passo) passo(); })
        .then(function (componentes) {
          return puxarFaltas(function (n) { nF = n; if (passo) passo(); })
            .then(function (lista) {
              return { componentes: componentes || [], faltas: lista || [] };
            });
        });
    }

    function registrar(falta, usuario) {
      return req('/rpc/faltas_registrar', {
        method: 'POST',
        body: {
          p_modulo: modulo,
          p_id: falta.id,
          p_codigo: falta.codigo,
          p_nome: falta.nome || '',
          p_qtd: Number(falta.qtd) || 0,
          p_usuario: usuario || null,
          p_aparelho: aparelho(),
          p_almoxarifado: falta.almoxarifado || 'frente'
        }
      });
    }

    function status(id, novoStatus, usuario) {
      return req('/rpc/faltas_status', {
        method: 'POST',
        body: {
          p_modulo: modulo,
          p_id: id,
          p_status: novoStatus || 'aberta',
          p_usuario: usuario || null
        }
      });
    }

    function suprir(id, usuario) {
      return req('/rpc/faltas_suprir', {
        method: 'POST',
        body: { p_modulo: modulo, p_id: id, p_usuario: usuario || null }
      });
    }

    function reabrir(id, usuario) {
      return req('/rpc/faltas_reabrir', {
        method: 'POST',
        body: { p_modulo: modulo, p_id: id, p_usuario: usuario || null }
      });
    }

    function excluir(id, usuario) {
      return req('/rpc/faltas_excluir', {
        method: 'POST',
        body: { p_modulo: modulo, p_id: id, p_usuario: usuario || null },
        timeout: 30000
      }).then(function (r) {
        /* o vinculo do modulo Kits nao tem FK: limpa em melhor esforco
           para nao sobrar badge de falta ja excluida */
        if (modulo === 'faltas') {
          kitsFaltaDesvincular(id).then(null, function (e) { console.warn('[nuvem] desvincular kit da falta ' + id + ' falhou', e); });
        }
        return r;
      });
    }

    /* importacao do CSV: nome de quem ja existe e atualizado,
       entao reimportar a planilha corrige os nomes vigentes */
    function enviarComponentes(lista) {
      if (!lista.length) return Promise.resolve([]);
      var lotes = [], i;
      var comModulo = lista.map(function (c) {
        return { modulo: modulo, codigo: c.codigo, nome: c.nome,
                 ordem: Number(c.ordem) || 0 };
      });
      for (i = 0; i < comModulo.length; i += 200) lotes.push(comModulo.slice(i, i + 200));

      return lotes.reduce(function (p, lote) {
        return p.then(function () {
          return req('/faltas_componentes?on_conflict=modulo,codigo', {
            method: 'POST',
            headers: { Prefer: 'resolution=merge-duplicates,return=minimal' },
            body: lote,
            timeout: 30000
          });
        });
      }, Promise.resolve());
    }

    /* quando sai a proxima notificacao (so para mostrar na tela) */
    function estadoNotificacao() {
      return req('/faltas_notif_estado?select=*&modulo=eq.' + m)
        .then(function (r) { return (r && r[0]) || null; });
    }

    return {
      puxarTudo: puxarTudo,
      puxarComponentes: puxarComponentes,
      puxarFaltas: puxarFaltas,
      puxarHistorico: puxarHistorico,
      registrar: registrar,
      status: status,
      suprir: suprir,
      reabrir: reabrir,
      excluir: excluir,
      enviarComponentes: enviarComponentes,
      estadoNotificacao: estadoNotificacao
    };
  }

  /* =======================================================
     PUSH - inscricao dos aparelhos e disparo

     O envio em si mora numa Edge Function (supabase/functions/
     faltas-notificar). Daqui so batemos na porta: ela e quem
     decide se ja passaram os 60 segundos do cooldown.
  ======================================================= */
  var push = {
    registrar: function (sub, usuario) {
      var j = sub.toJSON ? sub.toJSON() : sub;
      return req('/rpc/push_registrar', {
        method: 'POST',
        body: {
          p_endpoint: j.endpoint,
          p_p256dh: j.keys && j.keys.p256dh,
          p_auth: j.keys && j.keys.auth,
          p_usuario: usuario || null,
          p_aparelho: aparelho()
        }
      });
    },

    remover: function (endpoint) {
      return req('/rpc/push_remover', {
        method: 'POST',
        body: { p_endpoint: endpoint }
      });
    },

    /* dispara o flush. Nunca deve derrubar quem chamou:
       falta registrada vale mais que notificacao entregue. */
    notificar: function (modulo, forcar, extra) {
      if (!ativa()) return Promise.resolve(null);
      var corpo = { modulo: modulo || 'faltas', forcar: !!forcar };
      if (extra) { for (var k in extra) { if (Object.prototype.hasOwnProperty.call(extra, k)) corpo[k] = extra[k]; } }
      var ctrl = typeof AbortController !== 'undefined' ? new AbortController() : null;
      var timer = ctrl ? setTimeout(function () { ctrl.abort(); }, 15000) : null;

      return fetch(cfg.url + '/functions/v1/faltas-notificar', {
        method: 'POST',
        headers: {
          apikey: cfg.key,
          Authorization: 'Bearer ' + cfg.key,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify(corpo),
        cache: 'no-store',
        signal: ctrl ? ctrl.signal : undefined
      }).then(function (r) {
        if (timer) clearTimeout(timer);
        return r.json().catch(function () { return null; });
      }).catch(function () {
        if (timer) clearTimeout(timer);
        return null;
      });
    },

    /* so leitura: este aparelho esta na lista das Faltas? (a subscription
       do navegador pode existir so por causa do Fluxo) */
    faltasStatus: function (endpoint) {
      return req('/rpc/faltas_push_status', {
        method: 'POST',
        body: { p_endpoint: endpoint }
      }).then(function (r) { return r === true; });
    },

    /* ---- Fluxo de Producao: lista propria (fluxo_push), separada
       das Faltas. Ver supabase/patch_fluxo_notificar.sql. ---- */
    fluxoRegistrar: function (sub, usuario) {
      var j = sub.toJSON ? sub.toJSON() : sub;
      return req('/rpc/fluxo_push_registrar', {
        method: 'POST',
        body: {
          p_endpoint: j.endpoint,
          p_p256dh: j.keys && j.keys.p256dh,
          p_auth: j.keys && j.keys.auth,
          p_usuario: usuario || null,
          p_aparelho: aparelho()
        }
      });
    },

    fluxoRemover: function (endpoint) {
      return req('/rpc/fluxo_push_remover', {
        method: 'POST',
        body: { p_endpoint: endpoint }
      });
    },

    fluxoStatus: function (endpoint) {
      return req('/rpc/fluxo_push_status', {
        method: 'POST',
        body: { p_endpoint: endpoint }
      }).then(function (r) { return r === true; });
    },

    /* empresas cujo resumo este aparelho recebe (['vg','pba'], ['vg']...).
       null = aparelho nao inscrito. Ver patch_fluxo_notificar_empresas.sql */
    fluxoEmpresas: function (endpoint) {
      return req('/rpc/fluxo_push_empresas', {
        method: 'POST',
        body: { p_endpoint: endpoint }
      }).then(function (r) { return Array.isArray(r) ? r : null; });
    },

    fluxoPreferencias: function (endpoint, empresas) {
      return req('/rpc/fluxo_push_preferencias', {
        method: 'POST',
        body: { p_endpoint: endpoint, p_empresas: empresas }
      });
    },

    /* botao "Enviar agora": manda o resumo do dia escolhido.
       empresa 'vg'/'pba' = so ela; sem empresa = todas (cada uma so
       para quem a escolheu). Diferente do notificar das Faltas, aqui o
       erro sobe para a tela. */
    fluxoNotificar: function (dia, empresa) {
      if (!ativa()) return Promise.reject(new Error('Nuvem nao configurada'));
      return fetch(cfg.url + '/functions/v1/fluxo-notificar', {
        method: 'POST',
        headers: {
          apikey: cfg.key,
          Authorization: 'Bearer ' + cfg.key,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify(empresa ? { forcar: true, data: dia, empresa: empresa } : { forcar: true, data: dia }),
        cache: 'no-store'
      }).then(function (r) {
        return r.json().catch(function () { return null; }).then(function (j) {
          if (!r.ok) throw new Error((j && (j.erro || j.message)) || ('HTTP ' + r.status));
          return j || {};
        });
      });
    }
  };

  /* =======================================================
     KITS - espelho da planilha Google no Supabase, mantido pelo
     Apps Script (apps-script/kits-sync.gs). O historico e as faltas
     vinculadas moram em kits_historico e kits_faltas
     (supabase/patch_kits.sql); o espelho e a fila em
     supabase/patch_kits_sync.sql.
  ======================================================= */
  /* Via Apps Script: a planilha e espelhada em kits_linhas / kits_sync
     (supabase/patch_kits_sync.sql). O app so le o espelho; o "separar"
     vai pela RPC kits_separar, que marca na hora, grava o historico e
     enfileira a escrita na planilha (o script grava TRUE em ALMOX. FRENTE
     em ate ~1 min). */
  function kitsAbas() {
    return req('/kits_sync?select=aba&order=aba').then(function (r) {
      return (r || []).map(function (x) { return x.aba; });
    });
  }

  /* devolve { aba, linhas:[{linha,carga,produto,almoxFrente,kit}], sincronizadoEm } */
  function kitsLer(aba) {
    var a = encodeURIComponent(aba);
    return Promise.all([
      puxarPaginado('/kits_linhas?select=linha,carga,produto,almox_frente,kit&aba=eq.' + a + '&order=linha'),
      req('/kits_sync?select=sincronizado_em&aba=eq.' + a).then(null, function () { return null; })
    ]).then(function (r) {
      var sync = r[1] && r[1][0] && r[1][0].sincronizado_em;
      return {
        aba: aba,
        sincronizadoEm: sync ? new Date(sync).getTime() : 0,
        linhas: (r[0] || []).map(function (x) {
          return {
            linha: x.linha,
            carga: x.carga == null ? '' : x.carga,
            produto: x.produto,
            almoxFrente: x.almox_frente === true,
            kit: x.kit === true
          };
        })
      };
    });
  }

  /* busca universal: todas as linhas de todas as abas, [{aba,linha,carga,produto,almoxFrente,kit}] */
  function kitsLerTodas() {
    return puxarPaginado('/kits_linhas?select=aba,linha,carga,produto,almox_frente,kit&order=aba,linha')
      .then(function (r) {
        return (r || []).map(function (x) {
          return {
            aba: x.aba,
            linha: x.linha,
            carga: x.carga == null ? '' : x.carga,
            produto: x.produto,
            almoxFrente: x.almox_frente === true,
            kit: x.kit === true
          };
        });
      });
  }

  /* a RPC valida contra o espelho e levanta excecao com texto proprio;
     os casos "planilha mudou / kit nao liberado" viram status 409, que o
     kits.js trata relendo a lista */
  function kitsSeparar(d) {
    var ap = null;
    try { ap = aparelho(); } catch (e) {}
    return req('/rpc/kits_separar', {
      method: 'POST',
      body: {
        p_aba: d.aba,
        p_linha: d.linha,
        p_carga: d.carga == null ? null : d.carga,
        p_produto: d.produto,
        p_usuario: d.usuario || null,
        p_aparelho: ap
      }
    }).then(null, function (e) {
      if (/mudou|nao esta liberado|nao encontrada|em andamento/i.test(String(e && e.message))) e.status = 409;
      throw e;
    });
  }

  /* Liberar pelo app: marca KIT no espelho e enfileira para o Apps Script
     gravar TRUE na coluna KIT da planilha (patch_kits_liberar.sql) */
  function kitsLiberar(d) {
    var ap = null;
    try { ap = aparelho(); } catch (e) {}
    return req('/rpc/kits_liberar', {
      method: 'POST',
      body: {
        p_aba: d.aba,
        p_linha: d.linha,
        p_carga: d.carga == null ? null : d.carga,
        p_produto: d.produto,
        p_usuario: d.usuario || null,
        p_aparelho: ap
      }
    }).then(null, function (e) {
      if (/mudou|nao encontrada|em andamento/i.test(String(e && e.message))) e.status = 409;
      throw e;
    });
  }

  /* mais recentes primeiro; filtro por aba so se informado */
  function kitsHistorico(d) {
    var o = d || {};
    return req('/kits_historico?select=*' +
      (o.aba ? '&aba=eq.' + encodeURIComponent(o.aba) : '') +
      '&order=criado_em.desc,id.desc&limit=' + (o.limite || 200));
  }

  /* métricas agregadas no servidor (patch_kits_metricas.sql); de/ate: 'AAAA-MM-DD' ou null */
  function kitsMetricas(d) {
    var o = d || {};
    return req('/rpc/kits_metricas', {
      method: 'POST',
      body: { p_de: o.de || null, p_ate: o.ate || null }
    });
  }

  /* ---------- sobras de kits ---------- */
  function kitsCatalogo() {
    return req('/kits_catalogo?select=*&order=kit_cod.asc,produto_cod.asc&limit=1000');
  }

  function kitsSobras() {
    return req('/kits_sobras?select=*&order=atualizado_em.desc&limit=1000');
  }

  function kitsSobrasHist(d) {
    var o = d || {};
    return req('/kits_sobras_hist?select=*' +
      (o.kit ? '&kit_cod=eq.' + encodeURIComponent(o.kit) : '') +
      '&order=criado_em.desc,id.desc&limit=' + (o.limite || 200));
  }

  /* acao: 'entrada' soma, 'baixa' subtrai, 'ajuste' define o saldo */
  function kitsSobraMover(d) {
    var ap = null;
    try { ap = aparelho(); } catch (e) {}
    return req('/rpc/kits_sobra_mover', {
      method: 'POST',
      body: {
        p_kit: d.kit,
        p_acao: d.acao,
        p_qtd: d.qtd,
        p_usuario: d.usuario || null,
        p_aparelho: ap,
        p_obs: d.obs || null
      }
    });
  }

  /* linhas de todas as semanas em que a coluna KIT ainda nao esta marcada e
     cujo produto usa este kit */
  function kitsSobraDestinos(kit) {
    return req('/rpc/kits_sobra_destinos', {
      method: 'POST',
      body: { p_kit: kit }
    });
  }

  /* da baixa de 1 unidade na sobra e marca KIT na linha (o Apps Script grava na
     planilha). Erros de "planilha mudou / carga ja liberada" viram status 409 */
  function kitsSobraRemanejar(d) {
    var ap = null;
    try { ap = aparelho(); } catch (e) {}
    return req('/rpc/kits_sobra_remanejar', {
      method: 'POST',
      body: {
        p_kit: d.kit,
        p_aba: d.aba,
        p_linha: d.linha,
        p_carga: d.carga == null ? null : d.carga,
        p_produto: d.produto,
        p_usuario: d.usuario || null,
        p_aparelho: ap
      }
    }).then(null, function (e) {
      if (/mudou|ja foi liberada|nao encontrada|em andamento/i.test(String(e && e.message))) e.status = 409;
      throw e;
    });
  }

  function kitsFaltaVincular(d) {
    return req('/rpc/kits_vincular_falta', {
      method: 'POST',
      body: {
        p_aba: d.aba,
        p_linha: d.linha,
        p_carga: d.carga == null ? null : d.carga,
        p_produto: d.produto,
        p_falta_id: String(d.falta_id),
        p_codigo: d.codigo,
        p_usuario: d.criado_por || null
      }
    });
  }

  /* limpa os vinculos de uma falta excluida (nao ha FK no banco) */
  function kitsFaltaDesvincular(faltaId) {
    return req('/rpc/kits_desvincular_falta', {
      method: 'POST',
      body: { p_falta_id: String(faltaId) }
    });
  }

  /* a falta mudou de componente: acerta o codigo guardado nos vinculos
     (exige supabase/patch_kits_editar_falta.sql) */
  function kitsFaltaAtualizarCodigo(faltaId, codigo) {
    return req('/rpc/kits_atualizar_codigo_falta', {
      method: 'POST',
      body: { p_falta_id: String(faltaId), p_codigo: codigo }
    });
  }

  /* quantidade propria de um kit na falta (exige supabase/patch_kits_qtd_por_kit.sql) */
  function kitsFaltaDefinirQtd(d) {
    return req('/rpc/kits_definir_qtd_falta', {
      method: 'POST',
      body: {
        p_aba: d.aba,
        p_linha: d.linha,
        p_falta_id: String(d.falta_id),
        p_qtd: Number(d.qtd)
      }
    });
  }

  /* desliga so um kit da falta; os outros kits continuam ligados */
  function kitsFaltaDesvincularKit(d) {
    return req('/rpc/kits_desvincular_kit_falta', {
      method: 'POST',
      body: { p_aba: d.aba, p_linha: d.linha, p_falta_id: String(d.falta_id) }
    });
  }

  /* para o badge de falta nos kits da aba */
  function kitsFaltasDe(aba) {
    return puxarPaginado('/kits_faltas?select=*&aba=eq.' + encodeURIComponent(aba) + '&order=id').then(function (lista) {
      lista = lista || [];
      var ids = [];
      lista.forEach(function (f) {
        var k = String(f.falta_id);
        if (k && ids.indexOf(k) < 0) ids.push(k);
      });
      if (!ids.length) return lista;
      var lotes = [];
      for (var i = 0; i < ids.length; i += 40) lotes.push(ids.slice(i, i + 40));
      /* qtd e suprida_em moram na tabela faltas; se a consulta falhar,
         a lista segue sem esses dados */
      return Promise.all(lotes.map(function (lote) {
        return req('/faltas?select=id,qtd,suprida_em&id=in.(' + lote.map(encodeURIComponent).join(',') + ')');
      })).then(function (rs) {
        var mapa = {};
        rs.forEach(function (r) {
          (r || []).forEach(function (x) { mapa[String(x.id)] = x; });
        });
        return lista.map(function (f) {
          var x = mapa[String(f.falta_id)];
          if (x) {
            /* qtd do vinculo = quantidade DESTE kit; vinculo antigo (nulo)
               mostra o total da falta. qtd_total e a soma de todos os kits. */
            f.qtd_total = Number(x.qtd) || 0;
            f.qtd = (f.qtd != null) ? Number(f.qtd) : x.qtd;
            f.suprida_em = x.suprida_em || null;
          }
          return f;
        });
      }).then(null, function () { return lista; });
    });
  }

  /* leitura crua de qualquer tabela/view, para o modulo Banco de Dados.
     Usa a mesma paginacao das outras leituras (o Supabase corta em 1000). */
  function puxarTabela(nome, aoProgredir) {
    return puxarPaginado('/' + nome + '?select=*', null, aoProgredir);
  }

  /* Fluxo de Producao: o app so le (fluxo_producao_<empresa> ja vem agregado por
     setor+dia+operador+cod+maquina, entao a ordem abaixo e unica e estavel).
     Le qtd_ok (so maquinas com OK na planilha, igual a TV) com o nome qtd;
     nos setores sem coluna OK o banco grava qtd_ok = qtd.
     Uma tabela por empresa (supabase/patch_fluxo_empresas.sql): 'vg' ou 'pba'.
     Sem empresa (ou valor desconhecido) le VG, que e o que o app sempre mostrou. */
  var FLUXO_EMPRESAS = ['vg', 'pba'];
  function fluxoSufixo(empresa) {
    return FLUXO_EMPRESAS.indexOf(empresa) >= 0 ? empresa : 'vg';
  }
  function fluxoDia(dia, empresa) {
    return puxarPaginado('/fluxo_producao_' + fluxoSufixo(empresa) +
      '?select=setor,operador,cod,maquina,qtd:qtd_ok&qtd_ok=neq.0&data=eq.' +
      encodeURIComponent(dia) + '&order=setor,operador,cod,maquina');
  }
  /* periodo [de, ate] (inclusive) para o dashboard: sem operador, ordem pela chave */
  function fluxoPeriodo(de, ate, aoProgredir, empresa) {
    return puxarPaginado('/fluxo_producao_' + fluxoSufixo(empresa) +
      '?select=data,setor,cod,maquina,qtd:qtd_ok&qtd_ok=neq.0&data=gte.' +
      encodeURIComponent(de) + '&data=lte.' + encodeURIComponent(ate) +
      '&order=data,setor,operador,cod,maquina', null, aoProgredir);
  }
  function fluxoFontes(empresa) {
    return req('/fluxo_fontes_' + fluxoSufixo(empresa) + '?select=*');
  }

  /* TVs (app Indicador LION): tudo via RPC, ver CONTRATO.md do Indicador */
  function tvRpc(nome, corpo) {
    return req('/rpc/' + nome, { method: 'POST', body: corpo || {} });
  }
  var tvs = {
    aprovar: function (codigo, nome) { return tvRpc('tv_aprovar', { p_codigo: codigo, p_nome: nome }); },
    listar: function () { return tvRpc('tv_listar').then(function (l) { return l || []; }); },
    salvar: function (id, nome, telas) { return tvRpc('tv_salvar', { p_id: id, p_nome: nome, p_telas: telas }); },
    recarregar: function (id) { return tvRpc('tv_recarregar', { p_id: id }); },
    revogar: function (id) { return tvRpc('tv_revogar', { p_id: id }); },
    excluir: function (id) { return tvRpc('tv_excluir', { p_id: id }); },
    definirEspera: function (id, espera) { return tvRpc('tv_definir_espera', { p_id: id, p_espera: !!espera }); },
    salvarImagemEspera: function (imagem) { return tvRpc('tv_salvar_imagem_espera', { p_imagem: imagem || null }); },
    obterImagemEspera: function () { return tvRpc('tv_obter_imagem_espera'); },
    salvarEficiencia: function (valor) { return tvRpc('tv_salvar_eficiencia', { p_valor: valor }); },
    obterEficiencia: function () { return tvRpc('tv_obter_eficiencia'); },
    produtividadeSetores: function () { return tvRpc('tv_produtividade_setores').then(function (l) { return l || []; }); },
    definirSetorTopo: function (id, setor) { return tvRpc('tv_definir_setor_topo', { p_id: id, p_setor: setor }); },
    salvarImagem: function (imagem) { return tvRpc('tv_salvar_imagem', { p_imagem: imagem }); },
    obterImagem: function (id) { return tvRpc('tv_obter_imagem', { p_id: id }); }
  };

  /* Apontamentos > Corte Chapa (laser): leitura direta da tabela, escritas por
     RPC. Horas em HHMM (ex.: 1530). Ver supabase/patch_apontamentos_laser.sql.
     abrir() devolve {ok:false, conflito:true, aberto:{...}} se a maquina ja tem
     algo aberto e encerrar nao foi pedido. */
  var laser = {
    /* abertos + ultimos 3 dias (o banco limpa o resto no ciclo do Apps Script) */
    listar: function () {
      return req('/apontamentos_vg?select=*&order=criado_em.desc&limit=500')
        .then(function (l) { return l || []; });
    },
    abrir: function (d) {
      return req('/rpc/laser_abrir', {
        method: 'POST',
        body: {
          p_id: d.id,
          p_maquina: d.maquina,
          p_tipo: d.tipo,
          p_cod: d.cod || null,
          p_chapa: d.chapa || null,
          p_qtd: d.qtd == null ? null : Number(d.qtd),
          p_ini: d.ini,
          p_encerrar: !!d.encerrar,
          p_usuario: d.usuario || null,
          p_aparelho: aparelho()
        }
      });
    },
    finalizar: function (d) {
      return req('/rpc/laser_finalizar', {
        method: 'POST',
        body: {
          p_id: d.id,
          p_fim: d.fim,
          p_qtd: d.qtd == null ? null : Number(d.qtd),
          p_usuario: d.usuario || null,
          p_aparelho: aparelho()
        }
      });
    },
    descartar: function (id) {
      return req('/rpc/laser_descartar', { method: 'POST', body: { p_id: id } });
    },
    reenviar: function (id) {
      return req('/rpc/laser_reenviar', { method: 'POST', body: { p_id: id } });
    }
  };

  /* Apontamentos > setores PBA (Montagem-PBA e afins): leitura direta das
     tabelas, escritas por RPC. O catalogo (montadores, maquinas, processos)
     vem da planilha pelo Apps Script. Ver supabase/patch_apontamentos_pba.sql. */
  var pba = {
    listar: function (setor) {
      return req('/pba_apontamentos?select=*&setor=eq.' + encodeURIComponent(setor) +
        '&order=criado_em.desc&limit=300')
        .then(function (l) { return l || []; });
    },
    catalogo: function (setor) {
      return req('/pba_catalogo?select=dados,atualizado_em&setor=eq.' + encodeURIComponent(setor))
        .then(function (l) { return (l && l[0]) || null; });
    },
    lancar: function (d) {
      return req('/rpc/pba_lancar', {
        method: 'POST',
        body: {
          p_id: d.id,
          p_setor: d.setor,
          p_data: d.data,
          p_montador: d.montador,
          p_descricao: d.descricao,
          p_processo: d.processo || null,
          p_qtd: d.qtd == null ? null : Number(d.qtd),
          p_usuario: d.usuario || null,
          p_aparelho: aparelho(),
          p_ini: d.ini || null,
          p_fim: d.fim || null
        }
      });
    },
    excluir: function (id) {
      return req('/rpc/pba_excluir', { method: 'POST', body: { p_id: id } });
    },
    reenviar: function (id) {
      return req('/rpc/pba_reenviar', { method: 'POST', body: { p_id: id } });
    }
  };

  /* Apontamentos > FLUXO-PBA: o lider lanca maquina + montador do dia e o banco
     recalcula fluxo_producao_pba. Ver supabase/patch_fluxo_pba_app.sql. */
  var fluxoPba = {
    listar: function (desde) {
      return req('/fluxo_pba_lancamentos?select=*&data=gte.' + encodeURIComponent(desde) +
        '&order=criado_em.desc&limit=500')
        .then(function (l) { return l || []; });
    },
    lancar: function (d) {
      return req('/rpc/fluxo_pba_lancar', {
        method: 'POST',
        body: {
          p_id: d.id,
          p_setor: d.setor,
          p_data: d.data,
          p_montador: d.montador,
          p_maquina: d.maquina,
          p_qtd: Number(d.qtd),
          p_usuario: d.usuario || null,
          p_aparelho: aparelho()
        }
      });
    },
    excluir: function (id) {
      return req('/rpc/fluxo_pba_excluir', { method: 'POST', body: { p_id: id } });
    }
  };

  return {
    laser: laser,
    pba: pba,
    fluxoPba: fluxoPba,
    fluxoDia: fluxoDia,
    fluxoPeriodo: fluxoPeriodo,
    fluxoFontes: fluxoFontes,
    tvs: tvs,
    puxarTabela: puxarTabela,
    carregar: carregar,
    contagem: contagem,
    eficiencia: eficiencia,
    faltas: faltas,
    push: push,
    kitsAbas: kitsAbas,
    kitsLer: kitsLer,
    kitsLerTodas: kitsLerTodas,
    kitsSeparar: kitsSeparar,
    kitsLiberar: kitsLiberar,
    kitsHistorico: kitsHistorico,
    kitsMetricas: kitsMetricas,
    kitsCatalogo: kitsCatalogo,
    kitsSobras: kitsSobras,
    kitsSobrasHist: kitsSobrasHist,
    kitsSobraMover: kitsSobraMover,
    kitsSobraDestinos: kitsSobraDestinos,
    kitsSobraRemanejar: kitsSobraRemanejar,
    kitsFaltaVincular: kitsFaltaVincular,
    kitsFaltaDesvincular: kitsFaltaDesvincular,
    kitsFaltaDefinirQtd: kitsFaltaDefinirQtd,
    kitsFaltaDesvincularKit: kitsFaltaDesvincularKit,
    kitsFaltaAtualizarCodigo: kitsFaltaAtualizarCodigo,
    kitsFaltasDe: kitsFaltasDe,
    ativa: ativa,
    conectado: conectado,
    config: config,
    servidor: servidor,
    aparelho: aparelho,
    testar: testar,
    puxarTudo: puxarTudo,
    puxarItens: puxarItens,
    puxarItem: puxarItem,
    registrarMov: registrarMov,
    cadastrarItem: cadastrarItem,
    excluirItem: excluirItem,
    editarItem: editarItem,
    enviarItens: enviarItens
  };
})();
