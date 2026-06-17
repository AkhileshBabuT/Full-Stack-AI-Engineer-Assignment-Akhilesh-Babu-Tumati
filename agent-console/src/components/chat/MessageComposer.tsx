'use client';

import { useRef, useState } from 'react';

export interface MessageComposerProps {
  onSend: (content: string) => void;
  disabled: boolean;
}

const MAX_VISIBLE_LINES = 4;
const CHAR_COUNT_THRESHOLD = 100;
// Approximate line-height for the textarea in px; used to cap growth at
// MAX_VISIBLE_LINES before the textarea starts scrolling internally.
const LINE_HEIGHT_PX = 20;
const VERTICAL_PADDING_PX = 16;

/**
 * Bottom input bar. Grows with content up to 4 lines, then scrolls
 * internally. Enter sends; Shift+Enter inserts a newline. Disabled while
 * the agent is actively streaming text (tool_pending is NOT disabled,
 * since tool calls ACK and resolve quickly and the user should still be
 * able to queue up their next message).
 */
export function MessageComposer({ onSend, disabled }: MessageComposerProps): React.ReactElement {
  const [value, setValue] = useState('');
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);

  const maxHeight = MAX_VISIBLE_LINES * LINE_HEIGHT_PX + VERTICAL_PADDING_PX;

  const resize = (el: HTMLTextAreaElement): void => {
    el.style.height = 'auto';
    el.style.height = `${Math.min(el.scrollHeight, maxHeight)}px`;
  };

  const handleChange = (e: React.ChangeEvent<HTMLTextAreaElement>): void => {
    setValue(e.target.value);
    resize(e.target);
  };

  const send = (): void => {
    const trimmed = value.trim();
    if (!trimmed || disabled) return;
    onSend(trimmed);
    setValue('');
    const el = textareaRef.current;
    if (el) {
      el.style.height = 'auto';
    }
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>): void => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      send();
    }
  };

  const showCharCount = value.length > CHAR_COUNT_THRESHOLD;

  return (
    <div className="border-t border-[hsl(var(--border))] px-4 py-2 flex flex-col gap-1">
      <div className="flex items-end gap-2">
        <textarea
          ref={textareaRef}
          value={value}
          onChange={handleChange}
          onKeyDown={handleKeyDown}
          disabled={disabled}
          placeholder={disabled ? 'Waiting for response…' : 'Type a message…'}
          rows={1}
          style={{ maxHeight }}
          className={[
            'flex-1 resize-none overflow-y-auto rounded-md border px-3 py-2',
            'font-mono text-sm bg-black/20 text-gray-100',
            'border-[hsl(var(--border))] focus:outline-none focus:ring-2 focus:ring-sky-400',
            disabled ? 'opacity-50 cursor-not-allowed' : '',
          ].join(' ')}
        />
        <button
          type="button"
          onClick={send}
          disabled={disabled || value.trim().length === 0}
          className={[
            'rounded-md px-4 py-2 text-sm font-semibold',
            'bg-sky-600 text-white hover:bg-sky-500 transition-colors',
            disabled || value.trim().length === 0 ? 'opacity-50 cursor-not-allowed' : '',
          ].join(' ')}
        >
          Send
        </button>
      </div>
      {showCharCount && (
        <div className="text-xs text-gray-500 text-right">{value.length} characters</div>
      )}
    </div>
  );
}
