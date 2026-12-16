/* ---------------------------------------------------------
   HUB DE FUNÇÕES

   Cada módulo do Controle PCP LION é independente: tem seu
   próprio título, suas próprias views (marcadas no HTML com
   data-modulo) e mais para frente suas próprias tabelas.
   Para adicionar uma função nova:
     1. criar as <section class="view" data-modulo="xxx"> no
        index.html e os <button class="tab" data-modulo="xxx">;
     2. registrar o módulo aqui embaixo em MODULOS;
     3. (se precisar) criar as tabelas no db.js do módulo.
--------------------------------------------------------- */
window.MODULOS = [
  {
    id: 'almox',
    nome: 'Almoxarifado PBA',
    icone: '📦',
    titulo: 'Almoxarifado',
    viewInicial: 'estoque',
    pronto: true
  },
  {
    id: 'quadro',
    nome: 'Contagem de Quadros VG',
    icone: '🔢',
    titulo: 'Contagem de Quadros VG',
    viewInicial: 'quadro-cont',
    pronto: true,
    tipo: 'contagem',
    tabela: 'quadros',
    tabelaMov: 'movimentacoes_quadros',
    unidade: 'pç'
  },
  {
    id: 'maquinas',
    nome: 'Contagem de Máquinas VG',
    icone: '🏋️',
    titulo: 'Contagem de Máquinas VG',
    viewInicial: 'maquinas-cont',
    pronto: true,
    tipo: 'contagem',
    tabela: 'maquinas',
    tabelaMov: 'movimentacoes_maquinas',
    combos: true,
    unidade: 'pç'
  },
  {
    id: 'carenagem',
    nome: 'Carenagens VG',
    icone: '🛡️',
    titulo: 'Carenagens VG',
    viewInicial: 'carenagem-cont',
    pronto: true,
    tipo: 'contagem',
    tabela: 'carenagens',
    tabelaMov: 'movimentacoes_carenagens',
    unidade: 'pç'
  },
  {
    id: 'eficiencia',
    nome: 'Eficiência VG',
    icone: '⏱️',
    titulo: 'Eficiência VG',
    viewInicial: 'eficiencia-dia',
    pronto: true,
    tipo: 'eficiencia'
  },
  {
    id: 'faltas',
    nome: 'Faltas VG',
    icone: '⚠️',
    titulo: 'Faltas VG',
    viewInicial: 'faltas-lista',
    pronto: true,
    tipo: 'faltas'
  },
  {
    id: 'kits',
    nome: 'Kits',
    icone: '📋',
    titulo: 'Kits',
    viewInicial: 'kits-lista',
    pronto: true,
    tipo: 'kits'
  },
  {
    id: 'fluxo',
    nome: 'Fluxo de Produção',
    icone: '🏭',
    titulo: 'Fluxo de Produção',
    viewInicial: 'fluxo-dia',
    pronto: true,
    tipo: 'fluxo'
  },
  {
    id: 'tvs',
    nome: 'TVs',
    icone: '📺',
    titulo: 'TVs',
    viewInicial: 'tvs-lista',
    pronto: true,
    tipo: 'tvs'
  },
  {
    id: 'apontamentos',
    nome: 'Apontamentos',
    icone: '📝',
    titulo: 'Apontamentos',
    viewInicial: 'apontamentos-setores',
    pronto: true,
    tipo: 'apontamentos'
  },
  {
    id: 'banco',
    nome: 'Banco de Dados',
    icone: '⚙️',
    titulo: 'Banco de Dados',
    viewInicial: 'banco-backup',
    pronto: true,
    tipo: 'banco'
  }
];
