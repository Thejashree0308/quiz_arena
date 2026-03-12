const express = require('express');
const http = require('http');
const { Server } = require('socket.io');
const path = require('path');

const app = express();
const server = http.createServer(app);
const io = new Server(server);

app.use(express.static(path.join(__dirname, 'public')));
app.use(express.json());

// In-memory Auth logic
const users = {}; 

// Game State
const quizzes = {}; 
const playerSockets = {}; 

app.post('/api/auth', (req, res) => {
    const { username, password } = req.body;
    
    if (!username || !password) {
        return res.status(400).json({ error: 'Username and password required' });
    }

    if (users[username]) {
        // User exists, verify password
        if (users[username] === password) {
            return res.json({ success: true, message: 'Login successful' });
        } else {
            return res.status(401).json({ error: 'Username already exists. Incorrect password.' });
        }
    } else {
        // Create new user
        users[username] = password;
        return res.json({ success: true, message: 'Signup successful' });
    }
});

io.on('connection', (socket) => {
    console.log('User connected:', socket.id);

    // Host creates a quiz
    socket.on('host_quiz', (data, callback) => {
        const { questions } = data;
        let otp;
        do {
            otp = Math.floor(1000 + Math.random() * 9000).toString();
        } while (quizzes[otp]);

        quizzes[otp] = {
            host: socket.id,
            questions: questions,
            players: [],
            currentQuestionIndex: -1,
            status: 'waiting'
        };

        socket.join(otp);
        callback({ success: true, otp: otp });
    });

    // Player joins a quiz
    socket.on('join_quiz', (data, callback) => {
        const { username, otp } = data;

        if (!quizzes[otp] || quizzes[otp].status !== 'waiting') {
            return callback({ success: false, error: 'Invalid or already started game.' });
        }

        const quiz = quizzes[otp];
        const player = { socketId: socket.id, username, score: 0, timeTaken: 0 };
        quiz.players.push(player);
        playerSockets[socket.id] = { username, otp, score: 0, timeTaken: 0 };
        
        socket.join(otp);
        io.to(quiz.host).emit('player_joined', quiz.players);
        
        callback({ success: true, message: 'Joined successfully' });
    });

    // Host starts quiz
    socket.on('start_quiz', (otp) => {
        const quiz = quizzes[otp];
        if (quiz && quiz.host === socket.id) {
            quiz.status = 'active';
            sendNextQuestion(otp);
        }
    });

    function sendNextQuestion(otp) {
        const quiz = quizzes[otp];
        quiz.currentQuestionIndex++;

        if (quiz.currentQuestionIndex < quiz.questions.length) {
            const questionData = quiz.questions[quiz.currentQuestionIndex];
            const timeLimit = parseInt(questionData.time);
            
            const clientQuestionData = {
                title: questionData.title,
                options: questionData.options,
                timeLimit: timeLimit,
                questionIndex: quiz.currentQuestionIndex,
                totalQuestions: quiz.questions.length
            };

            io.to(otp).emit('new_question', clientQuestionData);

            quiz.currentTimer = setTimeout(() => {
                io.to(otp).emit('question_time_up');
                setTimeout(() => {
                    sendNextQuestion(otp);
                }, 2000);
            }, timeLimit * 1000);
            
            quiz.questionStartTime = Date.now();
            quiz.answersReceived = 0;
            
        } else {
            endQuiz(otp);
        }
    }

    // Player answers
    socket.on('submit_answer', (data) => {
        const playerInfo = playerSockets[socket.id];
        if (!playerInfo) return;

        const otp = playerInfo.otp;
        const quiz = quizzes[otp];
        if (!quiz || quiz.status !== 'active') return;

        const { selectedOptions } = data;
        const currentQuestion = quiz.questions[quiz.currentQuestionIndex];
        const correctOptions = currentQuestion.correctOptions;

        const timeTakenForQuestion = (Date.now() - quiz.questionStartTime) / 1000;
        
        const isCorrect = selectedOptions.length === correctOptions.length && 
                          selectedOptions.every(val => correctOptions.includes(val));

        const playerIndex = quiz.players.findIndex(p => p.socketId === socket.id);
        if (playerIndex !== -1) {
            if (isCorrect) {
                quiz.players[playerIndex].score += 10;
            }
            quiz.players[playerIndex].timeTaken += timeTakenForQuestion;
            playerSockets[socket.id].timeTaken += timeTakenForQuestion;
            if(isCorrect) playerSockets[socket.id].score += 10;
        }

        quiz.answersReceived++;
        
        if (quiz.answersReceived >= quiz.players.length) {
            clearTimeout(quiz.currentTimer);
            io.to(otp).emit('question_time_up');
            setTimeout(() => {
                sendNextQuestion(otp);
            }, 2000);
        }
    });

    function endQuiz(otp) {
        const quiz = quizzes[otp];
        if (!quiz) return;

        quiz.status = 'finished';

        const leaderboard = [...quiz.players].sort((a, b) => {
            if (b.score !== a.score) {
                return b.score - a.score;
            }
            return a.timeTaken - b.timeTaken;
        });

        const formattedLeaderboard = leaderboard.map((p, index) => ({
            rank: index + 1,
            username: p.username,
            score: p.score,
            time: p.timeTaken.toFixed(2)
        }));

        io.to(otp).emit('quiz_ended', formattedLeaderboard);
        
        setTimeout(() => delete quizzes[otp], 3600000);
    }

    socket.on('disconnect', () => {
        const playerInfo = playerSockets[socket.id];
        if (playerInfo) {
            const quiz = quizzes[playerInfo.otp];
            if (quiz && quiz.status === 'waiting') {
                 quiz.players = quiz.players.filter(p => p.socketId !== socket.id);
                 io.to(quiz.host).emit('player_joined', quiz.players);
            }
            delete playerSockets[socket.id];
        }
        for (const otp in quizzes) {
            if (quizzes[otp].host === socket.id && quizzes[otp].status !== 'finished') {
                io.to(otp).emit('host_disconnected');
                if (quizzes[otp].currentTimer) clearTimeout(quizzes[otp].currentTimer);
                delete quizzes[otp];
            }
        }
    });
});

const PORT = process.env.PORT || 3000;
server.listen(PORT, () => {
    console.log(`Server listening on port ${PORT}`);
});
