const express = require('express');
const http = require('http');
const { Server } = require('socket.io');
const cors = require('cors');
const {
  verificarTokenEBuscarPerfil,
  processarXpPartida,
  processarEloRanqueada,
  obterRankingTemporada,
  invalidarCacheRanking,
  registrarProgressoMissoes,
  resgatarMissao,
  comprarCosmetico,
  equiparCosmetico,
  usuarioEhVip
} = require('./firebaseAdmin');

const app = express();
app.use(cors());

const server = http.createServer(app);

const io = new Server(server, {
  cors: {
    origin: ["https://kaos-card-game.vercel.app", "http://localhost:5173"],
    methods: ["GET", "POST"]
  }
});

const AVATARES_BOTS = {
  '[BOT] ALGA': 'bb3iel68',
  '[BOT] LUNA': 'hcz57z9v&glassesVariant=variant02&glassesProbability=100',
  '[BOT] BOTAS': 'it5qtaap&glassesVariant=variant02,variant04&glassesProbability=100',
  '[BOT] VITE': 'g653042h',
  '[BOT] RYSER': 's5weg9dw'
};

// Controle de sessões logadas (uid -> socket.id) para evitar mesma conta em 2 abas
const usuariosOnline = new Map();

// Filas separadas do RanKaos: chave = `${regras}_${formato}` -> array de códigos de pré-lobby
const filasRanqueadas = {
  kaos_pvp: [],
  kaos_duplas: [],
  kaos_aleatorio_pvp: [],
  kaos_aleatorio_duplas: []
};

function obterIpSocket(socket) {
  const forwarded = socket.handshake.headers['x-forwarded-for'];
  if (forwarded) return forwarded.split(',')[0].trim();
  return socket.handshake.address || '';
}

function obterCosmeticosSocket(socket) {
  const perfil = socket.userProfile;
  return {
    avatarEstilo: perfil?.equipado?.avatar || 'avatar_padrao',
    moldura: perfil?.equipado?.moldura || 'moldura_padrao',
    temaFrente: perfil?.equipado?.frente || 'frente_padrao',
    temaVerso: perfil?.equipado?.verso || 'verso_padrao',
    ehVip: Boolean(perfil && usuarioEhVip(perfil))
  };
}

function criarBaralho(regras = 'kaos') {
  const cores = ['vermelho', 'azul', 'verde', 'amarelo'];
  const valoresNormaisBase = ['0', '1', '2', '3', '4', '5', '6', '7', '8', '9', 'bloqueio', 'inverter', '+2'];
  const valoresNormais = (regras === 'casual' || regras === 'boss' || regras === 'kaos_aleatorio') ? valoresNormaisBase : [...valoresNormaisBase, '+3'];

  let baralho = [];

  cores.forEach(cor => {
    valoresNormais.forEach(valor => {
      baralho.push({ id: Math.random().toString(36).substring(2, 10), cor, valor, originalCor: cor, originalValor: valor });
      if (valor !== '0') baralho.push({ id: Math.random().toString(36).substring(2, 10), cor, valor, originalCor: cor, originalValor: valor });
      if (['1', '2', '3', '4', '5', '6', '7', '8', '9'].includes(valor)) baralho.push({ id: Math.random().toString(36).substring(2, 10), cor, valor, originalCor: cor, originalValor: valor });
    });
  });

  for (let i = 0; i < 4; i++) {
    baralho.push({ id: Math.random().toString(36).substring(2, 10), cor: 'preto', valor: 'coringa', originalCor: 'preto', originalValor: 'coringa' });
    baralho.push({ id: Math.random().toString(36).substring(2, 10), cor: 'preto', valor: '+4', originalCor: 'preto', originalValor: '+4' });
    if (regras !== 'casual' && regras !== 'boss' && regras !== 'kaos_aleatorio') baralho.push({ id: Math.random().toString(36).substring(2, 10), cor: 'preto', valor: 'espiar', originalCor: 'preto', originalValor: 'espiar' });
  }

  if (regras !== 'casual' && regras !== 'boss' && regras !== 'kaos_aleatorio') {
    for (let i = 0; i < 2; i++) {
      baralho.push({ id: Math.random().toString(36).substring(2, 10), cor: 'preto', valor: '+6', originalCor: 'preto', originalValor: '+6' });
      baralho.push({ id: Math.random().toString(36).substring(2, 10), cor: 'preto', valor: 'igualar', originalCor: 'preto', originalValor: 'igualar' });
      baralho.push({ id: Math.random().toString(36).substring(2, 10), cor: 'preto', valor: 'reinicio', originalCor: 'preto', originalValor: 'reinicio' });
      baralho.push({ id: Math.random().toString(36).substring(2, 10), cor: 'preto', valor: 'escolher_numero', originalCor: 'preto', originalValor: 'escolher_numero' });
    }
  }

  for (let i = baralho.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [baralho[i], baralho[j]] = [baralho[j], baralho[i]];
  }
  return baralho;
}

function garantirBaralho(sala, qtdNecessaria) {
  if (sala.baralho.length < qtdNecessaria && sala.mesa.length > 1) {
    const topo = sala.mesa.pop();
    let cartasParaEmbaralhar = [...sala.mesa];
    for (let i = cartasParaEmbaralhar.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [cartasParaEmbaralhar[i], cartasParaEmbaralhar[j]] = [cartasParaEmbaralhar[j], cartasParaEmbaralhar[i]];
    }
    cartasParaEmbaralhar = cartasParaEmbaralhar.map(c => ({
      ...c,
      cor: c.originalCor,
      valor: c.originalValor,
      temaFrente: undefined
    }));
    sala.baralho = cartasParaEmbaralhar.concat(sala.baralho);
    sala.mesa = [topo];
    io.to(sala.id).emit('erro', 'Aviso: O monte acabou! As cartas da mesa foram reembaralhadas.');
  }

  if (sala.baralho.length < qtdNecessaria) {
    const faltam = qtdNecessaria - sala.baralho.length;
    const cores = ['vermelho', 'azul', 'verde', 'amarelo'];

    for (let i = 0; i < faltam; i++) {
      const num = Math.floor(Math.random() * 10).toString();
      const cor = cores[Math.floor(Math.random() * cores.length)];

      sala.baralho.unshift({
        id: `emg_${Math.random().toString(36).substring(2, 10)}`,
        cor: cor,
        valor: num,
        originalCor: cor,
        originalValor: num
      });
    }
  }
}

function validarSequencia(cartas) {
  if (cartas.length === 1) return true;
  if (cartas.every(c => c.valor === cartas[0].valor)) return true;
  if (cartas.every(c => !isNaN(c.valor) && c.cor === cartas[0].cor)) {
    const crescente = cartas.every((c, i) => i === 0 ? true : parseInt(c.valor) === parseInt(cartas[i - 1].valor) + 1);
    const decrescente = cartas.every((c, i) => i === 0 ? true : parseInt(c.valor) === parseInt(cartas[i - 1].valor) - 1);
    return crescente || decrescente;
  }
  return false;
}

const salas = {};

const obterInfoJogadores = (sala) => sala.jogadores.map(j => ({
  id: j.id,
  nome: j.nome,
  avatar: j.avatar,
  avatarEstilo: j.avatarEstilo || 'avatar_padrao',
  moldura: j.moldura || 'moldura_padrao',
  temaFrente: j.temaFrente || 'frente_padrao',
  temaVerso: j.temaVerso || 'verso_padrao',
  ehVip: Boolean(j.ehVip),
  qtdCartas: sala.invisibilidadeAtiva ? null : (j.mao ? j.mao.length : 0),
  vitorias: j.vitorias || 0,
  pontos: j.pontos || 0,
  posicaoPodio: j.posicaoPodio || null,
  offline: j.offline || false,
  corEquipe: j.corEquipe || null,
  isBoss: j.isBoss || false,
  nivel: j.nivel || null,
  patente: j.patente || null,
  elo: j.elo || 0,
  pronto: Boolean(j.pronto),
  logado: Boolean(j.uid)
}));

const emitirConfigSala = (sala) => {
  io.to(sala.id).emit('config_sala_atualizada', {
    regras: sala.regras,
    formato: sala.formato,
    totalPartidas: sala.totalPartidas,
    partidaAtual: sala.partidaAtual,
    modoLiga: Boolean(sala.modoLiga),
    nomeLiga: sala.nomeLiga,
    emDesempate: sala.emDesempate || false,
    nomesEmpatados: sala.nomesEmpatados || [],
    ligaFinalizada: sala.ligaFinalizada || false,
    modoRanqueada: Boolean(sala.modoRanqueada),
    emFila: Boolean(sala.emFila)
  });
};

// ==========================================
// FUNÇÕES DE MATCHMAKING DO RANKAOS
// ==========================================

function obterChaveFila(regras, formato) {
  return `${regras}_${formato}`;
}

function notificarFila(chaveFila) {
  const fila = filasRanqueadas[chaveFila];
  if (!fila) return;

  filasRanqueadas[chaveFila] = fila.filter(codigo => salas[codigo] && salas[codigo].emFila);
  const totalJogadoresNaFila = filasRanqueadas[chaveFila].reduce(
    (acc, codigo) => acc + (salas[codigo]?.jogadores.length || 0),
    0
  );

  filasRanqueadas[chaveFila].forEach(codigo => {
    io.to(codigo).emit('status_fila_ranqueada', {
      emFila: true,
      naFila: totalJogadoresNaFila,
      necessario: 4
    });
  });
}

function sairDaFilaRanqueada(sala) {
  if (!sala || !sala.modoRanqueada) return;
  const chave = obterChaveFila(sala.regras, sala.formato);
  if (filasRanqueadas[chave]) {
    filasRanqueadas[chave] = filasRanqueadas[chave].filter(c => c !== sala.id);
    notificarFila(chave);
  }
  sala.emFila = false;
  io.to(sala.id).emit('status_fila_ranqueada', {
    emFila: false,
    naFila: 0,
    necessario: 4
  });
  emitirConfigSala(sala);
}

function tentarFormarPartidaRanqueada(chaveFila) {
  const fila = filasRanqueadas[chaveFila];
  if (!fila) return;

  filasRanqueadas[chaveFila] = fila.filter(c => salas[c] && salas[c].emFila);
  const filaAtual = filasRanqueadas[chaveFila];

  const isDuplas = chaveFila.endsWith('_duplas');
  const qtdPreLobbiesNecessarios = isDuplas ? 2 : 4;

  if (filaAtual.length < qtdPreLobbiesNecessarios) {
    notificarFila(chaveFila);
    return;
  }

  const codigosSelecionados = filaAtual.splice(0, qtdPreLobbiesNecessarios);
  const preLobbies = codigosSelecionados.map(c => salas[c]);

  const regras = preLobbies[0].regras;
  const formato = preLobbies[0].formato;
  const codigoPartida = `RK${Math.floor(1000 + Math.random() * 9000)}`;

  let jogadoresPartida = [];

  if (isDuplas) {
    const d1 = preLobbies[0].jogadores;
    const d2 = preLobbies[1].jogadores;
    const ordenados = [
      { ...d1[0], preLobbyId: preLobbies[0].id, corEquipe: '#ff4757' },
      { ...d2[0], preLobbyId: preLobbies[1].id, corEquipe: '#3498db' },
      { ...d1[1], preLobbyId: preLobbies[0].id, corEquipe: '#ff4757' },
      { ...d2[1], preLobbyId: preLobbies[1].id, corEquipe: '#3498db' }
    ];
    jogadoresPartida = ordenados.map(j => ({
      ...j,
      mao: [],
      disseUno: false,
      vitorias: 0,
      pontos: 0,
      posicaoPodio: null,
      offline: false,
      abandonou: false,
      isBoss: false,
      pronto: false
    }));
  } else {
    jogadoresPartida = preLobbies.map(pl => ({
      ...pl.jogadores[0],
      preLobbyId: pl.id,
      mao: [],
      disseUno: false,
      vitorias: 0,
      pontos: 0,
      posicaoPodio: null,
      offline: false,
      abandonou: false,
      corEquipe: null,
      isBoss: false,
      pronto: false
    }));
  }

  preLobbies.forEach(pl => {
    pl.emFila = false;
    pl.status = 'em_partida_ranqueada';
    pl.jogadores.forEach(j => { j.pronto = false; });
  });

  salas[codigoPartida] = {
    id: codigoPartida,
    status: 'encontrada',
    regras,
    formato,
    modoLiga: false,
    nomeLiga: '',
    totalPartidas: 1,
    partidaAtual: 1,
    ligaFinalizada: false,
    emDesempate: false,
    empatadosIds: [],
    nomesEmpatados: [],
    podioAtual: [],
    modoRanqueada: true,
    emFila: false,
    resolvendoEfeitoCarta: null,
    eventoAleatorioEmCurso: false,
    iniciadaEm: null,
    totalJogadas: 0,
    jogadores: jogadoresPartida
  };

  const salaPartida = salas[codigoPartida];

  jogadoresPartida.forEach(j => {
    const sock = io.sockets.sockets.get(j.id);
    if (sock) {
      sock.join(codigoPartida);
    }
  });

  notificarFila(chaveFila);

  io.to(codigoPartida).emit('partida_ranqueada_encontrada', {
    codigoSala: codigoPartida,
    regras,
    formato,
    jogadores: obterInfoJogadores(salaPartida)
  });

  setTimeout(() => {
    if (!salas[codigoPartida]) return;
    iniciarFluxoPartida(salaPartida);
  }, 3000);
}

function entrarNaFilaRanqueada(sala) {
  if (!sala || !sala.modoRanqueada || sala.emFila) return;
  const chave = obterChaveFila(sala.regras, sala.formato);
  if (!filasRanqueadas[chave]) filasRanqueadas[chave] = [];

  sala.emFila = true;
  if (!filasRanqueadas[chave].includes(sala.id)) {
    filasRanqueadas[chave].push(sala.id);
  }
  emitirConfigSala(sala);
  tentarFormarPartidaRanqueada(chave);
}

function iniciarFluxoPartida(sala) {
  sala.podioAtual = [];
  sala.resolvendoEfeitoCarta = null;
  sala.eventoAleatorioEmCurso = false;
  sala.invisibilidadeAtiva = false;
  sala.jogadores.forEach(j => { j.posicaoPodio = null; });

  if (sala.regras === 'boss') {
    const sorteadoIndex = Math.floor(Math.random() * sala.jogadores.length);
    sala.jogadores.forEach((j, i) => j.isBoss = (i === sorteadoIndex));
    sala.jogadaBossAtiva = 1;
    sala.pulosAcumulados = 0;
    sala.turnoIndex = sorteadoIndex;
  } else {
    sala.turnoIndex = Math.floor(Math.random() * sala.jogadores.length);
    sala.jogadores.forEach(j => j.isBoss = false);
  }

  sala.status = 'sorteando';
  io.to(sala.id).emit('sorteando_primeiro_jogador', sala.jogadores[sala.turnoIndex].id);

  setTimeout(() => {
    if (!salas[sala.id]) return;
    sala.status = 'jogando';
    if (!sala.modoLiga || sala.partidaAtual === 1) {
      sala.iniciadaEm = Date.now();
      sala.totalJogadas = 0;
    }
    sala.baralho = criarBaralho(sala.regras);
    sala.mesa = [];

    sala.jogadores.forEach(jogador => {
      const qtd = (sala.regras === 'boss' && jogador.isBoss) ? 20 : 7;
      garantirBaralho(sala, qtd);
      jogador.mao = sala.baralho.splice(0, qtd);
      jogador.disseUno = false;
    });

    const indexCartaValida = sala.baralho.findIndex(c => !isNaN(c.valor) && c.cor !== 'preto');
    let cartaTopo = sala.baralho.splice(indexCartaValida, 1)[0];
    sala.mesa.push(cartaTopo);
    sala.sentido = 1;
    sala.comprouNestaRodada = false;
    sala.comprasAcumuladas = 0;
    sala.eventoBateMesa = { ativo: false, jogadoresQueBateram: [], punicao: 0 };

    sala.jogadores.forEach(jogador => {
      if (!jogador.isBot && !jogador.offline) {
        io.to(jogador.id).emit('partida_iniciada', {
          minhaMao: jogador.mao,
          cartaMesa: cartaTopo,
          turnoAtual: sala.jogadores[sala.turnoIndex].id,
          sentido: sala.sentido,
          comprouNestaRodada: sala.comprouNestaRodada,
          comprasAcumuladas: sala.comprasAcumuladas,
          infoJogadores: obterInfoJogadores(sala),
          resetarTempo: true,
          jogadaBossAtiva: sala.jogadaBossAtiva || 1,
          invisibilidadeAtiva: Boolean(sala.invisibilidadeAtiva)
        });
      }
    });

    agendarTurnoBot(sala);
    agendarTurnoSeguranca(sala);

    if (sala.regras === 'kaos_aleatorio') {
      agendarEventoAleatorio(sala);
    }
  }, 3500);
}

// ==========================================
// DISTRIBUIÇÃO DE XP, ELO E MISSÕES
// ==========================================

async function registrarMissoesVencedores(sala, vencedoresIds = [], { venceuPartida = true, venceuTorneio = false } = {}) {
  try {
    for (const vencedorId of vencedoresIds) {
      const jogador = sala.jogadores.find(j => j.id === vencedorId);
      if (!jogador || jogador.isBot || !jogador.uid || jogador.offline || jogador.abandonou) continue;

      const missoesAtualizadas = await registrarProgressoMissoes(jogador.uid, {
        regras: sala.regras,
        modoLiga: Boolean(sala.modoLiga),
        venceuPartida,
        venceuTorneio
      });

      if (missoesAtualizadas) {
        const sock = io.sockets.sockets.get(jogador.id);
        if (sock && sock.userProfile) {
          sock.userProfile.missoes = missoesAtualizadas;
        }
        io.to(jogador.id).emit('missoes_atualizadas', missoesAtualizadas);
      }
    }
  } catch (err) {
    console.error('Erro ao registrar progresso de missões:', err.message);
  }
}

async function distribuirXpEAtualizarPerfis(sala, opcoes) {
  try {
    const resultados = await processarXpPartida(sala, opcoes);
    if (!resultados) return;

    if (resultados.motivoBloqueio) {
      sala.jogadores.forEach(j => {
        if (!j.isBot && j.uid && !j.offline) {
          io.to(j.id).emit('xp_ganho', { xpGanho: 0, aviso: resultados.motivoBloqueio });
        }
      });
      return;
    }

    let houveMudancaNivel = false;
    Object.entries(resultados).forEach(([socketId, res]) => {
      const jogador = sala.jogadores.find(j => j.id === socketId);
      if (jogador) {
        if (jogador.nivel !== res.nivel) houveMudancaNivel = true;
        jogador.nivel = res.nivel;
      }
      const sock = io.sockets.sockets.get(socketId);
      if (sock && sock.userProfile) {
        sock.userProfile.xp = res.novoXpTotal;
        sock.userProfile.nivel = res.nivel;
        sock.userProfile.xpAtualNoNivel = res.xpAtualNoNivel;
        sock.userProfile.xpNecessario = res.xpNecessario;
        io.to(socketId).emit('perfil_atualizado', sock.userProfile);
      }
      io.to(socketId).emit('xp_ganho', res);
    });

    if (houveMudancaNivel) {
      io.to(sala.id).emit('atualizar_jogadores', obterInfoJogadores(sala));
    }
  } catch (err) {
    console.error('Erro ao distribuir XP:', err.message);
  }
}

async function distribuirEloRanqueada(sala, opcoes) {
  if (!sala.modoRanqueada) return;
  try {
    const resultados = await processarEloRanqueada(sala, opcoes);
    if (!resultados) return;

    if (resultados.motivoBloqueio) {
      sala.jogadores.forEach(j => {
        if (!j.isBot && j.uid && !j.offline) {
          io.to(j.id).emit('elo_atualizado', { variacao: 0, aviso: resultados.motivoBloqueio });
        }
      });
      return;
    }

    Object.entries(resultados).forEach(([socketId, res]) => {
      const jogador = sala.jogadores.find(j => j.id === socketId);
      if (jogador) {
        jogador.elo = res.novoElo;
        jogador.patente = res.novaPatente;
      }

      if (jogador?.preLobbyId && salas[jogador.preLobbyId]) {
        const jogPreLobby = salas[jogador.preLobbyId].jogadores.find(p => p.id === socketId);
        if (jogPreLobby) {
          jogPreLobby.elo = res.novoElo;
          jogPreLobby.patente = res.novaPatente;
        }
      }

      const sock = io.sockets.sockets.get(socketId);
      if (sock && sock.userProfile) {
        sock.userProfile.elo = res.novoElo;
        sock.userProfile.patente = res.novaPatente;
        io.to(socketId).emit('perfil_atualizado', sock.userProfile);
      }
      io.to(socketId).emit('elo_atualizado', res);
    });

    invalidarCacheRanking();
    const rankingAtualizado = await obterRankingTemporada(true);
    io.emit('ranking_temporada_atualizado', rankingAtualizado);

  } catch (err) {
    console.error('Erro ao distribuir Elo:', err.message);
  }
}

function emitirAtualizacao(sala, resetarTempo = true) {
  sala.jogadores.forEach(jogador => {
    if (!jogador.offline && !jogador.isBot) {
      io.to(jogador.id).emit('estado_atualizado', {
        minhaMao: jogador.mao, cartaMesa: sala.mesa[sala.mesa.length - 1],
        turnoAtual: sala.jogadores[sala.turnoIndex].id, sentido: sala.sentido,
        comprouNestaRodada: sala.comprouNestaRodada, comprasAcumuladas: sala.comprasAcumuladas,
        infoJogadores: obterInfoJogadores(sala), resetarTempo: resetarTempo, jogadaBossAtiva: sala.jogadaBossAtiva || 1,
        invisibilidadeAtiva: Boolean(sala.invisibilidadeAtiva)
      });
    }
  });

  const humanoVulneravel = sala.jogadores.find(j => !j.posicaoPodio && j.mao.length === 1 && !j.disseUno && !j.isBot);
  const algumBot = sala.jogadores.find(j => !j.posicaoPodio && j.isBot);
  if (humanoVulneravel && algumBot) {
    setTimeout(() => {
      if (salas[sala.id] && salas[sala.id].status === 'jogando') {
        const alvo = salas[sala.id].jogadores.find(j => j.id === humanoVulneravel.id);
        if (alvo && !alvo.posicaoPodio && alvo.mao.length === 1 && !alvo.disseUno) efetuarKaos(salas[sala.id], algumBot);
      }
    }, 1500);
  }

  if (sala.botTimer) clearTimeout(sala.botTimer);
  agendarTurnoBot(sala);
  if (resetarTempo) {
    if (sala.turnoTimer) clearTimeout(sala.turnoTimer);
    if (!sala.eventoBateMesa?.ativo) agendarTurnoSeguranca(sala);
  }
}

// ==========================================
// FUNÇÕES DO KAOS ALEATÓRIO (EVENTOS GLOBAIS)
// ==========================================

function agendarEventoAleatorio(sala) {
  if (sala.status !== 'jogando' || sala.regras !== 'kaos_aleatorio') return;
  if (sala.eventoAleatorioTimer) clearTimeout(sala.eventoAleatorioTimer);

  sala.eventoAleatorioTimer = setTimeout(() => dispararEventoAleatorio(sala), 50000);
}

function dispararEventoAleatorio(sala) {
  if (sala.status !== 'jogando') return;

  if ((sala.eventoBateMesa && sala.eventoBateMesa.ativo) || sala.resolvendoEfeitoCarta) {
    if (sala.eventoAleatorioTimer) clearTimeout(sala.eventoAleatorioTimer);
    sala.eventoAleatorioTimer = setTimeout(() => dispararEventoAleatorio(sala), 1500);
    return;
  }

  sala.eventoAleatorioEmCurso = true;

  if (sala.turnoTimer) clearTimeout(sala.turnoTimer);
  if (sala.botTimer) clearTimeout(sala.botTimer);

  const cartaTopo = sala.mesa[sala.mesa.length - 1];
  if (cartaTopo && cartaTopo.cor === 'preto') {
    const coresValidas = ['vermelho', 'azul', 'verde', 'amarelo'];
    cartaTopo.cor = coresValidas[Math.floor(Math.random() * coresValidas.length)];
  }

  const eventos = [
    { id: 'inverter', titulo: "🔄 MUNDO INVERTIDO!", descricao: "O sentido do jogo foi invertido." },
    { id: 'passar_mao', titulo: "👐 TROCA-TROCA (LÁ ELE!)", descricao: "Todos passam a sua mão para o jogador ao lado." },
    { id: 'comprar_4', titulo: "🌧️ CHUVA DE CARTAS!", descricao: "Todos compram 4 cartas!" },
    { id: 'igualar', titulo: "⚖️ BALANCEAMENTO!", descricao: "As mãos de todos os jogadores serão igualadas para a maior ou menor quantidade na mesa!" },
    { id: 'espiar', titulo: "👀 FIQUE DE OLHO!", descricao: "Espie as cartas do próximo jogador!" },
    { id: 'presente', titulo: "😈 PRESENTE KAÓTICO!", descricao: "Todos recebem uma carta de compra!" },
    { id: 'descarte_metade', titulo: "🗑️ QUEIMA DE ESTOQUE!", descricao: "Todos descartam metade de suas cartas!" },
    { id: 'invisibilidade', titulo: "👻 INVISIBILIDADE!", descricao: "Ninguém vê as cartas nem a quantidade dos outros até o próximo evento!" }
  ];

  const evento = eventos[Math.floor(Math.random() * eventos.length)];
  io.to(sala.id).emit('evento_aleatorio_iniciado', evento);

  setTimeout(() => {
    if (!salas[sala.id]) return;
    executarEventoAleatorio(sala, evento.id);
    sala.eventoAleatorioEmCurso = false;
    io.to(sala.id).emit('evento_aleatorio_concluido');

    if (sala.status === 'jogando') {
      emitirAtualizacao(sala, true);
      agendarEventoAleatorio(sala);
    }
  }, 5000);
}

function executarEventoAleatorio(sala, eventoId) {
  const ativos = sala.jogadores.filter(j => !j.posicaoPodio);
  if (ativos.length === 0) return;

  // Desativa invisibilidade anterior ao disparar qualquer novo evento
  sala.invisibilidadeAtiva = false;

  if (eventoId === 'invisibilidade') {
    sala.invisibilidadeAtiva = true;
  } else if (eventoId === 'inverter') {
    sala.sentido *= -1;
  } else if (eventoId === 'passar_mao') {
    if (ativos.length > 1) {
      const maosAntigas = ativos.map(j => [...j.mao]);
      ativos.forEach((j, i) => {
        j.mao = maosAntigas[((i - sala.sentido) % ativos.length + ativos.length) % ativos.length];
      });
    }
  } else if (eventoId === 'comprar_4') {
    ativos.forEach(j => {
      garantirBaralho(sala, 4);
      for (let i = 0; i < 4; i++) { if (sala.baralho.length > 0) j.mao.push(sala.baralho.pop()); }
    });
  } else if (eventoId === 'igualar') {
    const opcao = Math.random() > 0.5 ? 'maior' : 'menor';
    if (opcao === 'menor') {
      const menor = Math.min(...ativos.map(j => j.mao.length));
      let removidas = [];
      ativos.forEach(j => { while (j.mao.length > menor) removidas.push(j.mao.pop()); });
      removidas.forEach(c => { c.cor = c.originalCor; c.valor = c.originalValor; });
      sala.baralho = removidas.concat(sala.baralho);
    } else {
      const maior = Math.max(...ativos.map(j => j.mao.length));
      ativos.forEach(j => {
        garantirBaralho(sala, maior - j.mao.length);
        while (j.mao.length < maior && sala.baralho.length > 0) j.mao.push(sala.baralho.pop());
      });
    }
  } else if (eventoId === 'espiar') {
    ativos.forEach((j, i) => {
      if (!j.isBot && !j.offline && ativos.length > 1) {
        const proximoIndex = ((i + sala.sentido) % ativos.length + ativos.length) % ativos.length;
        const proximo = ativos[proximoIndex];
        io.to(j.id).emit('olhar_cartas_lado', { nome: proximo.nome, cartas: proximo.mao });
      }
    });
  } else if (eventoId === 'presente') {
    ativos.forEach(j => {
      let cartaEncontrada = null;

      const indexBaralho = sala.baralho.findIndex(c => c.originalValor === '+2' || c.originalValor === '+4');
      if (indexBaralho !== -1) {
        cartaEncontrada = sala.baralho.splice(indexBaralho, 1)[0];
      }

      if (!cartaEncontrada) {
        const indexMesa = sala.mesa.findIndex((c, i) => i < sala.mesa.length - 1 && (c.originalValor === '+2' || c.originalValor === '+4'));
        if (indexMesa !== -1) {
          cartaEncontrada = sala.mesa.splice(indexMesa, 1)[0];
          cartaEncontrada.cor = cartaEncontrada.originalCor;
          cartaEncontrada.valor = cartaEncontrada.originalValor;
        }
      }

      if (!cartaEncontrada) {
        const tipo = Math.random() > 0.5 ? '+2' : '+4';
        const cor = tipo === '+4' ? 'preto' : ['vermelho', 'azul', 'verde', 'amarelo'][Math.floor(Math.random() * 4)];

        cartaEncontrada = {
          id: `emg_pres_${Math.random().toString(36).substring(2, 10)}`,
          cor: cor,
          valor: tipo,
          originalCor: cor,
          originalValor: tipo
        };
      }

      j.mao.push(cartaEncontrada);
    });
  } else if (eventoId === 'descarte_metade') {
    let todasDescartadas = [];
    ativos.forEach(j => {
      if (j.mao.length > 1) {
        const qtdDescarte = Math.floor(j.mao.length / 2);

        for (let i = 0; i < qtdDescarte; i++) {
          const randomIndex = Math.floor(Math.random() * j.mao.length);
          const carta = j.mao.splice(randomIndex, 1)[0];
          carta.cor = carta.originalCor;
          carta.valor = carta.originalValor;
          todasDescartadas.push(carta);
        }
      }
    });

    for (let i = todasDescartadas.length - 1; i > 0; i--) {
      const k = Math.floor(Math.random() * (i + 1));
      [todasDescartadas[i], todasDescartadas[k]] = [todasDescartadas[k], todasDescartadas[i]];
    }
    sala.baralho = todasDescartadas.concat(sala.baralho);
  }
}

// ==========================================

function proximoIndexAtivo(sala, indexBase, passos) {
  const total = sala.jogadores.length;
  let atual = indexBase;
  let passosRestantes = passos;
  let seguranca = 0;

  while (passosRestantes > 0 && seguranca < total * 10) {
    atual = ((atual + sala.sentido) % total + total) % total;
    if (!sala.jogadores[atual].posicaoPodio) {
      passosRestantes--;
    }
    seguranca++;
  }
  return atual;
}

function avancarTurno(sala, pulosExtras = 0) {
  const jogadorAtual = sala.jogadores[sala.turnoIndex];
  const pulosTotal = 1 + pulosExtras + (sala.pulosAcumulados || 0);

  if (sala.regras === 'boss' && jogadorAtual.isBoss) {
    if (sala.jogadaBossAtiva === 1) {
      sala.jogadaBossAtiva = 2;
      sala.pulosAcumulados = (sala.pulosAcumulados || 0) + pulosExtras;
      sala.comprouNestaRodada = false;
      emitirAtualizacao(sala, true);
      return;
    } else {
      sala.jogadaBossAtiva = 1;
      sala.pulosAcumulados = 0;
    }
  } else {
    sala.pulosAcumulados = 0;
  }

  sala.turnoIndex = proximoIndexAtivo(sala, sala.turnoIndex, pulosTotal);
  sala.comprouNestaRodada = false;

  if (sala.regras === 'boss' && sala.jogadores[sala.turnoIndex].isBoss) sala.jogadaBossAtiva = 1;

  emitirAtualizacao(sala, true);
}

function finalizarPartidaLiga(sala, venceuDesempate = false) {
  sala.status = 'finalizado';
  sala.resolvendoEfeitoCarta = null;
  sala.eventoAleatorioEmCurso = false;
  sala.invisibilidadeAtiva = false;
  sala.eventoBateMesa = { ativo: false, jogadoresQueBateram: [], punicao: 0 };
  if (sala.botTimer) clearTimeout(sala.botTimer);
  if (sala.turnoTimer) clearTimeout(sala.turnoTimer);
  if (sala.eventoAleatorioTimer) clearTimeout(sala.eventoAleatorioTimer);

  const vencedoresRodada = sala.jogadores.filter(j => j.posicaoPodio === 1).map(j => j.id);
  if (vencedoresRodada.length > 0) {
    registrarMissoesVencedores(sala, vencedoresRodada, { venceuPartida: true, venceuTorneio: false });
  }

  const ehUltimaPartida = venceuDesempate || sala.partidaAtual >= sala.totalPartidas;

  if (ehUltimaPartida) {
    if (sala.formato === 'duplas') {
      const duplas = [0, 1, 2].map(i => {
        const j1 = sala.jogadores[i];
        const j2 = sala.jogadores[i + 3];
        return {
          j1,
          j2,
          nomes: [j1.nome, j2.nome],
          pontos: j1.pontos || 0
        };
      }).sort((a, b) => b.pontos - a.pontos);

      if (!venceuDesempate && duplas.length > 1 && duplas[0].pontos === duplas[1].pontos) {
        const maiorPontuacao = duplas[0].pontos;
        const duplasEmpatadas = duplas.filter(d => d.pontos === maiorPontuacao);
        sala.emDesempate = true;
        sala.empatadosIds = duplasEmpatadas.flatMap(d => [d.j1.id, d.j2.id]);
        sala.nomesEmpatados = duplasEmpatadas.map(d => `${d.j1.nome} & ${d.j2.nome}`);

        emitirConfigSala(sala);
        io.to(sala.id).emit('fim_de_jogo', `⚖️ EMPATE NA LIDERANÇA (${maiorPontuacao} pts)! Empatados: ${sala.nomesEmpatados.join(' vs ')}. Próxima partida é MORTE SÚBITA: a primeira dupla empatada a bater vence a Liga!`);
        io.to(sala.id).emit('atualizar_jogadores', obterInfoJogadores(sala));
        return;
      }

      sala.ligaFinalizada = true;
      sala.emDesempate = false;
      sala.empatadosIds = [];
      sala.nomesEmpatados = [];
      emitirConfigSala(sala);

      io.to(sala.id).emit('fim_da_liga', {
        nomeLiga: sala.nomeLiga,
        formato: 'duplas',
        campeoes: duplas[0].nomes,
        pontosCampeao: duplas[0].pontos,
        ranking: duplas.map((d, idx) => ({ pos: idx + 1, nome: `${d.j1.nome} & ${d.j2.nome}`, pontos: d.pontos }))
      });

      const podioLiga = duplas.map((d, idx) => ({ lugar: idx + 1, ids: [d.j1.id, d.j2.id] }));
      const campeoesIds = [duplas[0].j1.id, duplas[0].j2.id];
      distribuirXpEAtualizarPerfis(sala, {
        vencedoresIds: campeoesIds,
        tipo: 'liga',
        podioLiga
      });
      registrarMissoesVencedores(sala, campeoesIds, { venceuPartida: false, venceuTorneio: true });
    } else {
      const rankingSolo = [...sala.jogadores].sort((a, b) => (b.pontos || 0) - (a.pontos || 0));

      if (!venceuDesempate && rankingSolo.length > 1 && (rankingSolo[0].pontos || 0) === (rankingSolo[1].pontos || 0)) {
        const maiorPontuacao = rankingSolo[0].pontos || 0;
        const jogadoresEmpatados = rankingSolo.filter(j => (j.pontos || 0) === maiorPontuacao);
        sala.emDesempate = true;
        sala.empatadosIds = jogadoresEmpatados.map(j => j.id);
        sala.nomesEmpatados = jogadoresEmpatados.map(j => j.nome);

        emitirConfigSala(sala);
        io.to(sala.id).emit('fim_de_jogo', `⚖️ EMPATE NA LIDERANÇA (${maiorPontuacao} pts)! Empatados: ${sala.nomesEmpatados.join(' vs ')}. Próxima partida é MORTE SÚBITA: o primeiro empatado a bater vence a Liga!`);
        io.to(sala.id).emit('atualizar_jogadores', obterInfoJogadores(sala));
        return;
      }

      sala.ligaFinalizada = true;
      sala.emDesempate = false;
      sala.empatadosIds = [];
      sala.nomesEmpatados = [];
      emitirConfigSala(sala);

      io.to(sala.id).emit('fim_da_liga', {
        nomeLiga: sala.nomeLiga,
        formato: 'pvp',
        campeoes: [rankingSolo[0].nome],
        pontosCampeao: rankingSolo[0].pontos || 0,
        ranking: rankingSolo.map((j, idx) => ({ pos: idx + 1, nome: j.nome, pontos: j.pontos || 0 }))
      });

      const podioLiga = rankingSolo.slice(0, 3).map((j, idx) => ({ lugar: idx + 1, ids: [j.id] }));
      const campeoesIds = [rankingSolo[0].id];
      distribuirXpEAtualizarPerfis(sala, {
        vencedoresIds: campeoesIds,
        tipo: 'liga',
        podioLiga
      });
      registrarMissoesVencedores(sala, campeoesIds, { venceuPartida: false, venceuTorneio: true });
    }
  } else {
    sala.partidaAtual += 1;
    emitirConfigSala(sala);
    const resumoRodada = sala.podioAtual.map(p => `${p.lugar}º ${p.nomes} (+${p.pontos})`).join(' | ');
    io.to(sala.id).emit('fim_de_jogo', `Fim da Rodada! ${resumoRodada}`);
  }

  io.to(sala.id).emit('atualizar_jogadores', obterInfoJogadores(sala));
}

function estourarTempo(sala, jogador) {
  if (!sala || sala.status !== 'jogando') return;
  const jogadorDaVez = sala.jogadores[sala.turnoIndex];
  if (!jogadorDaVez || jogadorDaVez.id !== jogador.id) return;

  if ((sala.eventoBateMesa && sala.eventoBateMesa.ativo) || sala.eventoAleatorioEmCurso) {
    agendarTurnoSeguranca(sala, 2000);
    return;
  }

  sala.resolvendoEfeitoCarta = null;
  io.to(jogador.id).emit('cancelar_modal_efeito');

  if (jogador.posicaoPodio) {
    avancarTurno(sala, 0);
    return;
  }

  if (sala.comprasAcumuladas > 0) {
    const qtd = sala.comprasAcumuladas;
    garantirBaralho(sala, qtd);
    for (let i = 0; i < qtd; i++) {
      if (sala.baralho.length > 0) jogador.mao.push(sala.baralho.pop());
    }
    jogador.disseUno = false;
    sala.comprasAcumuladas = 0;
  } else if (!sala.comprouNestaRodada) {
    garantirBaralho(sala, 1);
    if (sala.baralho.length > 0) jogador.mao.push(sala.baralho.pop());
    jogador.disseUno = false;
  }

  io.to(sala.id).emit('erro', `O tempo de ${jogador.nome} esgotou-se!`);
  avancarTurno(sala, 0);
}

function agendarTurnoSeguranca(sala, tempoMs = 25000) {
  if (sala.turnoTimer) clearTimeout(sala.turnoTimer);
  if (sala.status !== 'jogando') return;
  const jogadorAtual = sala.jogadores[sala.turnoIndex];
  if (!jogadorAtual) return;
  sala.turnoTimer = setTimeout(() => estourarTempo(sala, jogadorAtual), tempoMs);
}

function agendarTurnoBot(sala) {
  if (sala.status !== 'jogando') return;
  const jogadorAtual = sala.jogadores[sala.turnoIndex];
  if (!jogadorAtual || jogadorAtual.posicaoPodio || (!jogadorAtual.isBot && !jogadorAtual.offline)) return;
  const tempoPensamento = Math.floor(Math.random() * 1500) + 1000;
  sala.botTimer = setTimeout(() => executarTurnoBot(sala, jogadorAtual), tempoPensamento);
}

function executarTurnoBot(sala, bot) {
  if (sala.status !== 'jogando' || sala.jogadores[sala.turnoIndex].id !== bot.id || bot.posicaoPodio) return;
  const cartaMesa = sala.mesa[sala.mesa.length - 1];
  let cartasValidas = [];
  const isMesaEscolherNumero = cartaMesa.originalValor === 'escolher_numero';

  if (sala.comprasAcumuladas > 0) {
    cartasValidas = bot.mao.filter(c => (c.valor === '+2' || c.valor === '+3' || c.valor === '+4' || c.valor === '+6') && (c.cor === 'preto' || c.cor === cartaMesa.cor || c.valor === cartaMesa.valor));
  } else {
    cartasValidas = bot.mao.filter(c => {
      const isEfeito = ['bloqueio', 'inverter', '+2', '+3', '+4', '+6', 'espiar', 'igualar', 'reinicio', 'escolher_numero', 'coringa'].includes(c.originalValor);
      return (c.cor === 'preto' || c.cor === cartaMesa.cor || c.valor === cartaMesa.valor) || (isMesaEscolherNumero && isEfeito);
    });
  }

  if (cartasValidas.length > 0) {
    cartasValidas.sort((a, b) => (a.cor === 'preto' ? 1 : -1));
    const escolhida = cartasValidas[0];
    let combo = [escolhida];
    if (escolhida.cor !== 'preto' && !['+2', '+3'].includes(escolhida.valor)) combo = [escolhida, ...bot.mao.filter(c => c.valor === escolhida.valor && c.id !== escolhida.id && c.cor !== 'preto')];

    let novaCor = null, alvoTroca = null, alvoOpcao = null, alvoNumero = null;
    if (escolhida.cor === 'preto' && escolhida.valor !== 'escolher_numero') {
      const contagem = { 'vermelho': 0, 'azul': 0, 'verde': 0, 'amarelo': 0 };
      bot.mao.forEach(c => { if (contagem[c.cor] !== undefined) contagem[c.cor]++; });
      novaCor = Object.keys(contagem).reduce((a, b) => contagem[a] > contagem[b] ? a : b);
    }
    if (escolhida.valor === '0' || escolhida.valor === 'espiar') {
      let oponentes = sala.jogadores.filter(j => j.id !== bot.id && !j.posicaoPodio).sort((a, b) => a.mao.length - b.mao.length);
      if (oponentes.length > 0) alvoTroca = oponentes[0].id;
      else if (escolhida.valor === '0') alvoTroca = 'ninguem';
    }
    if (escolhida.valor === 'igualar') alvoOpcao = bot.mao.length > 4 ? 'menor' : 'maior';
    if (escolhida.valor === 'escolher_numero') alvoNumero = Math.floor(Math.random() * 10).toString();
    if (bot.mao.length - combo.length === 1) { bot.disseUno = true; io.to(sala.id).emit('erro', `${bot.nome} GRITOU KAOS!`); }
    efetuarJogada(sala, bot, combo, novaCor, alvoTroca, alvoOpcao, alvoNumero);
  } else {
    if (sala.comprouNestaRodada) efetuarPassagem(sala, bot);
    else efetuarCompra(sala, bot);
  }
}

function efetuarJogada(sala, jogador, cartas, novaCor, alvoTroca, alvoOpcao, alvoNumero) {
  if (!sala || sala.status !== 'jogando' || !jogador || jogador.posicaoPodio || sala.jogadores[sala.turnoIndex].id !== jogador.id) return;

  sala.resolvendoEfeitoCarta = null;

  if (sala.eventoAleatorioEmCurso) {
    io.to(jogador.id).emit('cancelar_modal_efeito');
    return;
  }
  if (sala.eventoBateMesa && sala.eventoBateMesa.ativo) return io.to(jogador.id).emit('erro', 'Aguarde o fim do evento do 9!');
  if (!cartas || cartas.length === 0) return;

  const cartaMesa = sala.mesa[sala.mesa.length - 1];
  const primeiraCarta = cartas[0];
  const isEfeito = ['bloqueio', 'inverter', '+2', '+3', '+4', '+6', 'espiar', 'igualar', 'reinicio', 'escolher_numero', 'coringa'].includes(primeiraCarta.originalValor);

  if (!(primeiraCarta.cor === 'preto' || primeiraCarta.cor === cartaMesa.cor || primeiraCarta.valor === cartaMesa.valor || (cartaMesa.originalValor === 'escolher_numero' && isEfeito))) {
    return io.to(jogador.id).emit('erro', 'A primeira carta não combina com a mesa!');
  }
  if (sala.comprasAcumuladas > 0 && !['+2', '+3', '+4', '+6'].includes(primeiraCarta.valor)) return io.to(jogador.id).emit('erro', `Jogue uma carta de compra ou compre ${sala.comprasAcumuladas} cartas.`);
  if (!validarSequencia(cartas)) return io.to(jogador.id).emit('erro', 'Sequência inválida!');

  sala.totalJogadas = (sala.totalJogadas || 0) + 1;

  if (cartas.length === 2) {
    const valoresJogados = cartas.map(c => c.originalValor?.toString()).sort();
    if (valoresJogados[0] === '6' && valoresJogados[1] === '7') {
      io.to(sala.id).emit('efeito_67', { jogador: jogador.nome });
    }
  }

  cartas.forEach(cartaJogada => {
    const index = jogador.mao.findIndex(c => c.id === cartaJogada.id);
    if (index !== -1) jogador.mao.splice(index, 1);
    sala.mesa.push({
      ...cartaJogada,
      temaFrente: jogador.temaFrente || 'frente_padrao'
    });
  });

  const zerouMao = jogador.mao.length === 0;
  let encerrouPartidaNaJogada = false;

  if (zerouMao) {
    if (sala.modoLiga) {
      if (sala.emDesempate) {
        const ehEmpatado = sala.empatadosIds && sala.empatadosIds.includes(jogador.id);
        if (ehEmpatado) {
          if (sala.formato === 'duplas') {
            const idx = sala.jogadores.findIndex(j => j.id === jogador.id);
            const parceiro = sala.jogadores[(idx + 3) % 6];
            jogador.posicaoPodio = 1;
            jogador.pontos = (jogador.pontos || 0) + 1000;
            jogador.mao = [];
            if (parceiro) {
              parceiro.posicaoPodio = 1;
              parceiro.pontos = (parceiro.pontos || 0) + 1000;
              parceiro.mao = [];
            }
          } else {
            jogador.posicaoPodio = 1;
            jogador.pontos = (jogador.pontos || 0) + 1000;
          }
          finalizarPartidaLiga(sala, true);
          return;
        } else {
          if (sala.formato === 'duplas') {
            const idx = sala.jogadores.findIndex(j => j.id === jogador.id);
            const parceiro = sala.jogadores[(idx + 3) % 6];
            jogador.posicaoPodio = 3;
            jogador.mao = [];
            if (parceiro) {
              parceiro.posicaoPodio = 3;
              parceiro.mao = [];
            }
            io.to(sala.id).emit('erro', `${jogador.nome} & ${parceiro?.nome} zeraram as cartas! A Morte Súbita continua entre os empatados.`);
          } else {
            jogador.posicaoPodio = 4;
            io.to(sala.id).emit('erro', `${jogador.nome} zerou as cartas! A Morte Súbita continua entre os empatados.`);
          }
        }
      } else {
        const tabelaPontos = [1000, 700, 500];
        const lugarAtual = sala.podioAtual.length + 1;
        const pontosGanhos = tabelaPontos[lugarAtual - 1] || 0;

        if (sala.formato === 'duplas') {
          const idx = sala.jogadores.findIndex(j => j.id === jogador.id);
          const parceiro = sala.jogadores[(idx + 3) % 6];

          jogador.posicaoPodio = lugarAtual;
          jogador.pontos = (jogador.pontos || 0) + pontosGanhos;
          jogador.mao = [];

          if (parceiro) {
            parceiro.posicaoPodio = lugarAtual;
            parceiro.pontos = (parceiro.pontos || 0) + pontosGanhos;
            parceiro.mao = [];
          }

          sala.podioAtual.push({ lugar: lugarAtual, nomes: `${jogador.nome} & ${parceiro?.nome}`, pontos: pontosGanhos });
          io.to(sala.id).emit('erro', `🏅 ${lugarAtual}º Lugar: ${jogador.nome} & ${parceiro?.nome} (+${pontosGanhos} pts)!`);

          if (sala.podioAtual.length >= 2) {
            const idxTerceiro = sala.jogadores.findIndex(j => !j.posicaoPodio);
            if (idxTerceiro !== -1) {
              const j3a = sala.jogadores[idxTerceiro];
              const j3b = sala.jogadores[(idxTerceiro + 3) % 6];
              const pontosTerceiro = tabelaPontos[2];

              j3a.posicaoPodio = 3;
              j3a.pontos = (j3a.pontos || 0) + pontosTerceiro;

              if (j3b && j3b.id !== j3a.id && !j3b.posicaoPodio) {
                j3b.posicaoPodio = 3;
                j3b.pontos = (j3b.pontos || 0) + pontosTerceiro;
              }

              sala.podioAtual.push({ lugar: 3, nomes: `${j3a.nome} & ${j3b?.nome}`, pontos: pontosTerceiro });
            }
            encerrouPartidaNaJogada = true;
          }
        } else {
          jogador.posicaoPodio = lugarAtual;
          jogador.pontos = (jogador.pontos || 0) + pontosGanhos;
          sala.podioAtual.push({ lugar: lugarAtual, nomes: jogador.nome, pontos: pontosGanhos });
          io.to(sala.id).emit('erro', `🏅 ${lugarAtual}º Lugar: ${jogador.nome} (+${pontosGanhos} pts)!`);

          if (sala.podioAtual.length >= 3) {
            encerrouPartidaNaJogada = true;
          }
        }
      }
    } else {
      sala.status = 'finalizado';
      sala.eventoAleatorioEmCurso = false;
      sala.invisibilidadeAtiva = false;
      if (sala.botTimer) clearTimeout(sala.botTimer);
      if (sala.turnoTimer) clearTimeout(sala.turnoTimer);
      if (sala.eventoAleatorioTimer) clearTimeout(sala.eventoAleatorioTimer);

      let vencedoresIds = [jogador.id];

      if (sala.regras === 'boss') {
        if (jogador.isBoss) {
          jogador.vitorias = (jogador.vitorias || 0) + 1;
          vencedoresIds = [jogador.id];
          io.to(sala.id).emit('fim_de_jogo', `💀 O CHEFÃO (${jogador.nome})`);
        } else {
          vencedoresIds = sala.jogadores.filter(j => !j.isBoss).map(j => j.id);
          sala.jogadores.forEach(j => { if (!j.isBoss) j.vitorias = (j.vitorias || 0) + 1; });
          io.to(sala.id).emit('fim_de_jogo', ` Os jogadores venceram o CHEFÃO!`);
        }
      } else if (sala.formato === 'duplas') {
        const parceiro = sala.jogadores[(sala.jogadores.findIndex(j => j.id === jogador.id) + sala.jogadores.length / 2) % sala.jogadores.length];
        jogador.vitorias = (jogador.vitorias || 0) + 1;
        if (parceiro) {
          parceiro.vitorias = (parceiro.vitorias || 0) + 1;
          vencedoresIds = [jogador.id, parceiro.id];
        }
        io.to(sala.id).emit('fim_de_jogo', `${jogador.nome} & ${parceiro ? parceiro.nome : 'Parceiro'}`);
      } else {
        jogador.vitorias = (jogador.vitorias || 0) + 1;
        io.to(sala.id).emit('fim_de_jogo', jogador.nome);
      }

      io.to(sala.id).emit('atualizar_jogadores', obterInfoJogadores(sala));
      distribuirXpEAtualizarPerfis(sala, { vencedoresIds, tipo: 'normal' });
      registrarMissoesVencedores(sala, vencedoresIds, { venceuPartida: true, venceuTorneio: false });
      if (sala.modoRanqueada) {
        distribuirEloRanqueada(sala, { vencedoresIds });
      }
      return;
    }
  }

  const ultima = sala.mesa[sala.mesa.length - 1];
  if (ultima.valor === 'escolher_numero' && alvoNumero) ultima.valor = alvoNumero;
  else if (ultima.cor === 'preto' && novaCor) ultima.cor = novaCor;

  if (encerrouPartidaNaJogada) {
    finalizarPartidaLiga(sala, false);
    return;
  }

  let pulosExtras = 0;
  if (cartas[0].originalValor === 'inverter') { if (cartas.length % 2 !== 0) sala.sentido *= -1; }
  else if (cartas[0].originalValor === 'bloqueio') { pulosExtras = cartas.length; }

  const temEspiar = cartas.some(c => c.originalValor === 'espiar');
  if (temEspiar && alvoTroca) io.to(alvoTroca).emit('erro', `${jogador.nome} bisbilhotou as suas cartas!`);

  const ativos = sala.jogadores.filter(j => !j.posicaoPodio);

  const temIgualar = cartas.some(c => c.originalValor === 'igualar');
  if (temIgualar && alvoOpcao && ativos.length > 0) {
    if (alvoOpcao === 'menor') {
      const menor = Math.min(...ativos.map(j => j.mao.length));
      let removidas = [];
      ativos.forEach(j => { while (j.mao.length > menor) removidas.push(j.mao.pop()); });
      removidas.forEach(c => { c.cor = c.originalCor; c.valor = c.originalValor; });
      sala.baralho = removidas.concat(sala.baralho);
      io.to(sala.id).emit('erro', `Igualdade feita pela MENOR mão (${menor} cartas)!`);
    } else {
      const maior = Math.max(...ativos.map(j => j.mao.length));
      ativos.forEach(j => { garantirBaralho(sala, maior - j.mao.length); while (j.mao.length < maior && sala.baralho.length > 0) j.mao.push(sala.baralho.pop()); });
      io.to(sala.id).emit('erro', `Igualdade feita pela MAIOR mão (${maior} cartas)!`);
    }
  }

  const temReinicio = cartas.some(c => c.originalValor === 'reinicio');
  if (temReinicio && ativos.length > 0) {
    let recolhidas = [];
    ativos.forEach(j => { recolhidas = recolhidas.concat(j.mao); j.mao = []; });
    recolhidas.forEach(c => { c.cor = c.originalCor; c.valor = c.originalValor; });
    for (let i = recolhidas.length - 1; i > 0; i--) { const k = Math.floor(Math.random() * (i + 1)); [recolhidas[i], recolhidas[k]] = [recolhidas[k], recolhidas[i]]; }
    sala.baralho = recolhidas.concat(sala.baralho);
    ativos.forEach(j => { garantirBaralho(sala, 7); j.mao = sala.baralho.splice(0, 7); j.disseUno = false; });
    io.to(sala.id).emit('erro', `JOGO REINICIADO! Todos receberam 7 novas cartas!`);
  }

  const temZero = ultima.originalValor === '0';
  if (temZero && !zerouMao && sala.regras !== 'boss' && alvoTroca) {
    if (alvoTroca === 'ninguem') io.to(sala.id).emit('erro', `O jogador ${jogador.nome} manteve as cartas.`);
    else if (alvoTroca === 'todos' && ativos.length > 1) {
      const maosAntigas = ativos.map(j => [...j.mao]);
      ativos.forEach((j, i) => j.mao = maosAntigas[((i - sala.sentido) % ativos.length + ativos.length) % ativos.length]);
      io.to(sala.id).emit('erro', `Aviso: ${jogador.nome} rodou todas as mãos!`);
    } else {
      const jogadorAlvo = sala.jogadores.find(j => j.id === alvoTroca && !j.posicaoPodio);
      if (jogadorAlvo) { const maoTemp = [...jogador.mao]; jogador.mao = [...jogadorAlvo.mao]; jogadorAlvo.mao = maoTemp; io.to(sala.id).emit('erro', `Aviso: ${jogador.nome} trocou as cartas com ${jogadorAlvo.nome}!`); }
    }
  }

  if (cartas[0].originalValor === '+2') sala.comprasAcumuladas += (2 * cartas.length);
  else if (cartas[0].originalValor === '+3') sala.comprasAcumuladas += (3 * cartas.length);
  else if (cartas[0].originalValor === '+4') sala.comprasAcumuladas += (4 * cartas.length);
  else if (cartas[0].originalValor === '+6') sala.comprasAcumuladas += (6 * cartas.length);

  const qtdNoves = ultima.originalValor === '9'
    ? cartas.filter(c => c.originalValor === '9').length
    : 0;

  if (qtdNoves > 0) {
    sala.eventoBateMesa = { ativo: true, jogadoresQueBateram: [], punicao: qtdNoves };
    io.to(sala.id).emit('iniciar_evento_nove');
    sala.jogadores.forEach(j => {
      if (!j.posicaoPodio && (j.isBot || j.offline)) {
        setTimeout(() => efetuarBaterMesa(sala, j), Math.floor(Math.random() * 2500) + 1500);
      }
    });
  }

  if (zerouMao) {
    io.to(sala.id).emit('atualizar_jogadores', obterInfoJogadores(sala));
  }

  avancarTurno(sala, pulosExtras);
}

function efetuarCompra(sala, jogador) {
  if (!sala || sala.status !== 'jogando' || !jogador || jogador.posicaoPodio || sala.jogadores[sala.turnoIndex].id !== jogador.id || sala.comprouNestaRodada) return;
  if (sala.eventoBateMesa && sala.eventoBateMesa.ativo) return;

  const qtdParaComprar = sala.comprasAcumuladas > 0 ? sala.comprasAcumuladas : 1;
  garantirBaralho(sala, qtdParaComprar);

  for (let i = 0; i < qtdParaComprar; i++) { if (sala.baralho.length > 0) jogador.mao.push(sala.baralho.pop()); }
  jogador.disseUno = false;

  if (sala.comprasAcumuladas > 0) {
    sala.comprasAcumuladas = 0;
    avancarTurno(sala, 0);
  } else {
    sala.comprouNestaRodada = true;
    emitirAtualizacao(sala, false);
  }
}

function efetuarPassagem(sala, jogador) {
  if (!sala || sala.status !== 'jogando' || !jogador || jogador.posicaoPodio || sala.jogadores[sala.turnoIndex].id !== jogador.id || !sala.comprouNestaRodada) return;
  if (sala.eventoBateMesa && sala.eventoBateMesa.ativo) return;
  avancarTurno(sala, 0);
}

function efetuarBaterMesa(sala, jogador) {
  if (!sala || !sala.eventoBateMesa || !sala.eventoBateMesa.ativo || jogador.posicaoPodio) return;
  if (sala.eventoBateMesa.jogadoresQueBateram.includes(jogador.id)) return;

  sala.eventoBateMesa.jogadoresQueBateram.push(jogador.id);
  const jogadoresAtivos = sala.jogadores.filter(j => !j.posicaoPodio);

  if (sala.eventoBateMesa.jogadoresQueBateram.length >= jogadoresAtivos.length - 1) {
    const lerdinho = jogadoresAtivos.find(j => !sala.eventoBateMesa.jogadoresQueBateram.includes(j.id));
    if (lerdinho) {
      garantirBaralho(sala, sala.eventoBateMesa.punicao);
      for (let i = 0; i < sala.eventoBateMesa.punicao; i++) { if (sala.baralho.length > 0) lerdinho.mao.push(sala.baralho.pop()); }
      sala.eventoBateMesa.ativo = false;
      io.to(sala.id).emit('fim_evento_nove', { perdedor: lerdinho.nome, cartasCompradas: sala.eventoBateMesa.punicao });
      emitirAtualizacao(sala, true);
    }
  }
}

function efetuarKaos(sala, denunciante) {
  if (!sala || sala.status !== 'jogando' || !denunciante || denunciante.posicaoPodio) return;
  let denunciouAlguem = false;
  let nomesInfratores = [];

  sala.jogadores.forEach(j => {
    if (!j.posicaoPodio && j.mao.length === 1 && !j.disseUno && j.id !== denunciante.id) {
      garantirBaralho(sala, 1);
      if (sala.baralho.length > 0) j.mao.push(sala.baralho.pop());
      denunciouAlguem = true; nomesInfratores.push(j.nome);
    }
  });

  if (denunciouAlguem) {
    io.to(sala.id).emit('erro', `Aviso: ${nomesInfratores.join(', ')} esqueceu de gritar KAOS e comprou 1 carta!`);
    emitirAtualizacao(sala, false);
  } else if (denunciante.mao.length === 1) {
    denunciante.disseUno = true;
    io.to(sala.id).emit('erro', `${denunciante.nome} GRITOU KAOS!`);
  } else if (denunciante.mao.length === 2 && sala.jogadores[sala.turnoIndex].id === denunciante.id) {
    denunciante.disseUno = true; io.to(sala.id).emit('erro', `${denunciante.nome} GRITOU KAOS!`);
  } else {
    io.to(denunciante.id).emit('erro', `Ninguém para denunciar!`);
  }
}

io.on('connection', (socket) => {
  socket.on('autenticar_usuario', async ({ idToken, nomeFallback, avatarFallback }) => {
    const perfil = await verificarTokenEBuscarPerfil(idToken, nomeFallback, avatarFallback);
    if (!perfil) {
      return socket.emit('erro', 'Não foi possível validar sua conta Google.');
    }

    const socketExistenteId = usuariosOnline.get(perfil.uid);
    if (socketExistenteId && socketExistenteId !== socket.id && io.sockets.sockets.has(socketExistenteId)) {
      return socket.emit('erro', 'Esta conta já está conectada em outra aba ou dispositivo.');
    }

    socket.uid = perfil.uid;
    socket.userProfile = perfil;
    usuariosOnline.set(perfil.uid, socket.id);

    socket.emit('perfil_atualizado', perfil);
  });

  socket.on('obter_ranking_temporada', async () => {
    const ranking = await obterRankingTemporada();
    socket.emit('ranking_temporada_atualizado', ranking);
  });

  socket.on('resgatar_missao', async ({ uid, missaoId }) => {
    const uidSeguro = socket.uid || uid;
    if (!uidSeguro) {
      return socket.emit('erro', 'Faça login com o Google para resgatar missões.');
    }
    try {
      const resultado = await resgatarMissao(uidSeguro, missaoId);
      if (resultado.erro) {
        return socket.emit('erro', resultado.erro);
      }
      if (socket.userProfile && resultado.perfilAtualizado) {
        socket.userProfile = { ...socket.userProfile, ...resultado.perfilAtualizado };
      }
      socket.emit('missao_resgatada', resultado);
    } catch (err) {
      console.error('Erro ao resgatar missão:', err.message);
      socket.emit('erro', 'Não foi possível resgatar a missão agora.');
    }
  });

  socket.on('comprar_cosmetico', async ({ itemId }) => {
    if (!socket.uid) {
      return socket.emit('erro', 'Faça login com o Google para comprar itens na Loja.');
    }
    try {
      const resultado = await comprarCosmetico(socket.uid, itemId);
      if (resultado.erro) {
        return socket.emit('erro', resultado.erro);
      }
      if (socket.userProfile && resultado.perfilAtualizado) {
        socket.userProfile = { ...socket.userProfile, ...resultado.perfilAtualizado };
      }
      socket.emit('cosmetico_comprado', resultado);
    } catch (err) {
      console.error('Erro ao comprar cosmético:', err.message);
      socket.emit('erro', 'Não foi possível concluir a compra agora.');
    }
  });

  socket.on('equipar_cosmetico', async ({ categoria, itemId, slotIndex }) => {
    if (!socket.uid) {
      return socket.emit('erro', 'Faça login com o Google para equipar cosméticos.');
    }
    try {
      const resultado = await equiparCosmetico(socket.uid, categoria, itemId, slotIndex);
      if (resultado.erro) {
        return socket.emit('erro', resultado.erro);
      }
      if (socket.userProfile && resultado.equipado) {
        socket.userProfile.equipado = resultado.equipado;
      }
      socket.emit('cosmetico_equipado', resultado);
    } catch (err) {
      console.error('Erro ao equipar cosmético:', err.message);
      socket.emit('erro', 'Não foi possível equipar este item agora.');
    }
  });

  socket.on('deslogar_usuario', () => {
    if (socket.uid && usuariosOnline.get(socket.uid) === socket.id) {
      usuariosOnline.delete(socket.uid);
    }
    socket.uid = null;
    socket.userProfile = null;
  });

  const removerJogador = (socketId) => {
    for (const codigoSala in salas) {
      const sala = salas[codigoSala];
      const index = sala.jogadores.findIndex(j => j.id === socketId);
      if (index !== -1) {
        if (sala.resolvendoEfeitoCarta === socketId) {
          sala.resolvendoEfeitoCarta = null;
        }
        const jogador = sala.jogadores[index];

        if (sala.modoRanqueada && sala.emFila) {
          sairDaFilaRanqueada(sala);
        }

        if (sala.status === 'jogando' || sala.status === 'sorteando' || sala.status === 'encontrada') {
          jogador.offline = true;
          if (sala.modoRanqueada) {
            jogador.abandonou = true;
          }
          io.to(codigoSala).emit('erro', `Aviso: ${jogador.nome} perdeu a conexão!`);
          io.to(codigoSala).emit('atualizar_jogadores', obterInfoJogadores(sala));
        } else {
          sala.jogadores.splice(index, 1);
          if (sala.modoRanqueada) {
            sala.jogadores.forEach(j => { j.pronto = false; });
          }
        }

        if (!sala.jogadores.some(j => !j.isBot && !j.offline)) {
          if (sala.botTimer) clearTimeout(sala.botTimer);
          if (sala.turnoTimer) clearTimeout(sala.turnoTimer);
          if (sala.eventoAleatorioTimer) clearTimeout(sala.eventoAleatorioTimer);
          delete salas[codigoSala];
        } else if (sala.status !== 'jogando' && sala.status !== 'sorteando' && sala.status !== 'encontrada') {
          io.to(codigoSala).emit('atualizar_jogadores', obterInfoJogadores(sala));
        }
      }
    }
  };

  socket.on('criar_sala_ranqueada', ({ nomeJogador, avatar, regras = 'kaos', formato = 'pvp' }) => {
    if (!socket.uid || !socket.userProfile) {
      return socket.emit('erro', 'Faça login com o Google para jogar o RanKaos!');
    }

    const regrasValidas = regras === 'kaos_aleatorio' ? 'kaos_aleatorio' : 'kaos';
    const formatoValido = formato === 'duplas' ? 'duplas' : 'pvp';
    const codigoSala = Math.floor(1000 + Math.random() * 9000).toString();
    const cosmeticos = obterCosmeticosSocket(socket);

    salas[codigoSala] = {
      id: codigoSala,
      status: 'pre_lobby_ranqueada',
      regras: regrasValidas,
      formato: formatoValido,
      modoLiga: false,
      nomeLiga: '',
      totalPartidas: 1,
      partidaAtual: 1,
      ligaFinalizada: false,
      emDesempate: false,
      empatadosIds: [],
      nomesEmpatados: [],
      podioAtual: [],
      modoRanqueada: true,
      emFila: false,
      resolvendoEfeitoCarta: null,
      eventoAleatorioEmCurso: false,
      iniciadaEm: null,
      totalJogadas: 0,
      jogadores: [{
        id: socket.id,
        uid: socket.uid,
        ip: obterIpSocket(socket),
        nivel: socket.userProfile.nivel || 1,
        patente: socket.userProfile.patente || 'Bronze',
        elo: socket.userProfile.elo || 0,
        nome: nomeJogador,
        avatar,
        ...cosmeticos,
        isBot: false,
        vitorias: 0,
        pontos: 0,
        posicaoPodio: null,
        offline: false,
        abandonou: false,
        corEquipe: null,
        isBoss: false,
        pronto: false
      }]
    };

    socket.join(codigoSala);
    socket.emit('sala_criada', {
      codigo: codigoSala,
      modoLiga: false,
      nomeLiga: '',
      modoRanqueada: true,
      regras: regrasValidas,
      formato: formatoValido,
      emFila: false
    });
    io.to(codigoSala).emit('atualizar_jogadores', obterInfoJogadores(salas[codigoSala]));
    emitirConfigSala(salas[codigoSala]);
  });

  socket.on('alternar_pronto_ranqueada', (codigoSala) => {
    const sala = salas[codigoSala];
    if (!sala || !sala.modoRanqueada || sala.status !== 'pre_lobby_ranqueada') return;

    const jogador = sala.jogadores.find(j => j.id === socket.id);
    if (!jogador) return;

    jogador.pronto = !jogador.pronto;
    io.to(codigoSala).emit('atualizar_jogadores', obterInfoJogadores(sala));

    const qtdNecessaria = sala.formato === 'duplas' ? 2 : 1;
    const todosProntos = sala.jogadores.length === qtdNecessaria && sala.jogadores.every(j => j.pronto);

    if (todosProntos) {
      entrarNaFilaRanqueada(sala);
    } else if (sala.emFila) {
      sairDaFilaRanqueada(sala);
    }
  });

  socket.on('voltar_pre_lobby_ranqueada', (codigoPartida) => {
    const salaPartida = salas[codigoPartida];
    if (!salaPartida || !salaPartida.modoRanqueada) return;

    const jogadorIndex = salaPartida.jogadores.findIndex(j => j.id === socket.id);
    const jogador = jogadorIndex !== -1 ? salaPartida.jogadores[jogadorIndex] : null;
    const preLobbyId = jogador?.preLobbyId;

    socket.leave(codigoPartida);

    if (jogadorIndex !== -1 && salaPartida.status !== 'pre_lobby_ranqueada') {
      salaPartida.jogadores.splice(jogadorIndex, 1);
      if (!salaPartida.jogadores.some(j => !j.isBot && !j.offline)) {
        if (salaPartida.botTimer) clearTimeout(salaPartida.botTimer);
        if (salaPartida.turnoTimer) clearTimeout(salaPartida.turnoTimer);
        if (salaPartida.eventoAleatorioTimer) clearTimeout(salaPartida.eventoAleatorioTimer);
        delete salas[codigoPartida];
      }
    }

    if (preLobbyId && salas[preLobbyId]) {
      const preLobby = salas[preLobbyId];
      preLobby.status = 'pre_lobby_ranqueada';
      preLobby.emFila = false;
      const jogPre = preLobby.jogadores.find(j => j.id === socket.id);
      if (jogPre) {
        const cosmeticos = obterCosmeticosSocket(socket);
        jogPre.pronto = false;
        jogPre.nivel = socket.userProfile?.nivel || jogPre.nivel;
        jogPre.patente = socket.userProfile?.patente || jogPre.patente;
        jogPre.elo = socket.userProfile?.elo ?? jogPre.elo;
        jogPre.avatarEstilo = cosmeticos.avatarEstilo;
        jogPre.moldura = cosmeticos.moldura;
        jogPre.temaFrente = cosmeticos.temaFrente;
        jogPre.temaVerso = cosmeticos.temaVerso;
        jogPre.ehVip = cosmeticos.ehVip;
      }

      socket.join(preLobbyId);
      socket.emit('retornou_pre_lobby_ranqueada', {
        codigo: preLobbyId,
        regras: preLobby.regras,
        formato: preLobby.formato,
        jogadores: obterInfoJogadores(preLobby)
      });
      io.to(preLobbyId).emit('atualizar_jogadores', obterInfoJogadores(preLobby));
      emitirConfigSala(preLobby);
    } else {
      socket.emit('retornou_pre_lobby_ranqueada', null);
    }
  });

  socket.on('criar_sala', ({ nomeJogador, avatar, modoLiga = false, nomeLiga = '' }) => {
    const codigoSala = Math.floor(1000 + Math.random() * 9000).toString();
    const cosmeticos = obterCosmeticosSocket(socket);

    salas[codigoSala] = {
      id: codigoSala,
      status: 'esperando',
      regras: 'kaos',
      formato: 'pvp',
      modoLiga: Boolean(modoLiga),
      nomeLiga: (nomeLiga || '').trim().slice(0, 12) || 'Liga do Kaos',
      totalPartidas: 3,
      partidaAtual: 1,
      ligaFinalizada: false,
      emDesempate: false,
      empatadosIds: [],
      nomesEmpatados: [],
      podioAtual: [],
      modoRanqueada: false,
      emFila: false,
      resolvendoEfeitoCarta: null,
      eventoAleatorioEmCurso: false,
      iniciadaEm: null,
      totalJogadas: 0,
      jogadores: [{
        id: socket.id,
        uid: socket.uid || null,
        ip: obterIpSocket(socket),
        nivel: socket.userProfile?.nivel || null,
        patente: socket.userProfile?.patente || null,
        elo: socket.userProfile?.elo || 0,
        nome: nomeJogador,
        avatar,
        ...cosmeticos,
        isBot: false,
        vitorias: 0,
        pontos: 0,
        posicaoPodio: null,
        offline: false,
        abandonou: false,
        corEquipe: null,
        isBoss: false,
        pronto: false
      }]
    };
    socket.join(codigoSala);
    socket.emit('sala_criada', {
      codigo: codigoSala,
      modoLiga: salas[codigoSala].modoLiga,
      nomeLiga: salas[codigoSala].nomeLiga,
      totalPartidas: salas[codigoSala].totalPartidas,
      partidaAtual: salas[codigoSala].partidaAtual,
      emDesempate: false,
      ligaFinalizada: false,
      modoRanqueada: false
    });
  });

  socket.on('entrar_sala', ({ codigoSala, nomeJogador, avatar }) => {
    const sala = salas[codigoSala];
    if (sala) {
      const cosmeticos = obterCosmeticosSocket(socket);

      if (sala.modoRanqueada && sala.status === 'pre_lobby_ranqueada') {
        if (!socket.uid || !socket.userProfile) {
          return socket.emit('erro', 'Faça login com o Google para jogar o RanKaos!');
        }
        if (sala.formato !== 'duplas') {
          return socket.emit('erro', 'Esta sala RanKaos é Solo e não aceita convidados.');
        }
        if (sala.emFila) {
          return socket.emit('erro', 'Esta dupla já está procurando partida!');
        }
        if (sala.jogadores.length >= 2) {
          return socket.emit('erro', 'Esta dupla RanKaos já está completa (2/2)!');
        }
        if (sala.jogadores.some(j => j.uid === socket.uid)) {
          return socket.emit('erro', 'Você já está nesta sala!');
        }

        sala.jogadores.push({
          id: socket.id,
          uid: socket.uid,
          ip: obterIpSocket(socket),
          nivel: socket.userProfile.nivel || 1,
          patente: socket.userProfile.patente || 'Bronze',
          elo: socket.userProfile.elo || 0,
          nome: nomeJogador,
          avatar,
          ...cosmeticos,
          isBot: false,
          vitorias: 0,
          pontos: 0,
          posicaoPodio: null,
          offline: false,
          abandonou: false,
          corEquipe: null,
          isBoss: false,
          pronto: false
        });

        socket.join(codigoSala);
        io.to(codigoSala).emit('atualizar_jogadores', obterInfoJogadores(sala));
        socket.emit('entrou_na_sala', codigoSala);
        emitirConfigSala(sala);
        return;
      }

      const jogadorDesconectado = sala.jogadores.find(j => j.nome.toLowerCase().trim() === nomeJogador.toLowerCase().trim() && j.offline);
      if (jogadorDesconectado) {
        jogadorDesconectado.id = socket.id;
        jogadorDesconectado.offline = false;
        jogadorDesconectado.avatar = avatar;
        jogadorDesconectado.ip = obterIpSocket(socket);
        jogadorDesconectado.avatarEstilo = cosmeticos.avatarEstilo;
        jogadorDesconectado.moldura = cosmeticos.moldura;
        jogadorDesconectado.temaFrente = cosmeticos.temaFrente;
        jogadorDesconectado.temaVerso = cosmeticos.temaVerso;
        jogadorDesconectado.ehVip = cosmeticos.ehVip;
        if (socket.uid) {
          jogadorDesconectado.uid = socket.uid;
          jogadorDesconectado.nivel = socket.userProfile?.nivel || jogadorDesconectado.nivel;
          jogadorDesconectado.patente = socket.userProfile?.patente || jogadorDesconectado.patente;
          jogadorDesconectado.elo = socket.userProfile?.elo ?? jogadorDesconectado.elo;
        }
        socket.join(codigoSala);
        socket.emit('entrou_na_sala', codigoSala);
        emitirConfigSala(sala);
        if (sala.status === 'sorteando') {
          if (sala.jogadores[sala.turnoIndex]) {
            socket.emit('sorteando_primeiro_jogador', sala.jogadores[sala.turnoIndex].id);
          }
        } else if (sala.status === 'jogando' && Array.isArray(sala.mesa) && sala.mesa.length > 0) {
          socket.emit('partida_iniciada', { minhaMao: jogadorDesconectado.mao || [], cartaMesa: sala.mesa[sala.mesa.length - 1], turnoAtual: sala.jogadores[sala.turnoIndex].id, sentido: sala.sentido, comprouNestaRodada: sala.comprouNestaRodada, comprasAcumuladas: sala.comprasAcumuladas, infoJogadores: obterInfoJogadores(sala), resetarTempo: false, jogadaBossAtiva: sala.jogadaBossAtiva || 1, invisibilidadeAtiva: Boolean(sala.invisibilidadeAtiva) });
        }
        io.to(codigoSala).emit('atualizar_jogadores', obterInfoJogadores(sala));
        io.to(codigoSala).emit('erro', `${nomeJogador} reconectou-se à partida!`);
        return;
      }
      if (sala.status === 'jogando' || sala.status === 'sorteando' || sala.status === 'encontrada' || sala.status === 'em_partida_ranqueada') return socket.emit('erro', 'A partida já começou!');
      if (sala.ligaFinalizada) return socket.emit('erro', 'Este torneio já foi encerrado!');
      if (sala.jogadores.length >= 6) return socket.emit('erro', 'A sala está cheia.');
      if (socket.uid && sala.jogadores.some(j => j.uid === socket.uid)) {
        return socket.emit('erro', 'Você já está nesta sala!');
      }
      sala.jogadores.push({
        id: socket.id,
        uid: socket.uid || null,
        ip: obterIpSocket(socket),
        nivel: socket.userProfile?.nivel || null,
        patente: socket.userProfile?.patente || null,
        elo: socket.userProfile?.elo || 0,
        nome: nomeJogador,
        avatar,
        ...cosmeticos,
        isBot: false,
        vitorias: 0,
        pontos: 0,
        posicaoPodio: null,
        offline: false,
        abandonou: false,
        corEquipe: null,
        isBoss: false,
        pronto: false
      });
      socket.join(codigoSala);
      io.to(codigoSala).emit('atualizar_jogadores', obterInfoJogadores(sala));
      socket.emit('entrou_na_sala', codigoSala);
      emitirConfigSala(sala);
    } else { socket.emit('erro', 'Código da sala não encontrado!'); }
  });

  socket.on('alterar_config_sala', ({ codigoSala, regras, formato, totalPartidas }) => {
    const sala = salas[codigoSala];
    if (sala && !sala.modoRanqueada && (sala.status === 'esperando' || sala.status === 'finalizado') && sala.jogadores[0]?.id === socket.id) {
      const ligaBloqueada = sala.modoLiga && (sala.partidaAtual > 1 || sala.emDesempate || sala.ligaFinalizada);
      if (ligaBloqueada) {
        return socket.emit('erro', 'As configurações ficam bloqueadas durante e após a Liga!');
      }
      if (regras) sala.regras = regras;
      if (formato) sala.formato = formato;
      if (totalPartidas) sala.totalPartidas = totalPartidas;
      emitirConfigSala(sala);
    }
  });

  socket.on('adicionar_bot', ({ codigoSala, nomeBot }) => {
    const sala = salas[codigoSala];
    if (sala && !sala.modoRanqueada && (sala.status === 'esperando' || sala.status === 'finalizado') && sala.jogadores.length < 6 && sala.jogadores[0].id === socket.id) {
      if (sala.ligaFinalizada) return socket.emit('erro', 'Este torneio já foi encerrado!');
      const avatarBot = AVATARES_BOTS[nomeBot] || nomeBot.toLowerCase().replace(/[^a-z]/g, '');
      sala.jogadores.push({
        id: `bot_${Date.now()}_${Math.random().toString(36).substr(2, 5)}`,
        uid: null,
        ip: null,
        nivel: null,
        patente: null,
        elo: 0,
        nome: nomeBot,
        avatar: avatarBot,
        avatarEstilo: 'avatar_padrao',
        moldura: 'moldura_padrao',
        temaFrente: 'frente_padrao',
        temaVerso: 'verso_padrao',
        ehVip: false,
        isBot: true, mao: [], disseUno: false, vitorias: 0, pontos: 0, posicaoPodio: null, offline: false, abandonou: false, corEquipe: null, isBoss: false, pronto: false
      });
      io.to(codigoSala).emit('atualizar_jogadores', obterInfoJogadores(sala));
    }
  });

  socket.on('remover_jogador', ({ codigoSala, alvoId }) => {
    const sala = salas[codigoSala];
    if (sala && (sala.status === 'esperando' || sala.status === 'finalizado' || sala.status === 'pre_lobby_ranqueada') && sala.jogadores[0].id === socket.id) {
      const ligaBloqueada = sala.modoLiga && (sala.partidaAtual > 1 || sala.emDesempate || sala.ligaFinalizada);
      if (ligaBloqueada) return socket.emit('erro', 'Não é possível expulsar jogadores na Liga!');
      if (sala.modoRanqueada && sala.emFila) sairDaFilaRanqueada(sala);

      const index = sala.jogadores.findIndex(j => j.id === alvoId);
      if (index > 0) {
        const j = sala.jogadores[index];
        sala.jogadores.splice(index, 1);
        if (sala.modoRanqueada) sala.jogadores.forEach(p => { p.pronto = false; });
        io.to(codigoSala).emit('atualizar_jogadores', obterInfoJogadores(sala));
        if (!j.isBot) io.to(alvoId).emit('voce_foi_removido');
      }
    }
  });

  socket.on('reordenar_jogadores', ({ codigoSala, novaOrdem }) => {
    const sala = salas[codigoSala];
    if (sala && !sala.modoRanqueada && (sala.status === 'esperando' || sala.status === 'finalizado') && sala.jogadores[0].id === socket.id) {
      const ligaBloqueada = sala.modoLiga && (sala.partidaAtual > 1 || sala.emDesempate || sala.ligaFinalizada);
      if (ligaBloqueada) return socket.emit('erro', 'Não é possível trocar a ordem das duplas na Liga!');

      const novaLista = []; novaOrdem.forEach(id => { const jog = sala.jogadores.find(j => j.id === id); if (jog) novaLista.push(jog); });
      if (novaLista.length === sala.jogadores.length) { sala.jogadores = novaLista; io.to(codigoSala).emit('atualizar_jogadores', obterInfoJogadores(sala)); }
    }
  });

  socket.on('iniciar_partida', (dados) => {
    const sala = salas[dados.codigoSala];
    if (sala && !sala.modoRanqueada && sala.jogadores[0].id === socket.id && sala.status !== 'sorteando' && sala.status !== 'jogando') {
      if (sala.modoLiga) {
        if (sala.ligaFinalizada) {
          return socket.emit('erro', 'Este torneio já foi encerrado! Saia da sala para criar outro.');
        }
        if (sala.jogadores.length !== 6) {
          return socket.emit('erro', 'A Liga do Kaos exige exatamente 6 jogadores (adicione bots se precisar)!');
        }
        if (dados.regras === 'boss') {
          return socket.emit('erro', 'O modo Chefão não está disponível na Liga do Kaos.');
        }
      }

      const ligaEmAndamento = sala.modoLiga && (sala.partidaAtual > 1 || sala.emDesempate);
      if (!ligaEmAndamento) {
        sala.regras = dados.regras || 'kaos';
        sala.formato = sala.regras === 'boss' ? 'pvp' : (dados.formato || 'pvp');
      }

      if (!sala.modoLiga && sala.jogadores.length === 1) {
        ['[BOT] ALGA', '[BOT] BOTAS', '[BOT] LUNA'].forEach((nome, i) => {
          const avatarBot = AVATARES_BOTS[nome] || nome.toLowerCase().replace(/[^a-z]/g, '');
          sala.jogadores.push({
            id: `bot_${i}`,
            uid: null,
            ip: null,
            nivel: null,
            patente: null,
            elo: 0,
            nome,
            avatar: avatarBot,
            avatarEstilo: 'avatar_padrao',
            moldura: 'moldura_padrao',
            temaFrente: 'frente_padrao',
            temaVerso: 'verso_padrao',
            ehVip: false,
            isBot: true, mao: [], disseUno: false, vitorias: 0, pontos: 0, posicaoPodio: null, offline: false, abandonou: false, corEquipe: null, isBoss: false, pronto: false
          });
        });
        io.to(dados.codigoSala).emit('atualizar_jogadores', obterInfoJogadores(sala));
      }

      if (sala.formato === 'duplas' && sala.regras !== 'boss') {
        sala.jogadores.forEach((j, index) => j.corEquipe = ['#ff4757', '#f1c40f', '#3498db'][index % Math.floor(sala.jogadores.length / 2)]);
      } else {
        sala.jogadores.forEach(j => j.corEquipe = null);
      }

      iniciarFluxoPartida(sala);
    }
  });

  socket.on('iniciando_efeito_carta', (codigoSala) => {
    const sala = salas[codigoSala];
    if (!sala || sala.status !== 'jogando') return;
    if (sala.eventoAleatorioEmCurso || (sala.eventoBateMesa && sala.eventoBateMesa.ativo)) {
      return socket.emit('cancelar_modal_efeito');
    }
    if (sala.jogadores[sala.turnoIndex]?.id === socket.id) {
      sala.resolvendoEfeitoCarta = socket.id;
      if (sala.turnoTimer) clearTimeout(sala.turnoTimer);
      agendarTurnoSeguranca(sala);
    }
  });

  socket.on('espiar_cartas_alvo', ({ codigoSala, alvoId }) => {
    const sala = salas[codigoSala];
    if (sala && sala.status === 'jogando' && !sala.invisibilidadeAtiva) {
      const alvo = sala.jogadores.find(j => j.id === alvoId);
      if (alvo) socket.emit('mao_espiao_previa', { nome: alvo.nome, cartas: alvo.mao });
    }
  });
  socket.on('jogar_cartas', (d) => { const s = salas[d.codigoSala]; efetuarJogada(s, s?.jogadores.find(j => j.id === socket.id), d.cartas, d.novaCor, d.alvoTroca, d.alvoOpcao, d.alvoNumero); });
  socket.on('apertar_uno', (c) => {
    const s = salas[c];
    const j = s?.jogadores.find(jog => jog.id === socket.id);
    if (!s || !j) return;
    if (s.eventoAleatorioEmCurso && j.mao.length > 2) return;
    efetuarKaos(s, j);
  });
  socket.on('comprar_carta', (c) => { const s = salas[c]; efetuarCompra(s, s?.jogadores.find(j => j.id === socket.id)); });
  socket.on('passar_vez', (c) => { const s = salas[c]; efetuarPassagem(s, s?.jogadores.find(j => j.id === socket.id)); });
  socket.on('bater_mesa', (c) => { const s = salas[c]; const j = s?.jogadores.find(j => j.id === socket.id); if (j) efetuarBaterMesa(s, j); });
  socket.on('enviar_emote', ({ codigoSala, emote }) => {
    if (!codigoSala || typeof emote !== 'string' || !emote.trim()) return;
    io.to(codigoSala).emit('emote_recebido', { id: socket.id, emote: emote.trim() });
  });
  socket.on('sair_sala', (c) => { socket.leave(c); removerJogador(socket.id); });
  socket.on('disconnect', () => {
    if (socket.uid && usuariosOnline.get(socket.uid) === socket.id) {
      usuariosOnline.delete(socket.uid);
    }
    removerJogador(socket.id);
  });
});

const porta = process.env.PORT || 3001;
server.listen(porta, () => { console.log(`Servidor a correr na porta ${porta}!`); });