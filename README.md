# AI Customer Support Bot

Simple AI customer support bot with:
- Web chat UI
- `/api/chat` endpoint
- Knowledge base (`data/faq.json`) for shipping/returns/technical support
- Optional follow-up suggestions and basic intent/confidence metadata

## Quick Start

1. Install dependencies:
   - `npm install`
2. Create a `.env` file (use `env.example` as a starting point):
   - `OPENAI_API_KEY=...`
3. Start the server:
   - `npm run dev`
4. Open in your browser:
   - `http://localhost:3000`

## Environment Variables

- `OPENAI_API_KEY` (required for real answers)
- `OPENAI_MODEL` (optional; default: `gpt-4o-mini`)
- `PORT` (optional; default: `3000`)
- `KB_PATH` (optional; default: `./data/faq.json`)

## Adding Your Own Knowledge

Edit `data/faq.json` and add items like:
- `id` (string)
- `title` (string)
- `tags` (array of strings, optional)
- `answer` (string)

The bot does a simple keyword match to retrieve relevant items and then answers using them.

## Notes

- If `OPENAI_API_KEY` is missing, the bot runs in `demo mode` and asks clarifying questions.
- This bot keeps conversation history in memory on the server; restarting clears sessions.

