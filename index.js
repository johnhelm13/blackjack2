const express = require('express');
const http = require('http');
const { Server } = require('socket.io');
const path = require('path');

const app = express();
const server = http.createServer(app);
const io = new Server(server);

app.use(express.static(path.join(__dirname, 'public')));

const rooms = {};

// Helper: Create a shuffled deck
function createDeck() {
    const suits = ['♠', '♥', '♦', '♣'];
    const values = ['2','3','4','5','6','7','8','9','10','J','Q','K','A'];
    let deck = [];
    for (let suit of suits) {
        for (let value of values) {
            deck.push({ value, suit });
        }
    }
    for (let i = deck.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        [deck[i], deck[j]] = [deck[j], deck[i]];
    }
    return deck;
}

// Helper: Calculate hand value
function calculateHand(hand) {
    let value = 0;
    let aces = 0;
    for (let card of hand) {
        if (['J', 'Q', 'K'].includes(card.value)) value += 10;
        else if (card.value === 'A') { value += 11; aces++; }
        else value += parseInt(card.value);
    }
    while (value > 21 && aces > 0) {
        value -= 10;
        aces--;
    }
    return value;
}

io.on('connection', (socket) => {
    let currentRoom = null;

    socket.on('createRoom', (playerName) => {
        const roomCode = Math.random().toString(36).substring(2, 6).toUpperCase();
        rooms[roomCode] = {
            host: socket.id,
            players: [{ id: socket.id, name: playerName, hand: [], status: 'waiting' }],
            dealerHand: [],
            deck: [],
            status: 'lobby',
            turnIndex: 0
        };
        currentRoom = roomCode;
        socket.join(roomCode);
        socket.emit('roomJoined', { roomCode, isHost: true, room: rooms[roomCode] });
    });

    socket.on('joinRoom', ({ roomCode, playerName }) => {
        const room = rooms[roomCode];
        if (!room) return socket.emit('errorMsg', 'Room not found.');
        if (room.players.length >= 10) return socket.emit('errorMsg', 'Room is full.');
        if (room.status !== 'lobby') return socket.emit('errorMsg', 'Game already in progress.');

        room.players.push({ id: socket.id, name: playerName, hand: [], status: 'waiting' });
        currentRoom = roomCode;
        socket.join(roomCode);
        io.to(roomCode).emit('roomUpdated', room);
        socket.emit('roomJoined', { roomCode, isHost: false, room });
    });

    socket.on('startGame', () => {
        const room = rooms[currentRoom];
        if (!room || room.host !== socket.id) return;

        room.deck = createDeck();
        room.status = 'playing';
        room.dealerHand = [room.deck.pop(), room.deck.pop()];
        room.turnIndex = 0;

        room.players.forEach(p => {
            p.hand = [room.deck.pop(), room.deck.pop()];
            p.status = 'playing';
        });

        io.to(currentRoom).emit('gameStarted', room);
    });

    socket.on('hit', () => {
        const room = rooms[currentRoom];
        if (!room || room.status !== 'playing') return;
        const currentPlayer = room.players[room.turnIndex];
        if (currentPlayer.id !== socket.id) return;

        currentPlayer.hand.push(room.deck.pop());
        if (calculateHand(currentPlayer.hand) > 21) {
            currentPlayer.status = 'Bust';
            nextTurn(room);
        } else {
            io.to(currentRoom).emit('roomUpdated', room);
        }
    });

    socket.on('stand', () => {
        const room = rooms[currentRoom];
        if (!room || room.status !== 'playing') return;
        const currentPlayer = room.players[room.turnIndex];
        if (currentPlayer.id !== socket.id) return;

        currentPlayer.status = 'Stand';
        nextTurn(room);
    });

    function nextTurn(room) {
        room.turnIndex++;
        if (room.turnIndex >= room.players.length) {
            // Dealer's Turn
            room.status = 'dealerTurn';
            io.to(currentRoom).emit('roomUpdated', room);

            setTimeout(() => {
                while (calculateHand(room.dealerHand) < 17) {
                    room.dealerHand.push(room.deck.pop());
                }
                room.status = 'gameOver';
                io.to(currentRoom).emit('roomUpdated', room);
            }, 1000);
        } else {
            io.to(currentRoom).emit('roomUpdated', room);
        }
    }

    socket.on('disconnect', () => {
        if (currentRoom && rooms[currentRoom]) {
            rooms[currentRoom].players = rooms[currentRoom].players.filter(p => p.id !== socket.id);
            if (rooms[currentRoom].players.length === 0) {
                delete rooms[currentRoom];
            } else {
                if (rooms[currentRoom].host === socket.id) {
                    rooms[currentRoom].host = rooms[currentRoom].players[0].id;
                }
                io.to(currentRoom).emit('roomUpdated', rooms[currentRoom]);
            }
        }
    });
});

const PORT = process.env.PORT || 3000;
server.listen(PORT, () => console.log(`Server running on port ${PORT}`));
