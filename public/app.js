const socket = io();

// Globals
let currentUser = null;
let currentQuizOtp = null;
let isHost = false;
let hostQuestions = [];

// DOM Element Helpers
const el = (cls) => document.querySelector(`.${cls}`);
const els = (cls) => document.querySelectorAll(`.${cls}`);
const showScreen = (cls) => {
    els('screen').forEach(s => s.classList.remove('active-screen'));
    el(cls).classList.add('active-screen');
};

// =======================
// AUTH FLOW
// =======================
async function handleAuth(e) {
    e.preventDefault();
    const username = el('auth-username').value.trim();
    const password = el('auth-password').value.trim();
    const msgBox = el('auth-msg');

    if (!username || !password) return;

    try {
        const res = await fetch('/api/auth', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ username, password })
        });
        const data = await res.json();
        
        if (data.success) {
            currentUser = username;
            el('username-display').innerText = currentUser;
            showScreen('dashboard-screen');
        } else {
            msgBox.innerText = data.error;
            msgBox.style.color = "var(--error)";
        }
    } catch (err) {
        msgBox.innerText = "Connection error.";
    }
}

// =======================
// DASHBOARD NAVIGATION
// =======================
function showHostScreen() {
    isHost = true;
    hostQuestions = [];
    renderHostQuestions();
    showScreen('create-quiz-screen');
}

function showJoinScreen() {
    isHost = false;
    showScreen('join-quiz-screen');
}

function goBackToDashboard() {
    // Reset state and disconnect logic safely, though basic UI reset here:
    showScreen('dashboard-screen');
}

// =======================
// HOST QUIZ CREATION
// =======================
function addOptionField() {
    const container = el('options-container');
    const div = document.createElement('div');
    div.className = 'option-row';
    div.innerHTML = `
        <input type="checkbox" class="is-correct input-checkbox" title="Mark as correct">
        <input type="text" class="option-text input-field" placeholder="Option ${container.children.length + 1}">
    `;
    container.appendChild(div);
}

function addQuestionToList() {
    const titleInput = el('question-title-input');
    const timeInput = el('time-limit-input');
    const optionRows = els('option-row');
    
    const title = titleInput.value.trim();
    const time = parseInt(timeInput.value);
    
    if (!title) { alert("Question title is required"); return; }
    
    const options = [];
    const correctOptions = [];
    
    optionRows.forEach((row, index) => {
        const text = row.querySelector('.option-text').value.trim();
        const isCorrect = row.querySelector('.is-correct').checked;
        if (text) {
            options.push(text);
            if (isCorrect) correctOptions.push(text);
        }
    });

    if (options.length < 2) { alert("At least two valid options are required"); return; }
    if (correctOptions.length === 0) { alert("At least one correct option must be selected"); return; }

    hostQuestions.push({ title, options, correctOptions, time });
    renderHostQuestions();

    // Reset Form
    titleInput.value = '';
    optionRows.forEach(row => {
        row.querySelector('.option-text').value = '';
        row.querySelector('.is-correct').checked = false;
    });
    
    el('generate-btn').disabled = false;
}

function renderHostQuestions() {
    const list = el('questions-list');
    list.innerHTML = '';
    hostQuestions.forEach((q, i) => {
        const div = document.createElement('div');
        div.className = 'question-item';
        div.innerHTML = `<strong>Q${i+1}:</strong> ${q.title} <span class="badge-pill">${q.time}s</span>`;
        list.appendChild(div);
    });
}

function generateQuiz() {
    if (hostQuestions.length === 0) return;
    
    socket.emit('host_quiz', { questions: hostQuestions }, (response) => {
        if (response.success) {
            currentQuizOtp = response.otp;
            el('otp-text').innerText = response.otp;
            showScreen('host-waiting-screen');
        }
    });
}

// =======================
// PLAYER JOIN
// =======================
function handleJoinQuiz(e) {
    e.preventDefault();
    const otp = el('join-otp').value.trim();
    const msgBox = el('join-msg');

    if (otp.length !== 4) return;

    socket.emit('join_quiz', { username: currentUser, otp }, (response) => {
        if (response.success) {
            currentQuizOtp = otp;
            showScreen('player-waiting-screen');
        } else {
            msgBox.innerText = response.error;
        }
    });
}

// =======================
// WAITING LOBBY (HOST)
// =======================
socket.on('player_joined', (players) => {
    const list = el('player-list-ui');
    list.innerHTML = '';
    el('player-count').innerText = players.length;
    
    players.forEach(p => {
        const li = document.createElement('li');
        li.innerText = p.username;
        list.appendChild(li);
    });
});

function startQuiz() {
    socket.emit('start_quiz', currentQuizOtp);
}

// =======================
// ACTIVE QUIZ / GAMEPLAY
// =======================
let currentTimerInterval;
let timeLeft;
let selectedAnswers = [];

socket.on('new_question', (data) => {
    showScreen('active-quiz-screen');
    clearInterval(currentTimerInterval);
    
    // Reset UI
    selectedAnswers = [];
    el('wait-next-msg').innerText = "";
    el('submit-answer-btn').style.display = 'block';
    if(!isHost) el('submit-answer-btn').disabled = true; // wait for click
    if(isHost) el('submit-answer-btn').style.display = 'none'; // Host just watches
    
    el('question-tracker').innerText = `Question ${data.questionIndex + 1} / ${data.totalQuestions}`;
    el('active-question-text').innerText = data.title;
    
    timeLeft = data.timeLimit;
    el('time-left').innerText = timeLeft;
    
    // Setup Progress bar
    const fill = el('progress-bar-fill');
    fill.style.transition = 'none';
    fill.style.width = '100%';
    setTimeout(() => {
        fill.style.transition = `width ${data.timeLimit}s linear`;
        fill.style.width = '0%';
    }, 50);

    // Render Options
    const grid = el('options-grid');
    grid.innerHTML = '';
    data.options.forEach((optText) => {
        const div = document.createElement('div');
        div.className = 'option-card';
        div.innerText = optText;
        if (!isHost) {
            div.onclick = () => toggleOptionSelect(div, optText);
        }
        grid.appendChild(div);
    });

    currentTimerInterval = setInterval(() => {
        timeLeft--;
        if (timeLeft >= 0) {
            el('time-left').innerText = timeLeft;
        }
    }, 1000);
});

function toggleOptionSelect(element, text) {
    if (el('submit-answer-btn').disabled && el('wait-next-msg').innerText !== "") return; // Already locked in
    
    element.classList.toggle('selected');
    if (element.classList.contains('selected')) {
        if(!selectedAnswers.includes(text)) selectedAnswers.push(text);
    } else {
        selectedAnswers = selectedAnswers.filter(a => a !== text);
    }

    el('submit-answer-btn').disabled = (selectedAnswers.length === 0);
}

function submitAnswer() {
    el('submit-answer-btn').disabled = true;
    el('wait-next-msg').innerText = "Answer locked! Waiting for others...";
    
    // Send to server
    socket.emit('submit_answer', { selectedOptions: selectedAnswers });
}

socket.on('question_time_up', () => {
    clearInterval(currentTimerInterval);
    el('time-left').innerText = "0";
    el('submit-answer-btn').disabled = true;
    el('progress-bar-fill').style.width = '0%';
    if (!isHost && selectedAnswers.length === 0) {
        el('wait-next-msg').innerText = "Time's up! No answer submitted.";
    } else if (!isHost) {
         el('wait-next-msg').innerText = "Time's up!";
    }
});

// =======================
// LEADERBOARD
// =======================
socket.on('quiz_ended', (leaderboard) => {
    showScreen('leaderboard-screen');
    const tbody = el('leaderboard-body');
    tbody.innerHTML = '';
    
    leaderboard.forEach(p => {
        const tr = document.createElement('tr');
        tr.className = `rank-${p.rank}`;
        tr.innerHTML = `
            <td class="pad-cell"><span class="rank-badge">${p.rank}</span></td>
            <td class="pad-cell">${p.username}</td>
            <td class="pad-cell fw-bold">${p.score}</td>
            <td class="pad-cell">${p.time}s</td>
        `;
        tbody.appendChild(tr);
    });
});

socket.on('host_disconnected', () => {
    alert("The host disconnected. The quiz has ended.");
    goBackToDashboard();
});
