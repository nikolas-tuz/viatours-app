'use client';

import { motion } from 'framer-motion';
import classes from '@/components/UI/AIAgent/AIAgentLayla.module.scss';
import { FormEvent, useEffect, useRef, useState } from 'react';
import LaylaComment from '@/components/UI/AIAgent/LaylaComment';
import UserComment from '@/components/UI/AIAgent/UserComment';

export type LaylaResponseType = {
  response: string;
  status: number;
  query: string;
  date: string;
};

type LaylaCommentType = {
  type: 'user' | 'layla';
  text: string;
  date: string;
};

const CHAT_HISTORY_KEY = 'chatHistory';

export function formatTheDate(date: string) {
  const dateVal = new Date(date);
  const month = dateVal.toLocaleString('default', { month: 'long' });
  const day = dateVal.getDate();
  const hours = dateVal.getHours();
  const minutes = dateVal.getMinutes();
  const formattedDate = `${month} ${day}, ${hours}:${minutes.toString().padStart(2, '0')}`;
  return formattedDate;
}

/**
 * Prettifies model output into your "plain text rules" shape:
 * - headings on their own line with blank line before/after
 * - list items on new line prefixed with "-" or "N."
 * - paragraphs separated by blank line
 * - fenced code blocks (``` ... ```) converted to 4-space-indented blocks
 *
 * NOTE: This is a best-effort formatter for cases where the stream collapses everything into one line.
 */
function prettifyPlainText(raw: string): string {
  if (!raw) return '';

  // Normalize newlines
  let text = raw.replace(/\r\n/g, '\n').replace(/\r/g, '\n');

  // Convert fenced code blocks to 4-space indented blocks
  if (text.indexOf('```') !== -1) {
    const parts = text.split('```');
    for (let i = 1; i < parts.length; i += 2) {
      const block = parts[i];
      const lines = block.split('\n');

      // If first line looks like a language label, drop it
      if (lines.length > 0) {
        const first = (lines[0] || '').trim();
        if (first && /^[a-zA-Z0-9_+-]+$/.test(first)) {
          lines.shift();
        }
      }

      const indented = lines
        .map((l) => (l.trim() === '' ? '' : `    ${l.replace(/\t/g, '    ')}`))
        .join('\n');

      parts[i] = `\n\n${indented}\n\n`;
    }
    text = parts.join('');
  }

  // Collapse excessive spaces (keep newlines intact)
  text = text
    .split('\n')
    .map((line) => line.replace(/[ \t]+/g, ' ').trim())
    .join('\n')
    .replace(/[ \t]+/g, ' ')
    .trim();

  // Headings: "Something - ..." => heading + list
  text = text.replace(
    /(^|\n)([A-Z][A-Za-z0-9 &'()\/\-]{2,80})\s*-\s+/g,
    (_m, p1, heading) => `${p1}\n\n${heading}\n\n- `
  );

  // Headings: "Something:" followed by list start => heading
  text = text.replace(
    /(^|\n)([A-Z][A-Za-z0-9 &'()\/\-]{2,80})\s*:\s+(?=(- |\d+\.\s))/g,
    (_m, p1, heading) => `${p1}\n\n${heading}\n\n`
  );

  // Bullet list: turn " - " into newline bullet
  text = text.replace(/(\s)-\s+(?=[A-Za-z0-9(])/g, '\n- ');

  // Numbered list: ensure newline before "1. "
  text = text.replace(/(\s)(\d+)\.\s+(?=[A-Za-z0-9(])/g, '\n$2. ');

  // Normalize list items
  text = text.replace(/\n-\s+/g, '\n- ');
  text = text.replace(/\n(\d+)\.\s+/g, '\n$1. ');

  const lines = text.split('\n').map((l) => l.trim());
  const out: string[] = [];

  function isListLine(l: string) {
    return l.startsWith('- ') || /^[0-9]+\.\s+/.test(l);
  }

  function isHeadingLine(l: string) {
    if (!l) return false;
    if (isListLine(l)) return false;
    if (l.length > 80) return false;
    if (/[.?!]$/.test(l)) return false;
    if (l.startsWith('For ')) return true;
    if (l.startsWith('Additional ')) return true;
    if (l.split(' ').length <= 8 && /[A-Z]/.test(l[0])) return true;
    return false;
  }

  for (let i = 0; i < lines.length; i++) {
    const curr = lines[i];
    const next = i + 1 < lines.length ? lines[i + 1] : '';

    if (curr === '') {
      out.push('');
      continue;
    }

    if (isHeadingLine(curr)) {
      if (out.length > 0 && out[out.length - 1] !== '') out.push('');
      out.push(curr);
      if (next !== '') out.push('');
      continue;
    }

    out.push(curr);

    if (next && (isListLine(next) || isHeadingLine(next))) {
      out.push('');
    } else if (isListLine(curr) && next && !isListLine(next)) {
      out.push('');
    } else if (!isListLine(curr) && next === '') {
      out.push('');
    }
  }

  // Dedupe blank lines
  const cleaned: string[] = [];
  for (let i = 0; i < out.length; i++) {
    const l = out[i];
    if (l === '' && cleaned.length > 0 && cleaned[cleaned.length - 1] === '') continue;
    cleaned.push(l);
  }

  return cleaned.join('\n').trim();
}

function isValidChatHistory(value: any): value is LaylaCommentType[] {
  if (!Array.isArray(value)) return false;
  for (let i = 0; i < value.length; i++) {
    const item = value[i];
    if (!item) return false;
    if (item.type !== 'user' && item.type !== 'layla') return false;
    if (typeof item.text !== 'string') return false;
    if (typeof item.date !== 'string') return false;
  }
  return true;
}

export default function AIAgentLayla() {
  const [chatHistory, setChatHistory] = useState<LaylaCommentType[]>([]);
  const [loading, setLoading] = useState<boolean>(false);
  const [error, setError] = useState<string>('');
  const [showAIWindow, setShowAIWindow] = useState<boolean>(false);
  const chatHistoryContainer = useRef<HTMLDivElement>(null);

  // Gate to avoid wiping localStorage on initial mount (StrictMode runs effects twice in dev)
  const hasHydratedRef = useRef<boolean>(false);

  const scrollToBottom = () => {
    const el = chatHistoryContainer.current;
    if (!el) return;
    el.scrollTop = el.scrollHeight;
  };

  useEffect(() => {
    if (showAIWindow) scrollToBottom();
  }, [showAIWindow, chatHistory]);

  // Hydrate from localStorage ONCE
  useEffect(() => {
    try {
      const raw = localStorage.getItem(CHAT_HISTORY_KEY);
      if (!raw) {
        hasHydratedRef.current = true;
        return;
      }

      const parsed = JSON.parse(raw);
      if (isValidChatHistory(parsed)) {
        setChatHistory(parsed);
      }
    } catch (e) {
      console.error('Failed to read/parse chat history from local storage:', e);
    } finally {
      hasHydratedRef.current = true;
    }
  }, []);

  // Persist to localStorage (only after hydration)
  useEffect(() => {
    if (!hasHydratedRef.current) return;
    if (error !== '') return;

    try {
      localStorage.setItem(CHAT_HISTORY_KEY, JSON.stringify(chatHistory));
    } catch (e) {
      console.error('Failed to write chat history to local storage:', e);
    }
  }, [chatHistory, error]);

  function toggleShowAIWindow(state: boolean) {
    setShowAIWindow(state);
  }

  async function streamLaylaResponse(query: string) {
    setLoading(true);
    setError('');

    let res: Response;

    try {
      res = await fetch('/api/ask', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ query })
      });
    } catch (e) {
      console.error('Fetch error:', e);
      setError('Network error while contacting AI endpoint.');
      setLoading(false);
      return;
    }

    if (!res.ok) {
      let msg = `AI request failed (${res.status}).`;
      try {
        const text = await res.text();
        if (text) msg = `${msg} ${text}`;
      } catch (_e) {
        // ignore
      }
      setError(msg);
      setLoading(false);
      return;
    }

    if (!res.body) {
      setError('AI response has no body (stream not available).');
      setLoading(false);
      return;
    }

    const reader = res.body.getReader();
    const decoder = new TextDecoder();

    let aiTextRaw = '';
    let buffer = '';

    const aiMsgDate = new Date().toISOString();

    // Placeholder Layla message
    setChatHistory((prev) => {
      const updated = [...prev];
      updated.push({ type: 'layla', text: '', date: aiMsgDate });
      return updated;
    });

    try {
      while (true) {
        const readRes = await reader.read();
        if (readRes.done) break;

        buffer += decoder.decode(readRes.value, { stream: true });

        const lines = buffer.split('\n');
        buffer = lines.pop() || '';

        for (let i = 0; i < lines.length; i++) {
          const trimmed = lines[i].trim();
          if (!trimmed) continue;
          if (!trimmed.startsWith('data:')) continue;

          const json = trimmed.replace(/^data:\s*/, '');

          try {
            const event = JSON.parse(json);

            if (event && event.type === 'chunk' && typeof event.content === 'string') {
              aiTextRaw += event.content;

              const pretty = prettifyPlainText(aiTextRaw);

              setChatHistory((prev) => {
                const updated = [...prev];
                if (updated.length === 0) return updated;

                const last = updated[updated.length - 1];
                if (last.type !== 'layla' || last.date !== aiMsgDate) return updated;

                updated[updated.length - 1] = { ...last, text: pretty };
                return updated;
              });
            }

            if (event && event.type === 'done') {
              setLoading(false);
              return;
            }

            if (event && event.type === 'error') {
              const msg =
                typeof event.message === 'string' && event.message
                  ? event.message
                  : 'AI stream returned an error.';
              setError(msg);
              setLoading(false);
              return;
            }
          } catch (err) {
            console.error('Stream parse error:', err);
          }
        }
      }
    } catch (e) {
      console.error('Stream read error:', e);
      setError('Stream interrupted while reading AI response.');
    }

    setLoading(false);
  }

  async function handleSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setError('');

    const currObject = e.currentTarget;
    const formData = new FormData(currObject);
    const results = Object.fromEntries(formData.entries()) as { query: string };

    const query = (results.query || '').trim();

    if (query === '') {
      setError('Please enter a valid query!');
      return;
    }

    if (query.length > 500) {
      setError('Please enter a query with less than 500 characters!');
      return;
    }

    // Push user message first
    setChatHistory((prev) => {
      const updated = [...prev];
      updated.push({ type: 'user', text: query, date: new Date().toISOString() });
      return updated;
    });

    currObject.reset();

    await streamLaylaResponse(query);
  }

  function handleClearChatHistory() {
    setChatHistory([]);
    try {
      localStorage.removeItem(CHAT_HISTORY_KEY);
    } catch (e) {
      console.error('Failed to remove chat history from local storage:', e);
    }
  }

  const date = new Date();
  const month = date.toLocaleString('default', { month: 'long' });
  const day = date.getDate();
  const hours = date.getHours();
  const minutes = date.getMinutes();
  const formattedDate = `${month} ${day}, ${hours}:${minutes.toString().padStart(2, '0')}`;

  return (
    <>
      {showAIWindow && (
        <div
          onClick={() => toggleShowAIWindow(false)}
          className={`${classes['ai-backdrop']} ${showAIWindow ? classes['open'] : ''}`}
        ></div>
      )}

      <div className={`${classes['ai-box']} ${showAIWindow ? classes['open'] : ''}`}>
        <div ref={chatHistoryContainer} className={`${classes['ai-box-comment-container']}`}>
          <div style={{ whiteSpace: 'pre-wrap' }}>
            <LaylaComment date={formattedDate} style={'message'} initialText />
          </div>

          <div>
            {chatHistory.length > 0 &&
              chatHistory.map((comment, index) => {
                if (comment.type === 'user') {
                  return (
                    <div key={index} style={{ whiteSpace: 'pre-wrap' }}>
                      <UserComment
                        date={formatTheDate(comment.date)}
                        text={comment.text}
                        initials={'You'}
                      />
                    </div>
                  );
                }

                return (
                  <div key={index} style={{ whiteSpace: 'pre-wrap' }}>
                    <LaylaComment
                      style={'message'}
                      text={comment.text}
                      date={formatTheDate(comment.date)}
                    />
                  </div>
                );
              })}

            {error && (
              <div style={{ whiteSpace: 'pre-wrap' }}>
                <LaylaComment date={formatTheDate(date.toISOString())} style={'error'} text={error} />
              </div>
            )}

            {loading && (
              <div style={{ whiteSpace: 'pre-wrap' }}>
                <LaylaComment date={formatTheDate(date.toISOString())} style={'loading'} />
              </div>
            )}
          </div>
        </div>

        <form onSubmit={handleSubmit} className={`${classes['ai-input-container']}`}>
          <input
            maxLength={500}
            disabled={loading}
            name={'query'}
            type="text"
            className={`${classes['ai-input']}`}
            placeholder={`Your message goes here! Ask her anything!`}
            required
          />

          <div className={`${classes['ai-input-btn-container']}`}>
            <div>
              <motion.button
                whileHover={{ scale: 1.1 }}
                whileTap={{ scale: 0.9 }}
                initial={{ scale: 0.8 }}
                whileInView={{ scale: 1 }}
                transition={{ type: 'spring', stiffness: 260, damping: 20 }}
                disabled={loading}
                type={'submit'}
                className={`${classes['ai-input-btn-submit']} cursor-pointer ${
                  loading ? classes['btn-disabled'] : ''
                }`}
              >
                Ask
              </motion.button>
            </div>

            <div className={`${classes['ai-input-btn-aside-container']}`}>
              <motion.button
                whileHover={{ scale: 1.1 }}
                whileTap={{ scale: 0.9 }}
                initial={{ scale: 0.8 }}
                whileInView={{ scale: 1 }}
                transition={{ type: 'spring', stiffness: 260, damping: 20 }}
                onClick={handleClearChatHistory}
                disabled={loading || chatHistory.length === 0}
                type={'button'}
                className={`${classes['ai-input-btn-clear']} cursor-pointer`}
              >
                Clear Chat
              </motion.button>

              <motion.button
                whileHover={{ scale: 1.1 }}
                whileTap={{ scale: 0.9 }}
                initial={{ scale: 0.8 }}
                whileInView={{ scale: 1 }}
                transition={{ type: 'spring', stiffness: 260, damping: 20 }}
                onClick={() => toggleShowAIWindow(false)}
                type={'button'}
                className={`${classes['ai-input-btn-hide']} cursor-pointer`}
              >
                Hide
              </motion.button>
            </div>
          </div>
        </form>
      </div>

      <motion.button
        whileHover={{ scale: 1.1 }}
        onClick={() => toggleShowAIWindow(true)}
        whileTap={{ scale: 0.9 }}
        initial={{ scale: 0.8 }}
        whileInView={{ scale: 1 }}
        className={`${classes['layla-ai-btn']} ${classes['layla-ai-btn-container']}`}
      >
        <svg xmlns="http://www.w3.org/2000/svg" width="23" height="24" viewBox="0 0 25 26" fill="none">
          <g clipPath="url(#clip0_1076_5257)">
            <path
              d="M8.32183 10.397C8.32183 10.1212 8.43142 9.85661 8.62648 9.66155C8.82155 9.46648 9.08611 9.3569 9.36197 9.3569H15.6028C15.8787 9.3569 16.1432 9.46648 16.3383 9.66155C16.5334 9.85661 16.643 10.1212 16.643 10.397C16.643 10.6729 16.5334 10.9375 16.3383 11.1325C16.1432 11.3276 15.8787 11.4372 15.6028 11.4372H9.36197C9.08611 11.4372 8.82155 11.3276 8.62648 11.1325C8.43142 10.9375 8.32183 10.6729 8.32183 10.397ZM9.36197 13.5175C9.08611 13.5175 8.82155 13.627 8.62648 13.8221C8.43142 14.0172 8.32183 14.2817 8.32183 14.5576C8.32183 14.8335 8.43142 15.098 8.62648 15.2931C8.82155 15.4881 9.08611 15.5977 9.36197 15.5977H13.5225C13.7984 15.5977 14.063 15.4881 14.258 15.2931C14.4531 15.098 14.5627 14.8335 14.5627 14.5576C14.5627 14.2817 14.4531 14.0172 14.258 13.8221C14.063 13.627 13.7984 13.5175 13.5225 13.5175H9.36197ZM0.00071825 12.4773C0.00124905 9.72936 0.908605 7.05839 2.58203 4.87874C4.25546 2.69908 6.60141 1.13259 9.25597 0.422265C11.9105 -0.288062 14.7253 -0.102516 17.2636 0.950119C19.802 2.00275 21.922 3.86364 23.2948 6.24409C24.6677 8.62455 25.2166 11.3915 24.8564 14.1158C24.4962 16.84 23.2471 19.3692 21.3027 21.3111C19.3584 23.253 16.8276 24.499 14.1029 24.8558C11.3783 25.2125 8.61197 24.6602 6.23323 23.2844L1.36954 24.907C1.18985 24.967 0.99719 24.9768 0.812348 24.9353C0.627507 24.8938 0.457505 24.8026 0.320691 24.6716C0.183877 24.5405 0.0854469 24.3746 0.0360229 24.1917C-0.0134011 24.0089 -0.0119417 23.816 0.0402437 23.6338L1.5214 18.4519C0.52291 16.6188 6.74424e-05 14.5647 0.00071825 12.4773ZM12.4824 2.07592C10.6459 2.0758 8.84208 2.56194 7.25435 3.4849C5.66662 4.40787 4.35156 5.73476 3.44285 7.3307C2.53415 8.92664 2.0642 10.7347 2.08077 12.5712C2.09734 14.4076 2.59984 16.2069 3.53719 17.7862C3.60931 17.9082 3.65574 18.0436 3.67363 18.1842C3.69151 18.3248 3.68048 18.4676 3.64121 18.6037L2.58234 22.3066L6.03145 21.1583C6.17793 21.1094 6.33346 21.0938 6.48674 21.1125C6.64003 21.1312 6.78722 21.1838 6.91765 21.2665C8.28079 22.1292 9.82591 22.663 11.4309 22.8257C13.0358 22.9884 14.6566 22.7755 16.1652 22.204C17.6737 21.6324 19.0287 20.7178 20.1229 19.5325C21.2171 18.3471 22.0206 16.9235 22.4698 15.3741C22.9191 13.8247 23.0018 12.1921 22.7115 10.6053C22.4212 9.01842 21.7657 7.52086 20.7969 6.23095C19.8282 4.94105 18.5726 3.89415 17.1296 3.17302C15.6866 2.45189 14.0956 2.0763 12.4824 2.07592Z"
              fill="white"
            />
          </g>
          <defs>
            <clipPath id="clip0_1076_5257">
              <rect width="24.9641" height="26.0035" fill="white" transform="translate(0 -0.00195312)" />
            </clipPath>
          </defs>
        </svg>
        <p>Chat with Layla AI</p>
      </motion.button>
    </>
  );
}
