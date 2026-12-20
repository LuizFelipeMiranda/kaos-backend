const { initializeApp, getApps, cert } = require('firebase-admin/app');
const { getFirestore, FieldValue } = require('firebase-admin/firestore');
const { getAuth } = require('firebase-admin/auth');

let db = null;
let authAdmin = null;

function inicializarFirebase() {
  if (getApps().length > 0) return;

  try {
    let serviceAccount = null;

    if (process.env.FIREBASE_SERVICE_ACCOUNT) {
      serviceAccount = JSON.parse(process.env.FIREBASE_SERVICE_ACCOUNT);
    } else {
      try {
        serviceAccount = require('./serviceAccountKey.json');
      } catch {
        console.warn('⚠️ FIREBASE_SERVICE_ACCOUNT não configurada. Rodando sem persistência de contas.');
        return;
      }
    }

    initializeApp({
      credential: cert(serviceAccount)
    });

    db = getFirestore();
    authAdmin = getAuth();
    console.log('✅ Firebase Admin conectado com sucesso!');
  } catch (err) {
    console.error('❌ Erro ao inicializar Firebase Admin:', err.message);
  }
}

inicializarFirebase();

// ==========================================
// CATÁLOGO DE COSMÉTICOS E VIP (BACKEND)
// ==========================================

const EMOTES_PADRAO = [
  'emote_coracao_vermelho',
  'emote_coracao_amarelo',
  'emote_coracao_azul',
  'emote_coracao_verde',
  'emote_like',
  'emote_dislike'
];

const EQUIPADO_PADRAO = {
  frente: 'frente_padrao',
  verso: 'verso_padrao',
  moldura: 'moldura_padrao',
  avatar: 'avatar_padrao',
  emotes: [...EMOTES_PADRAO]
};

const CATALOGO_COSMETICOS = [
  // Frente das cartas (1.000 - 7.000)
  { id: 'frente_padrao', categoria: 'frente', nome: 'Pop Art Clássico', preco: 0, padrao: true },
  { id: 'frente_minimalista', categoria: 'frente', nome: 'Minimalista', preco: 1000 },
  { id: 'frente_noite', categoria: 'frente', nome: 'Noite Kaótica', preco: 3000 },
  { id: 'frente_neon', categoria: 'frente', nome: 'Cyberpunk Neon', preco: 5000 },
  { id: 'frente_ouro', categoria: 'frente', nome: 'Edição Ouro', preco: 7000 },
  { id: 'frente_vip_imperial', categoria: 'frente', nome: 'VIP Imperial', preco: 0, exclusivoVip: true },

  // Verso das cartas (3.000 - 5.000)
  { id: 'verso_padrao', categoria: 'verso', nome: 'Clássico KAOS', preco: 0, padrao: true },
  { id: 'verso_carbono', categoria: 'verso', nome: 'Carbono Dark', preco: 3000 },
  { id: 'verso_galaxia', categoria: 'verso', nome: 'Galáxia Cósmica', preco: 4000 },
  { id: 'verso_realeza', categoria: 'verso', nome: 'Realeza Dourada', preco: 5000 },
  { id: 'verso_vip_imperial', categoria: 'verso', nome: 'VIP Imperial', preco: 0, exclusivoVip: true },

  // Molduras (2.000 - 5.000)
  { id: 'moldura_padrao', categoria: 'moldura', nome: 'Clássica Preta', preco: 0, padrao: true },
  { id: 'moldura_neon', categoria: 'moldura', nome: 'Neon Ciano', preco: 2000 },
  { id: 'moldura_chamas', categoria: 'moldura', nome: 'Chamas do Kaos', preco: 3500 },
  { id: 'moldura_ouro', categoria: 'moldura', nome: 'Ouro Real', preco: 5000 },
  { id: 'moldura_vip', categoria: 'moldura', nome: 'Coroa VIP', preco: 0, exclusivoVip: true },

  // Avatares (1.000 - 5.000)
  { id: 'avatar_padrao', categoria: 'avatar', nome: 'Aventureiro', preco: 0, padrao: true },
  { id: 'avatar_big_ears', categoria: 'avatar', nome: 'Big Ears', preco: 1000 },
  { id: 'avatar_bottts', categoria: 'avatar', nome: 'Robôs', preco: 1500 },
  { id: 'avatar_pixel', categoria: 'avatar', nome: 'Pixel Art', preco: 3000 },
  { id: 'avatar_lorelei', categoria: 'avatar', nome: 'Ilustrado', preco: 5000 },

  // Emojis / Stickers Pop Art (800 - 1.800)
  { id: 'emote_coracao_vermelho', categoria: 'emote', nome: 'Coração Vermelho', preco: 0, padrao: true },
  { id: 'emote_coracao_amarelo', categoria: 'emote', nome: 'Coração Amarelo', preco: 0, padrao: true },
  { id: 'emote_coracao_azul', categoria: 'emote', nome: 'Coração Azul', preco: 0, padrao: true },
  { id: 'emote_coracao_verde', categoria: 'emote', nome: 'Coração Verde', preco: 0, padrao: true },
  { id: 'emote_like', categoria: 'emote', nome: 'Polegar pra Cima', preco: 0, padrao: true },
  { id: 'emote_dislike', categoria: 'emote', nome: 'Polegar pra Baixo', preco: 0, padrao: true },
  { id: 'emote_sono', categoria: 'emote', nome: 'Sono', preco: 800 },
  { id: 'emote_coco', categoria: 'emote', nome: 'Cocôzinho', preco: 1000 },
  { id: 'emote_bravo', categoria: 'emote', nome: 'Bravo', preco: 1000 },
  { id: 'emote_oculos', categoria: 'emote', nome: 'Estiloso', preco: 1200 },
  { id: 'emote_dedo_meio', categoria: 'emote', nome: 'Dedo do Meio', preco: 1200 },
  { id: 'emote_desesperado', categoria: 'emote', nome: 'Desesperado', preco: 1500 },
  { id: 'emote_arregalar_olhos', categoria: 'emote', nome: 'Entediado', preco: 1800 },
  { id: 'emote_risos', categoria: 'emote', nome: 'Risos', preco: 1200 },
  { id: 'emote_67', categoria: 'emote', nome: '67', preco: 1200 }
];

function usuarioEhVip(dados) {
  if (!dados?.vipAte) return false;
  return Number(dados.vipAte) > Date.now();
}

function normalizarEquipado(equipadoSalvo = {}, inventario = [], ehVip = false) {
  const resultado = {
    frente: EQUIPADO_PADRAO.frente,
    verso: EQUIPADO_PADRAO.verso,
    moldura: EQUIPADO_PADRAO.moldura,
    avatar: EQUIPADO_PADRAO.avatar,
    emotes: [...EMOTES_PADRAO]
  };
  for (const cat of ['frente', 'verso', 'moldura', 'avatar']) {
    const idSalvo = equipadoSalvo?.[cat];
    if (!idSalvo) continue;
    const item = CATALOGO_COSMETICOS.find(i => i.id === idSalvo && i.categoria === cat);
    if (!item) continue;
    const possui = item.padrao || (item.exclusivoVip ? ehVip : inventario.includes(item.id));
    if (possui) resultado[cat] = item.id;
  }
  const emotesSalvos = Array.isArray(equipadoSalvo?.emotes) ? equipadoSalvo.emotes : [];
  for (let i = 0; i < EMOTES_PADRAO.length; i++) {
    const idSalvo = emotesSalvos[i];
    if (!idSalvo) continue;
    const item = CATALOGO_COSMETICOS.find(it => it.id === idSalvo && it.categoria === 'emote');
    if (!item) continue;
    const possui = item.padrao || (item.exclusivoVip ? ehVip : inventario.includes(item.id));
    if (possui) resultado.emotes[i] = item.id;
  }
  return resultado;
}

async function comprarCosmetico(uid, itemId) {
  if (!db || !uid) return { erro: 'Usuário não autenticado.' };
  const item = CATALOGO_COSMETICOS.find(i => i.id === itemId);
  if (!item || item.padrao || item.exclusivoVip) {
    return { erro: 'Este item não está disponível para compra com fichas.' };
  }

  const userRef = db.collection('users').doc(uid);

  return db.runTransaction(async (t) => {
    const doc = await t.get(userRef);
    if (!doc.exists) return { erro: 'Usuário não encontrado.' };

    const dados = doc.data();
    const inventario = Array.isArray(dados.inventario) ? [...dados.inventario] : [];

    if (inventario.includes(item.id)) {
      return { erro: 'Você já possui este item no inventário!' };
    }

    const fichasAtuais = dados.fichas || 0;
    if (fichasAtuais < item.preco) {
      return { erro: `Fichas insuficientes! Você precisa de ${item.preco} fichas.` };
    }

    const novasFichas = fichasAtuais - item.preco;
    inventario.push(item.id);

    t.set(userRef, { fichas: novasFichas, inventario }, { merge: true });

    return {
      sucesso: true,
      nomeItem: item.nome,
      perfilAtualizado: {
        fichas: novasFichas,
        inventario
      }
    };
  });
}

async function equiparCosmetico(uid, categoria, itemId, slotIndex = null) {
  if (!db || !uid) return { erro: 'Usuário não autenticado.' };
  const categoriaValida = ['frente', 'verso', 'moldura', 'avatar', 'emote'].includes(categoria);
  if (!categoriaValida) return { erro: 'Categoria inválida.' };

  const item = CATALOGO_COSMETICOS.find(i => i.id === itemId && i.categoria === categoria);
  if (!item) return { erro: 'Item inválido.' };

  const userRef = db.collection('users').doc(uid);
  const doc = await userRef.get();
  if (!doc.exists) return { erro: 'Usuário não encontrado.' };

  const dados = doc.data();
  const ehVip = usuarioEhVip(dados);
  const inventario = Array.isArray(dados.inventario) ? dados.inventario : [];
  const possui = item.padrao || (item.exclusivoVip ? ehVip : inventario.includes(item.id));

  if (!possui) {
    return { erro: item.exclusivoVip ? 'Item exclusivo para assinantes VIP!' : 'Você não possui este item.' };
  }

  const equipado = normalizarEquipado(dados.equipado, inventario, ehVip);
  if (categoria === 'emote') {
    const idx = Number(slotIndex);
    if (!Number.isInteger(idx) || idx < 0 || idx >= EMOTES_PADRAO.length) {
      return { erro: 'Slot de emoji inválido (use de 1 a 6).' };
    }
    equipado.emotes[idx] = item.id;
  } else {
    equipado[categoria] = item.id;
  }

  await userRef.set({ equipado }, { merge: true });
  return { sucesso: true, equipado };
}

async function ativarPasseVip(uid, dias = 30, bonusFichas = 1500) {
  if (!db || !uid) return { erro: 'Usuário inválido.' };
  const userRef = db.collection('users').doc(uid);

  return db.runTransaction(async (t) => {
    const doc = await t.get(userRef);
    if (!doc.exists) return { erro: 'Usuário não encontrado.' };

    const dados = doc.data();
    const base = usuarioEhVip(dados) ? Number(dados.vipAte) : Date.now();
    const novoVipAte = base + dias * 24 * 60 * 60 * 1000;
    const novasFichas = (dados.fichas || 0) + bonusFichas;

    t.set(userRef, { vipAte: novoVipAte, fichas: novasFichas }, { merge: true });
    return { sucesso: true, vipAte: novoVipAte, fichas: novasFichas };
  });
}

// ==========================================
// FÓRMULAS DE NÍVEL E PATENTE (RANKAOS)
// ==========================================

const ORDEM_PATENTES = ['Bronze', 'Prata', 'Ouro', 'Platina', 'Diamante', 'Mestre', 'Kaotico'];

function xpParaProximoNivel(nivel) {
  return 100 + (nivel - 1) * 50;
}

function calcularNivelPorXp(xpTotal) {
  let nivel = 1;
  let xpRestante = xpTotal;

  while (xpRestante >= xpParaProximoNivel(nivel)) {
    xpRestante -= xpParaProximoNivel(nivel);
    nivel++;
  }

  return {
    nivel,
    xpAtualNoNivel: xpRestante,
    xpNecessario: xpParaProximoNivel(nivel)
  };
}

function calcularPatente(elo) {
  if (elo >= 6000) return 'Kaotico';
  if (elo >= 5200) return 'Mestre';
  if (elo >= 4700) return 'Diamante';
  if (elo >= 3500) return 'Platina';
  if (elo >= 2200) return 'Ouro';
  if (elo >= 1000) return 'Prata';
  return 'Bronze';
}

// Retorna a temporada atual no formato "2026-T4" (horário de Brasília)
function obterTemporadaAtual() {
  const agora = new Date(Date.now() - 3 * 60 * 60 * 1000);
  const ano = agora.getUTCFullYear();
  const trimestre = Math.floor(agora.getUTCMonth() / 3) + 1;
  return `${ano}-T${trimestre}`;
}

// Soft Reset: mantém 40% do Elo (arredondado em múltiplos de 10), com teto de 1000 pts
function calcularSoftReset(eloAnterior = 0) {
  const reduzido = Math.floor((eloAnterior * 0.4) / 10) * 10;
  return Math.min(Math.max(reduzido, 0), 1000);
}

async function verificarEAplicarSoftReset(userRef, dados) {
  const temporadaAtual = obterTemporadaAtual();

  if (!dados.temporadaAtual) {
    await userRef.update({ temporadaAtual });
    return { ...dados, temporadaAtual };
  }

  if (dados.temporadaAtual === temporadaAtual) {
    return dados;
  }

  const eloAnterior = dados.elo || 0;
  const patenteAnterior = dados.patente || calcularPatente(eloAnterior);
  const novoElo = calcularSoftReset(eloAnterior);
  const novaPatente = calcularPatente(novoElo);

  const historico = Array.isArray(dados.historicoTemporadas) ? [...dados.historicoTemporadas] : [];
  historico.push({
    temporada: dados.temporadaAtual,
    eloFinal: eloAnterior,
    patenteFinal: patenteAnterior
  });

  await userRef.update({
    elo: novoElo,
    patente: novaPatente,
    temporadaAtual,
    historicoTemporadas: historico
  });

  return {
    ...dados,
    elo: novoElo,
    patente: novaPatente,
    temporadaAtual,
    historicoTemporadas: historico
  };
}

// ==========================================
// SISTEMA DE FICHAS E MISSÕES DIÁRIAS/SEMANAIS (+ VIP)
// ==========================================

const MISSOES_CONFIG = {
  d1: { tipo: 'diaria', meta: 2, fichas: 50, xp: 30 },
  d2: { tipo: 'diaria', meta: 5, fichas: 50, xp: 40 },
  d3: { tipo: 'diaria', meta: 7, fichas: 50, xp: 50 },
  s1: { tipo: 'semanal', metaKaos: 15, metaTorneios: 3, fichas: 500, xp: 150 },
  vd1: { tipo: 'diaria_vip', meta: 3, fichas: 100, xp: 50, requerVip: true },
  vs1: { tipo: 'semanal_vip', meta: 10, fichas: 500, xp: 200, requerVip: true }
};

function getDataBrasilia() {
  const agora = new Date();
  const str = agora.toLocaleString('en-US', { timeZone: 'America/Sao_Paulo' });
  return new Date(str);
}

function getDiaAtualId() {
  const d = getDataBrasilia();
  const ano = d.getFullYear();
  const mes = String(d.getMonth() + 1).padStart(2, '0');
  const dia = String(d.getDate()).padStart(2, '0');
  return `${ano}-${mes}-${dia}`;
}

function getSemanaAtualId() {
  const d = getDataBrasilia();
  const temp = new Date(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()));
  const diaSemana = temp.getUTCDay() || 7;
  temp.setUTCDate(temp.getUTCDate() + 4 - diaSemana);
  const inicioAno = new Date(Date.UTC(temp.getUTCFullYear(), 0, 1));
  const numSemana = Math.ceil((((temp - inicioAno) / 86400000) + 1) / 7);
  return `${temp.getUTCFullYear()}-W${String(numSemana).padStart(2, '0')}`;
}

function normalizarMissoes(missoesSalvas = {}) {
  const diaAtual = getDiaAtualId();
  const semanaAtual = getSemanaAtualId();

  const mesmoDia = missoesSalvas.diaId === diaAtual;
  const mesmaSemana = missoesSalvas.semanaId === semanaAtual;

  return {
    diaId: diaAtual,
    semanaId: semanaAtual,
    vitoriasDiarias: mesmoDia ? (missoesSalvas.vitoriasDiarias || 0) : 0,
    vitoriasQualquerDiaria: mesmoDia ? (missoesSalvas.vitoriasQualquerDiaria || 0) : 0,
    diariasResgatadas: mesmoDia ? (missoesSalvas.diariasResgatadas || []) : [],
    vitoriasKaosSemanal: mesmaSemana ? (missoesSalvas.vitoriasKaosSemanal || 0) : 0,
    torneiosVencidosSemanal: mesmaSemana ? (missoesSalvas.torneiosVencidosSemanal || 0) : 0,
    vitoriasQualquerSemanal: mesmaSemana ? (missoesSalvas.vitoriasQualquerSemanal || 0) : 0,
    semanalResgatada: mesmaSemana ? Boolean(missoesSalvas.semanalResgatada) : false,
    semanalVipResgatada: mesmaSemana ? Boolean(missoesSalvas.semanalVipResgatada) : false
  };
}

async function registrarProgressoMissoes(uid, { regras, modoLiga = false, venceuPartida = false, venceuTorneio = false }) {
  if (!db || !uid) return null;
  const userRef = db.collection('users').doc(uid);

  return db.runTransaction(async (t) => {
    const doc = await t.get(userRef);
    if (!doc.exists) return null;

    const dados = doc.data();
    const missoes = normalizarMissoes(dados.missoes);

    if (venceuPartida) {
      missoes.vitoriasQualquerDiaria += 1;
      missoes.vitoriasQualquerSemanal += 1;
    }

    if (venceuPartida && (regras === 'casual' || modoLiga)) {
      missoes.vitoriasDiarias += 1;
    }

    if (venceuPartida && (regras === 'kaos' || regras === 'kaos_aleatorio')) {
      missoes.vitoriasKaosSemanal += 1;
    }

    if (venceuTorneio) {
      missoes.torneiosVencidosSemanal += 1;
    }

    t.set(userRef, { missoes }, { merge: true });
    return missoes;
  });
}

async function resgatarMissao(uid, missaoId) {
  const cfg = MISSOES_CONFIG[missaoId];
  if (!db || !uid || !cfg) return { erro: 'Missão inválida.' };

  const userRef = db.collection('users').doc(uid);

  return db.runTransaction(async (t) => {
    const doc = await t.get(userRef);
    if (!doc.exists) return { erro: 'Usuário não encontrado.' };

    const dados = doc.data();
    const ehVip = usuarioEhVip(dados);
    const missoes = normalizarMissoes(dados.missoes);

    if (cfg.requerVip && !ehVip) {
      return { erro: 'Esta missão é exclusiva para assinantes do Passe VIP.' };
    }

    if (cfg.tipo === 'diaria') {
      if (missoes.diariasResgatadas.includes(missaoId)) {
        return { erro: 'Missão já resgatada hoje.' };
      }
      if (missoes.vitoriasDiarias < cfg.meta) {
        return { erro: 'Você ainda não completou esta missão.' };
      }
      missoes.diariasResgatadas.push(missaoId);
    } else if (cfg.tipo === 'diaria_vip') {
      if (missoes.diariasResgatadas.includes(missaoId)) {
        return { erro: 'Missão VIP já resgatada hoje.' };
      }
      if (missoes.vitoriasQualquerDiaria < cfg.meta) {
        return { erro: 'Você ainda não completou esta missão VIP.' };
      }
      missoes.diariasResgatadas.push(missaoId);
    } else if (cfg.tipo === 'semanal') {
      if (missoes.semanalResgatada) {
        return { erro: 'Missão semanal já resgatada nesta semana.' };
      }
      const completou =
        missoes.vitoriasKaosSemanal >= cfg.metaKaos ||
        missoes.torneiosVencidosSemanal >= cfg.metaTorneios;
      if (!completou) {
        return { erro: 'Você ainda não completou a missão semanal.' };
      }
      missoes.semanalResgatada = true;
    } else if (cfg.tipo === 'semanal_vip') {
      if (missoes.semanalVipResgatada) {
        return { erro: 'Missão semanal VIP já resgatada nesta semana.' };
      }
      if (missoes.vitoriasQualquerSemanal < cfg.meta) {
        return { erro: 'Você ainda não completou a missão semanal VIP.' };
      }
      missoes.semanalVipResgatada = true;
    }

    const novasFichas = (dados.fichas || 0) + cfg.fichas;
    const novoXpTotal = (dados.xp || 0) + cfg.xp;
    const infoNivel = calcularNivelPorXp(novoXpTotal);

    t.set(
      userRef,
      {
        fichas: novasFichas,
        xp: novoXpTotal,
        nivel: infoNivel.nivel,
        missoes
      },
      { merge: true }
    );

    return {
      sucesso: true,
      fichasGanhas: cfg.fichas,
      xpGanho: cfg.xp,
      perfilAtualizado: {
        ...dados,
        fichas: novasFichas,
        xp: novoXpTotal,
        nivel: infoNivel.nivel,
        xpAtualNoNivel: infoNivel.xpAtualNoNivel,
        xpNecessario: infoNivel.xpNecessario,
        missoes
      }
    };
  });
}

// ==========================================
// AUTENTICAÇÃO E PERFIL NO FIRESTORE
// ==========================================

async function verificarTokenEBuscarPerfil(idToken, nomeFallback = 'Jogador', avatarFallback = '') {
  if (!authAdmin || !db || !idToken) return null;

  try {
    const decoded = await authAdmin.verifyIdToken(idToken);
    const uid = decoded.uid;
    const userRef = db.collection('users').doc(uid);
    const doc = await userRef.get();

    if (!doc.exists) {
      const novoPerfil = {
        uid,
        nome: (decoded.name || nomeFallback).slice(0, 12),
        foto: decoded.picture || '',
        avatarSeed: avatarFallback,
        xp: 0,
        nivel: 1,
        fichas: 0,
        vipAte: 0,
        inventario: [],
        equipado: { ...EQUIPADO_PADRAO },
        missoes: normalizarMissoes({}),
        vitorias: 0,
        partidasJogadas: 0,
        vitoriasLiga: 0,
        vitoriasBoss: 0,
        elo: 0,
        patente: 'Bronze',
        partidasRanqueadas: 0,
        vitoriasRanqueadas: 0,
        temporadaAtual: obterTemporadaAtual(),
        historicoTemporadas: [],
        criadoEm: FieldValue.serverTimestamp()
      };
      await userRef.set(novoPerfil);
      return { ...novoPerfil, ehVip: false, ...calcularNivelPorXp(0) };
    }

    let dados = doc.data();
    dados = await verificarEAplicarSoftReset(userRef, dados);
    const eloAtual = dados.elo || 0;
    const ehVip = usuarioEhVip(dados);
    const inventario = Array.isArray(dados.inventario) ? dados.inventario : [];
    const equipado = normalizarEquipado(dados.equipado, inventario, ehVip);

    return {
      ...dados,
      fichas: dados.fichas || 0,
      vipAte: dados.vipAte || 0,
      ehVip,
      inventario,
      equipado,
      missoes: normalizarMissoes(dados.missoes),
      elo: eloAtual,
      patente: calcularPatente(eloAtual),
      ...calcularNivelPorXp(dados.xp || 0)
    };
  } catch (err) {
    console.error('❌ Token inválido:', err.message);
    return null;
  }
}

// ==========================================
// CONTROLE ANTI-FARM (MEMÓRIA DIÁRIA)
// ==========================================

const historicoConfrontosDia = new Map();

function obterChaveDia() {
  return new Date().toISOString().slice(0, 10);
}

function registrarECalcularMultiplicadorConfronto(uid, oponentesUids) {
  if (oponentesUids.length === 0) return 1;

  const hoje = obterChaveDia();
  let maiorRepeticao = 0;

  oponentesUids.forEach((opUid) => {
    const [a, b] = [uid, opUid].sort();
    const chave = `${hoje}|${a}|${b}`;
    const atual = (historicoConfrontosDia.get(chave) || 0) + 1;
    historicoConfrontosDia.set(chave, atual);
    if (atual > maiorRepeticao) maiorRepeticao = atual;
  });

  if (maiorRepeticao <= 3) return 1.0;
  if (maiorRepeticao === 4) return 0.5;
  return 0.0;
}

function detectarAdversariosMesmoIp(sala, humanosLogados) {
  for (let i = 0; i < humanosLogados.length; i++) {
    for (let j = i + 1; j < humanosLogados.length; j++) {
      const a = humanosLogados[i];
      const b = humanosLogados[j];
      if (!a.ip || !b.ip || a.ip !== b.ip) continue;
      const saoParceiros = sala.formato === 'duplas' && a.corEquipe && a.corEquipe === b.corEquipe;
      if (!saoParceiros) return true;
    }
  }
  return false;
}

// ==========================================
// DISTRIBUIÇÃO DE XP COM TRAVAS ANTI-CHEAT (+ BÔNUS VIP)
// ==========================================

async function processarXpPartida(sala, { vencedoresIds = [], tipo = 'normal', podioLiga = [] }) {
  if (!db) return {};

  const duracaoSegundos = sala.iniciadaEm ? Math.floor((Date.now() - sala.iniciadaEm) / 1000) : 0;
  const totalJogadas = sala.totalJogadas || 0;

  if (duracaoSegundos < 15 || totalJogadas < 4) {
    return { motivoBloqueio: 'Partida muito curta para gerar XP (mín. 15s e 4 jogadas).' };
  }

  const humanosLogados = sala.jogadores.filter(j => !j.isBot && j.uid);
  if (humanosLogados.length === 0) return {};

  const contagemIps = {};
  humanosLogados.forEach(j => {
    if (j.ip) contagemIps[j.ip] = (contagemIps[j.ip] || 0) + 1;
  });

  const resultadosXp = {};

  for (const jogador of humanosLogados) {
    if (jogador.offline || jogador.abandonou) continue;

    const venceu = vencedoresIds.includes(jogador.id);
    const outrosLogados = humanosLogados.filter(j => j.uid !== jogador.uid);
    const soloContraBots = outrosLogados.length === 0;

    let xpBase = venceu ? 100 : 25;
    let multiplicador = 1.0;
    let aviso = '';

    if (tipo === 'liga') {
      const entradaPodio = podioLiga.find(p => p.ids.includes(jogador.id));
      if (soloContraBots) {
        if (entradaPodio?.lugar === 1) xpBase = 100;
        else if (entradaPodio?.lugar === 2) xpBase = 60;
        else if (entradaPodio?.lugar === 3) xpBase = 30;
        else xpBase = 10;
        aviso = 'XP reduzido (Liga sem outros jogadores logados)';
      } else {
        if (entradaPodio?.lugar === 1) xpBase = 200;
        else if (entradaPodio?.lugar === 2) xpBase = 150;
        else if (entradaPodio?.lugar === 3) xpBase = 100;
        else xpBase = 35;
      }
    } else if (soloContraBots) {
      xpBase = venceu ? 50 : 20;
      aviso = 'XP reduzido (ganhe mais xp jogando contra jogadores logados)';
    }

    const mesmoIpBloqueado = sala.modoRanqueada
      ? detectarAdversariosMesmoIp(sala, humanosLogados)
      : (jogador.ip && contagemIps[jogador.ip] > 1);

    if (mesmoIpBloqueado) {
      multiplicador *= 0.05;
      aviso = 'XP reduzido (múltiplas contas na mesma rede)';
    }

    if (outrosLogados.length > 0) {
      const multConfronto = registrarECalcularMultiplicadorConfronto(
        jogador.uid,
        outrosLogados.map(j => j.uid)
      );
      multiplicador *= multConfronto;
      if (multConfronto === 0) aviso = 'Limite diário de XP atingido contra estes oponentes';
    }

    try {
      const userRef = db.collection('users').doc(jogador.uid);
      const doc = await userRef.get();
      if (!doc.exists) continue;

      const dadosAtuais = doc.data();
      const ehVip = usuarioEhVip(dadosAtuais);
      const multVip = ehVip ? 1.5 : 1.0;

      const xpGanho = Math.round(xpBase * multiplicador * multVip);
      const novoXpTotal = (dadosAtuais.xp || 0) + xpGanho;
      const infoNivel = calcularNivelPorXp(novoXpTotal);

      const atualizacao = {
        xp: novoXpTotal,
        nivel: infoNivel.nivel,
        partidasJogadas: FieldValue.increment(1),
        vitorias: venceu ? FieldValue.increment(1) : (dadosAtuais.vitorias || 0)
      };

      if (venceu && tipo === 'liga') {
        atualizacao.vitoriasLiga = FieldValue.increment(1);
      }
      if (venceu && sala.regras === 'boss') {
        atualizacao.vitoriasBoss = FieldValue.increment(1);
      }

      await userRef.update(atualizacao);

      resultadosXp[jogador.id] = {
        xpGanho,
        novoXpTotal,
        bonusVip: ehVip && xpGanho > 0,
        subiuDeNivel: infoNivel.nivel > (dadosAtuais.nivel || 1),
        ...infoNivel,
        aviso
      };
    } catch (err) {
      console.error(`Erro ao salvar XP de ${jogador.uid}:`, err.message);
    }
  }

  return resultadosXp;
}

// ==========================================
// DISTRIBUIÇÃO DE PONTOS (ELO) DO RANKAOS
// ==========================================

async function processarEloRanqueada(sala, { vencedoresIds = [] }) {
  if (!db || !sala.modoRanqueada) return {};

  const humanosLogados = sala.jogadores.filter(j => !j.isBot && j.uid);
  if (humanosLogados.length < 2) return {};

  if (detectarAdversariosMesmoIp(sala, humanosLogados)) {
    return { motivoBloqueio: 'Pontos do RanKaos bloqueados (adversários na mesma rede).' };
  }

  const duracaoSegundos = sala.iniciadaEm ? Math.floor((Date.now() - sala.iniciadaEm) / 1000) : 0;
  const totalJogadas = sala.totalJogadas || 0;
  const partidaCurta = duracaoSegundos < 15 || totalJogadas < 4;

  const resultadosElo = {};

  for (const jogador of humanosLogados) {
    try {
      const userRef = db.collection('users').doc(jogador.uid);
      const doc = await userRef.get();
      if (!doc.exists) continue;

      let dadosAtuais = doc.data();
      dadosAtuais = await verificarEAplicarSoftReset(userRef, dadosAtuais);

      const eloAnterior = dadosAtuais.elo || 0;
      const patenteAnterior = calcularPatente(eloAnterior);

      const abandonou = Boolean(jogador.offline || jogador.abandonou);
      const venceu = !abandonou && vencedoresIds.includes(jogador.id);

      let variacao = 0;
      let aviso = '';

      if (abandonou) {
        variacao = -80;
        aviso = 'Penalidade por abandonar a partida RanKaos (-80 pts).';
      } else if (partidaCurta) {
        variacao = 0;
        aviso = 'Partida muito curta para alterar pontos do RanKaos (mín. 15s e 4 jogadas).';
      } else if (venceu) {
        variacao = 100;
      } else {
        variacao = patenteAnterior === 'Bronze' ? -20 : -30;
      }

      const novoElo = Math.max(0, eloAnterior + variacao);
      const novaPatente = calcularPatente(novoElo);

      const idxAnterior = ORDEM_PATENTES.indexOf(patenteAnterior);
      const idxNovo = ORDEM_PATENTES.indexOf(novaPatente);

      const atualizacao = {
        elo: novoElo,
        patente: novaPatente,
        partidasRanqueadas: FieldValue.increment(1)
      };

      if (venceu) {
        atualizacao.vitoriasRanqueadas = FieldValue.increment(1);
      }

      if (variacao !== 0 || !partidaCurta) {
        await userRef.update(atualizacao);
      }

      resultadosElo[jogador.id] = {
        variacao,
        eloAnterior,
        novoElo,
        patenteAnterior,
        novaPatente,
        subiuPatente: idxNovo > idxAnterior,
        caiuPatente: idxNovo < idxAnterior,
        abandonou,
        aviso
      };
    } catch (err) {
      console.error(`Erro ao salvar Elo de ${jogador.uid}:`, err.message);
    }
  }

  return resultadosElo;
}

// ==========================================
// RANKING GERAL DA TEMPORADA (COM CACHE)
// ==========================================

let cacheRanking = {
  temporada: null,
  jogadores: [],
  atualizadoEm: 0
};
const CACHE_RANKING_TTL_MS = 60 * 1000;

function invalidarCacheRanking() {
  cacheRanking.atualizadoEm = 0;
}

async function obterRankingTemporada(forcarAtualizacao = false) {
  const temporadaAtual = obterTemporadaAtual();

  if (
    !forcarAtualizacao &&
    cacheRanking.temporada === temporadaAtual &&
    Date.now() - cacheRanking.atualizadoEm < CACHE_RANKING_TTL_MS
  ) {
    return { temporada: cacheRanking.temporada, jogadores: cacheRanking.jogadores };
  }

  if (!db) {
    return { temporada: temporadaAtual, jogadores: [] };
  }

  try {
    const snapshot = await db
      .collection('users')
      .orderBy('elo', 'desc')
      .limit(30)
      .get();

    const lista = [];
    snapshot.forEach((doc) => {
      const dados = doc.data();
      const mesmaTemporada = !dados.temporadaAtual || dados.temporadaAtual === temporadaAtual;
      const eloEfetivo = mesmaTemporada
        ? (dados.elo || 0)
        : calcularSoftReset(dados.elo || 0);

      if (eloEfetivo > 0) {
        lista.push({
          uid: doc.id,
          nome: dados.nome || 'Jogador',
          elo: eloEfetivo,
          patente: calcularPatente(eloEfetivo),
          nivel: dados.nivel || 1,
          ehVip: usuarioEhVip(dados),
          vitoriasRanqueadas: dados.vitoriasRanqueadas || 0
        });
      }
    });

    lista.sort((a, b) => b.elo - a.elo || b.vitoriasRanqueadas - a.vitoriasRanqueadas);
    const top5 = lista.slice(0, 5);

    cacheRanking = {
      temporada: temporadaAtual,
      jogadores: top5,
      atualizadoEm: Date.now()
    };

    return { temporada: temporadaAtual, jogadores: top5 };
  } catch (err) {
    console.error('❌ Erro ao buscar ranking da temporada:', err.message);
    return { temporada: temporadaAtual, jogadores: cacheRanking.jogadores || [] };
  }
}

module.exports = {
  verificarTokenEBuscarPerfil,
  processarXpPartida,
  processarEloRanqueada,
  calcularNivelPorXp,
  calcularPatente,
  obterRankingTemporada,
  invalidarCacheRanking,
  normalizarMissoes,
  registrarProgressoMissoes,
  resgatarMissao,
  comprarCosmetico,
  equiparCosmetico,
  ativarPasseVip,
  usuarioEhVip
};