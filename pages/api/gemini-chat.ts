import type { NextApiRequest, NextApiResponse } from 'next';

interface ApiRequestBody {
  message: string;
  history: Array<{ role: 'user' | 'model'; text: string }>; // 'model' from client, maps to 'assistant' for API
  imageData?: string | null; // Optional: base64 encoded image data URL (e.g., data:image/jpeg;base64,...)
}

// Structure for OpenRouter messages
interface OpenRouterMessageContentPart {
  type: 'text' | 'image_url';
  text?: string;
  image_url?: {
    url: string; // This will be the base64 data URI
  };
}

interface OpenRouterMessage {
  role: 'user' | 'assistant';
  content: string | OpenRouterMessageContentPart[];
}

// Simple in-memory cache for responses
const messageCache = new Map<string, any>();
const CACHE_TTL = 5 * 60 * 1000; // 5 minutes

async function retryWithBackoff(fn: () => Promise<any>, retries = 3, backoff = 1000) {
  try {
    return await fn();
  } catch (error) {
    if (retries === 0) throw error;
    await new Promise(resolve => setTimeout(resolve, backoff));
    return retryWithBackoff(fn, retries - 1, backoff * 2);
  }
}

export default async function handler(
  req: NextApiRequest,
  res: NextApiResponse
) {
  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Method Not Allowed' });
  }

  const apiKey = process.env.OPENROUTER_API_KEY || process.env.GEMINI_API_KEY;
  if (!apiKey) {
    console.error('API key (OPENROUTER_API_KEY or GEMINI_API_KEY) not configured');
    return res.status(500).json({ error: 'API key not configured' });
  }
  if (!process.env.OPENROUTER_API_KEY) {
    console.warn('Warning: Using GEMINI_API_KEY for OpenRouter. Please set OPENROUTER_API_KEY in .env.local');
  }

  const { message, history, imageData }: ApiRequestBody = req.body;

  if (!message && !imageData) {
    return res.status(400).json({ error: 'Message or image data is required' });
  }

  const openRouterMessages: OpenRouterMessage[] = (history || []).map(item => ({
    role: item.role === 'model' ? 'assistant' : 'user',
    content: item.text,
  })); 

  const currentUserContent: OpenRouterMessageContentPart[] = [];
  // Change the default model to Qwen3 Coder (free)
  let modelToUse = 'qwen/qwen3-coder'; // Use Qwen3 Coder as default

  if (message) {
    currentUserContent.push({ type: 'text', text: message });
  }

  if (imageData) {
    // Ensure imageData is a valid data URL. OpenRouter expects the full data URL for image_url.url
    if (!imageData.startsWith('data:image')) {
        return res.status(400).json({ error: 'Invalid image data format. Expected data URI.' });
    }
    currentUserContent.push({
      type: 'image_url',
      image_url: { url: imageData },
    });
    // Switch to a vision-capable model. Check OpenRouter docs for best/latest model IDs.
    // 'google/gemini-pro-vision' is a common one, but availability/ID might vary.
    modelToUse = 'google/gemini-pro-vision'; 
  }

  if (currentUserContent.length === 0) {
    return res.status(400).json({ error: 'No content (text or image) for current message.' });
  }
  
  openRouterMessages.push({
    role: 'user',
    content: currentUserContent.length === 1 && currentUserContent[0].type === 'text' 
             ? currentUserContent[0].text! // If only text, send as string
             : currentUserContent, // Otherwise, send as array of parts
  });

  const requestBody = {
    model: modelToUse,
    messages: openRouterMessages,
    stream: true,
    temperature: 0.7,
    max_tokens: 4096,
    top_p: 0.9,
    frequency_penalty: 0.1,
    presence_penalty: 0.1
  };

  try {
    const response = await fetch('https://openrouter.ai/api/v1/chat/completions', {
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${apiKey}`,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify(requestBody),
    });

    if (!response.ok) {
      let errorDetails = `Error from OpenRouter: ${response.status}`;
      try {
        const errorJson = await response.json();
        errorDetails = errorJson.error?.message || JSON.stringify(errorJson.error) || JSON.stringify(errorJson);
      } catch (e) {
        errorDetails = await response.text();
      }
      console.error('OpenRouter API Error:', errorDetails, '\nRequest Body:', JSON.stringify(requestBody));
      return res.status(response.status || 500).json({ error: `Failed to get response from OpenRouter: ${errorDetails}` });
    }

    // Set headers for SSE
    res.writeHead(200, {
      'Content-Type': 'text/event-stream',
      'Cache-Control': 'no-cache',
      'Connection': 'keep-alive'
    });

    const reader = response.body?.getReader();
    const decoder = new TextDecoder();

    if (!reader) {
      res.write(`data: ${JSON.stringify({ error: 'Stream not available' })}\n\n`);
      res.end();
      return;
    }

    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        const chunk = decoder.decode(value);
        const lines = chunk.split('\n');
        for (const line of lines) {
          if (line.startsWith('data: ')) {
            const data = line.slice(6);
            if (data === '[DONE]') continue;
            try {
              const parsed = JSON.parse(data);
              const content = parsed.choices?.[0]?.delta?.content;
              if (content) {
                res.write(`data: ${JSON.stringify({ content })}\n\n`);
              }
            } catch (e) {
              console.error('Error parsing chunk:', e);
            }
          }
        }
      }
    } catch (error) {
      console.error('Error reading stream:', error);
      res.write(`data: ${JSON.stringify({ error: 'Stream reading error' })}\n\n`);
    } finally {
      reader.releaseLock();
      res.end();
    }

  } catch (error: any) {
    console.error('Internal Server Error calling OpenRouter:', error);
    res.status(500).json({ error: error.message || 'An unexpected error occurred.' });
  }
}