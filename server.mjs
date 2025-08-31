import 'dotenv/config'
import express from 'express'
import http from 'http'
import cors from 'cors'
import { Server as SocketIOServer } from 'socket.io'
import OpenAI from 'openai'

const PORT = Number(process.env.PORT || 8787)
const MODEL = process.env.OPENAI_MODEL || 'gpt-4o-mini'
const OPENAI_API_KEY = process.env.OPENAI_API_KEY
const ORIGIN_ENV = process.env.CORS_ORIGIN || 'http://localhost:5173,http://127.0.0.1:5173'
const ALLOWLIST = ORIGIN_ENV.split(',').map(s => s.trim()).filter(Boolean)

if (!OPENAI_API_KEY) {
    console.error('✖ OPENAI_API_KEY missing in .env')
    process.exit(1)
}

const client = new OpenAI({ apiKey: OPENAI_API_KEY })

const app = express()

const corsOptions = {
    origin(origin, cb) {
        if (!origin) return cb(null, true)
        if (ALLOWLIST.includes(origin)) return cb(null, true)
        return cb(new Error('Not allowed by CORS'))
    },
    credentials: true,
    methods: ['GET', 'POST', 'OPTIONS'],
    allowedHeaders: ['Content-Type', 'Authorization'],
}
app.use(cors(corsOptions))
app.options('*', cors(corsOptions))

app.use(express.json())

app.get('/health', (_req, res) => {
    res.json({ ok: true, model: MODEL, allowlist: ALLOWLIST, time: new Date().toISOString() })
})

app.post('/api/chat', async (req, res) => {
    try {
        let userMessage = ''
        let history = []

        if (Array.isArray(req.body?.messages)) {
            const msgs = req.body.messages
            const last = msgs[msgs.length - 1]
            userMessage = last?.content || ''
            history = msgs.slice(0, -1)
        } else {
            userMessage = String(req.body?.message || '')
            history = Array.isArray(req.body?.history) ? req.body.history : []
        }

        if (!userMessage.trim()) {
            return res.status(400).json({ error: 'message gerekli' })
        }

        const input = [
            ...history
                .filter(m => m && (m.role === 'user' || m.role === 'assistant') && typeof m.content === 'string')
                .map(m => ({ role: m.role, content: m.content })),
            { role: 'user', content: userMessage },
        ]

        const resp = await client.responses.create({ model: MODEL, input })
        const text = resp.output_text ?? (resp.output?.[0]?.content?.[0]?.text?.value || '')

        return res.json({ reply: text || 'Boş yanıt döndü.' })
    } catch (err) {
        console.error('POST /api/chat error:', err)
        return res.status(500).json({ error: 'OpenAI çağrısı başarısız' })
    }
})

const server = http.createServer(app)

const io = new SocketIOServer(server, {
    cors: {
        origin(origin, cb) {
            if (!origin) return cb(null, true)
            if (ALLOWLIST.includes(origin)) return cb(null, true)
            return cb(new Error('Not allowed by CORS'))
        },
        credentials: true,
        methods: ['GET', 'POST'],
        allowedHeaders: ['Content-Type', 'Authorization'],
    },
})

const chat = io.of('/chat')

chat.on('connection', (socket) => {
    console.log('✔ CHAT socket connected', socket.id)

    socket.on('disconnect', (reason) => {
        console.log('• CHAT socket disconnected', socket.id, reason)
    })

    socket.on('message:send', async ({ text, history = [] }) => {
        try {
            const userText = String(text ?? '').trim()
            if (!userText) return

            socket.emit('message:ack', { tempId: 'temp', id: `srv_${Date.now()}` })

            const systemPrompt = {
                role: 'system',
                content: `Sen bir seyahat asistanısın. Özellikle otel öner, ama restoran/aktivite de önerebilirsin.`,
            }

            const normalizedHistory = Array.isArray(history) ? history : []
            const trimmed = normalizedHistory
                .filter(m => m && (m.role === 'user' || m.role === 'assistant') && typeof m.content === 'string')
                .slice(-12)
                .map(m => ({ role: m.role, content: m.content }))

            const input = [systemPrompt, ...trimmed, { role: 'user', content: userText }]

            const stream = await client.responses.stream({ model: MODEL, input })
            const assistantId = `asst_${Date.now()}`

            stream.on('response.output_text.delta', ({ delta }) => {
                socket.emit('message:stream', { id: assistantId, delta })
            })
            stream.on('response.completed', () => {
                socket.emit('message:complete', { id: assistantId })
            })
            stream.on('error', (err) => {
                console.error('OpenAI stream error:', err)
                socket.emit('message:stream', { id: assistantId, delta: '\n[Hata: model akışı kesildi]' })
                socket.emit('message:complete', { id: assistantId })
            })

            await stream.done()
        } catch (err) {
            console.error('message:send error:', err)
            const id = `err_${Date.now()}`
            socket.emit('message:stream', { id, delta: '[Sunucu hatası]' })
            socket.emit('message:complete', { id })
        }
    })
})

server.listen(PORT, () => {
    console.log(`✔ API up on http://localhost:${PORT}`)
    console.log(`✔ CORS allowlist: ${ALLOWLIST.join(', ')}`)
})
