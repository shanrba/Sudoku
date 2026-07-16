/* ============================================================
   Sudoku — game logic
   Organized into sections:
     1. Constants & the notebook's original puzzle
     2. Bitmask-based CSP solver (mirrors the notebook's
        select-most-constrained-variable idea, extended with
        bitmasks for speed)
     3. Puzzle generation (full grid + unique-solution digging)
     4. Game state
     5. Sound effects
     6. Rendering
     7. Game actions (select, input, notes, undo, hint, solve)
     8. Timer
     9. Theme & sound toggles
     10. Event wiring
   ============================================================ */

/* ---------------------------------------------------------------
   1. Constants
   --------------------------------------------------------------- */
const FULL_MASK = 0b1111111110; // bits 1-9 set

// The exact puzzle from the original CSP_Sudoku notebook — used as
// the default board so the site opens on the same puzzle it solves.
const CLASSIC_PUZZLE = [
  5, 3, 0, 0, 7, 0, 0, 0, 0,
  6, 0, 0, 1, 9, 5, 0, 0, 0,
  0, 9, 8, 0, 0, 0, 0, 6, 0,
  8, 0, 0, 0, 6, 0, 0, 0, 3,
  4, 0, 0, 8, 0, 3, 0, 0, 1,
  7, 0, 0, 0, 2, 0, 0, 0, 6,
  0, 6, 0, 0, 0, 0, 2, 8, 0,
  0, 0, 0, 4, 1, 9, 0, 0, 5,
  0, 0, 0, 0, 8, 0, 0, 7, 9
];

const DIFFICULTY_GIVENS = { easy: 40, medium: 32, hard: 26 };

/* ---------------------------------------------------------------
   2. Bitmask CSP solver
   --------------------------------------------------------------- */
function boxIndex(r, c) { return Math.floor(r / 3) * 3 + Math.floor(c / 3); }
function popcount(mask) { let n = 0; while (mask) { mask &= mask - 1; n++; } return n; }
function bitsToArray(mask) {
  const arr = [];
  for (let d = 1; d <= 9; d++) if (mask & (1 << d)) arr.push(d);
  return arr;
}
function shuffle(arr) {
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}

function buildMasks(board) {
  const rowMask = new Array(9).fill(0);
  const colMask = new Array(9).fill(0);
  const boxMask = new Array(9).fill(0);
  for (let i = 0; i < 81; i++) {
    const v = board[i];
    if (v !== 0) {
      const r = Math.floor(i / 9), c = i % 9, b = boxIndex(r, c);
      const bit = 1 << v;
      rowMask[r] |= bit; colMask[c] |= bit; boxMask[b] |= bit;
    }
  }
  return { rowMask, colMask, boxMask };
}

function candidatesFor(i, rowMask, colMask, boxMask) {
  const r = Math.floor(i / 9), c = i % 9, b = boxIndex(r, c);
  return FULL_MASK & ~(rowMask[r] | colMask[c] | boxMask[b]);
}

// Backtracking search with a most-constrained-variable heuristic —
// same core idea as the notebook's select_unassigned_variable, which
// picked the cell with the smallest remaining domain.
function backtrackSolve(board, rowMask, colMask, boxMask, randomize) {
  let bestIdx = -1, bestMask = 0, bestCount = 10;
  for (let i = 0; i < 81; i++) {
    if (board[i] === 0) {
      const mask = candidatesFor(i, rowMask, colMask, boxMask);
      const count = popcount(mask);
      if (count === 0) return false; // dead end, backtrack
      if (count < bestCount) {
        bestCount = count; bestIdx = i; bestMask = mask;
        if (count === 1) break;
      }
    }
  }
  if (bestIdx === -1) return true; // no empty cells left — solved

  const r = Math.floor(bestIdx / 9), c = bestIdx % 9, b = boxIndex(r, c);
  let candidates = bitsToArray(bestMask);
  if (randomize) shuffle(candidates);

  for (const d of candidates) {
    board[bestIdx] = d;
    rowMask[r] |= 1 << d; colMask[c] |= 1 << d; boxMask[b] |= 1 << d;
    if (backtrackSolve(board, rowMask, colMask, boxMask, randomize)) return true;
    board[bestIdx] = 0;
    rowMask[r] &= ~(1 << d); colMask[c] &= ~(1 << d); boxMask[b] &= ~(1 << d);
  }
  return false;
}

function solveBoard(board) {
  const { rowMask, colMask, boxMask } = buildMasks(board);
  return backtrackSolve(board, rowMask, colMask, boxMask, false);
}

// Counts solutions up to `limit`, stopping early — used only to
// confirm a generated puzzle has exactly one solution.
function countSolutions(board, limit) {
  const { rowMask, colMask, boxMask } = buildMasks(board);
  let count = 0;

  function search() {
    if (count >= limit) return;
    let bestIdx = -1, bestMask = 0, bestCount = 10;
    for (let i = 0; i < 81; i++) {
      if (board[i] === 0) {
        const mask = candidatesFor(i, rowMask, colMask, boxMask);
        const c = popcount(mask);
        if (c === 0) return;
        if (c < bestCount) { bestCount = c; bestIdx = i; bestMask = mask; if (c === 1) break; }
      }
    }
    if (bestIdx === -1) { count++; return; }

    const r = Math.floor(bestIdx / 9), c = bestIdx % 9, b = boxIndex(r, c);
    for (const d of bitsToArray(bestMask)) {
      if (count >= limit) return;
      board[bestIdx] = d;
      rowMask[r] |= 1 << d; colMask[c] |= 1 << d; boxMask[b] |= 1 << d;
      search();
      board[bestIdx] = 0;
      rowMask[r] &= ~(1 << d); colMask[c] &= ~(1 << d); boxMask[b] &= ~(1 << d);
      if (count >= limit) return;
    }
  }

  search();
  return count;
}

/* ---------------------------------------------------------------
   3. Puzzle generation
   --------------------------------------------------------------- */
function generateFullSolution() {
  const board = new Array(81).fill(0);
  const { rowMask, colMask, boxMask } = buildMasks(board);
  backtrackSolve(board, rowMask, colMask, boxMask, true);
  return board;
}

// "Digs holes" in a full solution one cell at a time, only keeping a
// removal if the puzzle still has exactly one solution.
function generatePuzzle(givens) {
  const full = generateFullSolution();
  const puzzle = full.slice();
  const positions = shuffle([...Array(81).keys()]);
  let removed = 0;
  const targetRemoved = 81 - givens;

  for (const pos of positions) {
    if (removed >= targetRemoved) break;
    const backup = puzzle[pos];
    puzzle[pos] = 0;
    if (countSolutions(puzzle.slice(), 2) === 1) {
      removed++;
    } else {
      puzzle[pos] = backup;
    }
  }
  return { puzzle, solution: full };
}

/* ---------------------------------------------------------------
   4. Game state
   --------------------------------------------------------------- */
const state = {
  board: Array(81).fill(0),      // current values (given + user entries)
  solution: Array(81).fill(0),   // the unique solved grid
  given: Array(81).fill(false),  // true for fixed clue cells
  notes: Array.from({ length: 81 }, () => new Set()),
  selected: null,
  notesMode: false,
  soundOn: true,
  mistakes: 0,
  history: [],                    // stack of {index, prevValue, prevNotes}
  timerSeconds: 0,
  timerHandle: null,
  gameActive: true
};

/* Cached DOM references */
const boardEl = document.getElementById("board");
const timerEl = document.getElementById("timer");
const mistakesEl = document.getElementById("mistakes");
const givensCountEl = document.getElementById("givens-count");
const resultBanner = document.getElementById("result-banner");
const resultText = document.getElementById("result-text");
const numpadEl = document.getElementById("numpad");
const notesBtn = document.getElementById("notes-btn");
const undoBtn = document.getElementById("undo-btn");
const hintBtn = document.getElementById("hint-btn");
const solveBtn = document.getElementById("solve-btn");
const soundToggle = document.getElementById("sound-toggle");
const soundIcon = document.getElementById("sound-icon");
const themeToggle = document.getElementById("theme-toggle");
const themeIcon = document.getElementById("theme-icon");
const difficultySelect = document.getElementById("difficulty-select");
const newGameBtn = document.getElementById("new-game-btn");
const confettiCanvas = document.getElementById("confetti-canvas");

let cellEls = []; // populated by buildBoard()

/* ---------------------------------------------------------------
   5. Sound effects — synthesized tones, no audio files needed
   --------------------------------------------------------------- */
let audioCtx = null;
function getAudioContext() {
  if (!audioCtx) audioCtx = new (window.AudioContext || window.webkitAudioContext)();
  return audioCtx;
}

function playSound(type) {
  if (!state.soundOn) return;
  const ctx = getAudioContext();
  const now = ctx.currentTime;

  const notes = {
    place: [420],
    error: [200, 150],
    win: [523.25, 659.25, 783.99, 1046.5]
  }[type];

  notes.forEach((freq, i) => {
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = type === "error" ? "sawtooth" : "sine";
    osc.frequency.value = freq;

    const start = now + i * 0.1;
    gain.gain.setValueAtTime(0.0001, start);
    gain.gain.exponentialRampToValueAtTime(0.16, start + 0.02);
    gain.gain.exponentialRampToValueAtTime(0.0001, start + 0.26);

    osc.connect(gain).connect(ctx.destination);
    osc.start(start);
    osc.stop(start + 0.3);
  });
}

/* ---------------------------------------------------------------
   6. Rendering
   --------------------------------------------------------------- */
function buildBoard() {
  boardEl.innerHTML = "";
  cellEls = [];
  for (let i = 0; i < 81; i++) {
    const r = Math.floor(i / 9), c = i % 9;
    const cell = document.createElement("div");
    cell.className = "cell";
    cell.dataset.index = i;
    if (c % 3 === 2 && c !== 8) cell.classList.add("border-r");
    if (r % 3 === 2 && r !== 8) cell.classList.add("border-b");

    const value = document.createElement("span");
    value.className = "cell-value";

    const notes = document.createElement("div");
    notes.className = "cell-notes";
    for (let d = 1; d <= 9; d++) {
      const note = document.createElement("span");
      note.className = "note";
      note.dataset.note = d;
      notes.appendChild(note);
    }

    cell.appendChild(value);
    cell.appendChild(notes);
    cell.addEventListener("click", () => selectCell(i));
    boardEl.appendChild(cell);
    cellEls.push(cell);
  }
}

function renderCell(i) {
  const cell = cellEls[i];
  const valueEl = cell.querySelector(".cell-value");
  const notesEl = cell.querySelector(".cell-notes");
  const v = state.board[i];

  cell.classList.toggle("given", state.given[i]);
  cell.classList.remove("error");

  if (v !== 0) {
    valueEl.textContent = v;
    valueEl.style.display = "flex";
    notesEl.style.display = "none";
    if (!state.given[i] && v !== state.solution[i]) {
      cell.classList.add("error");
    }
  } else {
    valueEl.textContent = "";
    valueEl.style.display = "none";
    notesEl.style.display = "grid";
    const noteSpans = notesEl.querySelectorAll(".note");
    noteSpans.forEach((span) => {
      const d = Number(span.dataset.note);
      span.textContent = state.notes[i].has(d) ? d : "";
    });
  }
}

function renderAllCells() {
  for (let i = 0; i < 81; i++) renderCell(i);
  renderHighlights();
}

// Highlights the selected cell, its row/column/box, and any cells
// sharing the same value.
function renderHighlights() {
  cellEls.forEach((cell) => cell.classList.remove("selected", "peer", "same-value"));
  if (state.selected === null) return;

  const sel = state.selected;
  const sr = Math.floor(sel / 9), sc = sel % 9, sb = boxIndex(sr, sc);
  const selValue = state.board[sel];

  for (let i = 0; i < 81; i++) {
    const r = Math.floor(i / 9), c = i % 9, b = boxIndex(r, c);
    if (i === sel) {
      cellEls[i].classList.add("selected");
    } else if (r === sr || c === sc || b === sb) {
      cellEls[i].classList.add("peer");
    }
    if (selValue !== 0 && state.board[i] === selValue) {
      cellEls[i].classList.add("same-value");
    }
  }
}

function updateNumpad() {
  const counts = Array(10).fill(0);
  state.board.forEach((v, i) => {
    if (v !== 0 && v === state.solution[i]) counts[v]++;
  });
  numpadEl.querySelectorAll(".num-btn[data-num]").forEach((btn) => {
    const n = Number(btn.dataset.num);
    if (n === 0) return; // eraser
    btn.classList.toggle("depleted", counts[n] >= 9);
  });
}

function updateStatusBar() {
  mistakesEl.textContent = state.mistakes;
  givensCountEl.textContent = state.given.filter(Boolean).length;
}

function showBanner(message) {
  resultText.textContent = message;
  resultBanner.classList.add("show", "win");
}
function hideBanner() {
  resultBanner.classList.remove("show", "win");
}

/* ---------------------------------------------------------------
   7. Game actions
   --------------------------------------------------------------- */
function selectCell(i) {
  if (!state.gameActive) return;
  state.selected = i;
  renderHighlights();
}

function inputNumber(n) {
  if (!state.gameActive || state.selected === null) return;
  const i = state.selected;
  if (state.given[i]) return;

  if (state.notesMode) {
    if (state.board[i] !== 0) return; // can't pencil-mark a filled cell
    if (state.notes[i].has(n)) state.notes[i].delete(n);
    else state.notes[i].add(n);
    renderCell(i);
    return;
  }

  pushHistory(i);
  state.board[i] = n;
  state.notes[i].clear();

  renderCell(i);
  cellEls[i].classList.add("pop");
  setTimeout(() => cellEls[i].classList.remove("pop"), 220);
  renderHighlights();
  updateNumpad();

  if (state.given[i] === false && n !== state.solution[i]) {
    state.mistakes++;
    updateStatusBar();
    mistakesEl.classList.remove("flash");
    void mistakesEl.offsetWidth;
    mistakesEl.classList.add("flash");
    playSound("error");
  } else {
    playSound("place");
  }

  checkWin();
}

function eraseCell() {
  if (!state.gameActive || state.selected === null) return;
  const i = state.selected;
  if (state.given[i]) return;
  if (state.board[i] === 0 && state.notes[i].size === 0) return;

  pushHistory(i);
  state.board[i] = 0;
  state.notes[i].clear();
  renderCell(i);
  renderHighlights();
  updateNumpad();
}

function pushHistory(i) {
  state.history.push({
    index: i,
    prevValue: state.board[i],
    prevNotes: new Set(state.notes[i])
  });
}

function undo() {
  if (!state.gameActive || state.history.length === 0) return;
  const move = state.history.pop();
  state.board[move.index] = move.prevValue;
  state.notes[move.index] = move.prevNotes;
  renderCell(move.index);
  renderHighlights();
  updateNumpad();
}

function toggleNotesMode() {
  state.notesMode = !state.notesMode;
  notesBtn.classList.toggle("active", state.notesMode);
}

// Fills the selected (or first empty) cell with its correct value
function hint() {
  if (!state.gameActive) return;
  let i = state.selected;
  if (i === null || state.board[i] !== 0) {
    i = state.board.findIndex((v) => v === 0);
  }
  if (i === -1 || i === undefined) return;

  pushHistory(i);
  state.board[i] = state.solution[i];
  state.notes[i].clear();
  state.selected = i;

  renderCell(i);
  cellEls[i].classList.add("pop");
  setTimeout(() => cellEls[i].classList.remove("pop"), 220);
  renderHighlights();
  updateNumpad();
  playSound("place");
  checkWin();
}

// Auto-solves every remaining cell, revealed with a brief stagger
function solveAll() {
  if (!state.gameActive) return;
  state.gameActive = false;
  boardEl.classList.add("disabled");

  const emptyCells = state.board.reduce((acc, v, i) => { if (v === 0) acc.push(i); return acc; }, []);
  emptyCells.forEach((i, order) => {
    setTimeout(() => {
      state.board[i] = state.solution[i];
      state.notes[i].clear();
      renderCell(i);
      cellEls[i].classList.add("pop");
    }, order * 18);
  });

  setTimeout(() => {
    updateNumpad();
    stopTimer();
    showBanner("Solved for you — here's the completed board.");
    playSound("win");
    state.gameActive = true; // allow starting a new puzzle afterwards
    boardEl.classList.remove("disabled");
  }, emptyCells.length * 18 + 150);
}

function checkWin() {
  if (state.board.includes(0)) return;
  const isCorrect = state.board.every((v, i) => v === state.solution[i]);
  if (!isCorrect) return;

  state.gameActive = false;
  stopTimer();
  boardEl.classList.add("disabled");
  cellEls.forEach((cell) => cell.classList.add("solved-glow"));
  showBanner(`Solved in ${formatTime(state.timerSeconds)} with ${state.mistakes} mistake${state.mistakes === 1 ? "" : "s"}!`);
  playSound("win");
  launchConfetti();
}

/* ---------------------------------------------------------------
   8. Timer
   --------------------------------------------------------------- */
function formatTime(totalSeconds) {
  const m = Math.floor(totalSeconds / 60).toString().padStart(2, "0");
  const s = (totalSeconds % 60).toString().padStart(2, "0");
  return `${m}:${s}`;
}

function startTimer() {
  stopTimer();
  state.timerSeconds = 0;
  timerEl.textContent = formatTime(0);
  state.timerHandle = setInterval(() => {
    state.timerSeconds++;
    timerEl.textContent = formatTime(state.timerSeconds);
  }, 1000);
}

function stopTimer() {
  if (state.timerHandle) {
    clearInterval(state.timerHandle);
    state.timerHandle = null;
  }
}

/* ---------------------------------------------------------------
   9. Theme & sound toggles
   --------------------------------------------------------------- */
function toggleTheme() {
  const isLight = document.documentElement.getAttribute("data-theme") === "light";
  const next = isLight ? "dark" : "light";
  document.documentElement.setAttribute("data-theme", next);
  themeIcon.textContent = next === "light" ? "☀️" : "🌙";
}

function toggleSound() {
  state.soundOn = !state.soundOn;
  soundIcon.textContent = state.soundOn ? "🔊" : "🔇";
}

/* ---------------------------------------------------------------
   Confetti — lightweight canvas particle burst on a win
   --------------------------------------------------------------- */
function launchConfetti() {
  const ctx = confettiCanvas.getContext("2d");
  const dpr = window.devicePixelRatio || 1;
  confettiCanvas.width = window.innerWidth * dpr;
  confettiCanvas.height = window.innerHeight * dpr;
  confettiCanvas.style.width = `${window.innerWidth}px`;
  confettiCanvas.style.height = `${window.innerHeight}px`;
  ctx.scale(dpr, dpr);

  const colors = ["#7dd3fc", "#fbbf24", "#ffd166", "#ffffff"];
  const pieces = Array.from({ length: 90 }, () => ({
    x: Math.random() * window.innerWidth,
    y: -20 - Math.random() * window.innerHeight * 0.4,
    size: 6 + Math.random() * 6,
    color: colors[Math.floor(Math.random() * colors.length)],
    speedY: 2 + Math.random() * 3,
    speedX: -1.5 + Math.random() * 3,
    rotation: Math.random() * 360,
    spin: -8 + Math.random() * 16
  }));

  let frame = 0;
  const maxFrames = 150;

  function step() {
    ctx.clearRect(0, 0, window.innerWidth, window.innerHeight);
    pieces.forEach((p) => {
      p.x += p.speedX;
      p.y += p.speedY;
      p.rotation += p.spin;
      ctx.save();
      ctx.translate(p.x, p.y);
      ctx.rotate((p.rotation * Math.PI) / 180);
      ctx.fillStyle = p.color;
      ctx.fillRect(-p.size / 2, -p.size / 2, p.size, p.size * 0.6);
      ctx.restore();
    });
    frame++;
    if (frame < maxFrames) requestAnimationFrame(step);
    else ctx.clearRect(0, 0, window.innerWidth, window.innerHeight);
  }
  requestAnimationFrame(step);
}

/* ---------------------------------------------------------------
   New puzzle / new game
   --------------------------------------------------------------- */
function loadPuzzle(puzzle, solution) {
  state.board = puzzle.slice();
  state.solution = solution.slice();
  state.given = puzzle.map((v) => v !== 0);
  state.notes = Array.from({ length: 81 }, () => new Set());
  state.selected = null;
  state.mistakes = 0;
  state.history = [];
  state.gameActive = true;

  hideBanner();
  boardEl.classList.remove("disabled");
  cellEls.forEach((cell) => cell.classList.remove("solved-glow"));
  renderAllCells();
  updateNumpad();
  updateStatusBar();
  startTimer();
}

function startNewGame() {
  const difficulty = difficultySelect.value;

  if (difficulty === "classic") {
    const solved = CLASSIC_PUZZLE.slice();
    solveBoard(solved);
    loadPuzzle(CLASSIC_PUZZLE, solved);
    return;
  }

  newGameBtn.classList.add("loading");
  newGameBtn.textContent = "Generating…";

  // Let the UI repaint the loading state before the (brief) synchronous search
  setTimeout(() => {
    const givens = DIFFICULTY_GIVENS[difficulty];
    const { puzzle, solution } = generatePuzzle(givens);
    loadPuzzle(puzzle, solution);
    newGameBtn.classList.remove("loading");
    newGameBtn.textContent = "New Puzzle";
  }, 30);
}

/* ---------------------------------------------------------------
   10. Event wiring & init
   --------------------------------------------------------------- */
numpadEl.querySelectorAll(".num-btn").forEach((btn) => {
  btn.addEventListener("click", () => {
    const n = Number(btn.dataset.num);
    if (n === 0) eraseCell();
    else inputNumber(n);
  });
});

document.addEventListener("keydown", (e) => {
  if (state.selected === null) return;
  if (e.key >= "1" && e.key <= "9") inputNumber(Number(e.key));
  else if (e.key === "Backspace" || e.key === "Delete" || e.key === "0") eraseCell();
  else if (e.key === "ArrowUp" || e.key === "ArrowDown" || e.key === "ArrowLeft" || e.key === "ArrowRight") {
    e.preventDefault();
    const r = Math.floor(state.selected / 9), c = state.selected % 9;
    let nr = r, nc = c;
    if (e.key === "ArrowUp") nr = Math.max(0, r - 1);
    if (e.key === "ArrowDown") nr = Math.min(8, r + 1);
    if (e.key === "ArrowLeft") nc = Math.max(0, c - 1);
    if (e.key === "ArrowRight") nc = Math.min(8, c + 1);
    selectCell(nr * 9 + nc);
  }
});

notesBtn.addEventListener("click", toggleNotesMode);
undoBtn.addEventListener("click", undo);
hintBtn.addEventListener("click", hint);
solveBtn.addEventListener("click", solveAll);
soundToggle.addEventListener("click", toggleSound);
themeToggle.addEventListener("click", toggleTheme);
newGameBtn.addEventListener("click", startNewGame);

buildBoard();
startNewGame(); // loads the Classic notebook puzzle by default
