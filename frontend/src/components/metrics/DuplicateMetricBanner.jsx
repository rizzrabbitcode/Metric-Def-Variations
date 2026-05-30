import React from 'react';
import { Copy } from 'lucide-react';
import { Button } from '../ui/button';

export default function DuplicateMetricBanner({ similar, onReuse, onContinue }) {
  if (!similar?.length) return null;

  return (
    <div className="rounded-md border border-amber-200 bg-amber-50 p-2.5">
      <p className="text-[11px] font-semibold text-amber-900 mb-1.5">Similar Metrics Found</p>
      <ul className="flex flex-col gap-1 mb-2">
        {similar.map((m) => (
          <li key={m.id} className="text-[11px] text-amber-800 flex items-center gap-1">
            <Copy size={11} />
            <span className="font-medium">{m.name}</span>
            {m.expression && (
              <span className="text-amber-600 font-mono truncate">— {m.expression}</span>
            )}
          </li>
        ))}
      </ul>
      <div className="flex items-center gap-2">
        <Button
          size="sm"
          variant="outline"
          className="h-6 text-[10px] px-2"
          onClick={() => onReuse(similar[0])}
        >
          Reuse Existing
        </Button>
        <Button
          size="sm"
          variant="ghost"
          className="h-6 text-[10px] px-2 text-amber-700"
          onClick={onContinue}
        >
          Continue Creating
        </Button>
      </div>
    </div>
  );
}
