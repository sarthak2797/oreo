import React, { useState, useEffect, useRef } from 'react';

type Message = { role: string; text: string };

export default function Chatbot() {
  const [messages, setMessages] = useState<Message[]>([]);
  const [input, setInput] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  
  // Debounce user input
  const debouncedInput = useDebounce(input, 300);
  
  // Abort controller for cancelling requests
  const abortControllerRef = useRef<AbortController | null>(null);

  // Custom debounce hook
  function useDebounce<T>(value: T, delay: number): T {
    const [debouncedValue, setDebouncedValue] = useState<T>(value);

    useEffect(() => {
      const handler = setTimeout(() => {
        setDebouncedValue(value);
      }, delay);

      return () => {
        clearTimeout(handler);
      };
    }, [value, delay]);

    return debouncedValue;
  }

  const formatMessageText = (text: string) => {
    // Split text by code blocks and regular text
    const parts = text.split(/(```[\s\S]*?```)/g);
    return parts.map((part, index) => {
      if (part.startsWith('```') && part.endsWith('```')) {
        // Extract language if specified
        const codeContent = part.slice(3, -3);
        const firstLineBreak = codeContent.indexOf('\n');
        const language = firstLineBreak > 0 ? codeContent.slice(0, firstLineBreak).trim() : '';
        const code = language ? codeContent.slice(firstLineBreak + 1) : codeContent;

        return (
          <div key={index} style={{ margin: '16px 0' }}>
            {language && (
              <div style={{
                background: '#2d2d2d',
                padding: '4px 12px',
                borderRadius: '4px 4px 0 0',
                fontSize: '12px',
                color: '#888',
                fontFamily: 'monospace'
              }}>
                {language}
              </div>
            )}
            <pre style={{
              background: '#1e1e1e',
              padding: '12px',
              borderRadius: language ? '0 0 4px 4px' : '4px',
              overflowX: 'auto',
              margin: 0
            }}>
              <code style={{
                fontFamily: 'Consolas, Monaco, "Andale Mono", monospace',
                fontSize: '14px',
                lineHeight: '1.5',
                whiteSpace: 'pre',
                color: '#d4d4d4'
              }}>{code}</code>
            </pre>
          </div>
        );
      } else {
        // Format regular text with paragraphs and sections
        const sections = part.split('\n\n');
        return sections.map((section, sectionIndex) => (
          <div key={`${index}-${sectionIndex}`} style={{ margin: '12px 0' }}>
            {section.split('\n').map((line, lineIndex) => (
              <p key={`${index}-${sectionIndex}-${lineIndex}`} 
                 style={{
                   margin: '8px 0',
                   lineHeight: '1.5',
                   color: line.startsWith('# ') ? '#ffe066' : 'inherit',
                   fontWeight: line.startsWith('# ') ? 'bold' : 'normal',
                   fontSize: line.startsWith('# ') ? '1.1em' : 'inherit'
                 }}>
                {line.startsWith('# ') ? line.slice(2) : line}
              </p>
            ))}
          </div>
        ));
      }
    });
  };

  const sendMessage = async () => {
    if (!debouncedInput.trim()) return;
    
    // Cancel any ongoing request
    if (abortControllerRef.current) {
      abortControllerRef.current.abort();
    }
    
    // Create new abort controller
    abortControllerRef.current = new AbortController();
    
    setError(null);
    setLoading(true);
    const newMessages = [...messages, { role: 'user', text: debouncedInput }];
    setMessages(newMessages);
    setInput('');

    let streamingMessage = '';
    const streamingMessageId = Date.now();

    try {
      const res = await fetch('/api/gemini-chat', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      signal: abortControllerRef.current?.signal,
      body: JSON.stringify({
        message: debouncedInput,
        history: messages
      }),
    });

      if (!res.ok) {
        // Try to read error as text (could be SSE or JSON)
        const errorText = await res.text();
        let errorMsg = 'An error occurred while processing your request.';
        try {
          // Try to parse as JSON if possible
          const errorJson = JSON.parse(errorText);
          errorMsg = errorJson.error || errorMsg;
        } catch {
          // If not JSON, just use the text
          errorMsg = errorText;
        }
        console.error('API Error:', errorMsg);
        setError(errorMsg);
        return;
      }

      const reader = res.body?.getReader();
      const decoder = new TextDecoder();

      if (!reader) {
        throw new Error('Stream not available');
      }

      setMessages([...newMessages, { role: 'model', text: '' }]);

      let buffer = '';
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;

        buffer += decoder.decode(value, { stream: true });
        let lines = buffer.split('\n');
        buffer = lines.pop() ?? ''; // Ensure buffer is always a string

        for (const line of lines) {
          console.log('SSE line:', line); // Debug: log every line received
          if (line.startsWith('data: ')) {
            const rawData = line.slice(6).trim();
            if (!rawData || rawData === '[DONE]') continue;
            try {
              const data = JSON.parse(rawData);
              if (data.content) {
                streamingMessage += data.content;
                setMessages(msgs => {
                  const newMsgs = [...msgs];
                  newMsgs[newMsgs.length - 1] = {
                    role: 'model',
                    text: streamingMessage
                  };
                  return newMsgs;
                });
              }
            } catch (e) {
              console.error('Error parsing chunk:', e, rawData);
            }
          }
        }
      }
    } catch (error) {
      console.error('Error:', error);
      setMessages([...newMessages, { role: 'model', text: 'Sorry, there was an error processing your request.' }]);
    } finally {
      setLoading(false);
    }
  };

  return (
    <div style={{ maxWidth: 800, margin: '2rem auto', padding: 20, background: '#222', borderRadius: 10 }}>
      <div style={{
        minHeight: 400,
        maxHeight: '70vh',
        overflowY: 'auto',
        marginBottom: 20,
        background: '#333',
        padding: 16,
        borderRadius: 8,
        color: '#fff'
      }}>
        {messages.map((msg, i) => (
          <div key={i} style={{
            margin: '16px 0',
            display: 'flex',
            flexDirection: 'column',
            alignItems: msg.role === 'user' ? 'flex-end' : 'flex-start',
          }}>
            <div style={{
              maxWidth: '85%',
              background: msg.role === 'user' ? '#0070f3' : '#444',
              padding: '12px 16px',
              borderRadius: '12px',
              color: msg.role === 'user' ? '#fff' : '#fff',
              whiteSpace: 'pre-wrap',
              wordBreak: 'break-word'
            }}>
              {formatMessageText(msg.text)}
            </div>
          </div>
        ))}
        {loading && (
          <div style={{ padding: '12px', color: '#aaa', textAlign: 'center' }}>
            Thinking...
          </div>
        )}
      </div>
      <div style={{ display: 'flex' }}>
        <input
          style={{
            flex: 1,
            padding: '12px 16px',
            borderRadius: '8px 0 0 8px',
            border: 'none',
            outline: 'none',
            fontSize: '16px',
            backgroundColor: '#444',
            color: '#fff'
          }}
          value={input}
          onChange={e => setInput(e.target.value)}
          onKeyDown={e => e.key === 'Enter' && sendMessage()}
          placeholder="Ask Oreo anything..."
        />
        <button
          style={{
            background: '#ffe066',
            color: '#222',
            padding: '0 24px',
            border: 'none',
            borderRadius: '0 8px 8px 0',
            fontSize: '16px',
            fontWeight: 'bold',
            cursor: loading ? 'not-allowed' : 'pointer'
          }}
          onClick={sendMessage}
          disabled={loading}
        >
          Send
        </button>
      </div>
    </div>
  );
}