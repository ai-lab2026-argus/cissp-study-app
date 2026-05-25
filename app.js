const storage = {
  reviewed: 'cissp_reviewed',
  best: 'cissp_best',
  missed: 'cissp_missed',
  cards: 'cissp_card_state'
};

function safeJSONParse(value, fallback) {
  try {
    return value ? JSON.parse(value) : fallback;
  } catch {
    return fallback;
  }
}

const state = {
  selectedDomain: 'all',
  cardIndex: 0,
  filteredCards: [],
  currentCardPool: 'all',
  quizIndex: 0,
  filteredQuestions: [],
  quizMode: 'all',
  answered: false,
  score: 0,
  reviewed: Number(localStorage.getItem(storage.reviewed) || 0),
  best: Number(localStorage.getItem(storage.best) || 0),
  missed: safeJSONParse(localStorage.getItem(storage.missed), []),
  cardState: safeJSONParse(localStorage.getItem(storage.cards), {}),
  domains: [],
  resources: null,
  counts: { flashcards: { all: 0 }, questions: { all: 0 } },
  flashcardsByDomain: {},
  questionsByDomain: {},
  bootstrapFlashcards: [],
  bootstrapQuestions: [],
  loadedDomains: new Set(),
  loadingDomains: new Map(),
  fullHydrationRequested: false,
  activeMode: 'flashcards',
  mobileMenuOpen: false,
  mobileHeaderHidden: false,
  lastScrollY: 0
};

const $ = id => document.getElementById(id);
const domainList = $('domainList');
const currentTitle = $('currentTitle');
const currentSubtitle = $('currentSubtitle');
const desktopCurrentTitle = $('desktopCurrentTitle');
const desktopCurrentSubtitle = $('desktopCurrentSubtitle');
const mobileCurrentTitle = $('mobileCurrentTitle');
const mobileCurrentSubtitle = $('mobileCurrentSubtitle');
const reviewedCount = $('reviewedCount');
const quizBest = $('quizBest');
const missedCount = $('missedCount');
const dueCount = $('dueCount');
const flashcardEl = $('flashcard');
const cardDomainTag = $('cardDomainTag');
const cardTerm = $('cardTerm');
const cardPrompt = $('cardPrompt');
const cardDefinition = $('cardDefinition');
const cardWhy = $('cardWhy');
const cardPosition = $('cardPosition');
const quizDomainTag = $('quizDomainTag');
const quizProgress = $('quizProgress');
const quizQuestion = $('quizQuestion');
const quizOptions = $('quizOptions');
const quizFeedback = $('quizFeedback');
const quizExplanation = $('quizExplanation');
const sidebar = $('sidebar');
const mobileOverlay = $('mobileOverlay');

function shuffle(arr) {
  return [...arr].sort(() => Math.random() - 0.5);
}

if (new URLSearchParams(window.location.search).get('reset') === '1') {
  Object.values(storage).forEach(key => localStorage.removeItem(key));
}

function saveState() {
  localStorage.setItem(storage.reviewed, String(state.reviewed));
  localStorage.setItem(storage.best, String(state.best));
  localStorage.setItem(storage.missed, JSON.stringify(state.missed));
  localStorage.setItem(storage.cards, JSON.stringify(state.cardState));
}

function getCardMeta(id) {
  return state.cardState[id] || { due: 0, ease: 'new' };
}

function setCardMeta(id, meta) {
  state.cardState[id] = { ...getCardMeta(id), ...meta };
  saveState();
}

function reviewDelay(level) {
  return { again: 0, hard: 1, good: 3, easy: 7 }[level] * 24 * 60 * 60 * 1000;
}

function getLoadedFlashcards() {
  return Object.values(state.flashcardsByDomain).flat();
}

function getLoadedQuestions() {
  return Object.values(state.questionsByDomain).flat();
}

function updateStats() {
  reviewedCount.textContent = state.reviewed;
  quizBest.textContent = `${state.best}%`;
  missedCount.textContent = state.missed.length;
  const now = Date.now();
  dueCount.textContent = getLoadedFlashcards().filter(c => (getCardMeta(c.id).due || 0) <= now).length;
}

function getDomainMeta(id) {
  return state.domains.find(d => d.id === id) || state.domains[0] || { name: 'All Domains', description: 'Balanced study across the full CISSP blueprint.' };
}

function getDomainCount(type, id) {
  return state.counts?.[type]?.[id] ?? 0;
}

function getLoadedDomainIds() {
  return state.domains.filter(d => d.id !== 'all' && state.loadedDomains.has(d.id)).map(d => d.id);
}

function getScopedCards() {
  const loadedCards = getLoadedFlashcards();
  let scoped = state.selectedDomain === 'all'
    ? loadedCards
    : (state.flashcardsByDomain[state.selectedDomain] || []);

  if (state.currentCardPool === 'due') {
    const now = Date.now();
    const due = scoped.filter(c => (getCardMeta(c.id).due || 0) <= now);
    return due.length ? due : scoped;
  }

  return scoped;
}

function getScopedQuestions() {
  const loadedQuestions = getLoadedQuestions();
  let scoped = state.selectedDomain === 'all'
    ? loadedQuestions
    : (state.questionsByDomain[state.selectedDomain] || []);

  if (state.quizMode === 'scenario') scoped = scoped.filter(q => q.type === 'scenario');
  if (state.quizMode === 'missed') scoped = scoped.filter(q => state.missed.includes(q.id));
  if (state.quizMode === 'weighted') {
    const weighted = [];
    state.domains
      .filter(d => d.id !== 'all')
      .forEach(d => {
        const items = state.questionsByDomain[d.id] || [];
        if (!items.length) return;
        const count = Math.max(1, Math.round(d.weight / 4));
        weighted.push(...shuffle(items).slice(0, count));
      });
    scoped = shuffle(weighted);
  }
  return scoped;
}

function filterContent() {
  state.filteredCards = getScopedCards();
  state.filteredQuestions = getScopedQuestions();
  state.cardIndex = 0;
  state.quizIndex = 0;
  state.answered = false;
  state.score = 0;
}

function getLoadStatus() {
  const loaded = getLoadedDomainIds().length;
  const total = Math.max(0, state.domains.length - 1);
  return { loaded, total, complete: total > 0 && loaded >= total };
}

function describeLoadStatus() {
  const { loaded, total, complete } = getLoadStatus();
  if (!total) return '';
  if (complete) return 'Full deck loaded.';
  return `Loading full deck in background (${loaded}/${total} domains ready).`;
}

function syncTitles(title, subtitle, mobileSubtitle = subtitle) {
  if (currentTitle) currentTitle.textContent = title;
  if (desktopCurrentTitle) desktopCurrentTitle.textContent = title;
  if (mobileCurrentTitle) mobileCurrentTitle.textContent = title;
  if (currentSubtitle) currentSubtitle.textContent = mobileSubtitle;
  if (desktopCurrentSubtitle) desktopCurrentSubtitle.textContent = subtitle;
  if (mobileCurrentSubtitle) mobileCurrentSubtitle.textContent = mobileSubtitle;
}

function updateHeaderSubtitle() {
  const meta = getDomainMeta(state.selectedDomain);
  const desktopBase = `${meta.description} Focus here roughly in proportion to exam weight.`;
  const mobileBase = state.selectedDomain === 'all'
    ? 'Review cards or quiz by domain.'
    : `${meta.weight}% exam weight · cards + quiz.`;
  const loadNote = state.selectedDomain === 'all' ? describeLoadStatus() : '';
  syncTitles(
    meta.name,
    loadNote ? `${desktopBase} ${loadNote}` : desktopBase,
    loadNote ? `${mobileBase} ${loadNote}` : mobileBase
  );
}

function syncMobileHeaderVisibility(forceHidden = state.mobileHeaderHidden) {
  if (window.innerWidth > 980) {
    state.mobileHeaderHidden = false;
    document.body.classList.remove('mobile-header-hidden');
    return;
  }

  state.mobileHeaderHidden = Boolean(forceHidden) && !state.mobileMenuOpen;
  document.body.classList.toggle('mobile-header-hidden', state.mobileHeaderHidden);
}

function handleMobileScroll() {
  if (window.innerWidth > 980) {
    syncMobileHeaderVisibility(false);
    state.lastScrollY = window.scrollY || 0;
    return;
  }

  const currentY = window.scrollY || 0;
  const delta = currentY - state.lastScrollY;

  if (currentY <= 16) {
    syncMobileHeaderVisibility(false);
  } else if (!state.mobileMenuOpen) {
    if (delta > 10) syncMobileHeaderVisibility(true);
    if (delta < -10) syncMobileHeaderVisibility(false);
  }

  state.lastScrollY = currentY;
}

function closeMobileMenu() {
  state.mobileMenuOpen = false;
  if (sidebar) sidebar.classList.remove('open');
  if (mobileOverlay) mobileOverlay.hidden = true;
  document.body.classList.remove('menu-open');
  syncMobileHeaderVisibility(false);
}

function openMobileMenu() {
  state.mobileMenuOpen = true;
  if (sidebar) sidebar.classList.add('open');
  if (mobileOverlay) mobileOverlay.hidden = false;
  document.body.classList.add('menu-open');
  syncMobileHeaderVisibility(false);
}

function renderDomains() {
  domainList.innerHTML = '';
  state.domains.forEach(domain => {
    const cardCount = getDomainCount('flashcards', domain.id);
    const qCount = getDomainCount('questions', domain.id);
    const btn = document.createElement('button');
    btn.className = `domain-btn ${state.selectedDomain === domain.id ? 'selected' : ''}`;
    btn.innerHTML = `<strong>${domain.name}</strong><br><span class="subtle">${domain.description}</span><br><span class="subtle">Weight: ${domain.weight}% · ${cardCount} cards · ${qCount} questions</span>`;
    btn.onclick = async () => {
      state.selectedDomain = domain.id;
      renderDomains();
      updateHeaderSubtitle();
      if (window.innerWidth <= 980) closeMobileMenu();
      if (domain.id === 'all') {
        filterContent();
        renderFlashcard();
        renderQuiz();
        queueHydrateAllDomains();
        return;
      }
      setLoadingState(`Loading ${domain.name}...`);
      await ensureDomainLoaded(domain.id);
      filterContent();
      renderFlashcard();
      renderQuiz();
      updateHeaderSubtitle();
      updateStats();
    };
    domainList.appendChild(btn);
  });
}

function renderFlashcard() {
  const card = state.filteredCards[state.cardIndex];
  flashcardEl.classList.remove('flipped');
  const isLoadingAll = state.selectedDomain === 'all' && !getLoadStatus().complete;
  flashcardEl.classList.toggle('loading', !card && isLoadingAll);
  if (!card) {
    cardDomainTag.textContent = isLoadingAll ? 'Preparing deck' : 'No cards';
    cardTerm.textContent = isLoadingAll ? 'Study content is on the way' : 'Nothing here yet';
    cardPrompt.textContent = state.selectedDomain === 'all'
      ? `${describeLoadStatus()} You can start in a specific domain now or wait a moment.`
      : 'Try another view.';
    cardDefinition.textContent = '';
    cardWhy.textContent = isLoadingAll ? 'The opening set loads first, then the rest of the deck fills in behind it.' : '';
    cardPosition.textContent = '0 / 0';
    return;
  }
  flashcardEl.classList.remove('loading');
  const meta = getCardMeta(card.id);
  cardDomainTag.textContent = `${getDomainMeta(card.domain).name} · ${meta.ease || 'new'}`;
  cardTerm.textContent = card.term;
  cardPrompt.textContent = 'Pause and explain it in your own words before flipping.';
  cardDefinition.textContent = card.definition;
  cardWhy.textContent = `Why it matters: ${card.why}`;
  cardPosition.textContent = `${state.cardIndex + 1} / ${state.filteredCards.length}`;
}

function ensureMissed(id, wrong) {
  if (wrong && !state.missed.includes(id)) state.missed.push(id);
  if (!wrong) state.missed = state.missed.filter(x => x !== id);
  saveState();
  updateStats();
}

function renderQuiz() {
  const q = state.filteredQuestions[state.quizIndex];
  quizOptions.innerHTML = '';
  quizFeedback.textContent = 'Pick the best answer.';
  quizExplanation.textContent = '';
  const isLoadingAll = state.selectedDomain === 'all' && !getLoadStatus().complete;
  const quizCard = document.querySelector('.quiz-card');
  if (quizCard) quizCard.classList.toggle('loading', !q && isLoadingAll);
  if (!q) {
    quizDomainTag.textContent = isLoadingAll ? 'Preparing quiz' : 'Done';
    quizProgress.textContent = isLoadingAll ? describeLoadStatus() : 'Quiz complete';
    quizQuestion.textContent = state.selectedDomain === 'all'
      ? 'More questions are loading into the mixed deck. You can keep studying a specific domain immediately.'
      : 'No more questions in this set yet.';
    quizFeedback.textContent = isLoadingAll ? 'The weighted pool expands automatically in the background.' : 'Pick the best answer.';
    return;
  }
  if (quizCard) quizCard.classList.remove('loading');
  quizDomainTag.textContent = `${getDomainMeta(q.domain).name} · ${q.type}`;
  quizProgress.textContent = `Question ${state.quizIndex + 1} / ${state.filteredQuestions.length}`;
  quizQuestion.textContent = q.question;
  q.options.forEach(option => {
    const btn = document.createElement('button');
    btn.className = 'quiz-option';
    btn.textContent = option;
    btn.onclick = () => {
      if (state.answered) return;
      state.answered = true;
      const correct = option === q.answer;
      if (correct) {
        btn.classList.add('correct');
        state.score += 1;
        quizFeedback.textContent = 'Correct.';
      } else {
        btn.classList.add('incorrect');
        quizFeedback.textContent = `Not quite — correct answer: ${q.answer}`;
      }
      [...quizOptions.children].forEach(child => {
        if (child.textContent === q.answer) child.classList.add('correct');
      });
      quizExplanation.textContent = q.explanation;
      ensureMissed(q.id, !correct);
      const pct = Math.round((state.score / (state.quizIndex + 1)) * 100);
      if (pct > state.best) {
        state.best = pct;
        saveState();
        updateStats();
      }
    };
    quizOptions.appendChild(btn);
  });
  state.answered = false;
}

function rateCard(level) {
  const card = state.filteredCards[state.cardIndex];
  if (!card) return;
  setCardMeta(card.id, { due: Date.now() + reviewDelay(level), ease: level });
  if (level !== 'again') state.reviewed += 1;
  saveState();
  updateStats();
  if (state.currentCardPool === 'due') state.filteredCards = getScopedCards();
  state.cardIndex = Math.min(state.cardIndex, Math.max(0, state.filteredCards.length - 1));
  renderFlashcard();
}

function setLoadingState(message) {
  flashcardEl?.classList.add('loading');
  document.querySelector('.quiz-card')?.classList.add('loading');
  cardTerm.textContent = message;
  cardPrompt.textContent = 'Loading study content...';
  cardWhy.textContent = 'The first study items appear quickly, then the full deck hydrates in the background.';
  quizQuestion.textContent = message;
  quizFeedback.textContent = 'Loading study content...';
}

function setErrorState(message) {
  flashcardEl?.classList.remove('loading');
  document.querySelector('.quiz-card')?.classList.remove('loading');
  syncTitles('Load error', message);
  cardDomainTag.textContent = 'Error';
  cardTerm.textContent = 'Unable to load study content';
  cardPrompt.textContent = message;
  quizDomainTag.textContent = 'Error';
  quizProgress.textContent = 'Load failed';
  quizQuestion.textContent = message;
  quizOptions.innerHTML = '';
  quizFeedback.textContent = 'Check the browser console or static server path.';
  quizExplanation.textContent = '';
}

async function fetchJSON(path) {
  const response = await fetch(path, { cache: 'no-store' });
  if (!response.ok) {
    throw new Error(`HTTP ${response.status} while loading ${path}`);
  }
  return response.json();
}

async function loadBootstrap() {
  const data = await fetchJSON('./data/bootstrap.json');
  state.domains = Array.isArray(data.domains) ? data.domains : [];
  state.resources = data.resources || null;
  state.counts = data.counts || state.counts;
  const bootstrapFlashcards = Array.isArray(data.bootstrapFlashcards) ? data.bootstrapFlashcards : [];
  const bootstrapQuestions = Array.isArray(data.bootstrapQuestions) ? data.bootstrapQuestions : [];
  state.bootstrapFlashcards = bootstrapFlashcards;
  state.bootstrapQuestions = bootstrapQuestions;
  bootstrapFlashcards.forEach(card => {
    if (!state.flashcardsByDomain[card.domain]) state.flashcardsByDomain[card.domain] = [];
    if (!state.flashcardsByDomain[card.domain].some(existing => existing.id === card.id)) {
      state.flashcardsByDomain[card.domain].push(card);
    }
  });
  bootstrapQuestions.forEach(question => {
    if (!state.questionsByDomain[question.domain]) state.questionsByDomain[question.domain] = [];
    if (!state.questionsByDomain[question.domain].some(existing => existing.id === question.id)) {
      state.questionsByDomain[question.domain].push(question);
    }
  });
}

async function ensureDomainLoaded(domainId) {
  if (!domainId || domainId === 'all') return;
  if (state.loadedDomains.has(domainId)) return;
  if (state.loadingDomains.has(domainId)) return state.loadingDomains.get(domainId);

  const promise = (async () => {
    const payload = await fetchJSON(`./data/${domainId}.json`);
    state.flashcardsByDomain[domainId] = Array.isArray(payload.flashcards) ? payload.flashcards : [];
    state.questionsByDomain[domainId] = Array.isArray(payload.questions) ? payload.questions : [];
    state.loadedDomains.add(domainId);
    filterContent();
    renderFlashcard();
    renderQuiz();
    renderDomains();
    updateHeaderSubtitle();
    updateStats();
  })().finally(() => {
    state.loadingDomains.delete(domainId);
  });

  state.loadingDomains.set(domainId, promise);
  return promise;
}

function queueHydrateAllDomains() {
  if (state.fullHydrationRequested) return;
  state.fullHydrationRequested = true;

  const work = async () => {
    for (const domain of state.domains) {
      if (domain.id === 'all') continue;
      await ensureDomainLoaded(domain.id);
    }
  };

  if ('requestIdleCallback' in window) {
    requestIdleCallback(() => { work().catch(handleLoadError); }, { timeout: 1200 });
  } else {
    setTimeout(() => { work().catch(handleLoadError); }, 150);
  }
}

function handleLoadError(error) {
  console.error(error);
  setErrorState(error.message || 'Unknown load failure');
}

function setClick(id, handler) {
  const el = $(id);
  if (el) el.onclick = handler;
}

function setMode(mode) {
  state.activeMode = mode;
  document.querySelectorAll('[data-mode]').forEach(b => b.classList.toggle('active', b.dataset.mode === mode));
  $('flashcardsView').classList.toggle('active', mode === 'flashcards');
  $('quizView').classList.toggle('active', mode === 'quiz');
}

function bindUI() {
  document.querySelectorAll('[data-mode]').forEach(btn => btn.onclick = async () => {
    const mode = btn.dataset.mode;
    setMode(mode);
    if (mode === 'quiz' && state.selectedDomain !== 'all') {
      await ensureDomainLoaded(state.selectedDomain);
      filterContent();
      renderQuiz();
    }
    if (mode === 'quiz' && state.selectedDomain === 'all') queueHydrateAllDomains();
  });

  document.querySelectorAll('.quiz-filter').forEach(btn => btn.onclick = async () => {
    document.querySelectorAll('.quiz-filter').forEach(b => {
      b.classList.remove('active');
      b.classList.add('ghost');
    });
    btn.classList.add('active');
    btn.classList.remove('ghost');
    state.quizMode = btn.dataset.quizFilter;
    if (state.quizMode === 'weighted' || state.quizMode === 'scenario' || state.quizMode === 'missed') {
      queueHydrateAllDomains();
    }
    filterContent();
    renderQuiz();
  });

  if (flashcardEl) {
    flashcardEl.onclick = () => flashcardEl.classList.toggle('flipped');
  }

  setClick('openSidebarBtn', openMobileMenu);
  setClick('closeSidebarBtn', closeMobileMenu);
  if (mobileOverlay) mobileOverlay.onclick = closeMobileMenu;
  window.addEventListener('resize', () => {
    if (window.innerWidth > 980 && state.mobileMenuOpen) closeMobileMenu();
  });
  window.addEventListener('keydown', event => {
    if (event.key === 'Escape' && state.mobileMenuOpen) closeMobileMenu();
  });

  setClick('prevCardBtn', async () => {
    if (!state.filteredCards.length && state.selectedDomain !== 'all') {
      await ensureDomainLoaded(state.selectedDomain);
      filterContent();
    }
    if (!state.filteredCards.length) return;
    state.cardIndex = (state.cardIndex - 1 + state.filteredCards.length) % state.filteredCards.length;
    renderFlashcard();
  });
  setClick('nextCardBtn', async () => {
    if (!state.filteredCards.length && state.selectedDomain !== 'all') {
      await ensureDomainLoaded(state.selectedDomain);
      filterContent();
    }
    if (!state.filteredCards.length) return;
    state.cardIndex = (state.cardIndex + 1) % state.filteredCards.length;
    renderFlashcard();
  });
  setClick('shuffleBtn', () => {
    state.filteredCards = shuffle(state.filteredCards);
    state.cardIndex = 0;
    renderFlashcard();
  });
  setClick('markKnownBtn', () => rateCard('good'));
  setClick('markReviewBtn', () => rateCard('again'));
  setClick('rateAgainBtn', () => rateCard('again'));
  setClick('rateHardBtn', () => rateCard('hard'));
  setClick('rateGoodBtn', () => rateCard('good'));
  setClick('rateEasyBtn', () => rateCard('easy'));
  setClick('showDueBtn', () => {
    state.currentCardPool = 'due';
    filterContent();
    renderFlashcard();
    updateStats();
  });
  setClick('showAllCardsBtn', () => {
    state.currentCardPool = 'all';
    filterContent();
    renderFlashcard();
    updateStats();
  });
  setClick('nextQuestionBtn', async () => {
    if (!state.filteredQuestions.length && state.selectedDomain !== 'all') {
      await ensureDomainLoaded(state.selectedDomain);
      filterContent();
    }
    if (!state.filteredQuestions.length) return;
    state.quizIndex += 1;
    renderQuiz();
  });
}

async function init() {
  setLoadingState('Loading...');
  bindUI();
  try {
    await loadBootstrap();
    filterContent();
    renderDomains();
    renderFlashcard();
    renderQuiz();
    updateStats();
    updateHeaderSubtitle();
    setMode('flashcards');
    state.lastScrollY = window.scrollY || 0;
    syncMobileHeaderVisibility(false);
    queueHydrateAllDomains();
  } catch (error) {
    handleLoadError(error);
  }
}

init();
