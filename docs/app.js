import { createClient } from 'https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2/+esm';

const config = window.APP_CONFIG || {};
const configured = typeof config.SUPABASE_URL === 'string' && config.SUPABASE_URL.startsWith('https://') &&
  typeof config.SUPABASE_PUBLISHABLE_KEY === 'string' && config.SUPABASE_PUBLISHABLE_KEY.length > 20 &&
  !config.SUPABASE_URL.includes('COLE_AQUI') && !config.SUPABASE_PUBLISHABLE_KEY.includes('COLE_AQUI');

const $ = (id) => document.getElementById(id);
const screens = { login: $('loginScreen'), setup: $('setupScreen'), dashboard: $('dashboardScreen') };
const money = (value) => new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' }).format(Number(value || 0));
const todayLocal = () => {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
};
const dateLabel = (value) => {
  if (!value) return '';
  const [year, month, day] = value.split('-').map(Number);
  return new Intl.DateTimeFormat('pt-BR').format(new Date(year, month - 1, day));
};
const escapeHtml = (value) => String(value ?? '').replace(/[&<>"']/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]);
const monthNames = ['Janeiro', 'Fevereiro', 'Março', 'Abril', 'Maio', 'Junho', 'Julho', 'Agosto', 'Setembro', 'Outubro', 'Novembro', 'Dezembro'];
const denominations = [1, 2, 5, 10];

let supabase = null;
let currentUser = null;
let currentMember = null;
let currentRoom = null;
let members = [];
let cards = [];
let marks = [];
let realtimeChannel = null;
let refreshTimer = null;
let busy = false;
let enteringUserId = null;

function setMessage(element, message, isError = false) {
  element.textContent = message || '';
  element.classList.toggle('error', Boolean(isError));
}

function daysInYear(year) {
  return new Date(Number(year), 1, 29).getMonth() === 1 ? 366 : 365;
}

function inviteTokenFromHash() {
  const hash = window.location.hash || '';
  const query = hash.includes('?') ? hash.slice(hash.indexOf('?') + 1) : '';
  return new URLSearchParams(query).get('convite') || '';
}

function roomCodeFromHash() {
  const match = (window.location.hash || '').match(/#\/?sala\/(\d+)/i);
  return match ? match[1] : '';
}

function tokenFromInput(value) {
  const text = String(value || '').trim();
  const uuid = text.match(/[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}/i);
  return uuid ? uuid[0] : text;
}

function makeInviteUrl(roomCode, inviteToken) {
  return `${window.location.origin}${window.location.pathname}#/sala/${encodeURIComponent(roomCode)}?convite=${encodeURIComponent(inviteToken)}`;
}

function showOnly(screen) {
  Object.entries(screens).forEach(([key, element]) => { element.hidden = key !== screen; });
}

function stopSync() {
  if (refreshTimer) window.clearInterval(refreshTimer);
  refreshTimer = null;
  if (realtimeChannel && supabase) supabase.removeChannel(realtimeChannel);
  realtimeChannel = null;
}

function showLogin(message = '') {
  stopSync();
  currentUser = null;
  currentMember = null;
  currentRoom = null;
  members = [];
  cards = [];
  marks = [];
  showOnly('login');
  setMessage($('loginMessage'), message);
}

function showSetup(message = '') {
  showOnly('setup');
  const inviteToken = inviteTokenFromHash();
  const code = roomCodeFromHash();
  $('joinRoomForm').hidden = !inviteToken;
  $('inviteDetected').hidden = !inviteToken;
  if (inviteToken) {
    $('inviteToken').value = inviteToken;
    $('inviteDetected').textContent = code
      ? `Você recebeu um convite para o desafio ${code}. Entre ou crie sua conta e depois informe seu nome para abrir sua cartela.`
      : 'Você recebeu um convite para um desafio de casal. Entre ou crie sua conta para continuar.';
  }
  setMessage($('setupMessage'), message);
}

function showDashboard() {
  showOnly('dashboard');
}

function idealCounts(target, count) {
  const average = target / count;
  const referenceAverage = 2500 / 365;
  const reference = [20 / 365, 50 / 365, 114 / 365, 181 / 365];
  let ideal;
  if (average <= referenceAverage) {
    const t = Math.max(0, Math.min(1, (average - 1) / (referenceAverage - 1)));
    ideal = [
      count * (1 - t + t * reference[0]),
      count * t * reference[1],
      count * t * reference[2],
      count * t * reference[3]
    ];
  } else {
    const t = Math.max(0, Math.min(1, (average - referenceAverage) / (10 - referenceAverage)));
    ideal = [
      count * (1 - t) * reference[0],
      count * (1 - t) * reference[1],
      count * (1 - t) * reference[2],
      count * ((1 - t) * reference[3] + t)
    ];
  }
  return ideal;
}

// Encontra quantidades de R$ 1, R$ 2, R$ 5 e R$ 10 que fecham a meta exata.
function findCardCounts(target, year) {
  const count = daysInYear(year);
  const amount = Number(target);
  if (!Number.isInteger(amount) || amount < count || amount > count * 10) return null;

  const extra = amount - count; // cada bolinha começa valendo R$ 1
  const ideal = idealCounts(amount, count);
  let best = null;
  let bestScore = Number.POSITIVE_INFINITY;

  // Se x1,x2,x5,x10 são as quantidades, então x2 + 4*x5 + 9*x10 = extra.
  for (let tens = 0; tens <= count; tens += 1) {
    for (let fives = 0; fives <= count - tens; fives += 1) {
      const twos = extra - 9 * tens - 4 * fives;
      const ones = count - twos - fives - tens;
      if (twos < 0 || ones < 0) continue;
      const counts = [ones, twos, fives, tens];
      const score = counts.reduce((sum, value, index) => sum + ((value - ideal[index]) ** 2) / (ideal[index] + 1), 0);
      if (score < bestScore) {
        bestScore = score;
        best = counts;
      }
    }
  }
  return best;
}

// Gera uma cartela anual com 365/366 bolinhas e soma exata da meta individual.
function generateCardValues(target, year) {
  const count = daysInYear(year);
  const amount = Number(target);
  const counts = findCardCounts(amount, year);
  if (!counts) {
    throw new Error(`Essa meta não fecha exatamente com bolinhas de R$ 1, R$ 2, R$ 5 e R$ 10. Escolha outro valor entre ${money(count)} e ${money(count * 10)}.`);
  }
  const values = [];
  counts.forEach((countForValue, index) => {
    for (let i = 0; i < countForValue; i += 1) values.push(denominations[index]);
  });
  // Embaralha as bolinhas para misturar os valores ao longo dos meses.
  for (let i = values.length - 1; i > 0; i -= 1) {
    const j = Math.floor(Math.random() * (i + 1));
    [values[i], values[j]] = [values[j], values[i]];
  }
  const sum = values.reduce((total, value) => total + value, 0);
  if (values.length !== count || sum !== amount) throw new Error('A conferência da cartela falhou. Tente novamente.');
  return values;
}

function updateCreationPreview() {
  const mode = $('challengeMode').value;
  const target = Number($('targetTotal').value);
  const year = Number($('challengeYear').value);
  const dayCount = daysInYear(year || new Date().getFullYear());
  const perCard = mode === 'couple' ? target / 2 : target;
  const inRange = Number.isInteger(target) && (mode === 'couple' ? Number.isInteger(perCard) : true) && perCard >= dayCount && perCard <= dayCount * 10;
  const isValid = inRange && Boolean(findCardCounts(perCard, year));
  $('targetTotal').min = mode === 'couple' ? String(dayCount * 2) : String(dayCount);
  $('targetTotal').max = mode === 'couple' ? String(dayCount * 20) : String(dayCount * 10);
  $('targetHint').textContent = mode === 'couple'
    ? `Meta conjunta dividida igualmente: ${money(perCard)} para cada cartela. Faixa permitida para este ano: ${money(dayCount * 2)} a ${money(dayCount * 20)} no total.`
    : `Uma cartela com ${dayCount} bolinhas. Faixa permitida para este ano: ${money(dayCount)} a ${money(dayCount * 10)}.`;
  $('creationPreview').innerHTML = isValid
    ? `<strong>${mode === 'couple' ? 'Duas cartelas anuais' : 'Uma cartela anual'}</strong><br>${dayCount} bolinhas por pessoa, com valores de R$ 1, R$ 2, R$ 5 e R$ 10.<br>${mode === 'couple' ? `Meta individual: ${money(perCard)} · Meta conjunta: ${money(target)}.` : `Meta individual: ${money(target)}.`}`
    : `<strong>Confira a meta escolhida.</strong><br>Use uma meta divisível igualmente no casal e que possa ser formada exatamente com bolinhas de R$ 1, R$ 2, R$ 5 e R$ 10. Por cartela: ${money(dayCount)} a ${money(dayCount * 10)}.`;
  $('createRoomButton').disabled = !isValid;
}

function setupYearOptions() {
  const now = new Date();
  const initialYear = now.getMonth() >= 10 ? now.getFullYear() + 1 : now.getFullYear();
  for (let year = initialYear; year <= initialYear + 8; year += 1) {
    const option = document.createElement('option');
    option.value = String(year);
    option.textContent = String(year);
    $('challengeYear').append(option);
  }
  $('challengeYear').value = String(initialYear);
  updateCreationPreview();
}

async function fetchRoomData() {
  if (!currentUser || !currentRoom) return;
  const [memberResult, cardResult] = await Promise.all([
    supabase.from('room_members').select('user_id, display_name, role, created_at').eq('room_id', currentRoom.id).order('created_at'),
    supabase.from('challenge_cards').select('id, room_id, user_id, challenge_year, target_amount, day_values, created_at').eq('room_id', currentRoom.id).order('created_at')
  ]);
  if (memberResult.error) throw memberResult.error;
  if (cardResult.error) throw cardResult.error;
  members = memberResult.data || [];
  cards = cardResult.data || [];

  if (cards.length) {
    const result = await supabase.from('challenge_marks')
      .select('id, card_id, user_id, day_index, amount, marked_on, marked_at')
      .in('card_id', cards.map((card) => card.id))
      .order('marked_at', { ascending: false }).limit(1000);
    if (result.error) throw result.error;
    marks = result.data || [];
  } else {
    marks = [];
  }

  currentMember = members.find((member) => member.user_id === currentUser.id) || null;
  if (!currentMember) throw new Error('Esta conta não está vinculada a este desafio.');
}

async function loadRoomData() {
  if (!currentUser || !currentRoom) return;
  try {
    await fetchRoomData();
    renderDashboard();
    await showOwnerInviteIfNeeded();
  } catch (error) {
    setMessage($('appMessage'), error.message || 'Não foi possível atualizar o desafio.', true);
  }
}

async function enterApp(user) {
  if (!user) { showLogin(); return; }
  if (enteringUserId === user.id) return;
  if (currentUser?.id === user.id && (!screens.setup.hidden || !screens.dashboard.hidden)) return;
  enteringUserId = user.id;
  currentUser = user;
  stopSync();
  try {
    const { data: member, error: memberError } = await supabase
      .from('room_members').select('user_id, room_id, display_name, role').eq('user_id', user.id).maybeSingle();
    if (memberError) throw memberError;
    if (!member) {
      currentMember = null;
      currentRoom = null;
      members = []; cards = []; marks = [];
      showSetup();
      return;
    }
    const { data: room, error: roomError } = await supabase
      .from('rooms').select('id, room_code, room_name, mode, target_total, target_per_member, challenge_year').eq('id', member.room_id).single();
    if (roomError) throw roomError;
    currentMember = member;
    currentRoom = room;
    showDashboard();
    await loadRoomData();
    startSync();
  } catch (error) {
    showLogin(error.message || 'Não foi possível abrir seu desafio.');
  } finally {
    enteringUserId = null;
  }
}

async function showOwnerInviteIfNeeded() {
  $('invitePanel').hidden = true;
  if (!currentMember || currentMember.role !== 'owner' || currentRoom.mode !== 'couple' || members.length >= 2) return;
  const { data, error } = await supabase.rpc('get_my_room_invite');
  if (error) {
    setMessage($('appMessage'), error.message || 'Não foi possível recuperar o convite.', true);
    return;
  }
  $('inviteLink').value = makeInviteUrl(data.room_code, data.invite_token);
  $('invitePanel').hidden = false;
}

function startSync() {
  stopSync();
  refreshTimer = window.setInterval(() => { if (!document.hidden) loadRoomData(); }, 20000);
  realtimeChannel = supabase.channel(`challenge-marks-${currentRoom.id}`)
    .on('postgres_changes', { event: '*', schema: 'public', table: 'challenge_marks' }, (payload) => {
      const changedCardId = payload.new?.card_id || payload.old?.card_id;
      if (cards.some((card) => card.id === changedCardId)) loadRoomData();
    })
    .on('postgres_changes', { event: '*', schema: 'public', table: 'room_members' }, () => loadRoomData())
    .subscribe();
}

function renderSummaryCards() {
  const totalTarget = Number(currentRoom.target_total);
  const totalSaved = marks.reduce((sum, mark) => sum + Number(mark.amount), 0);
  const percent = Math.min(100, totalTarget > 0 ? (totalSaved / totalTarget) * 100 : 0);
  $('jointTotal').textContent = money(totalSaved);
  $('jointPercent').textContent = `${percent.toFixed(1).replace('.', ',')}%`;
  $('jointProgress').style.width = `${percent}%`;
  $('goalTargetLabel').textContent = `Meta ${currentRoom.mode === 'couple' ? 'do casal' : 'individual'}: ${money(totalTarget)}`;
  $('remainingValue').textContent = `Faltam ${money(Math.max(0, totalTarget - totalSaved))}`;
  $('goalEyebrow').textContent = currentRoom.mode === 'couple' ? 'META DO CASAL' : 'META INDIVIDUAL';
  $('goalFootnote').textContent = currentRoom.mode === 'couple'
    ? 'Cada pessoa tem sua própria cartela. As duas contribuições formam a meta conjunta.'
    : 'Sua cartela anual é pessoal. Cada bolinha marcada entra no seu total.';

  $('participantCount').textContent = currentRoom.mode === 'couple' ? `${members.length} de 2` : '1 participante';
  $('memberSummaries').innerHTML = members.map((member) => {
    const card = cards.find((item) => item.user_id === member.user_id);
    const cardMarks = card ? marks.filter((mark) => mark.card_id === card.id) : [];
    const saved = cardMarks.reduce((sum, mark) => sum + Number(mark.amount), 0);
    const target = Number(card?.target_amount || currentRoom.target_per_member);
    const ratio = Math.min(100, target ? saved / target * 100 : 0);
    return `<article class="member-card"><span class="member-name">${escapeHtml(member.display_name)}${member.user_id === currentUser.id ? ' · você' : ''}</span><strong class="member-value">${money(saved)}</strong><span class="member-target">de ${money(target)} · ${cardMarks.length} bolinhas</span><div class="member-mini-track"><span style="width:${ratio}%"></span></div></article>`;
  }).join('');
}

function renderAnnualCards() {
  const html = members.map((member) => {
    const card = cards.find((item) => item.user_id === member.user_id);
    if (!card) return '';
    const cardMarks = marks.filter((mark) => mark.card_id === card.id);
    const markedByIndex = new Map(cardMarks.map((mark) => [Number(mark.day_index), mark]));
    const saved = cardMarks.reduce((sum, mark) => sum + Number(mark.amount), 0);
    const canEdit = member.user_id === currentUser.id;
    const hasMarkToday = cardMarks.some((mark) => mark.marked_on === todayLocal());
    const year = Number(card.challenge_year);
    let position = 0;
    const monthBoxes = monthNames.map((monthName, monthIndex) => {
      const monthCount = new Date(year, monthIndex + 1, 0).getDate();
      let monthMarked = 0;
      const bubbles = [];
      for (let day = 0; day < monthCount; day += 1) {
        position += 1;
        const dayIndex = position;
        const amount = Number(card.day_values[dayIndex - 1]);
        const mark = markedByIndex.get(dayIndex);
        if (mark) monthMarked += 1;
        const isDisabled = !canEdit || (!mark && hasMarkToday);
        const title = `${day + 1} de ${monthName.toLowerCase()} — ${money(amount)}${mark ? ` · marcado em ${dateLabel(mark.marked_on)}` : ''}`;
        bubbles.push(`<button type="button" class="bubble${mark ? ' marked' : ''}" data-card-id="${card.id}" data-day-index="${dayIndex}" data-amount="${amount}" title="${escapeHtml(title)}" aria-label="${escapeHtml(title)}" ${isDisabled ? 'disabled' : ''}><strong>${amount}</strong></button>`);
      }
      return `<section class="month-box"><div class="month-title"><span>${monthName}</span><small>${monthMarked}/${monthCount}</small></div><div class="bubble-grid">${bubbles.join('')}</div></section>`;
    }).join('');
    const target = Number(card.target_amount);
    return `<article class="person-card"><header class="person-card-header"><div><h4>${escapeHtml(member.display_name)}${canEdit ? ' · sua cartela' : ''}</h4><p>${canEdit ? (hasMarkToday ? 'Você já marcou a bolinha de hoje.' : 'Escolha uma bolinha para marcar hoje.') : 'Cartela compartilhada · somente visualização'}</p></div><div class="person-card-total">${money(saved)}<small> / ${money(target)}</small></div></header><div class="month-grid">${monthBoxes}</div></article>`;
  }).join('');
  $('annualCards').innerHTML = html || '<p class="empty-history">A cartela ainda está sendo preparada.</p>';
  $('dailyStatus').textContent = marks.some((mark) => mark.user_id === currentUser.id && mark.marked_on === todayLocal()) ? 'Bolinha de hoje marcada' : 'Uma bolinha por dia';
}

function renderHistory() {
  const recent = [...marks].sort((a, b) => new Date(b.marked_at) - new Date(a.marked_at)).slice(0, 12);
  if (!recent.length) {
    $('historyList').innerHTML = '<p class="empty-history">Ainda não há bolinhas marcadas. Sua primeira conquista pode começar hoje!</p>';
    return;
  }
  $('historyList').innerHTML = recent.map((mark) => {
    const member = members.find((item) => item.user_id === mark.user_id);
    return `<div class="history-item"><span>${escapeHtml(member?.display_name || 'Participante')} · ${dateLabel(mark.marked_on)}</span><strong>+ ${money(mark.amount)}</strong></div>`;
  }).join('');
}

function renderDashboard() {
  if (!currentRoom || !currentMember) return;
  $('roomCode').textContent = currentRoom.room_code;
  $('roomName').textContent = currentRoom.room_name;
  $('accountName').textContent = currentMember.display_name;
  $('challengeYearLabel').textContent = currentRoom.challenge_year;
  $('cardsHeading').textContent = currentRoom.mode === 'couple' ? 'As cartelas do casal' : 'Sua cartela anual';
  renderSummaryCards();
  renderAnnualCards();
  renderHistory();
}

async function createRoom(event) {
  event.preventDefault();
  if (busy) return;
  const mode = $('challengeMode').value;
  const targetTotal = Number($('targetTotal').value);
  const year = Number($('challengeYear').value);
  const roomName = $('newRoomName').value.trim();
  const displayName = $('creatorName').value.trim();
  const perMemberTarget = mode === 'couple' ? targetTotal / 2 : targetTotal;
  let values;
  try {
    values = generateCardValues(perMemberTarget, year);
  } catch (error) {
    setMessage($('setupMessage'), error.message, true);
    return;
  }
  busy = true;
  const button = $('createRoomButton');
  button.disabled = true;
  button.textContent = 'Gerando sua cartela...';
  setMessage($('setupMessage'), '');
  try {
    const { data, error } = await supabase.rpc('create_room', {
      p_room_name: roomName,
      p_display_name: displayName,
      p_mode: mode,
      p_target_total: targetTotal,
      p_challenge_year: year,
      p_day_values: values
    });
    if (error) throw error;
    currentRoom = {
      id: data.room_id,
      room_code: data.room_code,
      room_name: data.room_name,
      mode: data.mode,
      target_total: data.target_total,
      target_per_member: data.target_per_member,
      challenge_year: data.challenge_year
    };
    await fetchRoomData();
    showDashboard();
    renderDashboard();
    await showOwnerInviteIfNeeded();
    startSync();
    setMessage($('appMessage'), mode === 'couple'
      ? `Desafio ${data.room_code} criado! Copie o convite e envie à outra pessoa.`
      : `Sua cartela individual ${data.room_code} foi criada. Boa economia!`);
    window.location.hash = `#/sala/${data.room_code}`;
  } catch (error) {
    setMessage($('setupMessage'), error.message || 'Não foi possível criar o desafio.', true);
  } finally {
    busy = false;
    button.disabled = false;
    button.textContent = 'Gerar minha cartela';
  }
}

async function joinRoom(event) {
  event.preventDefault();
  if (busy) return;
  const inviteToken = tokenFromInput($('inviteToken').value);
  const displayName = $('partnerName').value.trim();
  if (!inviteToken) {
    setMessage($('setupMessage'), 'Abra o link de convite recebido ou cole o código completo.', true);
    return;
  }
  busy = true;
  const button = $('joinRoomButton');
  button.disabled = true;
  button.textContent = 'Preparando sua cartela...';
  setMessage($('setupMessage'), '');
  try {
    // A função do banco retorna a meta individual e o ano para gerar a segunda cartela.
    const { data: preview, error: previewError } = await supabase.rpc('get_invite_details', { p_invite_token: inviteToken });
    if (previewError) throw previewError;
    const values = generateCardValues(Number(preview.target_per_member), Number(preview.challenge_year));
    const { data, error } = await supabase.rpc('join_room', {
      p_invite_token: inviteToken,
      p_display_name: displayName,
      p_day_values: values
    });
    if (error) throw error;
    currentRoom = {
      id: data.room_id,
      room_code: data.room_code,
      room_name: data.room_name,
      mode: data.mode,
      target_total: data.target_total,
      target_per_member: data.target_per_member,
      challenge_year: data.challenge_year
    };
    await fetchRoomData();
    showDashboard();
    renderDashboard();
    startSync();
    window.history.replaceState(null, '', `${window.location.origin}${window.location.pathname}#/sala/${data.room_code}`);
    setMessage($('appMessage'), `Você entrou no desafio ${data.room_code}. As duas cartelas estão conectadas!`);
  } catch (error) {
    setMessage($('setupMessage'), error.message || 'Não foi possível entrar no desafio.', true);
  } finally {
    busy = false;
    button.disabled = false;
    button.textContent = 'Entrar no desafio';
  }
}

async function toggleBubble(cardId, dayIndex, amount) {
  if (!currentUser || busy) return;
  const card = cards.find((item) => item.id === cardId);
  if (!card || card.user_id !== currentUser.id) return;
  const existing = marks.find((mark) => mark.card_id === cardId && Number(mark.day_index) === dayIndex);
  const alreadyMarkedToday = marks.some((mark) => mark.card_id === cardId && mark.marked_on === todayLocal());
  if (!existing && alreadyMarkedToday) {
    setMessage($('appMessage'), 'Você já marcou uma bolinha hoje. Amanhã tem mais!', true);
    return;
  }
  if (existing && !window.confirm(`Desmarcar esta bolinha de ${money(amount)}?`)) return;

  busy = true;
  setMessage($('appMessage'), existing ? 'Desfazendo marcação...' : 'Salvando sua conquista...');
  try {
    const result = existing
      ? await supabase.from('challenge_marks').delete().eq('id', existing.id)
      : await supabase.from('challenge_marks').insert({ card_id: cardId, user_id: currentUser.id, day_index: dayIndex, amount });
    if (result.error) {
      if (result.error.code === '23505') throw new Error('Você já marcou uma bolinha hoje. Atualize a cartela para conferir.');
      throw result.error;
    }
    await fetchRoomData();
    renderDashboard();
    setMessage($('appMessage'), existing ? 'Bolinha desmarcada.' : `Conquista registrada: ${money(amount)}. A outra pessoa já pode ver!`);
  } catch (error) {
    setMessage($('appMessage'), error.message || 'Não foi possível salvar a bolinha.', true);
  } finally {
    busy = false;
  }
}

async function signUp() {
  if (!supabase) return;
  const email = $('email').value.trim();
  const password = $('password').value;
  if (!email || !password || password.length < 6) {
    setMessage($('loginMessage'), 'Informe um e-mail válido e uma senha com pelo menos 6 caracteres.', true);
    return;
  }
  $('signupButton').disabled = true;
  $('signupButton').textContent = 'Criando conta...';
  try {
    const redirectUrl = `${window.location.origin}${window.location.pathname}${window.location.search}${window.location.hash}`;
    const { data, error } = await supabase.auth.signUp({ email, password, options: { emailRedirectTo: redirectUrl } });
    if (error) throw error;
    if (data.session && data.user) await enterApp(data.user);
    else setMessage($('loginMessage'), 'Conta criada! Confira seu e-mail, confirme o cadastro e depois entre no site.');
  } catch (error) {
    setMessage($('loginMessage'), error.message || 'Não foi possível criar a conta.', true);
  } finally {
    $('signupButton').disabled = false;
    $('signupButton').textContent = 'Criar minha conta';
  }
}

async function signOut() {
  if (supabase) await supabase.auth.signOut();
  showLogin('Você saiu da sua conta.');
}

async function copyInvite() {
  const value = $('inviteLink').value;
  if (!value) return;
  try {
    await navigator.clipboard.writeText(value);
    setMessage($('appMessage'), 'Convite copiado. Envie somente à pessoa que participará da sala.');
  } catch {
    $('inviteLink').focus();
    $('inviteLink').select();
    setMessage($('appMessage'), 'Selecione e copie o link do convite.');
  }
}

function initialize() {
  setupYearOptions();
  $('challengeMode').addEventListener('change', () => {
    $('targetTotal').value = $('challengeMode').value === 'couple' ? '5000' : '2500';
    updateCreationPreview();
  });
  $('targetTotal').addEventListener('input', updateCreationPreview);
  $('challengeYear').addEventListener('change', updateCreationPreview);

  if (!configured) {
    $('loginButton').disabled = true;
    $('signupButton').disabled = true;
    setMessage($('loginMessage'), 'O projeto está preparado, mas ainda falta conectar seu banco Supabase. Siga o LEIA-ME para configurar.', true);
    return;
  }

  supabase = createClient(config.SUPABASE_URL, config.SUPABASE_PUBLISHABLE_KEY);
  supabase.auth.onAuthStateChange((_event, session) => window.setTimeout(() => enterApp(session?.user || null), 0));
  supabase.auth.getSession().then(({ data, error }) => {
    if (error) setMessage($('loginMessage'), 'Não foi possível verificar sua sessão.', true);
    if (data?.session?.user) enterApp(data.session.user);
  });

  $('loginForm').addEventListener('submit', async (event) => {
    event.preventDefault();
    const button = $('loginButton');
    button.disabled = true;
    button.textContent = 'Entrando...';
    setMessage($('loginMessage'), '');
    try {
      const { data, error } = await supabase.auth.signInWithPassword({ email: $('email').value.trim(), password: $('password').value });
      if (error) throw error;
      if (data?.user) await enterApp(data.user);
    } catch {
      setMessage($('loginMessage'), 'E-mail ou senha incorretos, ou conta ainda não confirmada.', true);
    } finally {
      button.disabled = false;
      button.textContent = 'Entrar';
    }
  });

  $('signupButton').addEventListener('click', signUp);
  $('createRoomForm').addEventListener('submit', createRoom);
  $('joinRoomForm').addEventListener('submit', joinRoom);
  $('logoutButton').addEventListener('click', signOut);
  $('setupLogoutButton').addEventListener('click', signOut);
  $('copyInviteButton').addEventListener('click', copyInvite);
  $('annualCards').addEventListener('click', async (event) => {
    const button = event.target.closest('[data-card-id]');
    if (!button || button.disabled) return;
    await toggleBubble(button.dataset.cardId, Number(button.dataset.dayIndex), Number(button.dataset.amount));
  });
  document.addEventListener('visibilitychange', () => { if (!document.hidden && currentUser && currentRoom) loadRoomData(); });
}

initialize();
