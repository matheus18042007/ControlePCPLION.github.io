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
    desc: 'Entrada e saída de estoque por QR Code. Itens, movimentações e estoque baixo.',
    icone: '📦',
    titulo: 'Almoxarifado',
    viewInicial: 'estoque',
    pronto: true
  },
  {
    id: 'quadro',
    nome: 'Contagem de Quadros VG',
    desc: 'Contagem cíclica de quadros na produção. Banco próprio: quadros / movimentacoes_quadros.',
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
    desc: 'Contagem cíclica de máquinas na produção, com cor do quadro e da articulação. Banco próprio: maquinas / movimentacoes_maquinas.',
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
    desc: 'Contagem cíclica de carenagens. Banco próprio: carenagens / movimentacoes_carenagens.',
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
    desc: 'Controle diário de faltas e horas extras da produção, por setor. Histórico de 10 dias.',
    icone: '⏱️',
    titulo: 'Eficiência VG',
    viewInicial: 'eficiencia-dia',
    pronto: true,
    tipo: 'eficiencia'
  },
  {
    id: 'faltas',
    nome: 'Faltas VG',
    desc: 'Registro de faltas de peças, com base de componentes e aviso para todo mundo.',
    icone: '⚠️',
    titulo: 'Faltas VG',
    viewInicial: 'faltas-lista',
    pronto: true,
    tipo: 'faltas'
  },
  {
    id: 'kits',
    nome: 'Kits',
    desc: 'Separação de kits por máquina, com falta de componente',
    icone: '📋',
    titulo: 'Kits',
    viewInicial: 'kits-lista',
    pronto: true,
    tipo: 'kits'
  },
  {
    id: 'fluxo',
    nome: 'Fluxo de Produção',
    desc: 'Produção do dia por setor (corte à montagem final), com operador, código e máquina.',
    icone: '🏭',
    titulo: 'Fluxo de Produção',
    viewInicial: 'fluxo-dia',
    pronto: true,
    tipo: 'fluxo'
  },
  {
    id: 'tvs',
    nome: 'TVs',
    desc: 'Aprova e controla as TVs do Indicador LION: telas, recarregar e revogar (só administradores).',
    icone: '📺',
    titulo: 'TVs',
    viewInicial: 'tvs-lista',
    pronto: true,
    tipo: 'tvs'
  },
  {
    id: 'apontamentos',
    nome: 'Apontamentos',
    desc: 'Apontamentos de produção por setor: Usinagem, Corte Tubo, Corte Chapa, Pré Montagem, Montagem 1, Banho, Pintura, Montagem Final e Tapeçaria.',
    icone: '📝',
    titulo: 'Apontamentos',
    viewInicial: 'apontamentos-setores',
    pronto: true,
    tipo: 'apontamentos'
  },
  {
    id: 'banco',
    nome: 'Banco de Dados',
    desc: 'Backup completo, estrutura das tabelas, endereço da nuvem e notificações.',
    icone: '⚙️',
    titulo: 'Banco de Dados',
    viewInicial: 'banco-backup',
    pronto: true,
    tipo: 'banco'
  }
];
