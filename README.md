# Oreo AI Chatbot

A Next.js + TypeScript project featuring a Gemini-powered AI chatbot.

## Setup

1. **Install dependencies:**
   ```bash
   npm install
   ```

2. **Add your API key:**
   Create a `.env.local` file in the root directory and add:
   ```
   # For OpenRouter (recommended)
   OPENROUTER_API_KEY="your_openrouter_api_key_here"
   
   # For Gemini (fallback)
   GEMINI_API_KEY="your_gemini_api_key_here"
   ```

3. **Run the development server:**
   ```bash
   npm run dev
   ```
   Open [http://localhost:3000](http://localhost:3000) to view the chatbot.

## Project Structure

- `pages/api/gemini-chat.ts` — API route for Gemini chat
- `components/Chatbot.tsx` — Chatbot UI component
- `pages/index.tsx` — Main page

## Features
- Modern React UI
- Secure Gemini API integration
- TypeScript for safety

---

Feel free to extend with chat history, authentication, or more advanced features! 