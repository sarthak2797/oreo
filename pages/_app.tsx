import '../styles/globals.css';
import type { AppProps } from 'next/app';
import React, { useState, useEffect } from 'react';

function MyApp({ Component, pageProps }: AppProps) {
  const [theme, setTheme] = useState('dark'); // Default theme

  useEffect(() => {
    // Apply theme class to body
    document.body.classList.remove('light-theme', 'dark-theme');
    document.body.classList.add(theme === 'dark' ? 'dark-theme' : 'light-theme');
  }, [theme]);

  const toggleTheme = () => {
    setTheme(prevTheme => (prevTheme === 'dark' ? 'light' : 'dark'));
  };

  // Add theme and toggleTheme to pageProps
  const extendedPageProps = {
    ...pageProps,
    theme,
    toggleTheme,
  };

  return <Component {...extendedPageProps} />;
}

export default MyApp;
