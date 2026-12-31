(() => {
  'use strict';

  const $ = (selector) => document.querySelector(selector);
  const $$ = (selector) => Array.from(document.querySelectorAll(selector));
  const screens = { home: $('#homeScreen'), config: $('#configScreen'), game: $('#gameScreen'), results: $('#resultsScreen') };
  const storage = {
    get(key, fallback) { try { const value = localStorage.getItem(key); return value === null ? fallback : value; } catch { return fallback; } },
    set(key, value) { try { localStorage.setItem(key, value); } catch { /* The game still works without storage. */ } }
  };
  const state = {
    category: 'multiply', mode: 'continuous', digits: 2, progression: 'fixed', direction: 'ltr', duration: 60,
    manual: null, phase: 'home', currentDifficulty: 2, question: null, entries: [], reviewed: false,
    lastOutcome: null, lastReview: null, stats: freshStats(), questionStartedAt: 0, deadline: null, timerInterval: null,
    questionNumber: 0, soundOn: storage.get('vma-sound', 'on') !== 'off', nextTimeout: null, sessionStartedAt: 0
  };

  function freshStats() { return { correct: 0, incorrect: 0, attempts: 0, score: 0, streak: 0, bestStreak: 0, totalMs: 0 }; }
  function showScreen(name) {
    Object.entries(screens).forEach(([key, node]) => { node.hidden = key !== name; });
    state.phase = name;
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }
  function selectedMode() { return $('input[name="mode"]:checked')?.value || 'continuous'; }
  function selectedTimer() {
    const timer = $('input[name="timer"]:checked')?.value || '60';
    if (timer === 'custom') return Math.max(1, Math.min(3600, Number($('#customSeconds').value) || 1));
    return timer === 'none' ? 0 : Number(timer);
  }
  function categoryName(category = state.category) {
    return category === 'multiply' ? 'Multiplication' : category === 'square' ? 'Squares' : 'Square roots';
  }
  function escapeHtml(value) {
    return String(value).replace(/[&<>"']/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]);
  }
  function updateModeUI() {
    state.mode = selectedMode();
    $$('[data-mode-card]').forEach((card) => card.classList.toggle('selected', card.dataset.modeCard === state.mode));
    let noTimer = $('.time-choice.no-time');
    if (state.mode === 'single' && !noTimer) {
      noTimer = document.createElement('label');
      noTimer.className = 'time-choice no-time';
      noTimer.innerHTML = '<input type="radio" name="timer" value="none"><span>Open</span>';
      $('#timerChoices').appendChild(noTimer);
      noTimer.querySelector('input').addEventListener('change', updateTimerUI);
    } else if (state.mode !== 'single' && noTimer) {
      if (noTimer.querySelector('input').checked) $('#timerChoices input[value="60"]').checked = true;
      noTimer.remove();
    }
    $('#timerChoices').classList.toggle('single-timers', state.mode === 'single');
    $('#timerHint').textContent = state.mode === 'continuous'
      ? 'Your full session is timed. The next question appears after every answer.'
      : 'Review each answer before moving on. Choose a session timer or open practice.';
    updateTimerUI();
  }
  function updateTimerUI() {
    $$('.time-choice').forEach((item) => item.classList.toggle('selected', !!item.querySelector('input')?.checked));
    const custom = $('input[name="timer"]:checked')?.value === 'custom';
    $('#customTimeRow').hidden = !custom;
  }
  function updateCategoryUI() {
    $$('.category-tab').forEach((button) => {
      const active = button.dataset.category === state.category;
      button.classList.toggle('active', active);
      button.setAttribute('aria-selected', String(active));
    });
    const root = state.category === 'root';
    $('#digits').disabled = root;
    $('#progression').disabled = root || $('#manualEnabled').checked;
    $('#manualEnabled').disabled = false;
    updateManualFields();
  }
  function updateManualFields() {
    const enabled = $('#manualEnabled').checked;
    const container = $('#manualFields');
    container.hidden = !enabled;
    $('#progression').disabled = enabled || state.category === 'root';
    if (!enabled) return;
    let content = '';
    if (state.category === 'multiply') {
      content = `<div class="manual-field"><label for="manualA">FIRST OPERAND</label><input id="manualA" type="number" inputmode="numeric" min="10" placeholder="e.g. 84"></div><div class="manual-field"><label for="manualB">SECOND OPERAND</label><input id="manualB" type="number" inputmode="numeric" min="10" placeholder="e.g. 27"></div><p class="manual-tip">Enter two positive numbers with the selected number of digits.</p>`;
    } else if (state.category === 'square') {
      content = `<div class="manual-field"><label for="manualA">NUMBER TO SQUARE</label><input id="manualA" type="number" inputmode="numeric" min="10" placeholder="e.g. 84"></div><p class="manual-tip">Enter a positive number with the selected number of digits.</p>`;
    } else {
      content = `<div class="manual-field"><label for="manualA">PERFECT SQUARE</label><input id="manualA" type="number" inputmode="numeric" min="10000" max="99999" placeholder="e.g. 15625"></div><p class="manual-tip">Enter a five-digit perfect square.</p>`;
    }
    container.innerHTML = content;
  }
  function updateBestLabel() {
    const best = Number(storage.get('vma-best-score', '0')) || 0;
    $('#personalBest').innerHTML = `${best} <small>pts</small>`;
  }

  function integerInput(id, label) {
    const raw = $(id)?.value?.trim() || '';
    if (!/^\d+$/.test(raw)) throw new Error(`${label} needs a whole number.`);
    const value = Number(raw);
    if (!Number.isSafeInteger(value)) throw new Error(`${label} is too large.`);
    return value;
  }
  function manualQuestion() {
    const digits = Number($('#digits').value);
    if (state.category === 'multiply') {
      const a = integerInput('#manualA', 'The first operand');
      const b = integerInput('#manualB', 'The second operand');
      if (a < 10 ** (digits - 1) || a >= 10 ** digits || b < 10 ** (digits - 1) || b >= 10 ** digits) {
        throw new Error(`Both operands must have exactly ${digits} digits.`);
      }
      return { kind: 'multiply', a, b, answer: a * b, digits };
    }
    const a = integerInput('#manualA', state.category === 'square' ? 'The number' : 'The radicand');
    if (state.category === 'square') {
      if (a < 10 ** (digits - 1) || a >= 10 ** digits) throw new Error(`The number must have exactly ${digits} digits.`);
      return { kind: 'square', a, answer: a * a, digits };
    }
    const root = Math.sqrt(a);
    if (a < 10000 || a > 99999 || !Number.isInteger(root)) throw new Error('Enter a five-digit perfect square.');
    return { kind: 'root', a, answer: root, digits: 3 };
  }
  function randomInteger(min, max) { return Math.floor(Math.random() * (max - min + 1)) + min; }
  function generatedQuestion() {
    const digits = state.category === 'root' ? 3 : state.currentDifficulty;
    const min = 10 ** (digits - 1);
    const max = 10 ** digits - 1;
    if (state.category === 'multiply') {
      const a = randomInteger(min, max), b = randomInteger(min, max);
      return { kind: 'multiply', a, b, answer: a * b, digits };
    }
    if (state.category === 'square') {
      const a = randomInteger(min, max);
      return { kind: 'square', a, answer: a * a, digits };
    }
    const root = randomInteger(100, 316);
    return { kind: 'root', a: root * root, answer: root, digits: 3 };
  }
  function makeQuestion() {
    return state.manual ? { ...state.manual } : generatedQuestion();
  }
  function answerCapacity(question) {
    if (question.kind === 'root') return Math.max(3, String(question.answer).length) + 1;
    return Math.max(question.digits * 2, String(question.answer).length) + 1;
  }
  function questionLabel(question) {
    if (question.kind === 'multiply') return `${question.digits}-DIGIT × ${question.digits}-DIGIT`;
    if (question.kind === 'square') return `${question.digits}-DIGIT SQUARE`;
    return 'FIVE-DIGIT PERFECT SQUARE';
  }
  function renderMath(question) {
    if (question.kind === 'multiply') {
      return `<div class="math-stack" aria-label="${question.a} multiplied by ${question.b}"><div class="math-operand">${question.a}</div><div class="math-second"><span class="math-symbol">×</span><span>${question.b}</span></div><div class="math-rule"></div></div>`;
    }
    if (question.kind === 'square') return `<div class="math-prompt">${question.a}<span class="math-op">²</span><span class="math-subtitle">Find the square</span></div>`;
    return `<div class="math-prompt"><span class="math-op">√</span>${question.a}<span class="math-subtitle">Find the square root</span></div>`;
  }
  function updateDigitProgress() {
    const count = state.entries.filter((digit) => digit !== '').length;
    $('#digitProgress').textContent = `${count} DIGIT${count === 1 ? '' : 'S'}`;
  }
  function focusFlowNext(index) {
    const step = state.direction === 'ltr' ? 1 : -1;
    for (let i = index + step; i >= 0 && i < state.entries.length; i += step) {
      if (!state.entries[i]) { $('#digitRow').children[i].focus(); return; }
    }
    for (let i = index + step; i >= 0 && i < state.entries.length; i += step) {
      if (i !== index) { $('#digitRow').children[i].focus(); return; }
    }
    $('#digitRow').children[index]?.blur();
  }
  function renderDigitInputs() {
    const row = $('#digitRow');
    const capacity = answerCapacity(state.question);
    state.entries = Array(capacity).fill('');
    row.innerHTML = '';
    row.classList.toggle('many-digits', capacity >= 8);
    row.dir = 'ltr';
    row.dataset.direction = state.direction;
    $('#directionHint').textContent = state.direction === 'ltr' ? 'TYPE LEFT TO RIGHT' : 'TYPE RIGHT TO LEFT';
    $('#inputHint').textContent = state.direction === 'ltr' ? 'Type a digit to move across the answer.' : 'Start at the right. Each digit moves one place left.';
    for (let i = 0; i < capacity; i++) {
      const input = document.createElement('input');
      input.className = 'digit-input';
      input.type = 'text';
      input.inputMode = 'numeric';
      input.pattern = '[0-9]*';
      input.autocomplete = 'off';
      input.maxLength = 1;
      input.dataset.index = String(i);
      input.setAttribute('aria-label', `Answer digit ${i + 1} of ${capacity}`);
      input.addEventListener('keydown', onDigitKeydown);
      input.addEventListener('input', onDigitInput);
      input.addEventListener('focus', () => input.select());
      row.appendChild(input);
    }
    updateDigitProgress();
  }
  function onDigitInput(event) {
    if (state.phase !== 'game' || state.reviewed) return;
    const input = event.currentTarget;
    const index = Number(input.dataset.index);
    const raw = input.value.replace(/[^0-9]/g, '');
    if (raw.length > 1) {
      const step = state.direction === 'ltr' ? 1 : -1;
      let cursor = index;
      for (const char of raw) {
        if (cursor < 0 || cursor >= state.entries.length) break;
        state.entries[cursor] = char;
        $('#digitRow').children[cursor].value = char;
        cursor += step;
      }
      input.value = state.entries[index];
      updateDigitProgress();
      const next = Math.max(0, Math.min(state.entries.length - 1, cursor - step));
      $('#digitRow').children[next]?.focus();
      return;
    }
    input.value = raw;
    state.entries[index] = raw;
    updateDigitProgress();
    if (raw) focusFlowNext(index);
  }
  function onDigitKeydown(event) {
    if (state.phase !== 'game' || state.reviewed) return;
    const input = event.currentTarget;
    const index = Number(input.dataset.index);
    const step = state.direction === 'ltr' ? 1 : -1;
    if (event.key === 'Enter') { event.preventDefault(); submitAnswer(); return; }
    if (event.key === 'Backspace') {
      event.preventDefault();
      if (state.entries[index]) {
        state.entries[index] = '';
        input.value = '';
        updateDigitProgress();
      } else {
        const previous = index - step;
        if (previous >= 0 && previous < state.entries.length) $('#digitRow').children[previous].focus();
      }
    } else if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
      event.preventDefault();
      const target = index + (event.key === 'ArrowLeft' ? -1 : 1);
      if (target >= 0 && target < state.entries.length) $('#digitRow').children[target].focus();
    } else if (event.key === 'Escape') input.blur();
  }
  function enteredAnswer() {
    let value = state.entries.filter((digit) => digit !== '').join('');
    value = value.replace(/^0+(?=\d)/, '');
    return value;
  }
  function showFeedback(message, correct) {
    const node = $('#feedbackMessage');
    node.textContent = message;
    node.classList.toggle('is-wrong', !correct);
  }
  function paintInputFeedback(actual, expected) {
    const inputs = Array.from($('#digitRow').children);
    inputs.forEach((input) => { input.classList.remove('is-correct', 'is-wrong', 'is-missing'); input.disabled = true; });
    const filledIndices = inputs.map((input, index) => input.value ? index : -1).filter((index) => index >= 0);
    const expectedDigits = String(expected);
    const actualChars = filledIndices.map((index) => inputs[index].value);
    const offset = state.direction === 'ltr' ? 0 : expectedDigits.length - actualChars.length;
    filledIndices.forEach((boxIndex, i) => {
      const expectedIndex = offset + i;
      const input = inputs[boxIndex];
      input.classList.add(expectedIndex >= 0 && expectedDigits[expectedIndex] === actualChars[i] ? 'is-correct' : 'is-wrong');
    });
    if (actualChars.length < expectedDigits.length) {
      const missingCount = expectedDigits.length - actualChars.length;
      const targetSlots = state.direction === 'ltr'
        ? inputs.slice(Math.min(inputs.length, filledIndices.length), Math.min(inputs.length, filledIndices.length + missingCount))
        : inputs.slice(Math.max(0, inputs.length - expectedDigits.length), Math.max(0, inputs.length - expectedDigits.length + missingCount));
      targetSlots.forEach((input) => { if (!input.value) input.classList.add('is-missing'); });
    }
  }
  function snapshotReview(answer, outcome) {
    return { question: { ...state.question }, answer, outcome, direction: state.direction };
  }
  function renderQuestion() {
    state.question = makeQuestion();
    state.questionNumber += 1;
    state.reviewed = false;
    state.lastOutcome = null;
    state.questionStartedAt = Date.now();
    $('#questionNumber').textContent = String(state.questionNumber).padStart(2, '0');
    $('#questionTitle').textContent = categoryName();
    $('#questionTag').textContent = questionLabel(state.question);
    $('#mathArea').innerHTML = renderMath(state.question);
    $('#feedbackMessage').textContent = '';
    $('#feedbackMessage').classList.remove('is-wrong');
    $('#submitAnswer').disabled = false;
    $('#submitAnswer').hidden = false;
    $('#nextQuestion').hidden = state.mode !== 'continuous';
    $('#nextQuestion').textContent = state.mode === 'continuous' ? 'Skip question  →' : 'Next question  →';
    renderDigitInputs();
    updateStatsUI();
    if (state.mode === 'continuous') setTimeout(() => $('#digitRow').children[0]?.focus({ preventScroll: true }), 80);
    else setTimeout(() => $('#digitRow').children[0]?.focus({ preventScroll: true }), 80);
  }
  function getQuestionTime() { return Math.max(0, Date.now() - state.questionStartedAt); }
  function recordAnswer(answer, skipped = false) {
    const expected = String(state.question.answer);
    const correct = !skipped && answer === expected;
    const elapsed = getQuestionTime();
    state.stats.attempts += 1;
    state.stats.totalMs += elapsed;
    if (correct) {
      state.stats.correct += 1;
      state.stats.streak += 1;
      state.stats.bestStreak = Math.max(state.stats.bestStreak, state.stats.streak);
      state.stats.score += 10 + Math.min(10, state.stats.streak - 1);
      if (state.progression === 'progressive' && !state.manual && state.category !== 'root') {
        state.currentDifficulty = Math.min(4, state.currentDifficulty + 1);
      }
    } else {
      state.stats.incorrect += 1;
      state.stats.streak = 0;
    }
    state.lastOutcome = correct;
    state.lastReview = snapshotReview(skipped ? '' : answer, correct);
    return correct;
  }
  function submitAnswer() {
    if (state.phase !== 'game' || state.reviewed) return;
    const answer = enteredAnswer();
    if (!answer) { showFeedback('Enter your answer first.', false); $('#digitRow').children[state.direction === 'ltr' ? 0 : state.entries.length - 1]?.focus(); return; }
    const correct = recordAnswer(answer);
    state.reviewed = true;
    paintInputFeedback(answer, state.question.answer);
    updateStatsUI();
    playTone(correct ? 'good' : 'bad');
    showFeedback(correct ? 'Correct. Keep that rhythm.' : `Not quite. The answer is ${state.question.answer}.`, correct);
    $('#submitAnswer').disabled = true;
    if (state.mode === 'single') {
      $('#submitAnswer').hidden = true;
      $('#nextQuestion').hidden = false;
      $('#nextQuestion').textContent = 'Next question  →';
      return;
    }
    state.nextTimeout = setTimeout(() => {
      if (state.phase === 'game') renderQuestion();
    }, 650);
  }
  function skipQuestion() {
    if (state.phase !== 'game') return;
    if (state.mode === 'single' && state.reviewed) { renderQuestion(); return; }
    if (state.reviewed) return;
    recordAnswer(enteredAnswer(), true);
    state.reviewed = true;
    paintInputFeedback(enteredAnswer(), state.question.answer);
    updateStatsUI();
    showFeedback(`Skipped. The answer is ${state.question.answer}.`, false);
    if (state.mode === 'single') {
      $('#submitAnswer').hidden = true;
      $('#nextQuestion').hidden = false;
      $('#nextQuestion').textContent = 'Next question  →';
    } else {
      state.nextTimeout = setTimeout(() => { if (state.phase === 'game') renderQuestion(); }, 650);
    }
  }
  function accuracy() { return state.stats.attempts ? Math.round(state.stats.correct / state.stats.attempts * 100) : 0; }
  function avgTime() { return state.stats.attempts ? `${(state.stats.totalMs / state.stats.attempts / 1000).toFixed(1)}s` : '—'; }
  function updateStatsUI() {
    $('#scoreValue').textContent = state.stats.score;
    $('#correctValue').textContent = state.stats.correct;
    $('#incorrectValue').textContent = state.stats.incorrect;
    $('#accuracyValue').textContent = `${accuracy()}%`;
    $('#streakValue').innerHTML = `${state.stats.bestStreak} <small>✦</small>`;
    $('#attemptedValue').textContent = state.stats.attempts;
    $('#averageValue').textContent = avgTime();
  }
  function clockLabel(seconds) {
    const safe = Math.max(0, Math.ceil(seconds));
    return `${String(Math.floor(safe / 60)).padStart(2, '0')}:${String(safe % 60).padStart(2, '0')}`;
  }
  function timerTick() {
    if (state.phase !== 'game' || state.duration <= 0 || state.deadline === null) return;
    const remaining = Math.max(0, (state.deadline - Date.now()) / 1000);
    $('#timerValue').textContent = clockLabel(remaining);
    $('#timerValue').classList.toggle('urgent', remaining <= 10);
    $('#timerBar').style.width = `${Math.max(0, remaining / state.duration * 100)}%`;
    if (remaining <= 0) finishGame('timeout');
  }
  function startGame(configOverride = null) {
    if (state.nextTimeout) clearTimeout(state.nextTimeout);
    if (state.timerInterval) clearInterval(state.timerInterval);
    if (configOverride) {
      state.category = configOverride.category;
      state.mode = configOverride.mode;
      state.digits = configOverride.digits;
      state.progression = configOverride.progression;
      state.direction = configOverride.direction;
      state.duration = configOverride.duration;
      state.manual = configOverride.manual;
    } else {
      state.category = $$('.category-tab').find((button) => button.classList.contains('active'))?.dataset.category || 'multiply';
      state.mode = selectedMode();
      state.digits = Number($('#digits').value);
      state.progression = $('#progression').value;
      state.direction = $('#entryDirection').value;
      state.duration = selectedTimer();
      try { state.manual = $('#manualEnabled').checked ? manualQuestion() : null; }
      catch (error) { window.alert(error.message); return; }
    }
    state.currentDifficulty = state.digits;
    state.stats = freshStats();
    state.questionNumber = 0;
    state.lastReview = null;
    state.lastOutcome = null;
    state.reviewed = false;
    state.deadline = state.duration > 0 ? Date.now() + state.duration * 1000 : null;
    state.sessionStartedAt = Date.now();
    $('#gameModeLabel').textContent = state.mode === 'continuous' ? 'CONTINUOUS CHALLENGE' : 'SINGLE CHALLENGE';
    $('#timerValue').textContent = state.duration > 0 ? clockLabel(state.duration) : '∞';
    $('#timerValue').classList.remove('urgent');
    $('#timerBar').style.width = '100%';
    $('#timerBar').parentElement.style.opacity = state.duration > 0 ? '1' : '.35';
    $('#workspace').value = '';
    $('#workspace').hidden = !$('#workspaceToggle').checked;
    showScreen('game');
    renderQuestion();
    if (state.duration > 0) {
      state.timerInterval = setInterval(timerTick, 150);
      timerTick();
    }
  }

  function reviewMarkup(review) {
    const q = review.question;
    if (q.kind === 'multiply') return `<div class="review-mini-math"><div>${q.a}</div><div class="math-second"><span class="math-symbol">×</span><span>${q.b}</span></div><div class="math-rule"></div></div>`;
    if (q.kind === 'square') return `<div class="review-prompt">${q.a}<span class="math-op">²</span></div>`;
    return `<div class="review-prompt"><span class="math-op">√</span>${q.a}</div>`;
  }
  function renderComparison(expectedValue, answerValue, direction = 'rtl') {
    const expected = String(expectedValue);
    const actual = answerValue == null ? '' : String(answerValue);
    const width = Math.max(expected.length, actual.length, 1);
    const expectedAligned = direction === 'ltr' ? expected.padEnd(width, ' ') : expected.padStart(width, ' ');
    const actualAligned = direction === 'ltr' ? actual.padEnd(width, ' ') : actual.padStart(width, ' ');
    const expectedHtml = Array.from(expectedAligned).map((char) => `<span class="comparison-digit">${char === ' ' ? '&nbsp;' : char}</span>`).join('');
    const actualHtml = Array.from(actualAligned).map((char, index) => {
      if (char === ' ') return '<span class="comparison-digit missing">&nbsp;</span>';
      const correct = char === expectedAligned[index];
      return `<span class="comparison-digit ${correct ? 'good' : 'bad'}">${char}</span>`;
    }).join('');
    $('#comparison').innerHTML = `<span class="comparison-label">EXPECTED</span><div class="comparison-digits">${expectedHtml}</div><span class="comparison-label">YOUR ANSWER</span><div class="comparison-digits">${actualHtml}</div>`;
  }
  function sessionHistory() {
    try { return JSON.parse(storage.get('vma-history', '[]')) || []; } catch { return []; }
  }
  function saveSession() {
    const previousBest = Number(storage.get('vma-best-score', '0')) || 0;
    storage.set('vma-best-score', String(Math.max(previousBest, state.stats.score)));
    const history = sessionHistory();
    history.unshift({ score: state.stats.score, accuracy: accuracy(), correct: state.stats.correct, category: categoryName(), at: Date.now() });
    storage.set('vma-history', JSON.stringify(history.slice(0, 5)));
  }
  function renderHistory() {
    const history = sessionHistory();
    const node = $('#historyList');
    if (!history.length) { node.innerHTML = '<div class="history-empty">Your completed sessions will show up here.</div>'; return; }
    node.innerHTML = history.slice(0, 4).map((entry) => `<div class="history-entry"><span>${escapeHtml(entry.category)} · ${Number(entry.accuracy) || 0}%</span><b>${Number(entry.score) || 0} pts</b></div>`).join('');
  }
  function finishGame(reason = 'complete') {
    if (state.phase !== 'game') return;
    if (state.timerInterval) clearInterval(state.timerInterval);
    if (state.nextTimeout) clearTimeout(state.nextTimeout);
    state.timerInterval = null;
    state.nextTimeout = null;
    let review = state.lastReview;
    if (state.question && (!state.reviewed || state.lastOutcome === false)) {
      review = snapshotReview(state.reviewed ? enteredAnswer() : '', state.reviewed ? state.lastOutcome : null);
    }
    saveSession();
    $('#finalScore').textContent = state.stats.score;
    $('#finalCorrect').textContent = state.stats.correct;
    $('#finalIncorrect').textContent = state.stats.incorrect;
    $('#finalAccuracy').textContent = `${accuracy()}%`;
    $('#finalStreak').textContent = state.stats.bestStreak;
    $('#finalAverage').textContent = avgTime();
    $('#finalAttempted').textContent = state.stats.attempts;
    const great = accuracy() >= 80 && state.stats.attempts > 0;
    $('#resultTitle').textContent = reason === 'timeout' ? 'Time is up.' : great ? 'Well played.' : 'Nice work showing up.';
    $('#resultSubtitle').textContent = reason === 'timeout' ? 'Your session is saved. Take a look at the last question.' : 'Every session makes the next one stronger.';
    $('#resultGrade').innerHTML = great ? 'ON A<br>ROLL' : state.stats.attempts ? 'KEEP<br>GOING' : 'GOOD<br>START';
    $('#resultEmblem').textContent = reason === 'timeout' ? '◷' : '✦';
    if (review) {
      $('#reviewCard').hidden = false;
      $('#reviewQuestion').innerHTML = reviewMarkup(review);
      renderComparison(review.question.answer, review.answer, review.direction || state.direction);
      $('#reviewMark').textContent = review.outcome === true ? '✓' : '↗';
      $('#reviewMark').style.color = review.outcome === true ? 'var(--green)' : 'var(--red)';
      if (review.outcome === true) $('#reviewNote').textContent = 'Solved correctly.';
      else if (review.answer === '') $('#reviewNote').textContent = reason === 'timeout' ? 'Time ran out before this question was answered.' : `The correct answer is ${review.question.answer}.`;
      else $('#reviewNote').textContent = `Correct answer: ${review.question.answer}.`;
    } else {
      $('#reviewCard').hidden = true;
    }
    renderHistory();
    updateBestLabel();
    showScreen('results');
  }

  let audioContext = null;
  function playTone(type) {
    if (!state.soundOn) return;
    try {
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      if (!AudioCtx) return;
      audioContext ||= new AudioCtx();
      if (audioContext.state === 'suspended') audioContext.resume();
      const oscillator = audioContext.createOscillator();
      const gain = audioContext.createGain();
      oscillator.type = 'sine';
      oscillator.frequency.value = type === 'good' ? 660 : 260;
      gain.gain.setValueAtTime(.0001, audioContext.currentTime);
      gain.gain.exponentialRampToValueAtTime(.065, audioContext.currentTime + .018);
      gain.gain.exponentialRampToValueAtTime(.0001, audioContext.currentTime + (type === 'good' ? .14 : .19));
      oscillator.connect(gain); gain.connect(audioContext.destination); oscillator.start(); oscillator.stop(audioContext.currentTime + .2);
    } catch { /* Audio is optional. */ }
  }
  function updateSoundButtons() {
    const label = state.soundOn ? 'Turn sounds off' : 'Turn sounds on';
    [$('#soundToggle'), $('#gameSoundToggle')].forEach((button) => { button.setAttribute('aria-label', label); button.classList.toggle('sound-muted', !state.soundOn); });
  }
  function toggleSound() {
    state.soundOn = !state.soundOn;
    storage.set('vma-sound', state.soundOn ? 'on' : 'off');
    updateSoundButtons();
    if (state.soundOn) playTone('good');
  }

  $('#startSetup').addEventListener('click', () => { updateBestLabel(); showScreen('config'); });
  $('#backHome').addEventListener('click', () => showScreen('home'));
  $('#startGame').addEventListener('click', () => startGame());
  $('#quitGame').addEventListener('click', () => finishGame('complete'));
  $('#restartGame').addEventListener('click', () => startGame({ category: state.category, mode: state.mode, digits: state.digits, progression: state.progression, direction: state.direction, duration: state.duration, manual: state.manual }));
  $('#submitAnswer').addEventListener('click', submitAnswer);
  $('#nextQuestion').addEventListener('click', skipQuestion);
  $('#playAgain').addEventListener('click', () => startGame({ category: state.category, mode: state.mode, digits: state.digits, progression: state.progression, direction: state.direction, duration: state.duration, manual: state.manual }));
  $('#returnHome').addEventListener('click', () => showScreen('home'));
  $('#soundToggle').addEventListener('click', toggleSound);
  $('#gameSoundToggle').addEventListener('click', toggleSound);
  $$('input[name="mode"]').forEach((radio) => radio.addEventListener('change', updateModeUI));
  $$('input[name="timer"]').forEach((radio) => radio.addEventListener('change', updateTimerUI));
  $$('.category-tab').forEach((button) => button.addEventListener('click', () => { state.category = button.dataset.category; updateCategoryUI(); }));
  $('#manualEnabled').addEventListener('change', updateManualFields);
  $('#workspaceToggle').addEventListener('change', (event) => { $('#workspace').hidden = !event.currentTarget.checked; if (event.currentTarget.checked) $('#workspace').focus(); });
  $('#customSeconds').addEventListener('input', () => { if ($('input[name="timer"]:checked')?.value === 'custom') updateTimerUI(); });
  $('#digits').addEventListener('change', () => { state.digits = Number($('#digits').value); });

  updateCategoryUI();
  updateModeUI();
  updateBestLabel();
  updateSoundButtons();
})();
