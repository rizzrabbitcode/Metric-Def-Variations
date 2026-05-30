import React, { useRef, useEffect } from 'react';
import { Sparkles, Loader2 } from 'lucide-react';
import { Button } from '../ui/button';

export default function InlineAiPrompt({ open, onClose, onSubmit, generating }) {
  const inputRef = useRef(null);

  useEffect(() => {
    if (open && inputRef.current) {
      inputRef.current.focus();
    }
  }, [open]);

  if (!open) return null;

  const handleSubmit = (e) => {
    e.preventDefault();
    const val = inputRef.current?.value?.trim();
    if (val) onSubmit(val);
  };

  return (
    <form
      onSubmit={handleSubmit}
      className="rounded-lg border border-indigo-100 bg-gradient-to-r from-indigo-50/80 to-white p-3 flex items-center gap-2"
    >
      <Sparkles size={16} className="text-indigo-500 flex-shrink-0" />
      <input
        ref={inputRef}
        placeholder='Describe metrics, e.g. "Create Monthly Recurring Revenue from active subscriptions"'
        className="flex-1 text-sm bg-transparent border-none outline-none text-gray-900 placeholder:text-gray-400"
        onKeyDown={(e) => {
          if (e.key === 'Escape') onClose();
        }}
      />
      <Button
        type="submit"
        size="sm"
        disabled={generating}
        className="h-8 text-xs bg-indigo-600 hover:bg-indigo-700"
      >
        {generating ? (
          <>
            <Loader2 size={12} className="animate-spin mr-1" />
            Generating…
          </>
        ) : (
          'Generate'
        )}
      </Button>
      <Button type="button" size="sm" variant="ghost" className="h-8 text-xs" onClick={onClose}>
        Cancel
      </Button>
    </form>
  );
}
