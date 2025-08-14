import React, { useState, useEffect, useRef, ChangeEvent } from 'react';
import Head from 'next/head';

// Extend the Window interface to include SpeechRecognition APIs for TypeScript
declare global {
  interface Window {
    SpeechRecognition: any; // Standard API
    webkitSpeechRecognition: any; // Vendor-prefixed API for Safari/Chrome
  }
}

interface HomePageProps {
  theme: string;
  toggleTheme: () => void;
}

// Placeholder for icons - you can replace these with actual icon components or SVGs
const HamburgerIcon = ({ color }: { color: string }) => <div style={{ fontSize: '24px', color }}>☰</div>;
const SunIcon = ({ color }: { color: string }) => <div style={{ fontSize: '24px', color }}>☼</div>;
const MicrophoneIcon = ({ color }: { color: string }) => <div style={{ fontSize: '20px', color }}>🎙</div>;

type Message = { role: 'user' | 'model' | 'error'; text: string };

export default function HomePage({ theme, toggleTheme }: HomePageProps) {
  const [inputValue, setInputValue] = useState('');
  const [messages, setMessages] = useState<Message[]>([]);
  const [loading, setLoading] = useState(false);
  const [isChatActive, setIsChatActive] = useState(false);
  const [showUploadMenu, setShowUploadMenu] = useState(false);
  const [pendingImageBase64, setPendingImageBase64] = useState<string | null>(null);
  const [isSpeechEnabled, setIsSpeechEnabled] = useState(false);
  const [availableVoices, setAvailableVoices] = useState<SpeechSynthesisVoice[]>([]);
  const [isListening, setIsListening] = useState(false);

  const photoInputRef = useRef<HTMLInputElement>(null);
  const documentInputRef = useRef<HTMLInputElement>(null);
  const messageAreaRef = useRef<null | HTMLDivElement>(null); // For scrolling message area
  const chatInputRef = useRef<HTMLInputElement>(null);
  const recognitionRef = useRef<any>(null); // For SpeechRecognition instance

  const handleSendMessage = async () => {
    console.log('[handleSendMessage] Entered function. Input:', inputValue, 'Loading:', loading);
    if (!inputValue.trim() || loading) return;

    // Construct the user message text
    let messageText = inputValue;
    if (pendingImageBase64 && !inputValue.trim()) {
      messageText = "Image attached"; // Default text if only image is sent
    } else if (pendingImageBase64) {
      messageText = `${inputValue} (with image)`;
    }

    const newUserMessage: Message = { role: 'user', text: messageText };
    setMessages(prevMessages => [...prevMessages, newUserMessage]);

    if (!isChatActive) {
      setIsChatActive(true);
    }
    setLoading(true);
    
    const currentImageToSend = pendingImageBase64;
    setPendingImageBase64(null); // Clear pending image *before* API call
    setInputValue(''); // Clear input immediately

    try {
      const historyForAPI = messages
        .filter(msg => msg.role !== 'error') // Filter out error messages
        .map(msg => ({
        role: msg.role === 'model' ? 'assistant' : msg.role, // API expects 'assistant'
        content: msg.text
      }));

      const res = await fetch('/api/gemini-chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
        message: messageText, // Use the constructed messageText
        history: historyForAPI,
        imageData: currentImageToSend, // Add image data if present
      }),
      });

      if (!res.ok) {
        const errorText = await res.text();
        let errorMsg = 'An error occurred while processing your request.';
        try {
          const errorJson = JSON.parse(errorText);
          errorMsg = errorJson.error || errorMsg;
        } catch {
          errorMsg = errorText;
        }
        throw new Error(errorMsg || `API Error: ${res.status}`);
      }

      // Handle SSE streaming response
      const reader = res.body?.getReader();
      const decoder = new TextDecoder();
      let buffer = '';
      let aiText = '';
      if (!reader) throw new Error('Stream not available');
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        let lines = buffer.split('\n');
        buffer = lines.pop() ?? '';
        for (const line of lines) {
          if (line.startsWith('data: ')) {
            const rawData = line.slice(6).trim();
            if (!rawData || rawData === '[DONE]') continue;
            try {
              const data = JSON.parse(rawData);
              if (data.content) {
                aiText += data.content;
              }
            } catch (e) {
              console.error('Error parsing SSE chunk:', e, rawData);
            }
          }
        }
      }
      const newModelMessage: Message = { role: 'model', text: aiText || 'No response from AI.' };
      setMessages(prevMessages => [...prevMessages, newModelMessage]);
      if (isSpeechEnabled && aiText) {
        speakText(aiText);
      }

    } catch (error: any) {
      console.error('Chat API error:', error);
      setMessages(prevMessages => [...prevMessages, { role: 'error', text: error.message || 'An unexpected error occurred.' }]);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    // Scroll to bottom for column-reverse layout
    if (messageAreaRef.current) {
      messageAreaRef.current.scrollTop = 0; // Newest messages are at the 'top' of the scroll height
    }
  }, [messages]);

  useEffect(() => {
    const loadVoices = () => {
      if (typeof window !== 'undefined' && window.speechSynthesis) {
        const voices = window.speechSynthesis.getVoices();
        setAvailableVoices(voices);
      }
    };
    // Voices might load asynchronously, or when first requested
    if (typeof window !== 'undefined' && window.speechSynthesis) {
      loadVoices(); // Initial attempt
      window.speechSynthesis.onvoiceschanged = loadVoices; // Event listener for changes
    }
    return () => {
      if (typeof window !== 'undefined' && window.speechSynthesis) {
        window.speechSynthesis.onvoiceschanged = null;
        window.speechSynthesis.cancel(); // Cancel speech on component unmount
      }
    };
  }, []);

  useEffect(() => {
    // Initialize SpeechRecognition
    if (typeof window !== 'undefined') {
      const SpeechRecognitionAPI = window.SpeechRecognition || window.webkitSpeechRecognition;
      if (SpeechRecognitionAPI) {
        recognitionRef.current = new SpeechRecognitionAPI();
        recognitionRef.current.continuous = false; // Stop after first utterance for now
        recognitionRef.current.interimResults = false; // Get final results
        recognitionRef.current.lang = 'en-US'; // Default language

        recognitionRef.current.onstart = () => {
          setIsListening(true);
        };

        recognitionRef.current.onresult = (event: any) => {
          let transcript = '';
          for (let i = event.resultIndex; i < event.results.length; ++i) {
            transcript += event.results[i][0].transcript;
          }
          setInputValue(prev => {
            const newValue = prev ? prev + ' ' + transcript.trim() : transcript.trim();
            // Automatically send the message after speech recognition result
            setTimeout(() => {
              if (newValue.trim()) {
                handleSendMessage();
              }
            }, 100); // Small delay to ensure inputValue is updated
            return newValue;
          });
        };

        recognitionRef.current.onerror = (event: any) => {
          console.error('Speech recognition error:', event.error);
          if (event.error === 'not-allowed' || event.error === 'service-not-allowed') {
            alert('Microphone access denied or speech recognition service is unavailable. Please check your browser settings.');
          }
          setIsListening(false);
        };

        recognitionRef.current.onend = () => {
          setIsListening(false);
        };
      } else {
        console.warn('Speech Recognition API not supported in this browser.');
      }
    }
    return () => {
      if (recognitionRef.current) {
        recognitionRef.current.stop();
        recognitionRef.current.onstart = null;
        recognitionRef.current.onresult = null;
        recognitionRef.current.onerror = null;
        recognitionRef.current.onend = null;
      }
    };
  }, []);

  const handleToggleListening = () => {
    if (!recognitionRef.current) {
      alert('Speech recognition is not available in your browser.');
      return;
    }
    if (isListening) {
      recognitionRef.current.stop();
    } else {
      try {
        // Consider clearing input or appending based on preference
        // setInputValue(''); // Optional: clear input before new speech recognition
        recognitionRef.current.start();
      } catch (e) {
        console.error('Error starting speech recognition:', e);
        setIsListening(false); // Reset state if start fails
      }
    }
  };

  const speakText = (text: string) => {
    console.log('[speakText] Called with text:', text, 'isSpeechEnabled:', isSpeechEnabled);
    if (!isSpeechEnabled || typeof window === 'undefined' || !window.speechSynthesis || !text.trim()) {
      if (!isSpeechEnabled) console.log('[speakText] Not speaking because isSpeechEnabled is false.');
      if (!text.trim()) console.log('[speakText] Not speaking because text is empty.');
      return;
    }
    window.speechSynthesis.cancel(); // Stop any currently playing speech
    const utterance = new SpeechSynthesisUtterance(text);
    // Optional: Voice selection logic can be added here later
    // e.g., const preferredVoice = availableVoices.find(voice => voice.lang === 'en-US');
    // if (preferredVoice) utterance.voice = preferredVoice;
    window.speechSynthesis.speak(utterance);
  };

  const toggleSpeech = () => {
    const newSpeechState = !isSpeechEnabled;
    setIsSpeechEnabled(newSpeechState);
    if (!newSpeechState && typeof window !== 'undefined' && window.speechSynthesis) {
      window.speechSynthesis.cancel(); // Stop speech if disabling
    }
  };

  const handleUploadPhotoClick = () => {
    photoInputRef.current?.click();
  };

  const handleUploadDocumentClick = () => {
    documentInputRef.current?.click();
  };

  const handleFileChange = (event: React.ChangeEvent<HTMLInputElement>, fileType: string) => {
    const file = event.target.files?.[0];
    if (file) {
      if (!isChatActive) {
        setIsChatActive(true);
      }
      const fileMessageText = `You selected ${fileType}: ${file.name}`;
      setMessages(prevMessages => [...prevMessages, { role: 'user', text: fileMessageText }]);
      
      if (fileType === 'photo' && file.type.startsWith('image/')) {
        const reader = new FileReader();
        reader.onloadend = () => {
          setPendingImageBase64(reader.result as string);
          setInputValue("What about this image?"); // Pre-fill input for user
          console.log('Image loaded as base64.');
        };
        reader.onerror = (error) => {
          console.error('Error reading file:', error);
          setMessages(prevMessages => [...prevMessages, { role: 'error', text: 'Error reading image file.'}]);
        };
        reader.readAsDataURL(file);
      } else if (fileType === 'document') {
        // For documents, we are not yet processing content, just acknowledging.
        console.log(`Selected document: ${file.name}`);
      }

      setShowUploadMenu(false);
      event.target.value = ''; // Reset the input value
    } else {
      setShowUploadMenu(false);
    }
  };

  return (
    <>
      <Head>
        <title>Oreo AI</title>
      </Head>
      {/* Main application container that will change layout */}
      <div style={styles.appContainer(theme, isChatActive)}>
        {/* Left panel for logo and initial greetings */}
        <div style={styles.leftPanel(theme, isChatActive)}>
          {/* Content of the initial view / shrunk left panel */}
          <nav style={styles.nav(theme, isChatActive)}>
            <HamburgerIcon color={theme === 'dark' ? 'var(--icon-color-dark)' : 'var(--icon-color-light)'} />
            <button onClick={toggleTheme} style={{ background: 'none', border: 'none', cursor: 'pointer' }}>
              <SunIcon color={theme === 'dark' ? 'var(--icon-color-dark)' : 'var(--icon-color-light)'} />
            </button>
          </nav>

          {/* Hidden file inputs */}
          <input
            type="file"
            ref={photoInputRef}
            style={{ display: 'none' }}
            accept="image/*"
            onChange={(e) => handleFileChange(e, 'photo')}
          />
          <input
            type="file"
            ref={documentInputRef}
            style={{ display: 'none' }}
            accept=".pdf,.doc,.docx,.txt,.md,.csv,.xls,.xlsx,.ppt,.pptx" // Expanded common document types
            onChange={(e) => handleFileChange(e, 'document')}
          />

          <main style={styles.mainContent(theme, isChatActive)}>
            <div style={styles.centralLogo(theme, isChatActive)}>
              <div style={styles.centralLogoInnerCircle(theme)}></div>
            </div>
            <p style={styles.greetingText(theme, isChatActive)}>
              Hi Sarthak, I'm <span style={{ color: theme === 'dark' ? 'var(--primary-accent-dark)' : 'var(--primary-accent-light)' }}>Oreo</span>! Your personal assistant.
            </p>
            <h1 style={styles.mainHeading(theme, isChatActive)}>How can I help you today?</h1>
          </main>
        </div>

        {/* Right panel for chat interface - becomes prominent when chat is active */}
        <div style={styles.rightPanelChat(theme, isChatActive)}>
          {messages.length > 0 || isChatActive ? (
            <div ref={messageAreaRef} style={styles.messageArea(theme, isChatActive)}>
              {/* Conditional rendering for loading indicator at the 'top' (visually bottom) in column-reverse */}
              {loading && <div style={styles.loadingIndicator(theme)}>Oreo is thinking...</div>}
              
              {messages.map((msg, i) => (
                <div key={i} style={styles.messageBubble(theme, undefined, msg.role)}>
                  {msg.text}
                </div>
              )).reverse() /* Reverse array for column-reverse to maintain logical order if needed, though CSS handles visual order */}
              
              {!loading && messages.length === 0 && isChatActive && (
                <div style={styles.emptyChatMessage(theme)}>Start typing to chat with Oreo!</div>
              )}
            </div>
          ) : null}

          <footer style={styles.footer(theme, isChatActive)}>
            <div style={styles.inputWrapper(theme, isChatActive)}>
              <button onClick={() => setShowUploadMenu(prev => !prev)} style={styles.plusButton(theme)}>+</button>
              {showUploadMenu && (
                <div style={styles.uploadMenu(theme)}>
                  <button onClick={handleUploadPhotoClick} style={styles.uploadMenuItem(theme)}>Upload Photo</button>
                  <button onClick={handleUploadDocumentClick} style={styles.uploadMenuItem(theme)}>Upload Document</button>
                </div>
              )}
              <button onClick={toggleSpeech} style={styles.speechToggleButton(theme, isSpeechEnabled)} title={isSpeechEnabled ? 'Disable Text-to-Speech (Mute)' : 'Enable Text-to-Speech (Speak)'}>
                {isSpeechEnabled ? '🔊 Mute' : '🔇 Speak'}
              </button>
              <button onClick={handleToggleListening} style={styles.voiceInputButton(theme, isListening)} title={isListening ? 'Stop Voice Input' : 'Start Voice Input (Mic)'}>
                {isListening ? '🎙️ Listening...' : '🎤 Record'}
              </button>
              <input
                type="text"
                value={inputValue}
                onChange={(e) => setInputValue(e.target.value)}
                onKeyPress={(e) => e.key === 'Enter' && handleSendMessage()}
                placeholder="Ask Oreo anything..."
                style={styles.inputField(theme)}
              />
              <MicrophoneIcon color={theme === 'dark' ? 'var(--icon-color-dark)' : 'var(--icon-color-light)'} />
            </div>
          </footer>
        </div>
      </div>



    </>
  );
}

const styles: { [key: string]: (theme: string, isChatActive?: boolean, role?: Message['role']) => React.CSSProperties } = {
  appContainer: (theme: string, isChatActive?: boolean): React.CSSProperties => ({
    display: 'flex',
    flexDirection: isChatActive ? 'row' : ('column' as 'column'),
    minHeight: '100vh',
    width: '100vw',
    // overflow: 'hidden', // Temporarily removed for debugging
    transition: 'all 0.7s ease-in-out',
    backgroundColor: theme === 'dark' ? 'var(--background-color-dark)' : 'var(--background-color-light)',
    color: theme === 'dark' ? 'var(--text-color-dark)' : 'var(--text-color-light)',
  }),
  leftPanel: (theme: string, isChatActive?: boolean): React.CSSProperties => ({
    flex: isChatActive ? '0 0 320px' : '1',
    display: 'flex',
    flexDirection: 'column' as 'column',
    alignItems: 'center',
    justifyContent: isChatActive ? ('flex-start' as 'flex-start') : ('center' as 'center'),
    padding: '20px',
    transition: 'all 0.7s ease-in-out',
    overflowY: isChatActive ? ('auto' as 'auto') : ('hidden' as 'hidden'),
    position: 'relative' as 'relative',
    borderRight: isChatActive ? (theme === 'dark' ? '1px solid var(--border-color-dark)' : '1px solid var(--border-color-light)') : 'none',
  }),
  rightPanelChat: (theme: string, isChatActive?: boolean): React.CSSProperties => ({
    flex: '1', // Temporarily force flex
    display: 'flex',
    flexDirection: 'column' as 'column',
    padding: '20px', // Temporarily force padding
    opacity: 1, // Temporarily force opacity
    visibility: 'visible' as 'visible', // Temporarily force visibility
    transform: 'translateX(0)', // Temporarily force transform
    transition: 'opacity 0.7s ease-in-out, visibility 0.7s ease-in-out, transform 0.7s ease-in-out, flex 0.7s ease-in-out',
    backgroundColor: 'transparent', // Make rightPanelChat background transparent
    margin: '0px', // Removed margin
    borderRadius: '0px', // Removed border radius
    boxShadow: 'none', // Removed shadow
    minHeight: '300px', // Add a temporary min-height to ensure it has space
    // overflow: 'hidden' as 'hidden', // Still temporarily removed for debugging
  }),
  nav: (theme: string, isChatActive?: boolean): React.CSSProperties => ({
    display: 'flex',
    justifyContent: 'space-between',
    alignItems: 'center',
    width: '100%',
    paddingBottom: '20px',
    position: isChatActive ? ('sticky' as 'sticky') : ('relative' as 'relative'), // Sticky nav in left panel
    top: 0,
    // backgroundColor: isChatActive ? (theme === 'dark' ? 'var(--background-color-dark)' : 'var(--background-color-light)') : 'transparent', // Match panel bg
    zIndex: 10, // Ensure nav is above other content in left panel
  }),
  mainContent: (theme: string, isChatActive?: boolean): React.CSSProperties => ({
    flexGrow: 1,
    display: 'flex',
    flexDirection: 'column' as 'column',
    justifyContent: 'center',
    alignItems: isChatActive ? ('flex-start' as 'flex-start') : ('center' as 'center'),
    textAlign: isChatActive ? ('left' as 'left') : ('center' as 'center'),
    width: '100%',
    transition: 'all 0.7s ease-in-out',
    paddingTop: isChatActive ? '10px' : '0', // Add some padding if nav is sticky
  }),
  centralLogo: (theme: string, isChatActive?: boolean): React.CSSProperties => ({
    width: isChatActive ? '100px' : '180px', // Increased active size
    height: isChatActive ? '100px' : '180px', // Increased active size
    backgroundColor: theme === 'dark' ? 'var(--primary-accent-dark)' : 'var(--primary-accent-light)',
    borderRadius: '50%',
    display: 'flex',
    justifyContent: 'center',
    alignItems: 'center',
    color: theme === 'dark' ? 'var(--logo-text-dark)' : 'var(--logo-text-light)',
    fontWeight: 'bold',
    marginBottom: isChatActive ? '15px' : '40px',
    animation: isChatActive ? 'none' : 'breathe 3s ease-in-out infinite',
    boxShadow: isChatActive ? 'none' : (theme === 'dark' ? '0 0 5px #ff8c00, 0 0 10px #ff8c00, 0 0 15px #ff8c00' : '0 0 5px #D47A00, 0 0 10px #D47A00, 0 0 15px #D47A00'),
    transition: 'all 0.7s ease-in-out',
    alignSelf: isChatActive ? ('flex-start' as 'flex-start') : ('center' as 'center'),
    position: 'relative' as 'relative', // For pseudo-elements if any
  }),
  centralLogoInnerCircle: (theme: string): React.CSSProperties => ({ 
    width: '75%', // Relative to parent for easier scaling
    height: '75%',
    borderRadius: '50%',
    backgroundColor: theme === 'dark' ? 'var(--logo-inner-bg-dark)' : 'var(--logo-inner-bg-light)',
    transition: 'all 0.7s ease-in-out',
  }),
  greetingText: (theme: string, isChatActive?: boolean): React.CSSProperties => ({
    fontSize: isChatActive ? '1.0rem' : '1.1rem', // Corrected active size
    color: theme === 'dark' ? 'var(--greeting-text-dark)' : 'var(--greeting-text-light)',
    marginBottom: isChatActive ? '5px' : '10px',
    transition: 'all 0.7s ease-in-out',
    textAlign: isChatActive ? ('left' as 'left') : ('center' as 'center'),
  }),
  mainHeading: (theme: string, isChatActive?: boolean): React.CSSProperties => ({
    fontSize: isChatActive ? '1.2rem' : '3rem',
    fontWeight: 'bold' as 'bold',
    marginBottom: isChatActive ? '0' : '60px',
    color: theme === 'dark' ? 'var(--heading-text-dark)' : 'var(--heading-text-light)',
    transition: 'all 0.7s ease-in-out',
    display: isChatActive ? 'none' : 'block', // Hiding for now, can be re-styled for left panel
    textAlign: isChatActive ? ('left' as 'left') : ('center' as 'center'),
  }),
  footer: (theme: string, isChatActive?: boolean): React.CSSProperties => ({
    width: '100%',
    display: 'flex',
    justifyContent: 'center',
    padding: isChatActive ? '10px 0 0 0' : '0 0 30px 0',
    marginTop: 'auto',
    backgroundColor: 'transparent', // Footer itself is transparent, inputWrapper has BG
    flexShrink: 0, // Prevent footer from shrinking
    position: 'relative' as 'relative', // Added for positioning context
    // minHeight: 'auto', // Removed minHeight for now
  }),
  messageArea: (theme: string, isChatActive?: boolean): React.CSSProperties => ({
    width: '100%',
    flexGrow: 1,
    overflowY: 'auto' as 'auto',
    padding: '10px',
    display: 'flex',
    flexDirection: 'column-reverse' as 'column-reverse', // Changed to column-reverse
    minHeight: 0, // Allow shrinking if container is constrained
  }),
  messageBubble: (theme: string, _isChatActive?: boolean, role?: Message['role']): React.CSSProperties => ({
    padding: '10px 15px',
    borderRadius: '15px',
    marginBottom: '12px', // Increased spacing
    maxWidth: '80%',
    overflowWrap: 'break-word' as 'break-word',
    color: role === 'error' ? '#FFFFFF' : (theme === 'dark' ? (role === 'user' ? 'var(--input-text-dark)' : 'var(--text-color-dark)') : (role === 'user' ? 'var(--input-text-light)' : 'var(--text-color-light)')),
    backgroundColor: role === 'error' 
      ? '#D32F2F' 
      : (theme === 'dark' 
          ? (role === 'user' ? 'var(--primary-accent-dark)' : 'var(--chat-bubble-model-bg-dark)') 
          : (role === 'user' ? 'var(--primary-accent-light)' : 'var(--chat-bubble-model-bg-light)')),
    alignSelf: role === 'user' ? ('flex-end' as 'flex-end') : ('flex-start' as 'flex-start'),
    marginLeft: role === 'user' ? 'auto' : '0',
    marginRight: role === 'user' ? '0' : 'auto',
    textAlign: (role === 'user' ? 'right' : 'left') as ('right' | 'left')
    // Removed conflicting 'margin: auto'
  }),
  inputWrapper: (theme: string, isChatActive?: boolean): React.CSSProperties => ({
    display: 'flex',
    alignItems: 'center',
    width: '100%',
    maxWidth: isChatActive ? '95%' : '700px',
    margin: '0 auto',
    backgroundColor: theme === 'dark' ? 'var(--input-bg-dark)' : 'var(--input-bg-light)',
    borderRadius: '25px',
    padding: '5px 5px',
    boxShadow: theme === 'dark' ? '0 2px 10px rgba(0,0,0,0.2)' : '0 2px 10px rgba(0,0,0,0.1)',
    border: theme === 'dark' ? '1px solid var(--border-color-dark)' : '1px solid var(--border-color-light)', // Theme-based border, remove zIndex if not needed
    zIndex: 1, // Can be lower now, or removed if no stacking conflicts
  }),
  inputField: (theme: string): React.CSSProperties => ({
    flexGrow: 10,
    border: 'none',
    outline: 'none',
    backgroundColor: 'transparent',
    color: theme === 'dark' ? 'var(--input-text-dark)' : 'var(--input-text-light)',
    padding: '10px 15px',
    fontSize: '1rem',
  }),
  micButton: (theme: string): React.CSSProperties => ({
    background: 'transparent',
    border: 'none',
    color: theme === 'dark' ? 'var(--text-color-dark)' : 'var(--text-color-light)',
    transition: 'background-color 0.5s ease, color 0.5s ease',
    position: 'relative' as 'relative', // Retained for potential future use, was for uploadMenu
  }),
  plusButton: (theme: string): React.CSSProperties => ({
    background: 'transparent',
    border: 'none',
    color: theme === 'dark' ? 'var(--icon-color-dark)' : 'var(--icon-color-light)',
    fontSize: '24px',
    padding: '0 15px',
    cursor: 'pointer',
    alignSelf: 'stretch',
  }),
  uploadMenu: (theme: string): React.CSSProperties => ({
    position: 'absolute' as 'absolute',
    bottom: 'calc(100% + 10px)', // 5px above the inputWrapper
    left: '450px', // Adjusted: 50px from the left of inputWrapper
    backgroundColor: theme === 'dark' ? 'var(--chat-window-bg-dark)' : 'var(--chat-window-bg-light)',
    borderRadius: '8px',
    boxShadow: theme === 'dark' ? '0 4px 12px rgba(0,0,0,0.2)' : '0 4px 12px rgba(0,0,0,0.1)',
    padding: '8px',
    display: 'flex',
    flexDirection: 'column' as 'column',
    gap: '8px',
    zIndex: 10,
  }),
  uploadMenuItem: (theme: string): React.CSSProperties => ({
    background: 'transparent',
    border: 'none',
    color: theme === 'dark' ? 'var(--text-color-dark)' : 'var(--text-color-light)',
    padding: '8px 12px',
    textAlign: 'left' as 'left',
    cursor: 'pointer',
    borderRadius: '4px',
    transition: 'background-color 0.2s ease',
  }),
  speechToggleButton: (theme: string, isSpeechEnabled?: boolean): React.CSSProperties => ({
    padding: '8px 12px',
    marginRight: '8px',
    backgroundColor: isSpeechEnabled ? (theme === 'dark' ? 'var(--primary-accent-dark)' : 'var(--primary-accent-light)') : (theme === 'dark' ? 'var(--input-bg-dark)' : 'var(--input-bg-light)'),
    color: isSpeechEnabled ? (theme === 'dark' ? 'var(--logo-text-dark)' : 'var(--logo-text-light)') : (theme === 'dark' ? 'var(--icon-color-dark)' : 'var(--icon-color-light)'),
    border: 'none',
    borderRadius: '4px',
    cursor: 'pointer' as 'cursor',
    fontSize: '0.9rem',
    transition: 'background-color 0.2s ease, color 0.2s ease',
  }),
  voiceInputButton: (theme: string, isListening?: boolean): React.CSSProperties => ({
    padding: '8px 10px',
    marginRight: '8px',
    backgroundColor: isListening ? (theme === 'dark' ? 'var(--primary-accent-dark)' : 'var(--primary-accent-light)') : (theme === 'dark' ? 'var(--input-bg-dark)' : 'var(--input-bg-light)'),
    color: isListening ? (theme === 'dark' ? 'var(--logo-text-dark)' : 'var(--logo-text-light)') : (theme === 'dark' ? 'var(--icon-color-dark)' : 'var(--icon-color-light)'),
    border: `1px solid ${isListening ? (theme === 'dark' ? 'var(--primary-accent-dark)' : 'var(--primary-accent-light)') : (theme === 'dark' ? 'var(--border-color-dark)' : 'var(--border-color-light)')}`,
    borderRadius: '4px',
    cursor: 'pointer' as 'cursor',
    fontSize: '1rem', // Slightly larger for icon
    lineHeight: '1',
    transition: 'background-color 0.2s ease, color 0.2s ease, border-color 0.2s ease',
  }),
  loadingIndicator: (theme: string): React.CSSProperties => ({
    textAlign: 'center' as 'center',
    padding: '10px',
    color: theme === 'dark' ? 'var(--icon-color-dark)' : 'var(--icon-color-light)',
    fontStyle: 'italic' as 'italic',
  }),
  emptyChatMessage: (theme: string): React.CSSProperties => ({
    textAlign: 'center' as 'center',
    padding: '20px',
    color: theme === 'dark' ? 'var(--icon-color-dark)' : 'var(--icon-color-light)',
    fontStyle: 'italic' as 'italic',
    margin: 'auto', // Center it in the message area
  }),
};