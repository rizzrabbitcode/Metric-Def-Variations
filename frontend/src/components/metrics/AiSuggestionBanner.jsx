import React, { useState } from 'react';
import { Sparkles, X } from 'lucide-react';
import { Button } from '../ui/button';

export default function AiSuggestionBanner({ suggestions, onApply, onDismiss }) {
  const [explaining, setExplaining] = useState(null);

  if (!suggestions?.length) return null;

  return (
    <div className="rounded-md border border-blue-100 bg-blue-50/60 p-2.5 flex flex-col gap-2">
      {suggestions.slice(0, 2).map((s, i) => (
        <div key={i} className="flex items-start gap-2">
          <Sparkles size={13} className="text-blue-500 mt-0.5 flex-shrink-0" />
          <div className="flex-1 min-w-0">
            <p className="text-[11px] text-blue-900">{s.message}</p>
            {explaining === i && s.explanation && (
              <p className="text-[10px] text-blue-700 mt-1">{s.explanation}</p>
            )}
            <div className="flex items-center gap-2 mt-1.5">
              {s.fix && (
                <Button
                  size="sm"
                  variant="outline"
                  className="h-6 text-[10px] px-2 border-blue-200 text-blue-700"
                  onClick={() => onApply(s.fix)}
                >
                  Apply Fix
                </Button>
              )}
              <button
                type="button"
                className="text-[10px] text-blue-600 hover:underline"
                onClick={() => setExplaining(explaining === i ? null : i)}
              >
                Explain
              </button>
            </div>
          </div>
        </div>
      ))}
      <button type="button" onClick={onDismiss} className="self-end text-gray-400 hover:text-gray-600">
        <X size={12} />
      </button>
    </div>
  );
}
