import express from "express";
import cors from "cors";
import "dotenv/config";
import OpenAI from "openai";

const app = express();
app.use(cors());          // React için CORS aç
app.use(express.json());  // JSON body

const client = new OpenAI({ apiKey: process.env.OPENAI_API_KEY });

// React tarafı POST /api/chat ile { message: "...", history?: [...] } göndersin
app.post("/api/chat", async (req, res) => {
    const { message, history = [] } = req.body || {};
    if (!message) return res.status(400).json({ error: "message gerekli" });

    try {
        // Responses API: tek çağrıda yanıt üret
        const response = await client.responses.create({
            model: "gpt-4.1-mini",
            // history'yi basitçe düz metinlere dönüştürüyoruz
            input: [
                ...history.map((h) => ({ role: h.role || "user", content: h.content })),
                { role: "user", content: message },
            ],
        });

        // text çıktısını yakala
        const text =
            response.output_text ??
            (response.output?.[0]?.content?.[0]?.text?.value || "");

        return res.json({ reply: text });
    } catch (err) {
        console.error(err);
        return res.status(500).json({ error: "OpenAI çağrısı başarısız" });
    }
});

const PORT = process.env.PORT || 3000;
app.listen(PORT, () => console.log(`API hazır :${PORT}`));
